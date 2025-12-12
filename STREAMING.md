# Streaming Mode Guide

## Overview

The API Gateway is configured with **response streaming support** ([announced November 19, 2024](https://aws.amazon.com/blogs/compute/building-responsive-apis-with-amazon-api-gateway-response-streaming/)), enabling real-time Server-Sent Events (SSE) responses from the Lambda function through API Gateway to clients.

This implementation uses **REST API Gateway** (not HTTP API) with the `responseTransferMode: STREAM` configuration as specified in the official AWS documentation.

## Key Configuration

According to the [AWS blog post](https://aws.amazon.com/blogs/compute/building-responsive-apis-with-amazon-api-gateway-response-streaming/):

> "To enable response streaming for your REST APIs, update your integration configuration to set the response transfer mode to **STREAM**."

### CDK Implementation

```typescript
// Create REST API (streaming requires REST API, not HTTP API)
const restApi = new apigateway.RestApi(this, 'AgentCoreRestApi', {
  restApiName: 'agentcore-streaming-api',
  description: 'REST API Gateway with response streaming support',
});

// Create Lambda integration
const streamingIntegration = new apigateway.LambdaIntegration(lambda, {
  proxy: true,
  timeout: cdk.Duration.minutes(15), // Up to 15 minutes for streaming
});

// Add proxy resource
const proxyResource = restApi.root.addProxy({
  defaultIntegration: streamingIntegration,
  anyMethod: true,
});

// Enable streaming using CFN property override
const cfnMethod = proxyResource.anyMethod?.node.defaultChild as apigateway.CfnMethod;
cfnMethod.addPropertyOverride('Integration.ResponseTransferMode', 'STREAM');
cfnMethod.addPropertyOverride('Integration.TimeoutInMillis', 900000); // 15 min
```

### CloudFormation Equivalent

```yaml
MyProxyResourceMethod:
  Type: 'AWS::ApiGateway::Method'
  Properties:
    Integration:
      Type: AWS_PROXY
      IntegrationHttpMethod: POST
      ResponseTransferMode: STREAM  # This enables streaming
      TimeoutInMillis: 900000        # 15 minutes
      Uri: !Sub arn:aws:apigateway:${AWS::Region}:lambda:path/2021-11-15/functions/${LambdaArn}/response-streaming-invocations
```

## Architecture with Streaming

```
Client (Browser/App)
    ↓
HTTPS Connection (kept alive)
    ↓
API Gateway REST API
    ├─ ResponseTransferMode: STREAM
    ├─ TimeoutInMillis: 900000 (15 min)
    └─ Passes through SSE events
    ↓
Lambda Function (VPC)
    ├─ RESPONSE_STREAM invoke mode
    ├─ Express.js with SSE support
    ├─ streamifyResponse() handler
    └─ Streams responses chunk-by-chunk
    ↓
AgentCore Runtime (VPC)
    └─ Streaming responses from AI models
```

## Key Features

### 1. **REST API Response Streaming (November 2024)**
- `ResponseTransferMode: STREAM` configuration
- Progressive transmission of response payloads
- Up to 15-minute timeouts (vs 29s non-streaming)
- First 10MB unrestricted; >10MB at 2MB/s
- 5-minute idle timeout (Regional/Private)
- Supports Lambda, HTTP_PROXY, and Private integrations

### 2. **Server-Sent Events (SSE)**
- Unidirectional streaming from server to client
- Standard EventSource API support
- Automatic reconnection
- Event types and data payloads

### 3. **Lambda Response Streaming**
- `RESPONSE_STREAM` invoke mode
- Chunks sent as they're generated
- No 6MB payload limit for responses
- Lower latency for first byte
- Uses `InvokeWithResponseStreaming` API

## Streaming Endpoints

### `/invoke/stream` - Streaming Agent Response

**Request:**
```bash
curl --no-buffer -X POST https://your-api-id.execute-api.us-east-1.amazonaws.com/prod/invoke/stream \
  -H "Content-Type: application/json" \
  -d '{"message":"Tell me a story","sessionId":"my-session"}'
```

**Note:** Use `--no-buffer` flag with curl to see streaming output in real-time.

**Response (Server-Sent Events):**
```
event: connected
data: {"sessionId":"my-session","streaming":true}

event: chunk
data: {"content":"Hello! "}

event: chunk
data: {"content":"I'm "}

event: chunk
data: {"content":"the "}

... more chunks ...

event: complete
data: {"sessionId":"my-session","metadata":{...}}
```

## Client Implementation Examples

### JavaScript (EventSource API)

```javascript
// Using EventSource for SSE
const apiUrl = 'https://your-api-id.execute-api.us-east-1.amazonaws.com';

// Note: EventSource only supports GET requests
// For POST with streaming, use fetch with ReadableStream

async function streamAgentResponse(message, sessionId) {
  const response = await fetch(`${apiUrl}/invoke/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ message, sessionId }),
  });

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    const chunk = decoder.decode(value);
    const lines = chunk.split('\n');

    for (const line of lines) {
      if (line.startsWith('event:')) {
        const eventType = line.substring(7).trim();
        console.log('Event type:', eventType);
      } else if (line.startsWith('data:')) {
        const data = JSON.parse(line.substring(6));
        console.log('Data:', data);
        
        if (data.content) {
          // Display streaming content
          document.getElementById('response').textContent += data.content;
        }
      }
    }
  }
}

