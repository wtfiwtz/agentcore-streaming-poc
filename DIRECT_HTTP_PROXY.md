# Direct HTTP_PROXY to Bedrock AgentCore via NLB

## Overview

This implementation provides a **simplified HTTP_PROXY integration** that points directly to the Bedrock AgentCore VPC endpoint, eliminating the need for Fargate/ECS completely.

## Architecture

```
Client
  ↓
API Gateway REST API (ResponseTransferMode: STREAM)
  ↓
VPC Link (private connection)
  ↓
Network Load Balancer (NLB, private)
  ├─ Target: Bedrock AgentCore VPC Endpoint IPs
  └─ Host header rewrite: bedrock-agent-runtime.{region}.amazonaws.com
  ↓
Bedrock AgentCore VPC Endpoint (Interface Endpoint)
  ↓
Bedrock AgentCore Service
  ↓
AgentCore Runtime (your containerized agent)
```

## Key Components

### 1. Bedrock AgentCore VPC Endpoint

Already created in the stack as `bedrockAgentRuntimeEndpoint`:
- Interface endpoint for `bedrock-agent-runtime`
- Has private IP addresses (one per AZ)
- Provides VPC-private access to Bedrock AgentCore service

### 2. Network Load Balancer (NLB)

- **Private** (internal-only)
- Targets: VPC endpoint's private IP addresses
- Protocol: TCP/443 (HTTPS)
- Purpose: Provides a stable target for VPC Link

### 3. VPC Link

- Connects API Gateway to NLB
- Required for private integrations
- Only works with Network Load Balancers

### 4. API Gateway HTTP_PROXY Integration

- Type: `HTTP_PROXY`
- Connection: VPC Link
- Host header rewrite: `bedrock-agent-runtime.{region}.amazonaws.com`
- Streaming enabled: `ResponseTransferMode: STREAM`
- Authentication: IAM (SigV4)

### 5. Custom Resource

- Lambda function that resolves VPC endpoint IPs
- Adds IP addresses as NLB targets dynamically
- Updates on stack changes

## How It Works

### Request Flow

1. **Client** sends request to API Gateway
   ```
   POST https://{api-id}.execute-api.{region}.amazonaws.com/prod/invoke-runtime
   ```

2. **API Gateway** forwards via VPC Link to NLB
   - Rewrites `Host` header to `bedrock-agent-runtime.{region}.amazonaws.com`
   - Maintains AWS SigV4 signatures

3. **NLB** forwards to Bedrock VPC endpoint IP
   - TCP load balancing on port 443
   - Health checks ensure endpoint availability

4. **VPC Endpoint** routes to Bedrock AgentCore service
   - Private connection (stays in VPC)
   - No internet traversal

5. **Bedrock AgentCore** invokes your runtime
   - Executes containerized agent
   - Streams response back

### Host Header Rewriting

The critical configuration in the HTTP_PROXY integration:

```typescript
requestParameters: {
  'integration.request.header.Host': 
    `'bedrock-agent-runtime.${region}.amazonaws.com'`,
}
```

This ensures requests to the VPC endpoint IPs are routed correctly to the Bedrock service.

## Advantages Over Fargate Approach

### ✅ Simpler Architecture
- No Fargate/ECS to manage
- No Docker images to build/push
- No container orchestration

### ✅ Lower Cost
- NLB: ~$16/month
- No Fargate tasks: Saves ~$18/month
- **Total savings: ~50% cheaper**

### ✅ Less Maintenance
- No application code in proxy layer
- No container updates needed
- Fewer moving parts

### ✅ Same Performance
- Direct connection to Bedrock
- No additional proxy hops
- Native streaming support

### ✅ Fully Private
- All traffic stays in VPC
- No public endpoints
- Secure by design

## Configuration Details

### NLB Target Group

```typescript
const nlbTargetGroup = new elbv2.NetworkTargetGroup(this, 'BedrockVpcEndpointTargets', {
  vpc,
  port: 443,
  protocol: elbv2.Protocol.TCP,
  targetType: elbv2.TargetType.IP,  // IP targets (VPC endpoint IPs)
  healthCheck: {
    enabled: true,
    protocol: elbv2.Protocol.HTTPS,
    port: '443',
    interval: cdk.Duration.seconds(30),
  },
});
```

### Dynamic IP Resolution

VPC endpoint IPs are resolved at deployment time using a Custom Resource:

```python
# Get VPC endpoint network interfaces
response = ec2.describe_vpc_endpoints(VpcEndpointIds=[vpc_endpoint_id])
network_interface_ids = vpc_endpoint['NetworkInterfaceIds']

# Extract private IPs
eni_response = ec2.describe_network_interfaces(NetworkInterfaceIds=network_interface_ids)
ips = [eni['PrivateIpAddress'] for eni in eni_response['NetworkInterfaces']]
```

These IPs are then added as targets to the NLB.

### HTTP_PROXY Integration

