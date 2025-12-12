# Direct ALB Integration with VPC Link v2 (November 2025)

## Overview

As of **November 21, 2025**, AWS announced that [API Gateway REST APIs can directly integrate with private Application Load Balancers using VPC Link v2](https://aws.amazon.com/blogs/compute/build-scalable-rest-apis-using-amazon-api-gateway-private-integration-with-application-load-balancer/), **eliminating the need for an intermediate Network Load Balancer**.

This is a game-changing simplification that removes an entire layer of infrastructure!

## Simplified Architecture

### Before (Pre-November 2025)

```
API Gateway
  ↓
VPC Link (requires NLB)
  ↓
Network Load Balancer ❌ (Required intermediary)
  ↓
Application Load Balancer
  ↓
Backend
```

### After (November 2025+)

```
API Gateway
  ↓
VPC Link v2 ✅ (Direct ALB support)
  ↓
Application Load Balancer
  ├─ Listener Rule: Host header rewrite
  └─ Forward to VPC Endpoint IPs
  ↓
Bedrock AgentCore VPC Endpoint
```

## Key Benefits

According to the [AWS announcement](https://aws.amazon.com/blogs/compute/build-scalable-rest-apis-using-amazon-api-gateway-private-integration-with-application-load-balancer/):

### 1. **Architectural Simplification**
- ✅ No intermediate NLB required
- ✅ Fewer infrastructure components
- ✅ Reduced operational overhead
- ✅ Fewer potential failure points

### 2. **Improved Performance**
- ✅ One less network hop
- ✅ Reduced latency
- ✅ Direct traffic flow from API Gateway to ALB

### 3. **Cost Optimization**
- ✅ Eliminate NLB hourly charges (~$16/month)
- ✅ Eliminate Network Load Balancer Capacity Units (NLCU)
- ✅ **Savings: ~$16-20/month per environment**

### 4. **Enhanced Scalability**
- ✅ One-to-many relationship: Single VPC Link v2 → Multiple ALBs/NLBs
- ✅ Easier to scale architecture
- ✅ No need for additional VPC Links

## Implementation

### CDK Stack Configuration

```typescript
// Create private ALB
const alb = new elbv2.ApplicationLoadBalancer(this, 'AgentCoreAlb', {
  vpc,
  internetFacing: false,  // Private
  vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
});

// Create VPC Link v2 with DIRECT ALB support
const cfnVpcLink = new apigateway.CfnVpcLink(this, 'VpcLinkV2', {
  name: 'agentcore-vpc-link-v2',
  description: 'Direct ALB integration (November 2025 feature)',
  targetArns: [alb.loadBalancerArn],  // <-- ALB ARN directly!
});

// Create API Gateway integration
const integration = new apigateway.Integration({
  type: apigateway.IntegrationType.HTTP_PROXY,
  integrationHttpMethod: 'ANY',
  uri: `http://${alb.loadBalancerDnsName}/{proxy}`,
  options: {
    connectionType: apigateway.ConnectionType.VPC_LINK,
    vpcLink: apigateway.VpcLink.fromVpcLinkId(this, 'VpcLink', cfnVpcLink.ref),
  },
});

// Enable streaming
cfnMethod.addPropertyOverride('Integration.ResponseTransferMode', 'STREAM');
cfnMethod.addPropertyOverride('Integration.IntegrationTarget', alb.loadBalancerArn);
```

### CloudFormation Equivalent

```yaml
VpcLinkV2:
  Type: AWS::ApiGateway::VpcLink
  Properties:
    Name: agentcore-vpc-link-v2
    Description: Direct ALB integration
    TargetArns:
      - !Ref ApplicationLoadBalancer  # <-- ALB directly!

RestApiMethod:
  Type: AWS::ApiGateway::Method
  Properties:
    Integration:
      Type: HTTP_PROXY
      IntegrationHttpMethod: ANY
      Uri: !Sub 'http://${ApplicationLoadBalancer.DNSName}/{proxy}'
      ConnectionType: VPC_LINK
      ConnectionId: !Ref VpcLinkV2
      IntegrationTarget: !Ref ApplicationLoadBalancer  # <-- ALB ARN
      ResponseTransferMode: STREAM  # <-- Streaming enabled!
```

### AWS CLI Example

```bash
# Create VPC Link v2 pointing directly to ALB
aws apigateway create-vpc-link \
  --name "agentcore-vpc-link-v2" \
  --target-arns "arn:aws:elasticloadbalancing:region:account:loadbalancer/app/my-alb/*" \
  --region us-east-1

