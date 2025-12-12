# Different options

See the different git repo branches for various options:
1. [Lambda-only](https://github.com/wtfiwtz/agentcore-streaming-poc/tree/lambda-only)
2. [API gateway with lambda (for POC)](https://github.com/wtfiwtz/agentcore-streaming-poc/tree/api-gateway-and-lambda)
3. [API gateway with NLB and Fargate](https://github.com/wtfiwtz/agentcore-streaming-poc/tree/with-fargate)
4. [API gateway with NLB (re-write host header at API gateway)](https://github.com/wtfiwtz/agentcore-streaming-poc/tree/with-nlb)
5. [API gateway with ALB (re-write host header at ALB)]( https://github.com/wtfiwtz/agentcore-streaming-poc/tree/with-alb)

# Bedrock AgentCore POC - TypeScript Agent with Dual API Gateway Integration

This project demonstrates AWS Bedrock AgentCore with **two parallel API Gateway implementations** for response streaming:

1. **Lambda Integration (AWS_PROXY)** - Serverless, auto-scaling
2. **HTTP_PROXY Integration (ALB + ECS Fargate)** - Always-on, consistent latency

Both implementations support **API Gateway response streaming** ([November 2024 feature](https://aws.amazon.com/blogs/compute/building-responsive-apis-with-amazon-api-gateway-response-streaming/)) with `ResponseTransferMode: STREAM`.

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                         Client                               │
└─────────────────────┬───────────────────┬───────────────────┘
                      │                   │
        ┌─────────────▼──────┐   ┌────────▼─────────┐
        │  Lambda API        │   │ HTTP_PROXY API   │
        │  (AWS_PROXY)       │   │ (to ALB/ECS)     │
        └─────────┬──────────┘   └────────┬─────────┘
                  │                       │
     ┌────────────▼────────┐  ┌──────────▼──────────┐
     │ Lambda Function     │  │ Application         │
     │ (VPC, Streaming)    │  │ Load Balancer       │
     └────────────┬────────┘  └──────────┬──────────┘
                  │                       │
                  │            ┌──────────▼──────────┐
                  │            │ ECS Fargate         │
                  │            │ Express.js          │
                  │            └──────────┬──────────┘
                  │                       │
                  └───────────┬───────────┘
                              │
                    ┌─────────▼──────────┐
                    │ AgentCore Runtime  │
                    │ (VPC)              │
                    │ - Memory           │
                    │ - Code Interpreter │
                    │ - Browser Tool     │
                    └────────────────────┘
```

### Key Components

1. **AgentCore Runtime** - TypeScript-based agent in private VPC
2. **Lambda Integration** - Serverless HTTP API with streaming
3. **HTTP_PROXY Integration** - ALB + ECS Fargate with streaming
4. **AgentCore Memory** - Long-term conversation storage
5. **Code Interpreter** - Python code execution tool
6. **Browser Tool** - Web interaction capabilities
7. **VPC Setup** - Private networking with VPC endpoints

## Project Structure

```
agentcore-poc/
├── agent-runtime/          # AgentCore runtime (Docker)
│   ├── index.ts           # Agent application
│   ├── Dockerfile         # Container configuration
│   └── package.json       # Dependencies
├── lambda/agent-invoker/   # Lambda function code
│   ├── index.ts           # Express.js handler
│   └── package.json       # Dependencies
├── fargate/               # ECS Fargate application
│   ├── src/index.ts      # Express.js server
│   ├── Dockerfile        # Multi-stage build
│   └── package.json      # Dependencies
├── lib/
│   └── agentcore-poc-stack.ts  # CDK infrastructure
├── deploy-fargate.sh      # Build & deploy Fargate
├── test-both-implementations.sh  # Test both APIs
└── docs/
    ├── PARALLEL_IMPLEMENTATION.md    # Comparison guide
    ├── HTTP_PROXY_ALTERNATIVE.md     # HTTP_PROXY details
    ├── STREAMING_IMPLEMENTATION.md   # Streaming config
    └── IMPLEMENTATION_SUMMARY.md     # Quick summary
```

## Quick Start

### Prerequisites

- AWS Account with appropriate permissions
- AWS CLI configured
- Node.js 20+ and npm
- Docker installed and running
- CDK CLI: `npm install -g aws-cdk`

### Deployment

```bash
# 1. Install dependencies
npm install

# 2. Bootstrap CDK (if first time)
cdk bootstrap

# 3. Deploy infrastructure (Lambda + HTTP_PROXY + AgentCore)
cdk deploy

# 4. Build and deploy Fargate application
./deploy-fargate.sh

# 5. Test both implementations
./test-both-implementations.sh
```

### Quick Test

```bash
# Get API URLs from stack outputs
LAMBDA_API=$(aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query 'Stacks[0].Outputs[?OutputKey==`ApiGatewayUrl`].OutputValue' \
  --output text)

HTTP_PROXY_API=$(aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query 'Stacks[0].Outputs[?OutputKey==`HttpProxyApiUrl`].OutputValue' \
  --output text)

# Test Lambda integration (with streaming)
curl --no-buffer -X POST ${LAMBDA_API}invoke/stream \
  -H "Content-Type: application/json" \
  -d '{"message":"Tell me a story"}'

# Test HTTP_PROXY integration (with streaming)
curl --no-buffer -X POST ${HTTP_PROXY_API}invoke/stream \
  -H "Content-Type: application/json" \
  -d '{"message":"Tell me a story"}'
```

## Implementation Comparison

| Feature | Lambda (AWS_PROXY) | HTTP_PROXY (ALB+ECS) |
|---------|-------------------|----------------------|
| **Cold Start** | Yes (~100-1000ms) | No (always warm) |
| **Latency** | Variable | Consistent (~20-50ms) |
| **Scaling** | Automatic (instant) | Manual (ECS) |
| **Cost (Low Traffic)** | Lower (~$5-20/mo) | Higher (~$50/mo fixed) |
| **Cost (High Traffic)** | Higher (~$250+/mo) | Lower (flat rate) |
| **Best For** | Dev, POC, bursty | Production, sustained |
| **Streaming** | ✅ Supported | ✅ Supported |

**Both implementations support the same streaming configuration:**
- `ResponseTransferMode: STREAM`
- Server-Sent Events (SSE)
- Up to 15-minute timeouts
- Response sizes >10MB

## Available Endpoints

### Both Integrations Support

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
