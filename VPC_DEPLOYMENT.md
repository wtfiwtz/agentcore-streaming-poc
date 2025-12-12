# VPC Deployment Guide

## Quick Start - VPC Architecture

This guide covers deploying the AgentCore POC in a **fully private VPC** configuration with Express.js Lambda invoker.

## What You're Deploying

✅ **VPC with 6 subnets** across 2 Availability Zones  
✅ **5 VPC Interface Endpoints** for AWS services  
✅ **1 S3 Gateway Endpoint** for ECR layers  
✅ **Lambda function** with Express.js REST API  
✅ **AgentCore Runtime** in private subnet (no public IP)  
✅ **Code Interpreter & Browser** tools in VPC  
✅ **Memory** with 3 strategies  
✅ **All traffic stays within AWS network**

## Prerequisites

- AWS CLI configured
- Node.js 18+ installed
- Docker running (for agent runtime image)
- CDK CLI installed: `npm install -g aws-cdk`
- AWS account with permissions for VPC, Lambda, ECR, Bedrock

## Step-by-Step Deployment

### Step 1: Install Dependencies

```bash
cd /Users/nigelss/Code/agentcore-poc
npm install
```

### Step 2: Bootstrap CDK (First Time Only)

```bash
cdk bootstrap
```

### Step 3: Deploy VPC Infrastructure

This creates the VPC, endpoints, and all AgentCore resources:

```bash
cdk deploy
```

**Expected output:**
- VPC with 6 subnets
- 5 interface endpoints + 1 gateway endpoint
- ECR repository
- Memory resource
- Code Interpreter & Browser
- Gateway
- Lambda function (initially with placeholder runtime)

⏱️ **Deployment time**: ~15-20 minutes (VPC endpoints take time)

**Save these outputs:**
```bash
# Export outputs to file
aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query 'Stacks[0].Outputs' \
  > stack-outputs.json
```

### Step 4: Build and Push Agent Runtime Image

```bash
# Get repository URI
REPO_URI=$(aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query "Stacks[0].Outputs[?OutputKey=='AgentRepositoryUri'].OutputValue" \
  --output text)

# Login to ECR
aws ecr get-login-password --region us-east-1 | \
  docker login --username AWS --password-stdin $REPO_URI

# Build image
cd agent-runtime
docker build -t typescript-agent-runtime .

# Tag and push
docker tag typescript-agent-runtime:latest $REPO_URI:latest
docker push $REPO_URI:latest

cd ..
```

Or use the helper script:
```bash
./deploy-agent.sh
```

### Step 5: Update Stack with Runtime

After pushing the image, deploy again to start the runtime:

```bash
cdk deploy
```

This updates the runtime to use the pushed image and starts the container.

### Step 6: Verify Deployment

Check that everything is running:

```bash
# Check runtime status
RUNTIME_ID=$(aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query "Stacks[0].Outputs[?OutputKey=='RuntimeId'].OutputValue" \
  --output text)

aws bedrock-agentcore get-runtime --runtime-id $RUNTIME_ID

# Check Lambda function
LAMBDA_NAME=$(aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query "Stacks[0].Outputs[?OutputKey=='LambdaFunctionName'].OutputValue" \
  --output text)

aws lambda get-function --function-name $LAMBDA_NAME

# Check VPC endpoints are available
aws ec2 describe-vpc-endpoints \
  --filters Name=tag:aws:cloudformation:stack-name,Values=AgentcorePocStack \
  --query 'VpcEndpoints[*].[VpcEndpointId,ServiceName,State]' \
  --output table
```

### Step 7: Test the Agent

Use the test script:

```bash
./test-vpc-lambda.sh
```

Or test manually:

```bash
# Test health endpoint
aws lambda invoke \
  --function-name $LAMBDA_NAME \
  --payload '{"httpMethod":"GET","path":"/health"}' \
  response.json && cat response.json | jq '.'

# Test agent invocation
aws lambda invoke \
  --function-name $LAMBDA_NAME \
  --payload '{"httpMethod":"POST","path":"/invoke","body":"{\"message\":\"Hello, agent!\"}"}' \
  response.json && cat response.json | jq '.'
```

