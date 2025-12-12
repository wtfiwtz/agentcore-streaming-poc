# ALB-Based HTTP_PROXY with Listener Rule Host Header Rewriting

## Overview

This implementation uses **Application Load Balancer (ALB) listener rules** to modify the Host header before forwarding requests to the Bedrock AgentCore VPC endpoint.

## Architecture

```
Client
  ↓
API Gateway REST API (ResponseTransferMode: STREAM)
  ↓
VPC Link (requires NLB)
  ↓
Network Load Balancer (private)
  ↓
Application Load Balancer (private)
  ├─ Listener Rule:
  │  ├─ Condition: path-pattern /*
  │  ├─ Action 1 (order: 1): modify-request-header
  │  │  └─ Host → bedrock-agent-runtime.{region}.amazonaws.com
  │  └─ Action 2 (order: 2): forward to target group
  ↓
IP Target Group (VPC Endpoint IPs)
  ↓
Bedrock AgentCore VPC Endpoint (Interface Endpoint)
  ↓
Bedrock AgentCore Service
  ↓
Your AgentCore Runtime
```

## Key Implementation Details

### 1. ALB Listener Rule with Header Modification

The critical piece is using `CfnListenerRule` with `modify-request-header` action:

```typescript
const bedrockListenerRule = new elbv2.CfnListenerRule(this, 'BedrockProxyRule', {
  listenerArn: albHttpListener.listenerArn,
  priority: 1,
  conditions: [
    {
      field: 'path-pattern',
      values: ['/*'],
    },
  ],
  actions: [
    {
      type: 'modify-request-header',
      order: 1,  // Execute first
      modifyRequestHeaderConfig: {
        httpHeaderName: 'Host',
        httpHeaderValue: `bedrock-agent-runtime.${region}.amazonaws.com`,
      },
    },
    {
      type: 'forward',
      order: 2,  // Execute second
      forwardConfig: {
        targetGroups: [
          {
            targetGroupArn: albTargetGroup.targetGroupArn,
            weight: 1,
          },
        ],
      },
    },
  ],
});
```

### 2. Action Ordering

Actions are executed in order:
1. **Order 1**: Modify Host header to Bedrock service endpoint
2. **Order 2**: Forward request to VPC endpoint IPs

This ensures the Host header is rewritten before the request reaches the VPC endpoint.

### 3. VPC Endpoint IP Resolution

Two custom resources resolve dynamic IP addresses:

**VPC Endpoint IPs:**
```python
# Resolve VPC endpoint network interfaces to IPs
response = ec2.describe_vpc_endpoints(VpcEndpointIds=[vpc_endpoint_id])
network_interface_ids = response['VpcEndpoints'][0]['NetworkInterfaceIds']

eni_response = ec2.describe_network_interfaces(NetworkInterfaceIds=network_interface_ids)
ips = [eni['PrivateIpAddress'] for eni in eni_response['NetworkInterfaces']]
```

**ALB IPs:**
```python
# Resolve private ALB DNS to IPs
ips = socket.gethostbyname_ex(alb_dns)[2]
```

### 4. NLB → ALB → VPC Endpoint Chain

- **NLB** (required for VPC Link) forwards TCP to ALB IPs
- **ALB** modifies Host header and forwards HTTPS to VPC endpoint IPs
- **VPC Endpoint** routes to Bedrock service with correct Host header

## Component Details

### Private Application Load Balancer

```typescript
const alb = new elbv2.ApplicationLoadBalancer(this, 'AgentCoreAlb', {
  vpc,
  internetFacing: false,  // Private ALB
  loadBalancerName: 'agentcore-private-alb',
  vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
  securityGroup: albSecurityGroup,
});
```

**Why Private:**
- ✅ No public exposure
- ✅ All traffic stays in VPC
- ✅ More secure

### ALB Target Group (VPC Endpoint IPs)

```typescript
const albTargetGroup = new elbv2.ApplicationTargetGroup(this, 'BedrockVpcEndpointTargets', {
  vpc,
  port: 443,
  protocol: elbv2.ApplicationProtocol.HTTPS,
  targetType: elbv2.TargetType.IP,  // IP targets
  healthCheck: {
    enabled: true,
    protocol: elbv2.Protocol.HTTPS,
    path: '/',
    port: '443',
    interval: cdk.Duration.seconds(30),
  },
});
```

### NLB Target Group (ALB IPs)

