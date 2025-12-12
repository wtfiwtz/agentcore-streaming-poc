# VPC Architecture Guide

## Overview

This deployment uses a **fully private VPC architecture** where all AgentCore components communicate through VPC endpoints, ensuring no traffic leaves the AWS network. The Lambda function uses Express.js to provide a REST API for invoking the agent.

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│                          AWS VPC                                 │
│                     (Private Network)                            │
│                                                                  │
│  ┌────────────────────────────────────────────────────────┐    │
│  │              Public Subnets (2 AZs)                    │    │
│  │  - NAT Gateway                                         │    │
│  │  - Internet Gateway access                             │    │
│  └────────────────────────────────────────────────────────┘    │
│                                                                  │
│  ┌────────────────────────────────────────────────────────┐    │
│  │         Private Subnets with Egress (2 AZs)            │    │
│  │                                                         │    │
│  │  ┌──────────────────────────────────────────────┐     │    │
│  │  │    Lambda Function (Express.js)              │     │    │
│  │  │    ├─ POST /invoke                           │     │    │
│  │  │    ├─ POST /invoke/stream                    │     │    │
│  │  │    ├─ GET  /health                           │     │    │
│  │  │    └─ GET  /runtime/info                     │     │    │
│  │  └──────────────────────────────────────────────┘     │    │
│  │                    │                                    │    │
│  │                    │ (via VPC Endpoint)                │    │
│  │                    ▼                                    │    │
│  │  ┌──────────────────────────────────────────────┐     │    │
│  │  │    AgentCore Runtime (Docker Container)      │     │    │
│  │  │    - TypeScript/Express.js Agent             │     │    │
│  │  │    - No public IP                            │     │    │
│  │  │    - VPC-only communication                  │     │    │
│  │  └──────────────────────────────────────────────┘     │    │
│  │                    │                                    │    │
│  │  ┌─────────────────┴─────────────────────────────┐    │    │
│  │  │                                                │    │    │
│  │  │  ┌──────────────┐  ┌──────────────────────┐  │    │    │
│  │  │  │ Code         │  │ Browser Tool         │  │    │    │
│  │  │  │ Interpreter  │  │ (VPC-based)          │  │    │    │
│  │  │  └──────────────┘  └──────────────────────┘  │    │    │
│  │  └────────────────────────────────────────────────    │    │
│  └────────────────────────────────────────────────────────┘    │
│                                                                  │
│  ┌────────────────────────────────────────────────────────┐    │
│  │            VPC Endpoints (Interface)                    │    │
│  │  ┌────────────────────────────────────────────────┐   │    │
│  │  │ • bedrock-agentcore-runtime.{region}.vpce      │   │    │
│  │  │ • bedrock-runtime.{region}.vpce                │   │    │
│  │  │ • ecr.api.{region}.vpce                        │   │    │
│  │  │ • ecr.dkr.{region}.vpce                        │   │    │
│  │  │ • logs.{region}.vpce                           │   │    │
│  │  └────────────────────────────────────────────────┘   │    │
│  │  ┌────────────────────────────────────────────────┐   │    │
│  │  │ S3 Gateway Endpoint (for ECR layers)           │   │    │
│  │  └────────────────────────────────────────────────┘   │    │
│  └────────────────────────────────────────────────────────┘    │
│                                                                  │
│  ┌────────────────────────────────────────────────────────┐    │
│  │         AgentCore Memory (Regional Service)             │    │
│  │  - Accessed via VPC endpoint                           │    │
│  │  - 90-day retention                                     │    │
│  │  - 3 strategies (Summarization, Semantic, Preferences) │    │
│  └────────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────┘

External Services (AWS Regional):
├─ ECR (Container Registry) → via VPC endpoint
├─ Bedrock Models → via VPC endpoint
└─ CloudWatch Logs → via VPC endpoint
```

## Network Flow

### 1. Lambda Invocation Flow
```
External Request
    ↓
API Gateway / Direct Lambda Invoke
    ↓
Lambda (in Private Subnet)
    ↓
Bedrock AgentCore API (via VPC Endpoint - no internet)
    ↓
AgentCore Runtime (in Private Subnet)
    ↓
Bedrock Foundation Models (via VPC Endpoint)
    ↓
Response back through same path
```

### 2. Container Image Pull Flow
```
AgentCore Runtime starts
    ↓
ECR API request (via ecr.api VPC Endpoint)
    ↓
Get image manifest
    ↓
Pull layers via ecr.dkr VPC Endpoint
    ↓
Download from S3 (via S3 Gateway Endpoint)
    ↓
