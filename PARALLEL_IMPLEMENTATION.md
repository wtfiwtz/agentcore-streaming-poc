# Parallel Implementation: Lambda vs HTTP_PROXY with ALB/ECS

## Overview

This project now includes **two parallel implementations** of API Gateway with response streaming:

1. **Lambda Integration** (AWS_PROXY) - Original implementation
2. **HTTP_PROXY Integration** (ALB + ECS Fargate) - New alternative

Both use the same `ResponseTransferMode: STREAM` configuration for real-time streaming responses.

## Architecture Comparison

### Implementation 1: Lambda Integration (AWS_PROXY)

```
Client
  ↓
API Gateway REST API (ResponseTransferMode: STREAM)
  ↓
Lambda Function (VPC, RESPONSE_STREAM mode)
  ↓
BedrockAgentCoreClient
  ↓
AgentCore Runtime (VPC)
```

**Stack Resources:**
- `AgentCoreRestApi` - REST API Gateway
- `AgentInvokerLambda` - Lambda function with streaming
- Lambda Function URL (for direct access)

**API Endpoint:** `https://{api-id}.execute-api.{region}.amazonaws.com/prod/`

### Implementation 2: HTTP_PROXY Integration (ALB + ECS)

```
Client
  ↓
API Gateway REST API (ResponseTransferMode: STREAM)
  ↓
Application Load Balancer (internet-facing)
  ↓
ECS Fargate Service (VPC, private subnets)
  ↓
Express.js Application
  ↓
BedrockAgentCoreClient
  ↓
AgentCore Runtime (VPC)
```

**Stack Resources:**
- `AgentCoreHttpProxyApi` - REST API Gateway
- `AgentCoreAlb` - Application Load Balancer
- `AgentCoreCluster` - ECS Cluster
- `FargateService` - Fargate service
- `FargateAppRepository` - ECR repository

**API Endpoint:** `https://{api-id}.execute-api.{region}.amazonaws.com/prod/`

## Key Differences

| Feature | Lambda (AWS_PROXY) | ALB + ECS (HTTP_PROXY) |
|---------|-------------------|------------------------|
| **Cold Start** | 100-1000ms | None (always running) |
| **Latency** | ~100-500ms (cold) / ~20-50ms (warm) | ~20-50ms (consistent) |
| **Scaling** | Automatic (0 to 1000s) | Manual (ECS auto-scaling) |
| **Cost Model** | Pay per invocation | Fixed (ALB + ECS always on) |
| **Idle Cost** | $0 | ~$50/month (ALB + 1 task) |
| **Setup Complexity** | Low (just Lambda) | Higher (ALB, ECS, ECR, Docker) |
| **Best For** | Bursty traffic, POC/dev | Sustained traffic, production |
| **Max Concurrency** | 1000 (default, can increase) | Depends on task count |
| **Connection Type** | AWS_PROXY | HTTP_PROXY over internet |
| **Backend Code** | Lambda handler | Standard HTTP server |

## Deployment

### Step 1: Deploy Infrastructure

```bash
# Deploy both implementations at once
cdk deploy

# This creates:
# - Lambda-based API Gateway
# - HTTP_PROXY-based API Gateway
# - ECR repository for Fargate app
# - ECS cluster and Fargate service
# - Application Load Balancer
# - All VPC resources
```

### Step 2: Deploy Lambda Code (if needed)

The Lambda code is automatically bundled and deployed with CDK.

### Step 3: Build and Deploy Fargate Application

```bash
# Build and push Docker image to ECR
./deploy-fargate.sh

# This will:
# 1. Login to ECR
# 2. Build Docker image
# 3. Push to ECR
# 4. Trigger ECS deployment
# 5. Wait for tasks to be healthy
```

## Testing Both Implementations

### Get API URLs

```bash
# Lambda integration API
LAMBDA_API=$(aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query 'Stacks[0].Outputs[?OutputKey==`ApiGatewayUrl`].OutputValue' \
  --output text)

# HTTP_PROXY integration API
HTTP_PROXY_API=$(aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query 'Stacks[0].Outputs[?OutputKey==`HttpProxyApiUrl`].OutputValue' \
  --output text)

echo "Lambda API: $LAMBDA_API"
echo "HTTP_PROXY API: $HTTP_PROXY_API"
```

### Test Lambda Integration

