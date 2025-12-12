# Simplified HTTP_PROXY Architecture with Private ALB

## Challenge

AgentCore Runtime doesn't expose HTTP endpoints directly - it's invoked via AWS SDK (`BedrockAgentCoreClient.invokeRuntime()`). Therefore, we need a thin HTTP-to-SDK proxy layer.

## Proposed Simplified Architecture

```
Client
  ↓
API Gateway REST API (ResponseTransferMode: STREAM)
  ↓
VPC Link (requires NLB)
  ↓
Network Load Balancer (NLB, private)
  ↓  
Application Load Balancer (ALB, private) OR Target Group pointing to ECS
  ↓
Minimal ECS Fargate Task (thin proxy)
  ├─ Accepts HTTP requests
  ├─ Calls BedrockAgentCoreClient.invokeRuntime()
  └─ Streams response back as HTTP
  ↓
AgentCore Runtime (VPC)
```

## Why We Need the HTTP Proxy Layer

**AgentCore Runtime invocation requires:**
- AWS SDK calls (`InvokeRuntimeCommand`)
- IAM authentication
- Bedrock AgentCore API protocol

**Cannot directly point ALB/NLB to:**
- ❌ AgentCore Runtime (not an HTTP service)
- ❌ VPC endpoints (these are for AWS API calls, not custom routing)

## Simplified Options

### Option 1: Minimal Fargate Proxy (Recommended)

**Components:**
- Private NLB (for VPC Link)
- Private ALB or NLB Target Group
- 1 small Fargate task (256 CPU, 512 MB)
- Thin Node.js/Python HTTP server

**Code size:** ~50 lines

```typescript
// Minimal proxy server
app.post('/invoke', async (req, res) => {
  const response = await bedrockClient.send(
    new InvokeRuntimeCommand({ /* ... */ })
  );
  
  // Stream response
  for await (const chunk of response.body) {
    res.write(chunk);
  }
  res.end();
});
```

**Pros:**
- Clean separation of concerns
- Easy to add caching, rate limiting, etc.
- Can be made extremely lightweight
- Reuses existing Fargate task

**Cons:**
- Still needs Fargate (minimal cost ~$18/month)

### Option 2: Just Use Lambda (Current Implementation)

**Why Lambda might be better:**
- No always-on Fargate cost
- Simpler architecture
- Lambda handles HTTP → SDK naturally
- Auto-scales to zero

**The HTTP_PROXY approach mainly makes sense if:**
- You need consistent <10ms latency (no cold starts)
- You're running at high scale (>100k req/day) where fixed Fargate cost < Lambda compute cost
- You want to avoid Lambda limitations

## Recommendation

**For most use cases: Stick with Lambda integration**

The Lambda implementation is already optimal because:
1. ✅ AgentCore requires SDK calls anyway (Lambda does this natively)
2. ✅ Auto-scales from zero
3. ✅ Cost-effective at low-medium scale
4. ✅ Streaming already works perfectly
5. ✅ No infrastructure to manage

**Only add HTTP_PROXY if you specifically need:**
- Zero cold starts (always-warm)
- Consistent sub-50ms latency
- Very high request volume (>1M/day)

## Minimal HTTP_PROXY Implementation (If Needed)

If you still want HTTP_PROXY for the learning experience or specific requirements, here's the minimal setup:

### Architecture

```
API Gateway (ResponseTransferMode: STREAM)
  ↓
VPC Link
  ↓
NLB (private, VPC)
  ↓
ECS Fargate Task (minimal, 1 task, 256 CPU, 512 MB)
  └─ 50-line HTTP proxy to BedrockAgentCoreClient
  ↓
AgentCore Runtime
```

### Cost Comparison

**Lambda (Current):**
- 1M requests @ 30s avg: ~$250/month
- Scales to zero when idle

**HTTP_PROXY (Minimal Fargate):**
- NLB: ~$16/month
- 1 Fargate task (0.25 vCPU, 0.5GB): ~$9/month
- Total: ~$25/month (fixed)
- Better at >100k requests/day

### Implementation

The code is almost identical to Lambda, just wrapped in an HTTP server instead of Lambda handler.

## Decision Matrix

| Scenario | Recommendation |
|----------|---------------|
| POC/Development | Lambda ✅ |
| Low traffic (<10k/day) | Lambda ✅ |
| Medium traffic (10k-100k/day) | Lambda ✅ |
| High traffic (>100k/day) | HTTP_PROXY (Fargate) ✅ |
| Need <50ms latency always | HTTP_PROXY (Fargate) ✅ |
| Learning/comparison | Both (current setup) ✅ |

## Summary

**Current implementation is already optimal!**

The HTTP_PROXY approach we just built is valuable for:
1. Learning and comparison
2. High-scale production workloads
3. Latency-sensitive applications

But the **Lambda integration is the best default choice** because AgentCore requires SDK calls anyway, and Lambda handles this perfectly with built-in streaming support.

If you want to remove the Fargate complexity and keep only Lambda, that's a perfectly valid choice and likely the best architecture for most use cases.

