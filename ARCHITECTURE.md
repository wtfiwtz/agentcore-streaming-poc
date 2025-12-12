# Bedrock AgentCore POC - Architecture

## System Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                      AWS Bedrock AgentCore                   │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐  │
│  │            TypeScript Agent Runtime                   │  │
│  │  ┌──────────────────────────────────────────────┐   │  │
│  │  │  Express.js Application (Port 8080)          │   │  │
│  │  │  ├─ /health  (Health Check)                  │   │  │
│  │  │  └─ /invoke  (Main Agent Endpoint)           │   │  │
│  │  └──────────────────────────────────────────────┘   │  │
│  │                                                       │  │
│  │  Runtime Configuration:                              │  │
│  │  - Public Network                                    │  │
│  │  - IAM Authentication                                │  │
│  │  - CloudWatch Logs & Metrics                         │  │
│  │  - X-Ray Tracing                                     │  │
│  └──────────────────────────────────────────────────────┘  │
│                           │                                  │
│                           │ invokes                          │
│                           ▼                                  │
│  ┌──────────────────────────────────────────────────────┐  │
│  │          Amazon Bedrock Foundation Models            │  │
│  │  - Claude 3.5 Sonnet v2                              │  │
│  │  - Claude 3.5 Haiku                                  │  │
│  └──────────────────────────────────────────────────────┘  │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐  │
│  │              AgentCore Memory                        │  │
│  │  Strategies:                                         │  │
│  │  ├─ Summarization (Built-in)                        │  │
│  │  ├─ Semantic (Built-in)                             │  │
│  │  └─ User Preferences                                │  │
│  │                                                      │  │
│  │  Namespace: /agent/users/{actorId}/preferences      │  │
│  │  Expiration: 90 days                                │  │
│  └──────────────────────────────────────────────────────┘  │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐  │
│  │              Custom Tools                            │  │
│  │  ┌──────────────────────────────────────────────┐  │  │
│  │  │  Code Interpreter                             │  │  │
│  │  │  - Python 3.x execution                       │  │  │
│  │  │  - Sandbox environment                        │  │  │
│  │  └──────────────────────────────────────────────┘  │  │
│  │  ┌──────────────────────────────────────────────┐  │  │
│  │  │  Browser                                       │  │  │
│  │  │  - Web browsing capability                    │  │  │
│  │  │  - Session recording                          │  │  │
│  │  └──────────────────────────────────────────────┘  │  │
│  └──────────────────────────────────────────────────────┘  │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐  │
│  │              Gateway                                 │  │
│  │  - MCP Protocol                                      │  │
│  │  - Cognito Authorization (default)                   │  │
│  │  - External Tool Integration                         │  │
│  └──────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│                    Supporting Services                       │
│  ┌────────────┐  ┌────────────┐  ┌────────────┐            │
│  │    ECR     │  │ CloudWatch │  │    IAM     │            │
│  │ Container  │  │   Logs &   │  │   Roles &  │            │
│  │  Registry  │  │  Metrics   │  │  Policies  │            │
│  └────────────┘  └────────────┘  └────────────┘            │
└─────────────────────────────────────────────────────────────┘
```

## Component Interactions

### 1. Agent Invocation Flow

```
User → Bedrock AgentCore API → Runtime Endpoint → Express.js /invoke
  ↓
Process Request with Session Context
  ↓
Query Memory (retrieve past context) ← AgentCore Memory
  ↓
Invoke Foundation Model → Claude 3.5 Sonnet
  ↓
[Optional] Use Custom Tools:
  ├─ Code Interpreter (execute code)
  ├─ Browser (fetch web data)
  └─ Gateway (call external APIs)
  ↓
Generate Response
  ↓
Store to Memory (for future context)
  ↓
Return Response → User
```

### 2. Memory Management Flow

```
Agent Interaction
  ↓
Memory Extraction (triggered by message count/time/tokens)
  ↓
Multiple Strategies Process in Parallel:
  ├─ Summarization Strategy → Creates conversation summary
  ├─ Semantic Strategy → Extracts key facts and embeddings
  └─ User Preferences Strategy → Tracks user-specific preferences
  ↓
Store in Namespaced Storage:
  /agent/users/{actorId}/preferences/
  ↓
Retrieval on Next Interaction
```

### 3. Runtime Deployment Flow

```
Developer → CDK Deploy
  ↓
Creates ECR Repository
  ↓
Developer → Build Docker Image
  ↓
Push to ECR
  ↓
Runtime Pulls Image from ECR
  ↓
Starts Express.js Server
  ↓
Registers with AgentCore
  ↓
Ready to Handle Requests
```

## Security Architecture

### IAM Roles and Permissions

1. **Runtime Execution Role**
   - ECR image pull permissions
   - CloudWatch Logs write permissions
   - Bedrock model invocation permissions
   - X-Ray tracing permissions
   - Memory access permissions (read/write)

2. **Memory Execution Role** (if using custom strategies)
   - Bedrock model invocation for extraction/consolidation
   - S3 access for self-managed strategies

3. **Code Interpreter Execution Role**
   - Sandbox environment permissions
   - CloudWatch Logs write permissions

4. **Browser Execution Role**
   - Network access permissions
   - S3 write permissions (for recordings)
   - CloudWatch Logs write permissions

5. **Gateway Execution Role**
   - Lambda invocation permissions (for Lambda targets)
   - KMS decrypt permissions (if encryption enabled)
   - Target endpoint invocation permissions

### Network Security

- **Public Mode** (current): Runtime accessible via public internet with IAM auth
- **VPC Mode** (optional): Runtime in private subnet with security groups
  - Inbound: Only from AgentCore service
  - Outbound: Bedrock API, CloudWatch, other AWS services

## Scalability Considerations

### Runtime Scaling
- Managed by AgentCore
- Auto-scales based on request volume
- No manual configuration required

### Memory Scaling
- Automatic partitioning by namespace
- Supports millions of actors and sessions
- TTL-based expiration (90 days configured)

### Cost Optimization
- Pay per invocation model
- Memory storage costs based on data volume
- Tool usage billed separately
- Foundation model costs per token

## Monitoring and Observability

### Metrics Available
- Runtime invocation count and duration
- Memory read/write operations
- Tool usage statistics
- Foundation model token usage
- Error rates and types

### Logging
- Runtime logs → CloudWatch Logs
- Structured JSON logging in agent code
- Request/response tracing
- Memory operation logs

### Tracing
- X-Ray distributed tracing
- End-to-end request tracking
- Performance bottleneck identification

## High Availability

- Multi-AZ deployment by default
- Automatic failover
- Container health checks
- Graceful degradation on tool failures

## Future Enhancements

1. **VPC Configuration**
   - Private subnet deployment
   - VPC endpoints for AWS services
   - Security group isolation

2. **KMS Encryption**
   - Encrypt data at rest
   - Custom KMS keys
   - Envelope encryption

3. **Advanced Memory**
   - Custom extraction strategies
   - Self-managed memory workflows
   - Multi-modal memory support

4. **Gateway Targets**
   - Lambda function integration
   - OpenAPI/Smithy API schemas
   - OAuth authentication

5. **CI/CD Pipeline**
   - Automated testing
   - Blue/green deployments
   - Canary releases
   - Rollback capabilities

