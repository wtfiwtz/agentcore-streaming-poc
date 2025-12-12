# How Private DNS Works

When you enable Private DNS on a VPC endpoint:

```typescript
const bedrockEndpoint = vpc.addInterfaceEndpoint('BedrockEndpoint', {
  service: ec2.InterfaceVpcEndpointAwsService.BEDROCK_AGENT_RUNTIME,
  privateDnsEnabled: true,  // <-- This is the key!
});
```

**What happens:**
1. AWS creates a private hosted zone in Route 53
2. The service DNS name (`bedrock-agent-runtime.{region}.amazonaws.com`) automatically resolves to the VPC endpoint's private IPs **within your VPC**
3. Any resource in the VPC can use the standard service endpoint and traffic stays private

## Architecture Comparison

### ❌ Complex: HTTP_PROXY with Load Balancer

```
API Gateway
  ↓
VPC Link v2
  ↓
ALB/NLB (needed to bridge API Gateway to VPC)
  ├─ Host header rewriting
  └─ Target: VPC Endpoint IPs
  ↓
Bedrock VPC Endpoint
```

**Problems:**
- Need ALB or NLB ($16-32/month)
- Complex IP target management
- Host header rewriting logic
- Additional network hop
- More failure points

### ✅ Simple: Lambda with Private DNS

```
API Gateway
  ↓
Lambda Function (in VPC)
  └─ Uses BedrockAgentCoreClient
  └─ DNS resolves bedrock-agent-runtime.{region}.amazonaws.com → Private IPs
  ↓
Bedrock VPC Endpoint (via Private DNS)
```

**Benefits:**
- ✅ No load balancer needed
- ✅ Private DNS handles everything automatically
- ✅ Standard AWS SDK calls
- ✅ Simpler code
- ✅ Lower cost
- ✅ Fewer components

## Why HTTP_PROXY Doesn't Help Here

### The Problem with HTTP_PROXY + VPC Link

API Gateway's VPC Link (even v2) **cannot directly use Private DNS resolution**. Here's why:

1. **VPC Link connects to load balancers**, not arbitrary hostnames
2. Even with VPC Link v2 supporting ALB, you still need:
   - A load balancer as the VPC Link target
   - The load balancer to resolve/forward to the VPC endpoint
   - Manual IP management or DNS resolution at the load balancer level

3. **Private DNS only works within the VPC**, not from API Gateway service network

So the HTTP_PROXY flow becomes:
```
API Gateway (AWS network)
  → VPC Link (bridge)
  → Load Balancer (in your VPC, can use Private DNS)
  → VPC Endpoint
```

The load balancer is **just a bridge** to get into the VPC where Private DNS works.

### The Lambda Approach

Lambda functions **run in your VPC**, so:

```
API Gateway (AWS network)
  → Lambda (in your VPC, has Private DNS access)
  → VPC Endpoint (via Private DNS)
```

**Lambda eliminates the need for a load balancer bridge!**

## Cost Comparison

### HTTP_PROXY Approach
```
Monthly costs (1M requests @ 30s avg):
- API Gateway: $3.50
- VPC Link v2: $0.01/GB
- ALB: $16.20/month
- Lambda compute (if using Lambda as target): $250
OR
- Fargate/ECS: $18-50/month

Total: ~$270/month (with Lambda)
Total: ~$38/month (with Fargate, but need to build/maintain)
```

### Lambda-Only Approach (Current)
```
Monthly costs (1M requests @ 30s avg):
- API Gateway: $3.50
- Lambda invocations: $0.20
- Lambda compute: $250
- VPC Endpoints: $7.20/month (already needed for runtime)

Total: ~$261/month
Savings: No additional load balancer cost!
```

## When Would You Use HTTP_PROXY?

HTTP_PROXY makes sense when:

### 1. **You Already Have an ALB**
If you're exposing existing services via ALB:
```
API Gateway
  → VPC Link v2
  → ALB (existing, serving multiple services)
      ├─ /service-a → ECS Service A
      ├─ /service-b → ECS Service B
      └─ /bedrock → VPC Endpoint
```

### 2. **You Need ALB Features**
- AWS WAF integration
- Complex path-based routing
- Header manipulation beyond Host
- Sticky sessions
- HTTP/2 or WebSocket support

### 3. **You Want to Avoid Lambda**
- Consistent sub-50ms latency (no cold starts)
- Very high request volume (>10M/day)
- Avoiding Lambda compute costs

## Recommended Architecture

### For AgentCore POC: **Use Lambda Only** ✅

**Why:**
1. ✅ **Simplest** - Fewest components
2. ✅ **Cheapest** - No load balancer costs
3. ✅ **Private DNS works natively** - Lambda is in VPC
4. ✅ **Standard AWS SDK** - No HTTP proxy needed
5. ✅ **Streaming works** - `ResponseTransferMode: STREAM`
6. ✅ **Auto-scaling** - No capacity planning

### Current Implementation is Optimal!

```typescript
// Lambda in VPC with Bedrock SDK
const lambda = new lambdaNodejs.NodejsFunction(this, 'AgentInvoker', {
  vpc,
  vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
  environment: {
    RUNTIME_ID: runtime.agentRuntimeId,
  },
});

// Bedrock VPC Endpoint with Private DNS
const bedrockEndpoint = vpc.addInterfaceEndpoint('BedrockEndpoint', {
  service: ec2.InterfaceVpcEndpointAwsService.BEDROCK_AGENT_RUNTIME,
  privateDnsEnabled: true,  // <-- Magic happens here!
});

// Lambda code - just uses standard SDK!
const client = new BedrockAgentCoreClient({ region });
const response = await client.send(new InvokeRuntimeCommand({
  runtimeId: RUNTIME_ID,
  inputText: message,
}));
// DNS automatically resolves to private IPs!
```

## Key Insight

**Private DNS makes VPC endpoints "transparent" to resources in the VPC.**

Your Lambda doesn't need to know it's using a VPC endpoint - it just calls the standard Bedrock endpoint, and Private DNS handles routing it privately!

## Decision Matrix

| Scenario | Recommendation |
|----------|---------------|
| **POC/Development** | Lambda only ✅ |
| **Low-Medium traffic (<1M req/day)** | Lambda only ✅ |
| **Need custom auth/logic** | Lambda only ✅ |
| **Have existing ALB** | HTTP_PROXY to ALB |
| **Need WAF/advanced routing** | HTTP_PROXY to ALB |
| **Very high scale (>10M req/day)** | Consider HTTP_PROXY to Fargate |
| **Sub-10ms latency required** | Consider HTTP_PROXY to Fargate |

## Conclusion

**For this AgentCore POC, the Lambda-only approach is optimal.**

The HTTP_PROXY architecture with load balancers was explored for learning purposes, but with Private DNS enabled on VPC endpoints, it adds unnecessary complexity and cost without providing significant benefits.

### What We Learned

1. ✅ **Private DNS** eliminates need for IP management
2. ✅ **Lambda in VPC** can use Private DNS natively
3. ✅ **HTTP_PROXY** requires load balancer as bridge to VPC
4. ✅ **Load balancers** add cost and complexity
5. ✅ **Simpler is better** for most use cases

### Final Architecture (Recommended)

```
Client
  ↓
API Gateway REST API (ResponseTransferMode: STREAM)
  ↓
Lambda Function (VPC, uses standard Bedrock SDK)
  └─ Private DNS: bedrock-agent-runtime.{region}.amazonaws.com
  ↓
Bedrock AgentCore VPC Endpoint
  ↓
AgentCore Runtime
```

**This is the sweet spot: Simple, cost-effective, and fully functional!** 🎯