```typescript
const bedrockProxyIntegration = new apigateway.Integration({
  type: apigateway.IntegrationType.HTTP_PROXY,
  integrationHttpMethod: 'POST',
  uri: `https://bedrock-agent-runtime.${region}.amazonaws.com/`,
  options: {
    connectionType: apigateway.ConnectionType.VPC_LINK,
    vpcLink: vpcLink,
    requestParameters: {
      'integration.request.header.Host': 
        `'bedrock-agent-runtime.${region}.amazonaws.com'`,
      'integration.request.path.proxy': 'method.request.path.proxy',
    },
  },
});
```

## Authentication

This approach requires **IAM authentication** (SigV4):

```typescript
authorizationType: apigateway.AuthorizationType.IAM
```

Clients must sign requests using AWS credentials. This provides:
- ✅ Strong authentication
- ✅ Granular IAM policies
- ✅ CloudTrail audit logging
- ✅ No API keys to manage

## Usage

### With AWS CLI

```bash
# Invoke runtime via HTTP_PROXY endpoint
aws apigateway test-invoke-method \
  --rest-api-id {api-id} \
  --resource-id {resource-id} \
  --http-method POST \
  --path-with-query-string "/invoke-runtime" \
  --body '{"runtimeId":"xxx","inputText":"Hello"}'
```

### With AWS SDK

```typescript
import { SignatureV4 } from '@aws-sdk/signature-v4';
import { HttpRequest } from '@aws-sdk/protocol-http';
import { Sha256 } from '@aws-crypto/sha256-js';

// Create signed request
const request = new HttpRequest({
  hostname: `${apiId}.execute-api.${region}.amazonaws.com`,
  path: '/prod/invoke-runtime',
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'host': `${apiId}.execute-api.${region}.amazonaws.com`,
  },
  body: JSON.stringify({
    runtimeId: 'xxx',
    inputText: 'Hello',
  }),
});

// Sign with SigV4
const signer = new SignatureV4({
  credentials: defaultProvider(),
  region,
  service: 'execute-api',
  sha256: Sha256,
});

const signedRequest = await signer.sign(request);

// Make request
const response = await fetch(signedRequest);
```

## Limitations

### 1. Requires IAM Authentication

Unlike the Lambda integration which can use custom auth, this approach requires AWS SigV4 signing.

**Workaround:** Add a Lambda authorizer or use Cognito if you need custom auth.

### 2. Direct Bedrock API Calls

The API mirrors the Bedrock AgentCore API directly. You lose the Express.js abstraction layer.

**Workaround:** Use the Lambda integration if you need custom middleware, logging, or transformations.

### 3. Limited to Bedrock API Features

You can't add custom endpoints (like `/health` or `/session/`).

**Workaround:** Create a separate API or use the Lambda integration for custom endpoints.

## Cost Comparison

### HTTP_PROXY (NLB Direct to VPC Endpoint)

```
- API Gateway: $3.50/1M requests
- NLB: $16.20/month fixed
- Data transfer: ~$0.45/GB

Total for 1M requests/month: ~$20/month
```

### Lambda Integration

```
- API Gateway: $3.50/1M requests  
- Lambda invocations: $0.20/1M
- Lambda compute (30s avg, 512MB): ~$250/month

Total for 1M requests/month: ~$254/month
```

**Savings: ~92% cheaper at scale!**

## When to Use This Approach

### ✅ Best For:
- High-scale production workloads (>100k req/day)
- Cost optimization
- Minimal latency requirements
- Direct Bedrock API access
- No custom middleware needed

### ❌ Not Ideal For:
- Custom authentication (non-IAM)
- Custom endpoints or middleware
- Development/testing (Lambda is simpler)
- Low traffic (<10k req/day - Lambda cheaper)

## Monitoring

### NLB Metrics

```bash
aws cloudwatch get-metric-statistics \
  --namespace AWS/NetworkELB \
  --metric-name HealthyHostCount \
  --dimensions Name=LoadBalancer,Value=net/agentcore-nlb/* \
  --start-time $(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%S) \
  --end-time $(date -u +%Y-%m-%dT%H:%M:%S) \
  --period 300 \
  --statistics Average
```

### VPC Endpoint Status

```bash
aws ec2 describe-vpc-endpoints \
  --vpc-endpoint-ids {endpoint-id} \
  --query 'VpcEndpoints[0].State'
```

### API Gateway Logs

CloudWatch Logs group: `/aws/apigateway/{api-id}`

Look for:
- Integration latency
- Response status codes
- Error messages

## Troubleshooting

### Issue: NLB health checks failing

**Check VPC endpoint status:**
```bash
aws ec2 describe-vpc-endpoints --vpc-endpoint-ids {id}
```

**Check security groups:**
Ensure NLB security group can reach VPC endpoint on port 443.

### Issue: 403 Forbidden responses

**Cause:** IAM authentication failure

**Solution:** Ensure requests are properly signed with SigV4.

### Issue: Host header mismatch

**Verify integration configuration:**
```bash
aws apigateway get-integration \
  --rest-api-id {api-id} \
  --resource-id {resource-id} \
  --http-method POST
```

Look for:
```json
{
  "requestParameters": {
    "integration.request.header.Host": "'bedrock-agent-runtime.{region}.amazonaws.com'"
  }
}
```

## Summary

This simplified HTTP_PROXY approach:

✅ **Eliminates Fargate** - No containers to manage
✅ **50% cheaper** - Only NLB fixed cost
✅ **Fully private** - All traffic in VPC
✅ **Direct to Bedrock** - No proxy overhead
✅ **Streaming enabled** - ResponseTransferMode: STREAM
✅ **Production-ready** - Highly scalable

Perfect for high-scale, cost-optimized deployments where you need direct Bedrock API access with streaming support!