```typescript
const nlbToAlbTargetGroup = new elbv2.NetworkTargetGroup(this, 'NlbToAlbTargets', {
  vpc,
  port: 80,
  protocol: elbv2.Protocol.TCP,
  targetType: elbv2.TargetType.IP,  // ALB private IPs
  healthCheck: {
    enabled: true,
    protocol: elbv2.Protocol.HTTP,
    port: '80',
    path: '/',
  },
});
```

## Request Flow

### 1. Client Request

```bash
curl -X POST https://{api-id}.execute-api.{region}.amazonaws.com/prod/runtime/invoke \
  -H "Content-Type: application/json" \
  -d '{"runtimeId":"xxx","inputText":"Hello"}'
```

### 2. API Gateway

- Receives request
- Routes via VPC Link to NLB
- **No Host header modification** (ALB handles this)

### 3. Network Load Balancer

- TCP passthrough on port 80
- Forwards to ALB private IPs
- Performs health checks

### 4. Application Load Balancer

**Before Listener Rule:**
```http
POST /runtime/invoke HTTP/1.1
Host: agentcore-private-alb-xxx.{region}.elb.amazonaws.com
Content-Type: application/json
```

**Listener Rule Executes:**
1. **Action 1**: Modify Host header
   ```http
   Host: bedrock-agent-runtime.{region}.amazonaws.com
   ```

2. **Action 2**: Forward to target group

**After Modification:**
```http
POST /runtime/invoke HTTP/1.1
Host: bedrock-agent-runtime.{region}.amazonaws.com
Content-Type: application/json
```

### 5. VPC Endpoint

- Receives request with correct Host header
- Routes to Bedrock AgentCore service
- Streams response back

### 6. Response Flow

Streams back through:
```
VPC Endpoint → ALB → NLB → VPC Link → API Gateway → Client
```

## Advantages Over NLB-Direct

| Feature | ALB Approach | NLB Direct |
|---------|-------------|------------|
| **Host Header Rewriting** | At ALB (layer 7) | At API Gateway |
| **Components** | NLB + ALB | NLB only |
| **Cost** | ~$32/month | ~$16/month |
| **Latency** | +5-10ms (ALB hop) | Lower |
| **Features** | WAF, path routing, etc. | Basic TCP |
| **Complexity** | Higher | Lower |

### When to Use ALB Approach

✅ **Use ALB when you need:**
- Advanced routing (path-based, host-based)
- AWS WAF integration
- HTTP-level features (sticky sessions, etc.)
- Request/response modification beyond Host header
- HTTP/2, WebSocket support

✅ **Use NLB Direct when you need:**
- Simplicity
- Lower cost
- Lower latency
- Just Host header rewriting

## Cost Breakdown

### ALB Implementation

```
Monthly costs:
- API Gateway: $3.50/1M requests
- VPC Link: $0.01/GB processed
- NLB: $16.20/month
- ALB: $16.20/month
- Data transfer: ~$0.45/GB

Total for 1M requests/month @ 5MB avg: ~$36/month
```

### NLB Direct Implementation

```
Monthly costs:
- API Gateway: $3.50/1M requests
- VPC Link: $0.01/GB processed
- NLB: $16.20/month
- Data transfer: ~$0.45/GB

Total for 1M requests/month @ 5MB avg: ~$20/month
```

**Savings with NLB Direct: ~$16/month (44%)**

## Security

### Private ALB Benefits

1. **No Internet Exposure**
   - Internal-only load balancer
   - No public IP addresses
   - Only accessible via VPC Link

2. **Security Groups**
   - ALB SG allows traffic from NLB
   - VPC endpoint SG allows traffic from ALB
   - Layered security

3. **AWS WAF (Optional)**
   ```typescript
   const webAcl = new wafv2.CfnWebACL(this, 'AlbWaf', {
     scope: 'REGIONAL',
     defaultAction: { allow: {} },
     rules: [/* ... */],
   });
   
   new wafv2.CfnWebACLAssociation(this, 'AlbWafAssoc', {
     resourceArn: alb.loadBalancerArn,
     webAclArn: webAcl.attrArn,
   });
   ```

## Monitoring

### ALB Metrics