Container starts
```

## VPC Configuration

### Subnets

**Public Subnets** (2 AZs)
- Purpose: NAT Gateway, future load balancers
- Internet Gateway: Yes
- CIDR: /24 per AZ
- Resources: NAT Gateway only

**Private Subnets with Egress** (2 AZs)
- Purpose: Lambda, AgentCore Runtime, Tools
- Internet access: Via NAT Gateway
- CIDR: /24 per AZ
- Resources:
  - Lambda functions
  - AgentCore Runtime
  - Code Interpreter
  - Browser Tool

**Isolated Subnets** (2 AZs)
- Purpose: Reserved for future highly-isolated resources
- No internet access
- CIDR: /24 per AZ
- Resources: None (available for databases, etc.)

### VPC Endpoints

**Interface Endpoints** (PrivateLink)
1. **bedrock-agentcore-runtime**
   - Service: `com.amazonaws.{region}.bedrock-agentcore-runtime`
   - Purpose: Invoke AgentCore runtimes
   - Private DNS: Enabled

2. **bedrock-runtime**
   - Service: `com.amazonaws.{region}.bedrock-runtime`
   - Purpose: Invoke Bedrock foundation models
   - Private DNS: Enabled

3. **ecr.api**
   - Service: `com.amazonaws.{region}.ecr.api`
   - Purpose: ECR API operations
   - Private DNS: Enabled

4. **ecr.dkr**
   - Service: `com.amazonaws.{region}.ecr.dkr`
   - Purpose: Docker registry operations
   - Private DNS: Enabled

5. **logs**
   - Service: `com.amazonaws.{region}.logs`
   - Purpose: CloudWatch Logs
   - Private DNS: Enabled

**Gateway Endpoint**
1. **S3**
   - Service: `com.amazonaws.{region}.s3`
   - Purpose: ECR layer storage, logs
   - No additional cost

### Security Groups

**RuntimeSecurityGroup**
- Inbound: None (AgentCore manages internally)
- Outbound: All traffic (for VPC endpoints)
- Attached to: AgentCore Runtime

**LambdaSecurityGroup**
- Inbound: None
- Outbound: HTTPS (443) to VPC CIDR
- Attached to: Lambda function

## Lambda Function Details

### Express.js Endpoints

**Health Check**
```bash
GET /health
Response: {
  "status": "healthy",
  "timestamp": "2025-12-12T...",
  "runtime": "runtime-id",
  "region": "us-east-1",
  "vpcMode": true
}
```

**Invoke Agent**
```bash
POST /invoke
Body: {
  "message": "Your question here",
  "sessionId": "optional-session-id",
  "userId": "optional-user-id"
}
Response: {
  "success": true,
  "sessionId": "session-xxx",
  "response": "Agent response",
  "metadata": {...}
}
```

**Streaming Invocation**
```bash
POST /invoke/stream
Body: {
  "message": "Your question",
  "sessionId": "optional"
}
Response: Server-Sent Events stream
```

**Runtime Info**
```bash
GET /runtime/info
Response: {
  "runtimeId": "...",
  "vpcMode": true,
  "memoryEnabled": true
}
```

### Environment Variables

Set by CDK automatically:
- `RUNTIME_ID` - AgentCore runtime identifier
- `RUNTIME_ENDPOINT_NAME` - Default endpoint name
- `AWS_REGION` - Deployment region
- `MEMORY_ARN` - Memory resource ARN

## Security Features

### 1. No Public Internet Exposure
- AgentCore Runtime has no public IP
- No internet-facing endpoints
- All AWS API calls via VPC endpoints

### 2. Network Isolation
- Lambda in private subnet
- Runtime in private subnet
- Security groups restrict traffic

### 3. IAM Permissions (Least Privilege)
- Lambda role: Only invoke runtime + memory access
- Runtime role: Only ECR pull + Bedrock invoke + CloudWatch
- No wildcard permissions

### 4. Private DNS
- VPC endpoints use private DNS
- No need to modify application code
- Automatic routing to endpoints

### 5. Traffic Encryption
- All VPC endpoint traffic uses TLS
- Traffic never leaves AWS network
- PrivateLink ensures data privacy

## Cost Considerations

### VPC Endpoints
**Interface Endpoints** (5 endpoints)
- Cost: $0.01/hour/endpoint = $0.05/hour
- Data transfer: $0.01/GB
- Monthly: ~$36 + data transfer

**Gateway Endpoint** (S3)
- Cost: Free
- Only pay for S3 usage

### NAT Gateway
- Cost: $0.045/hour = ~$32/month
- Data transfer: $0.045/GB
- **Optimization**: Use 1 NAT for dev, 2+ for production

### Total VPC Costs (Development)
- Interface Endpoints: ~$36/month
- NAT Gateway: ~$32/month
- **Total**: ~$68/month base + usage

### Cost Optimization Tips
1. **Remove NAT Gateway**: If runtime doesn't need internet
   - Use isolated subnets
   - Saves ~$32/month
   
2. **Consolidate Endpoints**: Remove unused endpoints
   - Each endpoint: ~$7/month

3. **Production**: Share VPC across multiple stacks
   - Amortize endpoint costs

## Testing the VPC Setup

### 1. Test Lambda Function
```bash
# Get function name
aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query "Stacks[0].Outputs[?OutputKey=='LambdaFunctionName'].OutputValue" \
  --output text

