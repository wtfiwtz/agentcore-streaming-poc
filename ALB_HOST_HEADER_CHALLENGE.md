# ALB-Based HTTP_PROXY with Host Header Rewriting

## Architecture

```
Client
  ↓
API Gateway REST API (ResponseTransferMode: STREAM)
  ↓
VPC Link
  ↓
Network Load Balancer (private, for VPC Link compatibility)
  ↓
Application Load Balancer (private)
  ├─ Listener Rule: Match path /*
  ├─ Action: Forward to target group
  └─ Modified request headers (Host header rewrite)
  ↓
IP Target Group (VPC Endpoint IPs)
  ↓
Bedrock AgentCore VPC Endpoint
  ↓
Bedrock AgentCore Service
```

## Challenge: ALB Host Header Rewriting

AWS ALB **does not natively support modifying the Host header** in forward actions. The Host header is automatically set to the target's address.

### Options for Host Header Rewriting

#### Option 1: Use X-Forwarded-Host (Recommended)

ALB automatically adds `X-Forwarded-Host` header with the original Host. The Bedrock VPC endpoint should accept this.

```typescript
// No special configuration needed
// ALB automatically sets:
// - Host: <vpc-endpoint-ip>
// - X-Forwarded-Host: <original-host>
```

#### Option 2: Lambda@Edge or Lambda Function URL

Use a Lambda function to rewrite headers:

```typescript
const headerRewriteLambda = new lambda.Function(this, 'HeaderRewrite', {
  runtime: lambda.Runtime.NODEJS_20_X,
  handler: 'index.handler',
  code: lambda.Code.fromInline(`
    exports.handler = async (event) => {
      const request = event.Records[0].cf.request;
      request.headers['host'] = [{
        key: 'Host',
        value: 'bedrock-agent-runtime.${region}.amazonaws.com'
      }];
      return request;
    };
  `),
});
```

#### Option 3: Use NLB Directly (Original Approach)

NLB with TCP passthrough + API Gateway Host header rewriting (as implemented earlier).

#### Option 4: Custom Header at ALB Target Group

Use ALB's target group attribute to modify headers:

```typescript
// CFN override to modify request  
const cfnTargetGroup = albTargetGroup.node.defaultChild as elbv2.CfnTargetGroup;
cfnTargetGroup.addPropertyOverride('TargetGroupAttributes', [
  {
    Key: 'stickiness.enabled',
    Value: 'false'
  },
  // Note: ALB doesn't support Host header modification at target group level
]);
```

## Recommended Implementation

Since ALB doesn't support Host header rewriting natively, the **best approach depends on requirements**:

### For Development/Testing: Accept Any Host Header

Configure Bedrock VPC endpoint to accept requests regardless of Host header (if possible).

### For Production: Use API Gateway Host Header Rewriting

Keep the NLB-direct approach where API Gateway rewrites the Host header:

```typescript
requestParameters: {
  'integration.request.header.Host': 
    `'bedrock-agent-runtime.${region}.amazonaws.com'`,
}
```

This is **cleaner and more efficient** than adding ALB in the middle.

### Alternative: Use Lambda Target

If you insist on using ALB, add a minimal Lambda function target:

```
API Gateway → VPC Link → NLB → ALB → Lambda (header rewrite) → Bedrock
```

But this adds complexity and latency without significant benefit.

## Updated Architecture Decision

Given ALB's limitations, the **best architectures** are:

### Architecture A: NLB Direct (Recommended)
```
API Gateway (Host header rewrite)
  → VPC Link
  → NLB
  → VPC Endpoint IPs
```

**Pros:**
- ✅ Simple (fewer components)
- ✅ Lower cost (no ALB)
- ✅ Lower latency
- ✅ Host header rewriting at API Gateway

### Architecture B: ALB with X-Forwarded-Host
```
API Gateway
  → VPC Link
  → NLB
  → ALB (X-Forwarded-Host auto-added)
  → VPC Endpoint IPs
```

**Pros:**
- ✅ ALB features (path-based routing, WAF, etc.)
- ✅ X-Forwarded-Host preserved

**Cons:**
- ❌ More complex
- ❌ Higher cost (+$16/month for ALB)
- ❌ Slight latency increase
- ❌ Host header still shows VPC endpoint IP

### Architecture C: Lambda Proxy (Not Recommended)
```
API Gateway
  → VPC Link  
  → NLB
  → ALB
  → Lambda (header rewrite)
  → Bedrock
```

**Cons:**
- ❌ Most complex
- ❌ Highest cost
- ❌ Highest latency
- ❌ Defeats purpose of HTTP_PROXY

## Conclusion

**Use Architecture A (NLB Direct)** - it's the cleanest approach.

ALB doesn't add value here since:
1. We can't rewrite the Host header at ALB
2. We don't need ALB-specific features (path routing, etc.)
3. NLB with API Gateway Host rewriting is simpler and more efficient

The implementation I provided earlier with NLB pointing directly to VPC endpoint IPs and Host header rewriting at API Gateway level is the **optimal solution**.

## Implementation Note

If you specifically need ALB for other reasons (e.g., integration with WAF, complex routing rules, etc.), use Architecture B and ensure the Bedrock VPC endpoint accepts the X-Forwarded-Host header or doesn't validate the Host header strictly.

Otherwise, stick with the NLB-direct approach for the best balance of simplicity, performance, and cost.

