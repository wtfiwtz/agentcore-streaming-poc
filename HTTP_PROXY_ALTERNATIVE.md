# HTTP_PROXY Integration for API Gateway Streaming

## Overview

As stated in the [AWS blog post](https://aws.amazon.com/blogs/compute/building-responsive-apis-with-amazon-api-gateway-response-streaming/):

> "Response streaming is available for REST APIs and can be used with **HTTP_PROXY integrations**, Lambda integrations (in proxy mode), and private integrations."

This document shows how to implement API Gateway response streaming using **HTTP_PROXY** integration instead of Lambda.

## When to Use HTTP_PROXY vs Lambda

### Use HTTP_PROXY When:
- ✅ You have an existing HTTP server (ECS, EKS, EC2, ALB)
- ✅ You want direct passthrough without Lambda overhead
- ✅ Your backend already handles streaming responses
- ✅ You need WebSocket-like bidirectional streaming
- ✅ You want to minimize latency (no Lambda cold start)

### Use Lambda Integration When:
- ✅ You need custom request/response transformation
- ✅ You want AWS-native scaling and cost optimization
- ✅ Your logic is simple and stateless
- ✅ You prefer serverless architecture

## Architecture Options

### Option 1: HTTP_PROXY to ECS/Fargate Service

```
Client
  ↓
API Gateway REST API (ResponseTransferMode: STREAM)
  ↓
VPC Link (Private Integration)
  ↓
Application Load Balancer (ALB)
  ↓
ECS/Fargate Service (Express.js, FastAPI, etc.)
  ↓
AgentCore Runtime
```

### Option 2: HTTP_PROXY to Lambda Function URL

```
Client
  ↓
API Gateway REST API (ResponseTransferMode: STREAM)
  ↓
Lambda Function URL (with streaming)
  ↓
Lambda (Express.js with streamifyResponse)
  ↓
AgentCore Runtime
```

### Option 3: HTTP_PROXY to AgentCore Gateway (if it exposes HTTP)

```
Client
  ↓
API Gateway REST API (ResponseTransferMode: STREAM)
  ↓
VPC Link
  ↓
AgentCore Gateway Endpoint
  ↓
AgentCore Runtime
```

## CDK Implementation Examples

### Example 1: HTTP_PROXY to ALB with ECS Service

```typescript
import * as cdk from 'aws-cdk-lib/core';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as ecs from 'aws-cdk-lib/aws-ecs';

// Create VPC Link for private integration
const vpcLink = new apigateway.VpcLink(this, 'VpcLink', {
  targets: [alb],
  vpcLinkName: 'agentcore-vpc-link',
});

// Create REST API
const restApi = new apigateway.RestApi(this, 'StreamingApi', {
  restApiName: 'agentcore-streaming-api',
  description: 'REST API with HTTP_PROXY streaming to ECS',
});

// Create HTTP_PROXY integration to ALB
const httpProxyIntegration = new apigateway.Integration({
  type: apigateway.IntegrationType.HTTP_PROXY,
  integrationHttpMethod: 'ANY',
  uri: `http://${alb.loadBalancerDnsName}`,
  options: {
    connectionType: apigateway.ConnectionType.VPC_LINK,
    vpcLink: vpcLink,
    requestParameters: {
      'integration.request.path.proxy': 'method.request.path.proxy',
    },
  },
});

// Add proxy resource
const proxyResource = restApi.root.addProxy({
  defaultIntegration: httpProxyIntegration,
  anyMethod: false,
});

// Add ANY method
const anyMethod = proxyResource.addMethod('ANY', httpProxyIntegration, {
  requestParameters: {
    'method.request.path.proxy': true,
  },
});

// Enable streaming using CFN override
const cfnMethod = anyMethod.node.defaultChild as apigateway.CfnMethod;
cfnMethod.addPropertyOverride('Integration.ResponseTransferMode', 'STREAM');
cfnMethod.addPropertyOverride('Integration.TimeoutInMillis', 900000); // 15 min
```

### Example 2: HTTP_PROXY to Lambda Function URL

```typescript
import * as cdk from 'aws-cdk-lib/core';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as lambda from 'aws-cdk-lib/aws-lambda';

// Create Lambda with Function URL
const streamingLambda = new lambda.Function(this, 'StreamingFunction', {
  runtime: lambda.Runtime.NODEJS_20_X,
  handler: 'index.handler',
  code: lambda.Code.fromAsset('lambda'),
});

// Enable streaming for Lambda
const functionUrl = streamingLambda.addFunctionUrl({
  authType: lambda.FunctionUrlAuthType.NONE, // or AWS_IAM
  invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
});

// Create REST API
const restApi = new apigateway.RestApi(this, 'StreamingApi', {
  restApiName: 'agentcore-streaming-api',
});

// Create HTTP_PROXY integration to Lambda Function URL
const httpProxyIntegration = new apigateway.Integration({
  type: apigateway.IntegrationType.HTTP_PROXY,
  integrationHttpMethod: 'POST',
  uri: functionUrl.url,
  options: {
    connectionType: apigateway.ConnectionType.INTERNET,
  },
});

