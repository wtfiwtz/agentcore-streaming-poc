# Bedrock AgentCore POC - TypeScript Agent

This project demonstrates how to build and deploy a TypeScript-based agent using AWS Bedrock AgentCore with AWS CDK.

## Architecture Overview

This POC includes:

1. **TypeScript Agent Runtime** - A containerized Express.js application that processes agent requests
2. **ECR Repository** - Stores the Docker image for the agent runtime
3. **AgentCore Memory** - Long-term memory storage with multiple strategies (summarization, semantic, user preferences)
4. **Code Interpreter** - Tool for executing Python code snippets
5. **Browser Tool** - Tool for web interactions
6. **Gateway** - For external tool integrations

## Project Structure

```
agentcore-poc/
├── agent-runtime/          # TypeScript agent application
│   ├── index.ts           # Main agent logic
│   ├── Dockerfile         # Container configuration
│   ├── package.json       # Node.js dependencies
│   └── tsconfig.json      # TypeScript configuration
├── lib/
│   └── agentcore-poc-stack.ts  # CDK infrastructure
├── bin/
│   └── agentcore-poc.ts   # CDK app entry point
└── README.md              # This file
```

## Prerequisites

- AWS Account with appropriate permissions
- AWS CLI configured
- Node.js 18+ and npm
- Docker installed and running
- CDK CLI: `npm install -g aws-cdk`

## Deployment Steps

### Step 1: Install Dependencies

```bash
npm install
```

### Step 2: Bootstrap CDK (if not already done)

```bash
cdk bootstrap
```

### Step 3: Deploy the CDK Stack

This creates the ECR repository, Memory, Code Interpreter, Browser, and Gateway resources:

```bash
cdk deploy
```

Note the outputs, especially the `AgentRepositoryUri`.

### Step 4: Build and Push the Agent Docker Image

After deployment, build and push your agent image to ECR:

```bash
# Get the repository URI from the CDK outputs
REPOSITORY_URI=$(aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query "Stacks[0].Outputs[?OutputKey=='AgentRepositoryUri'].OutputValue" \
  --output text)

# Login to ECR
aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin $REPOSITORY_URI

# Build the Docker image
cd agent-runtime
docker build -t typescript-agent-runtime .

# Tag and push the image
docker tag typescript-agent-runtime:latest $REPOSITORY_URI:latest
docker push $REPOSITORY_URI:latest
```

### Step 5: Update the Stack

After pushing the image, update the stack to deploy the runtime:

```bash
cd ..
cdk deploy
```

### Step 6: Test Your Agent

Once deployed, you can invoke your agent using the AWS SDK or CLI. Here's an example using the AWS SDK for JavaScript:

```typescript
import { BedrockAgentCoreClient, InvokeRuntimeCommand } from "@aws-sdk/client-bedrock-agentcore";

const client = new BedrockAgentCoreClient({ region: "us-east-1" });

const response = await client.send(new InvokeRuntimeCommand({
  runtimeId: "your-runtime-id", // From CDK outputs
  endpointName: "DEFAULT",
  input: {
    message: "Hello, agent! How can you help me?"
  }
}));

console.log(response);
```

## Agent Runtime Features

The TypeScript agent (`agent-runtime/index.ts`) includes:

- **Health Check Endpoint** (`/health`) - For monitoring and health checks
- **Invoke Endpoint** (`/invoke`) - Main endpoint for processing agent requests
- **Session Management** - Handles session IDs for conversation context
- **Error Handling** - Comprehensive error handling and logging

### Customizing the Agent

To add your own agent logic:

1. Edit `agent-runtime/index.ts`
2. Modify the `processAgentRequest` function
3. Add integration with Bedrock models, knowledge bases, or external APIs
4. Rebuild and push the Docker image
5. Redeploy the CDK stack

Example: Adding Bedrock Model Integration

```typescript
import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";

async function callBedrockModel(prompt: string): Promise<string> {
  const client = new BedrockRuntimeClient({ region: process.env.AWS_REGION });
  
  const response = await client.send(new InvokeModelCommand({
    modelId: "anthropic.claude-3-5-sonnet-20241022-v2:0",
    body: JSON.stringify({
      anthropic_version: "bedrock-2023-05-31",
      max_tokens: 1000,
      messages: [
        { role: "user", content: prompt }
      ]
    })
  }));
  
  const result = JSON.parse(new TextDecoder().decode(response.body));
  return result.content[0].text;
}
```

## AgentCore Components

### Memory

The stack includes three memory strategies:

1. **Summarization** - Automatically summarizes conversations
2. **Semantic** - Stores semantic embeddings for context retrieval
3. **User Preferences** - Tracks user-specific preferences

Memory is scoped to namespaces for organization and isolation.

### Code Interpreter

Allows your agent to execute Python code for calculations, data analysis, etc.

### Browser Tool

Enables web browsing capabilities for your agent to fetch real-time information.

### Gateway

Provides a way to integrate external APIs and tools with your agent.

## Cost Considerations

This POC creates the following billable resources:

- ECR Repository (storage costs)
- AgentCore Runtime (compute costs when invoked)
- AgentCore Memory (storage and retrieval costs)
- Code Interpreter and Browser tools (usage-based pricing)
- VPC resources (if using VPC mode)

To minimize costs during development:
- Use the free tier where applicable
- Delete resources when not in use: `cdk destroy`
- Set appropriate expiration durations for memory

## Security Best Practices

1. **IAM Roles** - The stack creates minimal IAM roles with least-privilege access
2. **VPC Mode** - For production, consider using VPC mode for network isolation
3. **Authentication** - Currently uses IAM auth; consider Cognito for user-facing applications
4. **Secrets** - Use AWS Secrets Manager for API keys and sensitive data
5. **Encryption** - Enable KMS encryption for production workloads

## Troubleshooting

### Runtime Not Starting

- Check CloudWatch Logs for the runtime
- Verify the Docker image is in ECR and tagged correctly
- Ensure the runtime has permissions to invoke Bedrock models

### Memory Not Persisting

- Check that memory strategies are configured correctly
- Verify the session ID is being passed consistently
- Review CloudWatch Logs for memory-related errors

### Gateway Timeout

- Check the OpenAPI schema is valid
- Verify the target endpoints are accessible
- Review outbound authorization configuration

## Cleanup

To remove all resources:

```bash
cdk destroy
```

Note: ECR images may need to be deleted manually if you set `emptyOnDelete: false`.

## Next Steps

1. **Add More Tools** - Integrate with Lambda functions, API Gateway, etc.
2. **Implement RAG** - Connect to knowledge bases for retrieval-augmented generation
3. **Add Observability** - Set up CloudWatch dashboards and X-Ray tracing
4. **Production Hardening** - Add VPC, KMS encryption, backup strategies
5. **CI/CD Pipeline** - Automate builds and deployments

## Resources

- [Bedrock AgentCore Documentation](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-bedrock-agentcore-alpha-readme.html)
- [AWS CDK Documentation](https://docs.aws.amazon.com/cdk/v2/guide/home.html)
- [Bedrock Developer Guide](https://docs.aws.amazon.com/bedrock/latest/userguide/what-is-bedrock.html)

## Support

For issues and questions:
- Check the AWS Bedrock documentation
- Review CloudWatch Logs
- Contact AWS Support for production issues

## License

This is a proof-of-concept project for demonstration purposes.
