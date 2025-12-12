# Deployment Checklist

Use this checklist to deploy your Bedrock AgentCore TypeScript agent.

## Prerequisites ✓

- [ ] AWS CLI installed and configured
- [ ] AWS account with appropriate permissions
- [ ] Docker installed and running
- [ ] Node.js 18+ installed
- [ ] CDK CLI installed (`npm install -g aws-cdk`)

## Initial Setup ✓

- [ ] Clone or navigate to project directory
- [ ] Run `npm install` to install dependencies
- [ ] Run `npm run build` to verify TypeScript compilation
- [ ] Configure AWS credentials (`aws configure` or set AWS_PROFILE)
- [ ] Bootstrap CDK in your account/region (first time only)
  ```bash
  cdk bootstrap
  ```

## Step 1: Deploy Infrastructure ✓

- [ ] Review the stack in `lib/agentcore-poc-stack.ts`
- [ ] Run `cdk synth` to generate CloudFormation template (optional)
- [ ] Run `cdk deploy` to create resources
  ```bash
  cdk deploy
  ```
- [ ] Note the output values:
  - [ ] AgentRepositoryUri
  - [ ] RuntimeId (you'll need this later)
  - [ ] MemoryArn
  - [ ] CodeInterpreterArn
  - [ ] BrowserArn
  - [ ] GatewayArn

Expected resources created:
- ECR Repository
- Memory with 3 strategies
- Code Interpreter
- Browser Tool
- Gateway
- IAM Roles and Policies

## Step 2: Build and Push Agent Image ✓

- [ ] Get the ECR repository URI from stack outputs:
  ```bash
  REPO_URI=$(aws cloudformation describe-stacks --stack-name AgentcorePocStack \
    --query "Stacks[0].Outputs[?OutputKey=='AgentRepositoryUri'].OutputValue" --output text)
  echo $REPO_URI
  ```

- [ ] Login to ECR:
  ```bash
  aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin $REPO_URI
  ```

- [ ] Build the Docker image:
  ```bash
  cd agent-runtime
  docker build -t typescript-agent-runtime .
  ```

- [ ] Verify the image was built:
  ```bash
  docker images typescript-agent-runtime
  ```

- [ ] Tag the image:
  ```bash
  docker tag typescript-agent-runtime:latest $REPO_URI:latest
  ```

- [ ] Push to ECR:
  ```bash
  docker push $REPO_URI:latest
  ```

- [ ] Verify image in ECR:
  ```bash
  aws ecr describe-images --repository-name typescript-agent-runtime
  ```

## Step 3: Deploy Runtime ✓

- [ ] Return to project root:
  ```bash
  cd ..
  ```

- [ ] Deploy again to create the runtime with the image:
  ```bash
  cdk deploy
  ```

- [ ] Wait for runtime to be ready (check status):
  ```bash
  RUNTIME_ID=$(aws cloudformation describe-stacks --stack-name AgentcorePocStack \
    --query "Stacks[0].Outputs[?OutputKey=='RuntimeId'].OutputValue" --output text)
  aws bedrock-agentcore get-runtime --runtime-id $RUNTIME_ID
  ```

## Step 4: Verify Deployment ✓

- [ ] Check runtime status (should be "AVAILABLE"):
  ```bash
  aws bedrock-agentcore get-runtime --runtime-id $RUNTIME_ID \
    --query 'agentRuntimeStatus' --output text
  ```

- [ ] Check CloudWatch Logs for runtime:
  ```bash
  aws logs tail /aws/bedrock-agentcore/runtime/typescript_agent_runtime --follow
  ```

- [ ] Verify ECR image:
  ```bash
  aws ecr list-images --repository-name typescript-agent-runtime
  ```

- [ ] Check Memory resource:
  ```bash
  MEMORY_ARN=$(aws cloudformation describe-stacks --stack-name AgentcorePocStack \
    --query "Stacks[0].Outputs[?OutputKey=='MemoryArn'].OutputValue" --output text)
  aws bedrock-agentcore get-memory --memory-id ${MEMORY_ARN##*/}
  ```

## Step 5: Test the Agent ✓

- [ ] Get Runtime ID from outputs:
  ```bash
  echo $RUNTIME_ID
  ```

- [ ] Test with AWS SDK (see `examples/invoke-agent.ts`)
- [ ] Set RUNTIME_ID environment variable:
  ```bash
  export RUNTIME_ID=$RUNTIME_ID
  ```

- [ ] Run test invocation (requires TypeScript setup):
  ```bash
  cd examples
  npm install @aws-sdk/client-bedrock-agentcore @aws-sdk/client-bedrock-runtime
  npx ts-node invoke-agent.ts
  ```

- [ ] Or test with AWS CLI (if available):
  ```bash
  aws bedrock-agentcore invoke-runtime \
    --runtime-id $RUNTIME_ID \
    --endpoint-name DEFAULT \
    --body '{"sessionId":"test-123","input":"Hello, agent!"}' \
    --region us-east-1
  ```

## Step 6: Monitor and Validate ✓

- [ ] Check CloudWatch Logs for invocation logs:
  ```bash
  aws logs tail /aws/bedrock-agentcore/runtime/typescript_agent_runtime --follow
  ```

- [ ] Check CloudWatch Metrics:
  - Go to CloudWatch Console → Metrics → Bedrock-AgentCore
  - Look for runtime invocation metrics

- [ ] Verify Memory is being used:
  ```bash
  # Check memory storage (requires session from test)
  aws bedrock-agentcore list-memories \
    --memory-id ${MEMORY_ARN##*/} \
    --limit 10
  ```

- [ ] Check for any errors in CloudWatch Logs

## Troubleshooting ✓

### Runtime not starting
- [ ] Verify Docker image is in ECR with 'latest' tag
- [ ] Check CloudWatch Logs for error messages
- [ ] Verify IAM role has correct permissions
- [ ] Check ECR repository policy allows pull

### Cannot invoke runtime
- [ ] Verify runtime status is "AVAILABLE"
- [ ] Check IAM credentials have bedrock-agentcore:InvokeRuntime permission
- [ ] Verify endpoint name (use "DEFAULT" initially)
- [ ] Check region matches deployment region

### Memory not working
- [ ] Verify session ID is consistent across invocations
- [ ] Check memory strategies are configured correctly
- [ ] Ensure memory hasn't expired (90 day TTL)
- [ ] Review CloudWatch Logs for memory errors

### Docker build fails
- [ ] Verify Docker is running
- [ ] Check Dockerfile syntax
- [ ] Ensure all files are present in agent-runtime/
- [ ] Check npm install in Dockerfile has network access

## Cleanup ✓

When you're done testing and want to remove all resources:

- [ ] Destroy the CDK stack:
  ```bash
  cdk destroy
  ```

- [ ] Manually delete ECR images if needed:
  ```bash
  aws ecr batch-delete-image \
    --repository-name typescript-agent-runtime \
    --image-ids imageTag=latest
  ```

- [ ] Verify all resources are deleted in AWS Console

## Cost Monitoring ✓

- [ ] Set up AWS Cost Explorer tags for:
  - Project: AgentCore-POC
  - Environment: Development
  - ManagedBy: CDK

- [ ] Create billing alerts:
  ```bash
  aws cloudwatch put-metric-alarm \
    --alarm-name agentcore-poc-billing \
    --alarm-description "Alert when AgentCore costs exceed threshold" \
    --metric-name EstimatedCharges \
    --namespace AWS/Billing \
    --statistic Maximum \
    --period 86400 \
    --evaluation-periods 1 \
    --threshold 50 \
    --comparison-operator GreaterThanThreshold
  ```

## Next Steps ✓

- [ ] Customize agent logic in `agent-runtime/index.ts`
- [ ] Add Bedrock model integration
- [ ] Implement RAG with knowledge bases
- [ ] Add custom tools via Gateway
- [ ] Set up CI/CD pipeline
- [ ] Add comprehensive tests
- [ ] Configure VPC for production
- [ ] Enable KMS encryption
- [ ] Set up monitoring dashboards
- [ ] Document API endpoints

## Reference Commands ✓

```bash
# Get all stack outputs
aws cloudformation describe-stacks --stack-name AgentcorePocStack \
  --query 'Stacks[0].Outputs[*].[OutputKey,OutputValue]' --output table

# Get Runtime ARN
aws cloudformation describe-stacks --stack-name AgentcorePocStack \
  --query "Stacks[0].Outputs[?OutputKey=='RuntimeArn'].OutputValue" --output text

# Get Runtime ID
aws cloudformation describe-stacks --stack-name AgentcorePocStack \
  --query "Stacks[0].Outputs[?OutputKey=='RuntimeId'].OutputValue" --output text

# Get Memory ARN
aws cloudformation describe-stacks --stack-name AgentcorePocStack \
  --query "Stacks[0].Outputs[?OutputKey=='MemoryArn'].OutputValue" --output text

# List all runtimes
aws bedrock-agentcore list-runtimes

# Get runtime details
aws bedrock-agentcore get-runtime --runtime-id <RUNTIME_ID>

# List memories
aws bedrock-agentcore list-memories --memory-id <MEMORY_ID>

# View CloudWatch Logs
aws logs tail /aws/bedrock-agentcore/runtime/typescript_agent_runtime --follow

# Check CDK diff before deploy
cdk diff

# Synthesize CloudFormation template
cdk synth
```

## Success Criteria ✓

Your deployment is successful when:

- [x] All CDK resources created without errors
- [x] Docker image successfully pushed to ECR
- [x] Runtime status shows "AVAILABLE"
- [x] Agent responds to test invocations
- [x] CloudWatch Logs show agent activity
- [x] Memory strategies are active
- [x] No errors in CloudWatch Logs
- [x] All IAM roles have correct permissions
- [x] Code Interpreter and Browser tools are accessible
- [x] Gateway is created and ready for targets

## Support ✓

If you encounter issues:

1. Check the troubleshooting section above
2. Review CloudWatch Logs for error details
3. Consult AWS Bedrock AgentCore documentation
4. Check the README.md for detailed information
5. Review ARCHITECTURE.md for system design details

## Documentation ✓

- `README.md` - Comprehensive project documentation
- `QUICKSTART.md` - Fast deployment guide
- `ARCHITECTURE.md` - System architecture and design
- `PROJECT_SUMMARY.md` - Complete project overview
- AWS Docs: https://docs.aws.amazon.com/bedrock-agentcore/

---

**Last Updated**: December 2024
**Version**: 1.0.0