// Add proxy resource
const proxyResource = restApi.root.addProxy({
  defaultIntegration: httpProxyIntegration,
  anyMethod: true,
});

// Enable streaming
const cfnMethod = proxyResource.anyMethod?.node.defaultChild as apigateway.CfnMethod;
cfnMethod.addPropertyOverride('Integration.ResponseTransferMode', 'STREAM');
cfnMethod.addPropertyOverride('Integration.TimeoutInMillis', 900000);
```

### Example 3: HTTP_PROXY to Custom HTTP Server

```typescript
import * as cdk from 'aws-cdk-lib/core';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';

// Create REST API
const restApi = new apigateway.RestApi(this, 'StreamingApi', {
  restApiName: 'agentcore-streaming-api',
});

// Create HTTP_PROXY integration to custom endpoint
const httpProxyIntegration = new apigateway.Integration({
  type: apigateway.IntegrationType.HTTP_PROXY,
  integrationHttpMethod: 'ANY',
  uri: 'https://my-backend-service.example.com/{proxy}',
  options: {
    connectionType: apigateway.ConnectionType.INTERNET,
    requestParameters: {
      'integration.request.path.proxy': 'method.request.path.proxy',
    },
  },
});

// Add proxy resource
const proxyResource = restApi.root.addProxy({
  anyMethod: false,
});

const anyMethod = proxyResource.addMethod('ANY', httpProxyIntegration, {
  requestParameters: {
    'method.request.path.proxy': true,
  },
});

// Enable streaming
const cfnMethod = anyMethod.node.defaultChild as apigateway.CfnMethod;
cfnMethod.addPropertyOverride('Integration.ResponseTransferMode', 'STREAM');
cfnMethod.addPropertyOverride('Integration.TimeoutInMillis', 900000);
```

## CloudFormation HTTP_PROXY Configuration

```yaml
Resources:
  RestApi:
    Type: AWS::ApiGateway::RestApi
    Properties:
      Name: agentcore-streaming-api
      Description: REST API with HTTP_PROXY streaming

  ProxyResource:
    Type: AWS::ApiGateway::Resource
    Properties:
      RestApiId: !Ref RestApi
      ParentId: !GetAtt RestApi.RootResourceId
      PathPart: '{proxy+}'

  ProxyMethod:
    Type: AWS::ApiGateway::Method
    Properties:
      RestApiId: !Ref RestApi
      ResourceId: !Ref ProxyResource
      HttpMethod: ANY
      AuthorizationType: NONE
      RequestParameters:
        method.request.path.proxy: true
      Integration:
        Type: HTTP_PROXY
        IntegrationHttpMethod: ANY
        Uri: !Sub 'http://${LoadBalancer.DNSName}/{proxy}'
        ResponseTransferMode: STREAM      # <-- Enable streaming
        TimeoutInMillis: 900000            # <-- 15 minutes
        ConnectionType: VPC_LINK
        ConnectionId: !Ref VpcLink
        RequestParameters:
          integration.request.path.proxy: method.request.path.proxy

  VpcLink:
    Type: AWS::ApiGateway::VpcLink
    Properties:
      Name: agentcore-vpc-link
      TargetArns:
        - !Ref LoadBalancer
```

## Backend Server Requirements

Your HTTP backend must support chunked transfer encoding or streaming responses:

### Express.js (Node.js)

```javascript
const express = require('express');
const app = express();

app.post('/invoke/stream', async (req, res) => {
  // Set headers for streaming
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  // Stream response chunks
  res.write('data: {"type":"start"}\n\n');
  
  // Simulate streaming from AI model
  for (let i = 0; i < 10; i++) {
    await new Promise(resolve => setTimeout(resolve, 500));
    res.write(`data: {"type":"chunk","content":"Word ${i}"}\n\n`);
  }
  
  res.write('data: {"type":"complete"}\n\n');
  res.end();
});

app.listen(8080);
```

### FastAPI (Python)

```python
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
import asyncio

app = FastAPI()

async def generate_stream():
    yield b'data: {"type":"start"}\n\n'
    
    for i in range(10):
        await asyncio.sleep(0.5)
        yield f'data: {{"type":"chunk","content":"Word {i}"}}\n\n'.encode()
    
    yield b'data: {"type":"complete"}\n\n'

@app.post("/invoke/stream")
async def stream_response():
    return StreamingResponse(
        generate_stream(),
        media_type="text/event-stream"
    )
```

### Go (net/http)

```go
package main

import (
    "fmt"
    "net/http"
    "time"
)

func streamHandler(w http.ResponseWriter, r *http.Request) {
    w.Header().Set("Content-Type", "text/event-stream")
    w.Header().Set("Cache-Control", "no-cache")
    w.Header().Set("Connection", "keep-alive")

    flusher, ok := w.(http.Flusher)
    if !ok {
        http.Error(w, "Streaming unsupported", http.StatusInternalServerError)
        return
    }

    fmt.Fprintf(w, "data: {\"type\":\"start\"}\n\n")
    flusher.Flush()

    for i := 0; i < 10; i++ {
        time.Sleep(500 * time.Millisecond)
        fmt.Fprintf(w, "data: {\"type\":\"chunk\",\"content\":\"Word %d\"}\n\n", i)
        flusher.Flush()
    }

    fmt.Fprintf(w, "data: {\"type\":\"complete\"}\n\n")
    flusher.Flush()
}

