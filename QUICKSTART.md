# Quick Start Guide

## Overview

This project demonstrates a complete implementation of AWS Bedrock AgentCore with a TypeScript-based agent runtime. It includes:

- **TypeScript Agent Runtime** - Containerized Express.js application
- **Memory System** - Long-term memory with summarization, semantic, and user preference strategies
- **Code Interpreter** - Python code execution capability
- **Browser Tool** - Web browsing functionality
- **Gateway** - External tool integrations

## Quick Deployment

### 1. Initial Setup

```bash
# Install dependencies
npm install

# Bootstrap CDK (first time only)
cdk bootstrap

# Deploy infrastructure
cdk deploy
```

This creates the ECR repository, Memory, Code Interpreter, Browser, and Gateway.

### 2. Build and Deploy Agent

Use the provided script:

```bash
# Make script executable (if not already)
chmod +x deploy-agent.sh

# Run deployment script
./deploy-agent.sh
```

Or manually:

```bash
# Get repository URI from stack outputs
REPO_URI=$(aws cloudformation describe-stacks --stack-name AgentcorePocStack \
  --query "Stacks[0].Outputs[?OutputKey=='AgentRepositoryUri'].OutputValue" --output text)

# Login to ECR
aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin $REPO_URI

# Build and push
cd agent-runtime
docker build -t typescript-agent-runtime .
docker tag typescript-agent-runtime:latest $REPO_URI:latest
docker push $REPO_URI:latest
cd ..
```

### 3. Update Stack with Runtime

```bash
cdk deploy
```

### 4. Test Your Agent

Get the Runtime ID from stack outputs:

```bash
aws cloudformation describe-stacks --stack-name AgentcorePocStack \
  --query "Stacks[0].Outputs[?OutputKey=='RuntimeId'].OutputValue" --output text
```

Use the AWS SDK to invoke your agent (see `examples/invoke-agent.ts` for detailed examples).

## Project Structure

```
agentcore-poc/
├── lib/
│   └── agentcore-poc-stack.ts    # CDK infrastructure definition
├── agent-runtime/                # TypeScript agent application
│   ├── index.ts                  # Main agent logic
│   ├── Dockerfile                # Container configuration
│   ├── package.json              # Dependencies
│   └── tsconfig.json             # TypeScript config
├── examples/
│   └── invoke-agent.ts           # Example invocation code
├── deploy-agent.sh               # Deployment helper script
├── test-agent.sh                 # Testing helper script
└── README.md                     # Full documentation
```

## Key Features

### Agent Runtime
- Express.js server with health checks
- Session management
- Error handling and logging
- Ready for Bedrock model integration

### Memory System
- **Summarization** - Automatic conversation summaries
- **Semantic** - Context-aware memory retrieval
- **User Preferences** - Personalized experience tracking

### Custom Tools
- **Code Interpreter** - Execute Python code
- **Browser** - Web browsing capabilities

### Gateway
- External API integrations
- Tool orchestration
- Authentication and authorization

## Customization

### Modify Agent Behavior

Edit `agent-runtime/index.ts` to customize agent logic:

```typescript
async function processAgentRequest(input: string, context?: any): Promise<string> {
  // Your custom logic here
  // - Call Bedrock models
  // - Query knowledge bases
  // - Use custom tools
  return "Your response";
}
```

### Add Bedrock Model Integration

```typescript
import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";

async function callClaude(prompt: string): Promise<string> {
  const client = new BedrockRuntimeClient({ region: process.env.AWS_REGION });
  const response = await client.send(new InvokeModelCommand({
    modelId: "anthropic.claude-3-5-sonnet-20241022-v2:0",
    body: JSON.stringify({
      anthropic_version: "bedrock-2023-05-31",
      max_tokens: 1000,
      messages: [{ role: "user", content: prompt }]
    })
  }));
  return JSON.parse(new TextDecoder().decode(response.body)).content[0].text;
}
```

## Environment Variables

Configure in the CDK stack:

```typescript
const runtime = new agentcore.Runtime(this, 'AgentRuntime', {
  // ... other props
  environmentVariables: {
    MODEL_ID: 'anthropic.claude-3-5-sonnet-20241022-v2:0',
    TEMPERATURE: '0.7',
    // Add your custom variables
  },
});
```

## Monitoring

Check logs in CloudWatch:

```bash
aws logs tail /aws/bedrock-agentcore/runtime/typescript_agent_runtime --follow
```

## Cleanup

Remove all resources:

```bash
cdk destroy
```

Note: May need to manually delete ECR images if repository still contains them.

## Troubleshooting

### Runtime Not Starting
- Check CloudWatch Logs
- Verify Docker image is in ECR with correct tag
- Ensure IAM permissions are correct

### Memory Not Working
- Verify session IDs are consistent
- Check memory strategy configuration
- Review CloudWatch Logs for errors

### Gateway Issues
- Validate protocol configuration
- Check authorizer settings
- Verify target configurations

## Next Steps

1. **Add RAG** - Connect to knowledge bases
2. **Implement Tools** - Add Lambda functions, APIs
3. **Production Hardening** - Add VPC, KMS encryption
4. **CI/CD** - Automate builds and deployments
5. **Observability** - Set up dashboards and alerts

## Resources

- [Bedrock AgentCore Docs](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-bedrock-agentcore-alpha-readme.html)
- [AWS CDK Guide](https://docs.aws.amazon.com/cdk/v2/guide/home.html)
- [Bedrock User Guide](https://docs.aws.amazon.com/bedrock/latest/userguide/what-is-bedrock.html)

## Cost Optimization

- Delete resources when not in use
- Use appropriate memory expiration durations
- Monitor usage through CloudWatch
- Consider reserved capacity for production workloads