// Usage
streamAgentResponse('Tell me a story', 'session-123');
```

### React Component with Streaming

```typescript
import React, { useState, useEffect } from 'react';

const API_URL = 'https://your-api-id.execute-api.us-east-1.amazonaws.com';

export function StreamingChat() {
  const [message, setMessage] = useState('');
  const [response, setResponse] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [sessionId] = useState(`session-${Date.now()}`);

  const streamResponse = async () => {
    setIsStreaming(true);
    setResponse('');

    try {
      const res = await fetch(`${API_URL}/invoke/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, sessionId }),
      });

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();

      if (!reader) return;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value);
        const lines = chunk.split('\n');

        for (const line of lines) {
          if (line.startsWith('data:')) {
            try {
              const data = JSON.parse(line.substring(6));
              if (data.content) {
                setResponse(prev => prev + data.content);
              }
            } catch (e) {
              // Ignore parse errors for incomplete chunks
            }
          }
        }
      }
    } catch (error) {
      console.error('Streaming error:', error);
      setResponse('Error: Failed to stream response');
    } finally {
      setIsStreaming(false);
    }
  };

  return (
    <div className="streaming-chat">
      <input
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder="Ask something..."
        disabled={isStreaming}
      />
      <button onClick={streamResponse} disabled={isStreaming}>
        {isStreaming ? 'Streaming...' : 'Send'}
      </button>
      <div className="response-area">
        {response}
        {isStreaming && <span className="cursor">|</span>}
      </div>
    </div>
  );
}
```

### Python with Streaming

```python
import requests
import json

API_URL = 'https://your-api-id.execute-api.us-east-1.amazonaws.com'

def stream_agent_response(message, session_id):
    response = requests.post(
        f'{API_URL}/invoke/stream',
        json={'message': message, 'sessionId': session_id},
        stream=True  # Enable streaming
    )
    
    for line in response.iter_lines():
        if line:
            line_str = line.decode('utf-8')
            
            if line_str.startswith('event:'):
                event_type = line_str[7:].strip()
                print(f'Event: {event_type}')
            
            elif line_str.startswith('data:'):
                try:
                    data = json.loads(line_str[6:])
                    if 'content' in data:
                        print(data['content'], end='', flush=True)
                except json.JSONDecodeError:
                    pass

# Usage
stream_agent_response('Tell me about AI', 'session-123')
```

### curl with Streaming

```bash
# -N disables buffering for immediate display
curl -N -X POST https://your-api-id.execute-api.us-east-1.amazonaws.com/invoke/stream \
  -H "Content-Type: application/json" \
  -d '{
    "message": "Tell me a long story",
    "sessionId": "my-session-123"
  }'
```

## Event Types

The streaming endpoint emits these event types:

### 1. `connected`
**When:** Connection established
**Data:**
```json
{
  "sessionId": "session-xxx",
  "streaming": true
}
```

### 2. `chunk`
**When:** Each piece of content is ready
**Data:**
```json
{
  "content": "word or phrase "
}
```

### 3. `complete`
**When:** Response finished
**Data:**
```json
{
  "sessionId": "session-xxx",
  "metadata": {
    "runtimeId": "...",
    "timestamp": "...",
    "vpcMode": true,
    "streamingEnabled": true
  }
}
```

### 4. `error`
**When:** Error occurs
**Data:**
```json
{
  "error": "error message"
}
```

## Lambda Configuration

The Lambda function is configured for streaming:

```typescript
// CDK Configuration
const functionUrl = agentInvokerLambda.addFunctionUrl({
  authType: lambda.FunctionUrlAuthType.AWS_IAM,
  invokeMode: lambda.InvokeMode.RESPONSE_STREAM,  // Enable streaming
});
```

## Comparison: Regular vs Streaming

| Aspect | Regular (`/invoke`) | Streaming (`/invoke/stream`) |
|--------|---------------------|------------------------------|
| Response Type | JSON | Server-Sent Events |
| Latency | Wait for full response | First chunk immediately |
| User Experience | Loading spinner | Progressive display |
| Payload Limit | 6MB | No practical limit |
| Use Case | Short responses | Long responses, real-time |
| Client Complexity | Simple | Moderate |

## Performance Benefits

### 1. **Lower Time to First Byte (TTFB)**
- Streaming: ~100-200ms
- Regular: Wait for entire response

### 2. **Better User Experience**
- Users see response building in real-time
- Perceived latency is much lower
- Can stop reading early if satisfied

### 3. **Large Responses**
- No 6MB Lambda response limit
- Stream gigabytes if needed
- Memory efficient

## Testing Streaming

### Quick Test
```bash
./test-api-gateway.sh
# Includes streaming tests
```

### Manual Test
```bash
API_URL="https://your-api-id.execute-api.us-east-1.amazonaws.com"

# Test streaming endpoint
curl -N -X POST $API_URL/invoke/stream \
  -H "Content-Type: application/json" \
  -d '{"message":"Count to 10 slowly"}'

# You should see chunks appear progressively
```

### Browser Test
```html
<!DOCTYPE html>
<html>
<head>
  <title>Streaming Test</title>
</head>
<body>
  <button onclick="testStreaming()">Test Streaming</button>
  <div id="response"></div>

  <script>
    async function testStreaming() {
      const responseDiv = document.getElementById('response');
      responseDiv.textContent = '';

      const response = await fetch('YOUR_API_URL/invoke/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Tell me a story' })
      });

      const reader = response.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value);
        const lines = chunk.split('\n');

        for (const line of lines) {
          if (line.startsWith('data:')) {
            try {
              const data = JSON.parse(line.substring(6));
              if (data.content) {
                responseDiv.textContent += data.content;
              }
            } catch (e) {}
          }
        }
      }
    }
  </script>
</body>
</html>
```

## Troubleshooting

### Streaming not working

**Issue:** Getting full response at once instead of streaming

**Solutions:**
1. Check Lambda invoke mode is `RESPONSE_STREAM`
2. Verify API Gateway isn't buffering (check CORS headers)
3. Ensure client isn't buffering (use `-N` in curl)
4. Check Content-Type is `text/event-stream`

### Connection drops

**Issue:** Stream disconnects prematurely

**Solutions:**
1. Check Lambda timeout (increase if needed)
2. Verify VPC connectivity is stable
3. Check client timeout settings
4. Monitor CloudWatch for errors

### High latency between chunks

**Issue:** Chunks arrive slowly

**Solutions:**
1. Reduce delay in Lambda (currently 50ms for demo)
2. Check VPC endpoint performance
3. Monitor Lambda execution time
4. Optimize agent runtime response time

## Cost Impact

**Streaming vs Regular:**
- API Gateway: Same cost per request
- Lambda: Billed for actual execution time
- Data transfer: Same per GB

**Benefits:**
- Better user experience (no cost increase)
- Can handle larger responses
- More efficient for long-running operations

## Production Considerations

### 1. **Error Handling**
- Always send `error` event before closing
- Include error details for debugging
- Log errors to CloudWatch

### 2. **Connection Management**
- Handle client disconnections gracefully
- Clean up resources on disconnect
- Monitor active connections

### 3. **Rate Limiting**
- Streaming connections count against limits
- Consider per-client connection limits
- Monitor concurrent streams

### 4. **Monitoring**
- Track streaming vs regular requests
- Monitor chunk delivery times
- Alert on failed streams

## Resources

- [Lambda Response Streaming](https://docs.aws.amazon.com/lambda/latest/dg/configuration-response-streaming.html)
- [API Gateway Streaming](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop.html)
- [Server-Sent Events Specification](https://html.spec.whatwg.org/multipage/server-sent-events.html)
- [EventSource API](https://developer.mozilla.org/en-US/docs/Web/API/EventSource)

---

**Version**: 4.0 (Streaming Enabled)  
**Last Updated**: December 2025  
**Feature**: API Gateway Streaming (November 2024)