```bash
# Health check
curl ${LAMBDA_API}health

# Basic invocation
curl -X POST ${LAMBDA_API}invoke \
  -H "Content-Type: application/json" \
  -d '{"message":"Hello from Lambda!"}'

# Streaming invocation
curl --no-buffer -X POST ${LAMBDA_API}invoke/stream \
  -H "Content-Type: application/json" \
  -d '{"message":"Tell me a story"}'
```

### Test HTTP_PROXY Integration

```bash
# Health check
curl ${HTTP_PROXY_API}health

# Basic invocation
curl -X POST ${HTTP_PROXY_API}invoke \
  -H "Content-Type: application/json" \
  -d '{"message":"Hello from ECS!"}'

# Streaming invocation
curl --no-buffer -X POST ${HTTP_PROXY_API}invoke/stream \
  -H "Content-Type: application/json" \
  -d '{"message":"Tell me a story"}'
```

## Performance Testing

### Lambda Cold Start Test

```bash
# First invocation (cold start)
time curl -X POST ${LAMBDA_API}invoke \
  -H "Content-Type: application/json" \
  -d '{"message":"Test 1"}'

# Second invocation (warm)
time curl -X POST ${LAMBDA_API}invoke \
  -H "Content-Type: application/json" \
  -d '{"message":"Test 2"}'
```

### HTTP_PROXY Consistency Test

```bash
# Run 10 requests and measure consistency
for i in {1..10}; do
  echo "Request $i:"
  time curl -s -X POST ${HTTP_PROXY_API}invoke \
    -H "Content-Type: application/json" \
    -d '{"message":"Test '$i'"}' > /dev/null
done
```

### Streaming Performance Comparison

```bash
# Compare time-to-first-byte for both

# Lambda streaming
time curl --no-buffer -X POST ${LAMBDA_API}invoke/stream \
  -H "Content-Type: application/json" \
  -d '{"message":"Tell me a long story"}' \
  | head -n 1

# HTTP_PROXY streaming  
time curl --no-buffer -X POST ${HTTP_PROXY_API}invoke/stream \
  -H "Content-Type: application/json" \
  -d '{"message":"Tell me a long story"}' \
  | head -n 1
```

## Cost Analysis (Example)

**Assumptions:**
- 1 million requests/month
- 30-second average response time
- 5MB average response size

### Lambda Integration Cost

```
API Gateway:
  1M requests × $3.50/million = $3.50

Lambda Invocations:
  1M requests × $0.20/million = $0.20

Lambda Compute:
  1M × 30s × 512MB = 15M GB-seconds
  15M × $0.0000166667 = $250.00

Data Transfer:
  5GB × $0.09/GB = $0.45

Total: ~$254.15/month
```

### HTTP_PROXY Integration Cost

```
API Gateway:
  1M requests × $3.50/million = $3.50

Application Load Balancer:
  Fixed cost = $16.20/month
  LCU hours (assume 50 avg) = $9.00/month

ECS Fargate:
  1 task × 0.5 vCPU × $0.04048/hour × 730 hours = $14.78
  1 task × 1GB RAM × $0.004445/hour × 730 hours = $3.24

Data Transfer:
  5GB × $0.09/GB = $0.45

Total: ~$47.17/month
```

**Winner:** HTTP_PROXY is ~5x cheaper for sustained traffic!

## When to Use Each

### Use Lambda Integration When:

✅ **Development/POC** - Faster iteration, simpler deployment
✅ **Bursty Traffic** - Only pay when invoked
✅ **Low Traffic** - <10k requests/day
✅ **Rapid Scaling** - Need to scale from 0 to thousands instantly
✅ **Simplicity** - Want minimal infrastructure management
✅ **Learning** - Getting started with serverless

### Use HTTP_PROXY Integration When:

✅ **Production** - Need consistent low latency
✅ **High Traffic** - >100k requests/day
✅ **Sustained Load** - Predictable traffic patterns
✅ **No Cold Starts** - Every millisecond matters
✅ **Cost Optimization** - High request volume
✅ **Existing Services** - Already running ECS/EKS

## Monitoring

### Lambda Integration

```bash
# View Lambda logs
aws logs tail /aws/lambda/agentcore-invoker --follow

# Lambda metrics
aws cloudwatch get-metric-statistics \
  --namespace AWS/Lambda \
  --metric-name Duration \
  --dimensions Name=FunctionName,Value=agentcore-invoker \
  --start-time $(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%S) \
  --end-time $(date -u +%Y-%m-%dT%H:%M:%S) \
  --period 300 \
  --statistics Average,Maximum
```

