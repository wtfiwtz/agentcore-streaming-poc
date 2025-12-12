# REST API Gateway Response Streaming Implementation

## Overview

This document details the implementation of **Amazon API Gateway response streaming** (announced November 19, 2024) in the AgentCore POC project.

**Reference:** [Building responsive APIs with Amazon API Gateway response streaming](https://aws.amazon.com/blogs/compute/building-responsive-apis-with-amazon-api-gateway-response-streaming/)

## Key Implementation Details

### API Type: REST API (Not HTTP API)

Response streaming is **only available for REST APIs**, not HTTP APIs. This is a critical distinction.

From the AWS documentation:
> "Response streaming is available for REST APIs and can be used with HTTP_PROXY integrations, Lambda integrations (in proxy mode), and private integrations."

### Configuration Property

The correct property to enable streaming is:

```
ResponseTransferMode: STREAM
```

This is set at the **integration level**, not the API level.

### CDK Implementation

```typescript
import * as apigateway from 'aws-cdk-lib/aws-apigateway';

// Create REST API (not HTTP API)
const restApi = new apigateway.RestApi(this, 'AgentCoreRestApi', {
  restApiName: 'agentcore-streaming-api',
  description: 'REST API Gateway with response streaming support',
  deployOptions: {
    stageName: 'prod',
    // Extended timeout for streaming
    // (up to 15 minutes vs 29 seconds for non-streaming)
  },
  defaultCorsPreflightOptions: {
    allowOrigins: apigateway.Cors.ALL_ORIGINS,
    allowMethods: apigateway.Cors.ALL_METHODS,
    allowHeaders: [
      'Content-Type',
      'Authorization',
      'X-Amz-Date',
      'X-Api-Key',
      'X-Amz-Security-Token',
    ],
    maxAge: cdk.Duration.days(1),
  },
});

// Create Lambda integration
const streamingIntegration = new apigateway.LambdaIntegration(lambda, {
  proxy: true,
  timeout: cdk.Duration.minutes(15), // Max timeout for streaming
});

// Add proxy resource to handle all paths
const proxyResource = restApi.root.addProxy({
  defaultIntegration: streamingIntegration,
  anyMethod: true,
});

// Enable streaming using L1 CFN property override
const cfnMethod = proxyResource.anyMethod?.node.defaultChild as apigateway.CfnMethod;

if (cfnMethod) {
  // This is the critical configuration for streaming
  cfnMethod.addPropertyOverride('Integration.ResponseTransferMode', 'STREAM');
  cfnMethod.addPropertyOverride('Integration.TimeoutInMillis', 900000); // 15 minutes
}
```

### CloudFormation Equivalent

```yaml
MyProxyResourceMethod:
  Type: 'AWS::ApiGateway::Method'
  Properties:
    RestApiId: !Ref RestApi
    ResourceId: !Ref ProxyResource
    HttpMethod: ANY
    AuthorizationType: NONE
    Integration:
      Type: AWS_PROXY
      IntegrationHttpMethod: POST
      ResponseTransferMode: STREAM  # <-- This enables streaming
      TimeoutInMillis: 900000        # <-- 15 minutes max
      Uri: !Sub 'arn:aws:apigateway:${AWS::Region}:lambda:path/2021-11-15/functions/${LambdaArn}/response-streaming-invocations'
```

### Lambda Configuration

Lambda functions must be configured for streaming responses:

```typescript
// Enable streaming invoke mode
const functionUrl = lambda.addFunctionUrl({
  authType: lambda.FunctionUrlAuthType.AWS_IAM,
  invokeMode: lambda.InvokeMode.RESPONSE_STREAM, // <-- Streaming mode
});

// Lambda handler must use streamifyResponse
export const handler = awslambda.streamifyResponse(
  async (event, responseStream, context) => {
    // Response metadata (required)
    const httpResponseMetadata = {
      statusCode: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    };

    // Initialize response stream
    responseStream = awslambda.HttpResponseStream.from(
      responseStream,
      httpResponseMetadata
    );

    // Write chunks as they become available
    responseStream.write('data: {"type":"chunk","content":"Hello "}\n\n');
    await processMoreData();
    responseStream.write('data: {"type":"chunk","content":"World!"}\n\n');
    
    // End the stream
    responseStream.end();
  }
);
```

## Architecture Flow

```
┌─────────────────┐
│  Client         │
│  (Browser/CLI)  │
└────────┬────────┘
         │ HTTPS Request
         │
         ▼
┌─────────────────────────────────────┐
│  REST API Gateway                   │
│  ├─ ResponseTransferMode: STREAM    │
│  ├─ TimeoutInMillis: 900000         │
│  └─ CORS Enabled                    │
└────────┬────────────────────────────┘
         │ InvokeWithResponseStreaming
         │
         ▼
┌─────────────────────────────────────┐
│  Lambda Function (VPC)              │
│  ├─ RESPONSE_STREAM invoke mode     │
│  ├─ streamifyResponse() handler     │
│  └─ Express.js with SSE             │
└────────┬────────────────────────────┘
         │ Streaming chunks
         │
         ▼
┌─────────────────────────────────────┐
│  AgentCore Runtime                  │
│  └─ Bedrock foundation models       │
└─────────────────────────────────────┘
```

## Key Benefits

From the [AWS announcement](https://aws.amazon.com/blogs/compute/building-responsive-apis-with-amazon-api-gateway-response-streaming/):

### 1. Improved Time-to-First-Byte (TTFB)
Response chunks stream immediately as they become available, rather than waiting for the complete response.

### 2. Extended Timeouts
- **Non-streaming:** 29 seconds max
- **Streaming:** 15 minutes max
- **Idle timeout:** 5 minutes (Regional/Private), 30 seconds (Edge-optimized)

### 3. Larger Response Payloads
- **First 10MB:** No bandwidth restrictions
- **After 10MB:** Throttled to 2MB/s
- **Total limit:** None (previously 10MB max)

### 4. Better User Experience
Perfect for:
- AI/LLM applications (chatbots, agents)
- Large file downloads
- Real-time data streaming
- Long-running operations with progress updates

### 5. Protocol Support
- Server-Sent Events (SSE)
- Chunked transfer encoding
- WebSockets (via separate API Gateway WebSocket API)

## Response Format Requirements

Lambda streaming responses must include (in order):

1. **JSON metadata** (required, minimum `{}`)
   ```json
   {
     "statusCode": 200,
     "headers": {
       "Content-Type": "text/event-stream"
     }
   }
   ```

2. **8 null-byte delimiter** (automatically added by `HttpResponseStream.from()`)

3. **Response payload** (can be empty or multi-GB)

## Client Implementation

### Using curl

```bash
# Use --no-buffer to see streaming output in real-time
curl --no-buffer -X POST https://api-id.execute-api.us-east-1.amazonaws.com/prod/invoke/stream \
  -H "Content-Type: application/json" \
  -d '{"message":"Tell me a story"}'
```

### Using JavaScript Fetch API

```javascript
async function streamResponse(message) {
  const response = await fetch('https://api-url/invoke/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  });

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    
    const chunk = decoder.decode(value);
    console.log('Received chunk:', chunk);
    
    // Parse SSE format
    if (chunk.startsWith('data: ')) {
      const data = JSON.parse(chunk.substring(6));
      if (data.type === 'chunk') {
        // Display to user in real-time
        displayChunk(data.content);
      }
    }
  }
}
```

### Using Python requests

```python
import requests
import json

def stream_response(message):
    url = 'https://api-url/invoke/stream'
    payload = {'message': message}
    
    with requests.post(url, json=payload, stream=True) as response:
        for line in response.iter_lines():
            if line:
                # Parse SSE format
                if line.startswith(b'data: '):
                    data = json.loads(line[6:])
                    if data['type'] == 'chunk':
                        print(data['content'], end='', flush=True)
```

## Observability

### New CloudWatch Metrics

API Gateway now tracks:

- `$context.integration.responseTransferMode` - "BUFFERED" or "STREAMED"
- `$context.integration.timeToAllHeaders` - Time to receive all headers
- `$context.integration.timeToFirstContent` - Time to first content byte

### Access Logs Configuration

```json
{
  "requestId": "$context.requestId",
  "ip": "$context.identity.sourceIp",
  "responseTransferMode": "$context.integration.responseTransferMode",
  "timeToFirstContent": "$context.integration.timeToFirstContent",
  "timeToAllHeaders": "$context.integration.timeToAllHeaders",
  "integrationLatency": "$context.integrationLatency",
  "responseLength": "$context.responseLength"
}
```

## Limitations and Considerations

### Not Supported with Streaming

- Response transformation with VTL
- Integration response caching
- Content encoding (gzip)

### Supported Features

✅ Lambda Authorizers
✅ Amazon Cognito User Pools
✅ AWS WAF
✅ Request throttling
✅ Access logging
✅ AWS X-Ray tracing
✅ CloudWatch metrics

### Endpoint Types

Streaming works with:
- Regional endpoints
- Private endpoints
- Edge-optimized endpoints (30s idle timeout)

### Integration Types

Streaming works with:
- `AWS_PROXY` (Lambda)
- `HTTP_PROXY` (HTTP backends)
- Private integrations (VPC Link)

## Pricing

Same as standard API Gateway:
- **API Invokes:** $3.50 per million requests
- **Data Transfer:** Standard AWS data transfer rates
- **Streaming:** Each 10MB of response data (rounded up) billed as 1 request

Example:
- 25MB streaming response = 3 requests (10MB + 10MB + 5MB rounded to 10MB)
- 1 million 25MB streaming responses = 3 million requests × $3.50 = $10.50

## Testing

### Test Script

```bash
./test-api-gateway.sh
```

This tests:
1. Health check endpoint
2. Runtime info endpoint
3. Basic agent invocation
4. **Streaming response** (with `--no-buffer`)
5. Session management
6. CORS configuration
7. Error handling

### Manual Testing

```bash
# Get API URL from stack outputs
API_URL=$(aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query 'Stacks[0].Outputs[?OutputKey==`ApiGatewayUrl`].OutputValue' \
  --output text)

# Test streaming endpoint
curl --no-buffer -X POST "${API_URL}invoke/stream" \
  -H "Content-Type: application/json" \
  -d '{"message":"Tell me a story about the cloud"}'
```

## Common Issues and Solutions

### Issue 1: No streaming output

**Symptom:** Response arrives all at once instead of streaming

**Solution:** 
- Ensure you're using REST API (not HTTP API)
- Verify `ResponseTransferMode: STREAM` is set
- Use `--no-buffer` with curl
- Check Lambda uses `streamifyResponse()`

### Issue 2: 29-second timeout

**Symptom:** Long responses timeout after 29 seconds

**Solution:**
```typescript
cfnMethod.addPropertyOverride('Integration.TimeoutInMillis', 900000);
```

### Issue 3: Lambda not streaming

**Symptom:** Lambda works but doesn't stream

**Solution:**
```typescript
// Must use RESPONSE_STREAM invoke mode
lambda.addFunctionUrl({
  invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
});

// And streamifyResponse in handler
export const handler = awslambda.streamifyResponse(async (event, responseStream) => {
  // Implementation
});
```

## Additional Resources

- [AWS Blog: Building responsive APIs with response streaming](https://aws.amazon.com/blogs/compute/building-responsive-apis-with-amazon-api-gateway-response-streaming/)
- [API Gateway Documentation: Response streaming](https://docs.aws.amazon.com/apigateway/latest/developerguide/rest-api-streaming.html)
- [Lambda Documentation: Response streaming](https://docs.aws.amazon.com/lambda/latest/dg/configuration-response-streaming.html)
- [API Gateway Pricing](https://aws.amazon.com/api-gateway/pricing/)

## Summary

The implementation correctly uses:

1. ✅ **REST API** (not HTTP API)
2. ✅ **ResponseTransferMode: STREAM** property
3. ✅ **TimeoutInMillis: 900000** (15 minutes)
4. ✅ **Lambda RESPONSE_STREAM** invoke mode
5. ✅ **streamifyResponse()** handler
6. ✅ **Server-Sent Events** (SSE) format
7. ✅ **VPC integration** for security
8. ✅ **CORS configuration** for browsers

This provides a complete, production-ready implementation of API Gateway response streaming for the AgentCore POC.