```bash
# Target response time
aws cloudwatch get-metric-statistics \
  --namespace AWS/ApplicationELB \
  --metric-name TargetResponseTime \
  --dimensions Name=LoadBalancer,Value=app/agentcore-private-alb/* \
  --start-time $(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%S) \
  --end-time $(date -u +%Y-%m-%dT%H:%M:%S) \
  --period 300 \
  --statistics Average,Maximum

# Request count
aws cloudwatch get-metric-statistics \
  --namespace AWS/ApplicationELB \
  --metric-name RequestCount \
  --dimensions Name=LoadBalancer,Value=app/agentcore-private-alb/* \
  --start-time $(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%S) \
  --end-time $(date -u +%Y-%m-%dT%H:%M:%S) \
  --period 300 \
  --statistics Sum

# Target health
aws cloudwatch get-metric-statistics \
  --namespace AWS/ApplicationELB \
  --metric-name HealthyHostCount \
  --dimensions Name=TargetGroup,Value=targetgroup/BedrockVpcEndpointTargets/* \
  --start-time $(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%S) \
  --end-time $(date -u +%Y-%m-%dT%H:%M:%S) \
  --period 300 \
  --statistics Average
```

### ALB Access Logs

```typescript
// Enable access logs
alb.logAccessLogs(
  s3Bucket,
  'alb-logs-prefix'
);
```

View logs for:
- Request/response headers (including modified Host header)
- Response times
- Target IP addresses
- HTTP status codes

## Troubleshooting

### Issue: ALB health checks failing

**Check target health:**
```bash
aws elbv2 describe-target-health \
  --target-group-arn {target-group-arn}
```

**Verify VPC endpoint IPs:**
```bash
aws ec2 describe-vpc-endpoints \
  --vpc-endpoint-ids {endpoint-id} \
  --query 'VpcEndpoints[0].NetworkInterfaceIds'

aws ec2 describe-network-interfaces \
  --network-interface-ids {eni-id} \
  --query 'NetworkInterfaces[*].PrivateIpAddress'
```

### Issue: Host header not being rewritten

**Verify listener rule:**
```bash
aws elbv2 describe-rules \
  --listener-arn {listener-arn} \
  --query 'Rules[?Priority==`1`].Actions'
```

Look for:
```json
{
  "Type": "modify-request-header",
  "Order": 1,
  "ModifyRequestHeaderConfig": {
    "HttpHeaderName": "Host",
    "HttpHeaderValue": "bedrock-agent-runtime.{region}.amazonaws.com"
  }
}
```

### Issue: NLB can't reach ALB

**Check ALB security group:**
```bash
aws ec2 describe-security-groups \
  --group-ids {alb-sg-id} \
  --query 'SecurityGroups[0].IpPermissions'
```

Ensure it allows traffic from NLB subnets on port 80.

## Advanced Features

### 1. Multiple Path-Based Rules

```typescript
// Route /runtime/* to Bedrock
new elbv2.CfnListenerRule(this, 'BedrockRuntimeRule', {
  listenerArn: albHttpListener.listenerArn,
  priority: 1,
  conditions: [{ field: 'path-pattern', values: ['/runtime/*'] }],
  actions: [/* modify header + forward */],
});

// Route /admin/* to different target
new elbv2.CfnListenerRule(this, 'AdminRule', {
  listenerArn: albHttpListener.listenerArn,
  priority: 2,
  conditions: [{ field: 'path-pattern', values: ['/admin/*'] }],
  actions: [/* different target */],
});
```

### 2. AWS WAF Integration

```typescript
// Add WAF to protect ALB
const webAcl = new wafv2.CfnWebACL(this, 'AlbWaf', {
  scope: 'REGIONAL',
  defaultAction: { allow: {} },
  rules: [
    {
      name: 'RateLimitRule',
      priority: 1,
      statement: {
        rateBasedStatement: {
          limit: 2000,
          aggregateKeyType: 'IP',
        },
      },
      action: { block: {} },
    },
  ],
});
```

### 3. Multiple Header Modifications

```typescript
actions: [
  {
    type: 'modify-request-header',
    order: 1,
    modifyRequestHeaderConfig: {
      httpHeaderName: 'Host',
      httpHeaderValue: 'bedrock-agent-runtime.{region}.amazonaws.com',
    },
  },
  {
    type: 'modify-request-header',
    order: 2,
    modifyRequestHeaderConfig: {
      httpHeaderName: 'X-Custom-Header',
      httpHeaderValue: 'my-value',
    },
  },
  {
    type: 'forward',
    order: 3,
    forwardConfig: {/* ... */},
  },
]
```

## Summary

✅ **ALB Listener Rules** can modify the Host header
✅ **Private ALB** keeps everything in VPC
✅ **NLB + VPC Link** provides API Gateway connectivity
✅ **Streaming enabled** via `ResponseTransferMode: STREAM`
✅ **Production-ready** with health checks, monitoring, and security

This implementation provides **maximum flexibility** for advanced routing and security features, with the trade-off of slightly higher cost and complexity compared to NLB-direct approach.

**Use this when you need ALB-specific features; otherwise, NLB-direct is simpler and cheaper.**