### HTTP_PROXY Integration

```bash
# View ECS logs
aws logs tail /ecs/agentcore-fargate --follow

# ALB metrics
aws cloudwatch get-metric-statistics \
  --namespace AWS/ApplicationELB \
  --metric-name TargetResponseTime \
  --dimensions Name=LoadBalancer,Value=app/agentcore-alb/* \
  --start-time $(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%S) \
  --end-time $(date -u +%Y-%m-%dT%H:%M:%S) \
  --period 300 \
  --statistics Average,Maximum

# ECS service status
aws ecs describe-services \
  --cluster agentcore-cluster \
  --services agentcore-fargate-service
```

## Troubleshooting

### Lambda Integration Issues

**Issue:** Cold start latency too high
```bash
# Solution 1: Increase memory (faster CPU)
# Update in lib/agentcore-poc-stack.ts:
memorySize: 1024,  # Was 512

# Solution 2: Enable Provisioned Concurrency
# Add to Lambda configuration
```

**Issue:** Lambda timeout
```bash
# Solution: Increase timeout
timeout: cdk.Duration.seconds(60),  # Was 30
```

### HTTP_PROXY Integration Issues

**Issue:** ECS tasks not starting
```bash
# Check task status
aws ecs list-tasks --cluster agentcore-cluster --service-name agentcore-fargate-service

# Check task logs
aws ecs describe-tasks --cluster agentcore-cluster --tasks <task-id>

# View logs
aws logs tail /ecs/agentcore-fargate --follow
```

**Issue:** ALB health check failing
```bash
# Check target health
aws elbv2 describe-target-health \
  --target-group-arn <target-group-arn>

# Test health endpoint directly
ALB_DNS=$(aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query 'Stacks[0].Outputs[?OutputKey==`AlbDnsName`].OutputValue' \
  --output text)

curl http://$ALB_DNS/health
```

**Issue:** Image not found in ECR
```bash
# Rebuild and push
./deploy-fargate.sh

# Verify image exists
aws ecr describe-images \
  --repository-name agentcore-fargate-app
```

## Migration Path

### From Lambda to HTTP_PROXY

1. **Deploy HTTP_PROXY infrastructure** (already done)
2. **Build and deploy Fargate app**
   ```bash
   ./deploy-fargate.sh
   ```
3. **Test HTTP_PROXY API** thoroughly
4. **Update client to use new endpoint** or use DNS/Route53 for gradual cutover
5. **Monitor metrics** to compare performance
6. **Decommission Lambda** if satisfied

### From HTTP_PROXY to Lambda

1. Lambda already deployed
2. Update clients to use Lambda API
3. Scale down ECS service to 0
4. Remove ALB/ECS resources from stack if not needed

## Advanced: Hybrid Approach

You can use **both** simultaneously:

```javascript
// Client-side load balancing or A/B testing
const apis = [
  process.env.LAMBDA_API,
  process.env.HTTP_PROXY_API
];

// Round-robin
const selectedApi = apis[requestCount++ % apis.length];

// Or intelligent routing
const useHttpProxy = requestsPerSecond > 100;
const apiEndpoint = useHttpProxy ? HTTP_PROXY_API : LAMBDA_API;
```

## Conclusion

Both implementations use the same `ResponseTransferMode: STREAM` configuration and provide identical functionality. The choice depends on your specific requirements:

- **Lambda**: Best for getting started, development, and bursty workloads
- **HTTP_PROXY**: Best for production with sustained traffic and strict latency requirements

You can test both side-by-side and choose based on real-world performance and cost metrics!

## Quick Reference

```bash
# Deploy everything
cdk deploy

# Deploy Fargate app
./deploy-fargate.sh

# Test Lambda API
curl --no-buffer -X POST ${LAMBDA_API}invoke/stream \
  -H "Content-Type: application/json" \
  -d '{"message":"Test"}'

# Test HTTP_PROXY API
curl --no-buffer -X POST ${HTTP_PROXY_API}invoke/stream \
  -H "Content-Type: application/json" \
  -d '{"message":"Test"}'

# View Lambda logs
aws logs tail /aws/lambda/agentcore-invoker --follow

# View ECS logs
aws logs tail /ecs/agentcore-fargate --follow
```