func main() {
    http.HandleFunc("/invoke/stream", streamHandler)
    http.ListenAndServe(":8080", nil)
}
```

## Key Differences: HTTP_PROXY vs Lambda Integration

| Feature | HTTP_PROXY | Lambda Integration |
|---------|------------|-------------------|
| **Cold Start** | None | 100-1000ms |
| **Latency** | Lower (direct proxy) | Higher (Lambda invocation) |
| **Cost** | Server running cost | Pay per invocation |
| **Scaling** | Manual (ECS/EKS) | Automatic |
| **Response Format** | HTTP streaming | Must use `streamifyResponse()` |
| **VPC Access** | VPC Link required | Native VPC support |
| **Max Timeout** | 15 minutes | 15 minutes |
| **Setup Complexity** | Higher (ALB, ECS, etc.) | Lower (just Lambda) |

## Performance Comparison

### HTTP_PROXY (to ECS)
```
Client → API Gateway → VPC Link → ALB → ECS → AgentCore
Latency: ~20-50ms (no cold start)
```

### Lambda Integration
```
Client → API Gateway → Lambda → AgentCore
Latency: ~100-500ms (cold start) or ~20-50ms (warm)
```

## Cost Analysis Example

**Assumptions:**
- 1 million requests/month
- 30-second average streaming response
- 5MB average response size

### HTTP_PROXY (ECS Fargate)
```
- API Gateway: $3.50 (1M requests)
- Data Transfer: ~$0.45 (5GB out)
- ECS Fargate: ~$30/month (1 vCPU, 2GB RAM)
- ALB: ~$20/month
Total: ~$54/month
```

### Lambda Integration
```
- API Gateway: $3.50 (1M requests)
- Lambda Invocations: $0.20 (1M requests)
- Lambda Duration: $8.33 (30s × 512MB × 1M)
- Data Transfer: ~$0.45 (5GB out)
Total: ~$12.48/month
```

**Winner:** Lambda is more cost-effective for bursty workloads; HTTP_PROXY better for sustained traffic.

## Testing HTTP_PROXY Streaming

```bash
# Test streaming endpoint
curl --no-buffer -X POST \
  https://api-id.execute-api.us-east-1.amazonaws.com/prod/invoke/stream \
  -H "Content-Type: application/json" \
  -d '{"message":"Tell me a story"}'

# Expected output (real-time streaming):
data: {"type":"start"}

data: {"type":"chunk","content":"Word 0"}

data: {"type":"chunk","content":"Word 1"}

...

data: {"type":"complete"}
```

## Advantages of HTTP_PROXY

1. **No Lambda Overhead**: Direct passthrough to your backend
2. **Simpler Streaming**: Backend controls the streaming format
3. **Protocol Flexibility**: Support any HTTP streaming protocol
4. **Lower Latency**: No Lambda cold starts
5. **Better for Existing Services**: Integrate with existing HTTP APIs

## Disadvantages of HTTP_PROXY

1. **Infrastructure Management**: Need to manage ALB, ECS, etc.
2. **No Auto-scaling**: Must configure ECS/EKS scaling
3. **Higher Fixed Costs**: ALB + ECS always running
4. **VPC Link Complexity**: Additional networking setup
5. **No Built-in Transformations**: Can't use Lambda for request/response mapping

## Recommendation for AgentCore POC

For your AgentCore POC, I recommend:

### Current: Lambda Integration ✅
**Pros:**
- Simpler setup (no ALB/ECS needed)
- Cost-effective for POC/low traffic
- Automatic scaling
- Easy to test and iterate

**Best for:** Development, POC, low-to-medium traffic

### Alternative: HTTP_PROXY to ECS
**Pros:**
- Lower latency (no cold starts)
- Better for production workloads
- More control over backend

**Best for:** Production, high traffic, existing ECS services

## Migration Path

If you want to migrate from Lambda to HTTP_PROXY later:

1. **Deploy ECS Service** with your Express.js app
2. **Create ALB** in front of ECS
3. **Create VPC Link** pointing to ALB
4. **Update API Gateway Integration** from Lambda to HTTP_PROXY
5. **Enable Streaming** with `ResponseTransferMode: STREAM`
6. **Test** and gradually shift traffic
7. **Decommission Lambda** once validated

## Summary

Yes, HTTP_PROXY integration works with API Gateway response streaming! The key configuration is the same:

```yaml
Integration:
  Type: HTTP_PROXY          # <-- Use HTTP_PROXY instead of AWS_PROXY
  ResponseTransferMode: STREAM  # <-- Enable streaming
  TimeoutInMillis: 900000   # <-- 15 minutes
```

Both Lambda and HTTP_PROXY integrations support streaming - choose based on your architecture, cost, and latency requirements.