## Architecture Verification

### Confirm VPC-Only Communication

1. **Check Runtime has no public IP:**
```bash
# Runtime should be in private subnet with no public IP
aws bedrock-agentcore get-runtime --runtime-id $RUNTIME_ID \
  --query 'networkConfiguration'
```

2. **Check VPC Endpoints are being used:**
```bash
# View VPC Flow Logs (if enabled)
aws logs tail /aws/vpc/flow-logs --follow

# Or check endpoint network interfaces
aws ec2 describe-network-interfaces \
  --filters Name=vpc-id,Values=$(aws cloudformation describe-stacks \
    --stack-name AgentcorePocStack \
    --query "Stacks[0].Outputs[?OutputKey=='VpcId'].OutputValue" \
    --output text) \
  --query 'NetworkInterfaces[?InterfaceType==`vpc_endpoint`]'
```

3. **Verify Lambda is in VPC:**
```bash
aws lambda get-function-configuration \
  --function-name $LAMBDA_NAME \
  --query 'VpcConfig'
```

## Using the Lambda API

The Lambda function exposes an Express.js REST API:

### 1. Health Check
```bash
aws lambda invoke \
  --function-name agentcore-invoker \
  --payload '{"httpMethod":"GET","path":"/health"}' \
  response.json
```

### 2. Invoke Agent
```bash
aws lambda invoke \
  --function-name agentcore-invoker \
  --payload '{
    "httpMethod":"POST",
    "path":"/invoke",
    "body":"{\"message\":\"What is AWS Lambda?\",\"sessionId\":\"my-session\",\"userId\":\"user-123\"}"
  }' \
  response.json
```

### 3. Streaming Response
```bash
aws lambda invoke \
  --function-name agentcore-invoker \
  --payload '{
    "httpMethod":"POST",
    "path":"/invoke/stream",
    "body":"{\"message\":\"Tell me a story\",\"sessionId\":\"my-session\"}"
  }' \
  response.json
```

### 4. Runtime Info
```bash
aws lambda invoke \
  --function-name agentcore-invoker \
  --payload '{"httpMethod":"GET","path":"/runtime/info"}' \
  response.json
```

## Adding API Gateway (Optional)

To expose the Lambda via HTTP API:

```typescript
// Add to stack
const api = new apigateway.LambdaRestApi(this, 'AgentApi', {
  handler: agentInvokerLambda,
  proxy: true,
  description: 'API Gateway for AgentCore Lambda',
});
```

Then access via HTTP:
```bash
curl -X POST https://your-api-id.execute-api.us-east-1.amazonaws.com/prod/invoke \
  -H "Content-Type: application/json" \
  -d '{"message":"Hello!"}'
```

## Monitoring

### CloudWatch Logs

**Lambda Logs:**
```bash
aws logs tail /aws/lambda/agentcore-invoker --follow
```

**Runtime Logs:**
```bash
aws logs tail /aws/bedrock-agentcore/runtime/typescript_agent_runtime --follow
```

### CloudWatch Metrics

View in AWS Console:
1. Go to CloudWatch → Metrics
2. Select "Bedrock-AgentCore" namespace
3. View runtime invocation metrics

Or via CLI:
```bash
aws cloudwatch get-metric-statistics \
  --namespace "Bedrock-AgentCore" \
  --metric-name "InvocationCount" \
  --dimensions Name=RuntimeId,Value=$RUNTIME_ID \
  --start-time $(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%S) \
  --end-time $(date -u +%Y-%m-%dT%H:%M:%S) \
  --period 300 \
  --statistics Sum
```

### VPC Flow Logs (Optional)

Enable for network traffic monitoring:

```typescript
// Add to stack
const flowLog = new ec2.FlowLog(this, 'VpcFlowLog', {
  resourceType: ec2.FlowLogResourceType.fromVpc(vpc),
  destination: ec2.FlowLogDestination.toCloudWatchLogs(logGroup),
});
```