# Create API Gateway integration with VPC Link v2
aws apigateway put-integration \
  --rest-api-id "abc123" \
  --resource-id "xyz789" \
  --http-method ANY \
  --type HTTP_PROXY \
  --integration-http-method ANY \
  --uri "http://my-alb.elb.amazonaws.com/path" \
  --connection-type VPC_LINK \
  --connection-id "vpc-link-id" \
  --integration-target "arn:aws:elasticloadbalancing:region:account:loadbalancer/app/my-alb/*"
```

## Complete Architecture for AgentCore

```
Client
  ↓
API Gateway REST API (ResponseTransferMode: STREAM)
  ↓
VPC Link v2 (Direct ALB - No NLB!)
  ↓
Private ALB
  ├─ Listener Rule (priority: 1)
  │  ├─ Condition: path-pattern /*
  │  ├─ Action 1: modify-request-header
  │  │  └─ Host → bedrock-agent-runtime.{region}.amazonaws.com
  │  └─ Action 2: forward to target group
  ↓
IP Target Group (VPC Endpoint IPs)
  ↓
Bedrock AgentCore VPC Endpoint
  ↓
AgentCore Runtime
```

## Cost Comparison

### Old Architecture (Pre-November 2025)

```
Monthly costs:
- API Gateway: $3.50/1M requests
- VPC Link: $0.01/GB
- NLB: $16.20/month  ❌ (No longer needed!)
- ALB: $16.20/month
- Data transfer: ~$0.45/GB

Total: ~$36/month for 1M requests
```

### New Architecture (November 2025+)

```
Monthly costs:
- API Gateway: $3.50/1M requests
- VPC Link v2: $0.01/GB
- ALB: $16.20/month
- Data transfer: ~$0.45/GB

Total: ~$20/month for 1M requests
Savings: ~$16/month (44%)! ✅
```

## Feature Comparison

| Feature | Old (NLB + ALB) | New (ALB Direct) |
|---------|-----------------|------------------|
| **Components** | API GW → VPC Link → NLB → ALB | API GW → VPC Link v2 → ALB |
| **Network Hops** | 3 | 2 |
| **Monthly Cost** | ~$36 | ~$20 |
| **Latency** | Higher | Lower |
| **Complexity** | High | Medium |
| **Management** | More components | Fewer components |
| **Streaming** | ✅ Supported | ✅ Supported |

## Use Cases

From the [AWS announcement](https://aws.amazon.com/blogs/compute/build-scalable-rest-apis-using-amazon-api-gateway-private-integration-with-application-load-balancer/):

### 1. **Microservices on ECS/EKS**
Expose microservices running on Amazon ECS or EKS without public ALB exposure.

### 2. **Hybrid Cloud Architectures**
Secure connectivity between cloud APIs and on-premises resources via Direct Connect or VPN.

### 3. **Enterprise Modernization**
Gradual migration from monolithic to microservices while maintaining operational continuity.

## Advanced Features

### One-to-Many Relationship

A single VPC Link v2 can connect to **multiple ALBs**:

```typescript
// Orders service (ALB-1)
const ordersIntegration = new apigateway.Integration({
  type: apigateway.IntegrationType.HTTP_PROXY,
  uri: `http://${ordersAlb.loadBalancerDnsName}/orders`,
  options: {
    connectionType: apigateway.ConnectionType.VPC_LINK,
    vpcLink: vpcLinkV2,  // <-- Same VPC Link!
  },
});

// Payments service (ALB-2)
const paymentsIntegration = new apigateway.Integration({
  type: apigateway.IntegrationType.HTTP_PROXY,
  uri: `http://${paymentsAlb.loadBalancerDnsName}/payments`,
  options: {
    connectionType: apigateway.ConnectionType.VPC_LINK,
    vpcLink: vpcLinkV2,  // <-- Same VPC Link!
  },
});
```

This simplifies infrastructure management for multi-service architectures.

### ALB Listener Rules for Advanced Routing

```typescript
// Rule 1: Modify Host header
const headerModifyRule = new elbv2.CfnListenerRule(this, 'HeaderRule', {
  listenerArn: listener.listenerArn,
  priority: 1,
  conditions: [{ field: 'path-pattern', values: ['/*'] }],
  actions: [
    {
      type: 'modify-request-header',
      order: 1,
      modifyRequestHeaderConfig: {
        httpHeaderName: 'Host',
        httpHeaderValue: 'backend-service.example.com',
      },
    },
    {
      type: 'forward',
      order: 2,
      forwardConfig: { targetGroups: [{ targetGroupArn: tg.targetGroupArn }] },
    },
  ],
});
```

## Migration from NLB-based Architecture

### Step 1: Update VPC Link

```bash
# Create new VPC Link v2 with ALB target
aws apigateway create-vpc-link \
  --name "new-vpc-link-v2" \
  --target-arns "arn:aws:elasticloadbalancing:region:account:loadbalancer/app/my-alb/*"
```

### Step 2: Update API Gateway Integration

```bash
# Update integration to use new VPC Link v2
aws apigateway update-integration \
  --rest-api-id "abc123" \
  --resource-id "xyz789" \
  --http-method ANY \
  --patch-operations \
    op=replace,path=/connectionId,value=new-vpc-link-v2-id \
    op=replace,path=/uri,value=http://my-alb.elb.amazonaws.com/{proxy} \
    op=add,path=/integrationTarget,value=arn:aws:elasticloadbalancing:region:account:loadbalancer/app/my-alb/*
```

### Step 3: Test

```bash
# Test the new integration
curl https://api-id.execute-api.region.amazonaws.com/prod/path
```

### Step 4: Remove NLB

```bash
# Once validated, delete the NLB
aws elbv2 delete-load-balancer --load-balancer-arn nlb-arn

# Delete old VPC Link
aws apigateway delete-vpc-link --vpc-link-id old-vpc-link-id
```

## Monitoring

### VPC Link v2 Metrics

```bash
# VPC Link status
aws apigateway get-vpc-link --vpc-link-id vpc-link-id

# CloudWatch metrics
aws cloudwatch get-metric-statistics \
  --namespace AWS/ApiGateway \
  --metric-name IntegrationLatency \
  --dimensions Name=ApiName,Value=my-api \
  --start-time 2025-11-21T00:00:00Z \
  --end-time 2025-11-21T23:59:59Z \
  --period 3600 \
  --statistics Average,Maximum
```

### ALB Metrics

```bash
# Target response time
aws cloudwatch get-metric-statistics \
  --namespace AWS/ApplicationELB \
  --metric-name TargetResponseTime \
  --dimensions Name=LoadBalancer,Value=app/my-alb/* \
  --start-time $(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%S) \
  --end-time $(date -u +%Y-%m-%dT%H:%M:%S) \
  --period 300 \
  --statistics Average,Maximum
```

## Troubleshooting

### Issue: VPC Link creation fails

**Symptom:** VPC Link status shows "FAILED"

**Solution:**
- Verify ALB is in a private subnet
- Check security groups allow traffic
- Ensure ALB is in the same VPC as VPC Link

### Issue: Integration returns 500/503 errors

**Check ALB target health:**
```bash
aws elbv2 describe-target-health \
  --target-group-arn tg-arn
```

**Verify security groups:**
- VPC Link security group → ALB port 80/443
- ALB security group → Target port

### Issue: Host header not being rewritten

**Verify listener rule:**
```bash
aws elbv2 describe-rules \
  --listener-arn listener-arn \
  --query 'Rules[?Priority==`1`]'
```

Look for `modify-request-header` action with Host header configuration.

## Availability

This feature is available in **all AWS Regions** where VPC Link v2 and ALBs are present.

Check availability:
```bash
aws apigateway get-rest-apis --region us-east-1
```

## Summary

### What Changed (November 2025)

✅ **VPC Link v2** now supports ALBs directly
✅ **No NLB required** as intermediary
✅ **Simpler architecture** with fewer components
✅ **Lower cost** (~$16/month savings)
✅ **Better performance** (one less hop)
✅ **One-to-many** VPC Link → multiple ALBs

### Implementation Highlights

✅ **Private ALB** with VPC endpoint IP targets
✅ **Listener rules** for Host header rewriting
✅ **VPC Link v2** with `targetArns: [alb.arn]`
✅ **Streaming enabled** via `ResponseTransferMode: STREAM`
✅ **Production-ready** with health checks and monitoring

This is a **significant improvement** in API Gateway private integration capabilities, making it easier and more cost-effective to build scalable REST APIs on AWS!

## Resources

- [AWS Blog: Build scalable REST APIs using Amazon API Gateway private integration with Application Load Balancer](https://aws.amazon.com/blogs/compute/build-scalable-rest-apis-using-amazon-api-gateway-private-integration-with-application-load-balancer/)
- [API Gateway Developer Guide: VPC Link v2](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-vpc-links.html)
- [API Gateway Pricing](https://aws.amazon.com/api-gateway/pricing/)