# Invoke via AWS CLI
aws lambda invoke \
  --function-name agentcore-invoker \
  --payload '{"message":"Hello from VPC!"}' \
  response.json

# View response
cat response.json | jq '.'
```

### 2. Check VPC Endpoint Connectivity
```bash
# Get VPC endpoint IDs from outputs
aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query 'Stacks[0].Outputs[*].[OutputKey,OutputValue]' \
  --output table

# Check endpoint status
aws ec2 describe-vpc-endpoints \
  --vpc-endpoint-ids vpce-xxxxx \
  --query 'VpcEndpoints[0].State'
```

### 3. View Lambda Logs
```bash
# Stream logs
aws logs tail /aws/lambda/agentcore-invoker --follow

# Search for errors
aws logs filter-log-events \
  --log-group-name /aws/lambda/agentcore-invoker \
  --filter-pattern "ERROR"
```

### 4. Test Express.js Endpoints

Using AWS SDK for JavaScript:
```javascript
const { LambdaClient, InvokeCommand } = require("@aws-sdk/client-lambda");

const lambda = new LambdaClient({ region: "us-east-1" });

// Test health endpoint
const healthPayload = {
  httpMethod: "GET",
  path: "/health"
};

// Test invoke endpoint
const invokePayload = {
  httpMethod: "POST",
  path: "/invoke",
  body: JSON.stringify({
    message: "What is AWS Lambda?",
    sessionId: "test-session-123"
  })
};

const response = await lambda.send(new InvokeCommand({
  FunctionName: "agentcore-invoker",
  Payload: JSON.stringify(invokePayload)
}));
```

## Troubleshooting

### Lambda Cannot Connect to Runtime

**Symptoms**: Timeout or connection errors

**Solutions**:
1. Check VPC endpoint status:
   ```bash
   aws ec2 describe-vpc-endpoints --filters Name=vpc-id,Values=vpc-xxx
   ```

2. Verify security group allows HTTPS:
   ```bash
   aws ec2 describe-security-groups --group-ids sg-xxx
   ```

3. Check Lambda is in correct subnet:
   ```bash
   aws lambda get-function-configuration --function-name agentcore-invoker
   ```

### Runtime Cannot Pull ECR Image

**Symptoms**: Runtime fails to start

**Solutions**:
1. Verify ECR endpoints are available:
   - ecr.api VPC endpoint
   - ecr.dkr VPC endpoint
   - S3 gateway endpoint

2. Check S3 endpoint route table:
   ```bash
   aws ec2 describe-route-tables --filters Name=vpc-id,Values=vpc-xxx
   ```

3. Verify runtime role has ECR permissions

### Private DNS Not Working

**Symptoms**: DNS resolution failures

**Solutions**:
1. Ensure VPC has DNS support enabled:
   ```bash
   aws ec2 describe-vpc-attribute \
     --vpc-id vpc-xxx \
     --attribute enableDnsSupport
   ```

2. Verify private DNS is enabled on endpoints:
   ```bash
   aws ec2 describe-vpc-endpoints \
     --query 'VpcEndpoints[*].[VpcEndpointId,PrivateDnsEnabled]'
   ```

## Migration from Public to VPC

If you have an existing public deployment:

1. **Deploy VPC infrastructure** (this is already done)
2. **Update Runtime configuration** to use VPC
3. **Test Lambda connectivity**
4. **Switch traffic** to Lambda endpoint
5. **Remove public runtime** (optional)

## Production Considerations

### High Availability
- [x] Multi-AZ deployment (2 AZs)
- [ ] Multiple NAT Gateways (one per AZ)
- [ ] Load balancer in front of Lambda
- [ ] Cross-region replication (if needed)

### Security Hardening
- [ ] VPC Flow Logs for traffic monitoring
- [ ] AWS WAF on API Gateway (if added)
- [ ] Secrets Manager for sensitive configs
- [ ] KMS encryption for Lambda environment variables

### Monitoring
- [x] CloudWatch Logs for Lambda
- [x] CloudWatch Logs for Runtime
- [ ] VPC Flow Logs
- [ ] CloudWatch Dashboards
- [ ] X-Ray tracing

### Scalability
- Lambda scales automatically (1000 concurrent by default)
- Consider Lambda reserved concurrency for predictable costs
- Monitor VPC endpoint bandwidth limits

## Additional Resources

- [VPC Endpoints Documentation](https://docs.aws.amazon.com/vpc/latest/privatelink/vpc-endpoints.html)
- [Lambda in VPC Best Practices](https://docs.aws.amazon.com/lambda/latest/dg/configuration-vpc.html)
- [Bedrock VPC Endpoints](https://docs.aws.amazon.com/bedrock/latest/userguide/vpc-interface-endpoints.html)

---

**Last Updated**: December 2025
**Architecture Version**: 2.0 (VPC-based)