## Cost Breakdown

### VPC Costs (Monthly)
- **Interface Endpoints** (5 @ $0.01/hr): ~$36
- **NAT Gateway** (1 @ $0.045/hr): ~$32
- **S3 Gateway Endpoint**: Free
- **Data transfer through endpoints**: $0.01/GB
- **Total VPC**: ~$68/month + data transfer

### Compute Costs
- **Lambda**: $0.20 per 1M requests + $0.0000166667/GB-second
- **AgentCore Runtime**: Pay per invocation
- **ECR Storage**: $0.10/GB/month

### AI/ML Costs
- **Claude 3.5 Sonnet**: $3/M input tokens, $15/M output tokens
- **Claude 3.5 Haiku**: $0.80/M input tokens, $4/M output tokens
- **Memory**: Storage + retrieval costs
- **Code Interpreter**: ~$0.10/1000 executions
- **Browser**: ~$0.20/session

### Development Estimate
**~$100-150/month** with moderate testing

### Cost Optimization
1. **Remove NAT Gateway**: If no internet needed (~$32/month savings)
2. **Use Haiku model**: Cheaper alternative to Sonnet
3. **Share VPC**: Across multiple projects
4. **Reserved capacity**: For predictable production workloads

## Troubleshooting

### Lambda timeout connecting to runtime

**Issue**: Lambda times out after 30 seconds

**Solutions**:
1. Check VPC endpoint status:
   ```bash
   aws ec2 describe-vpc-endpoints --filters Name=vpc-id,Values=YOUR_VPC_ID
   ```

2. Verify security groups allow HTTPS (443)

3. Check Lambda is in correct subnet with NAT/endpoints

### Runtime fails to start

**Issue**: Runtime status shows "FAILED"

**Solutions**:
1. Check ECR image exists:
   ```bash
   aws ecr describe-images --repository-name typescript-agent-runtime
   ```

2. Verify VPC endpoints for ECR are available

3. Check CloudWatch Logs for runtime errors

### Cannot invoke Bedrock models

**Issue**: Runtime can invoke but model calls fail

**Solutions**:
1. Verify Bedrock Runtime VPC endpoint exists

2. Check IAM permissions on runtime role

3. Ensure private DNS is enabled on endpoint

### High costs

**Issue**: VPC costs higher than expected

**Solutions**:
1. Remove unused interface endpoints

2. Consider removing NAT Gateway if possible

3. Monitor data transfer through endpoints

4. Use CloudWatch Cost Explorer to identify charges

## Production Checklist

Before going to production:

- [ ] Enable VPC Flow Logs
- [ ] Add second NAT Gateway (multi-AZ)
- [ ] Configure Lambda reserved concurrency
- [ ] Set up CloudWatch alarms
- [ ] Enable X-Ray tracing
- [ ] Add API Gateway with WAF
- [ ] Configure Cognito for authentication
- [ ] Set up backup and disaster recovery
- [ ] Document runbooks
- [ ] Load test the system
- [ ] Security review
- [ ] Enable AWS Config rules
- [ ] Set up cost alerts

## Next Steps

1. **Customize Agent**: Edit `agent-runtime/index.ts`
2. **Add Gateway Targets**: Integrate external APIs
3. **Implement RAG**: Connect knowledge bases
4. **Add Authentication**: Cognito, OAuth
5. **CI/CD Pipeline**: Automate deployments
6. **Load Testing**: Verify scale

## Additional Resources

- [VPC Architecture Documentation](VPC_ARCHITECTURE.md)
- [Full README](README.md)
- [Architecture Guide](ARCHITECTURE.md)
- [AWS VPC Endpoints](https://docs.aws.amazon.com/vpc/latest/privatelink/vpc-endpoints.html)
- [Lambda in VPC](https://docs.aws.amazon.com/lambda/latest/dg/configuration-vpc.html)

---

**Version**: 2.0 (VPC-based)  
**Last Updated**: December 2025

