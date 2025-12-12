# API Gateway Integration Guide

## Overview

This deployment includes an **HTTP API Gateway** that provides a public REST API endpoint, proxying requests to your private VPC Lambda function. This architecture keeps your AgentCore runtime completely private while exposing a secure, scalable HTTP interface.

## Architecture

```
┌────────────────────────────────────────────────────────────────┐
│                       Public Internet                           │
│                                                                 │
│                 ┌─────────────────────┐                        │
│                 │   Client Request    │                        │
│                 │  (Web/Mobile/CLI)   │                        │
│                 └──────────┬──────────┘                        │
│                            │                                    │
│                            │ HTTPS                              │
│                            ▼                                    │
│              ┌─────────────────────────────┐                   │
│              │   API Gateway (HTTP API)    │                   │
│              │   - Public endpoint         │                   │
│              │   - CORS enabled            │                   │
│              │   - HTTP_PROXY integration  │                   │
│              └──────────────┬──────────────┘                   │
└─────────────────────────────┼──────────────────────────────────┘
                              │ Invokes
                              ▼
┌────────────────────────────────────────────────────────────────┐
│                          AWS VPC                                │
│                      (Private Network)                          │
│                                                                 │
│              ┌──────────────────────────────┐                  │
│              │   Lambda Function            │                  │
│              │   (Express.js)               │                  │
│              │   - Private subnet           │                  │
│              │   - No public IP             │                  │
│              │   - GET /health              │                  │
│              │   - POST /invoke             │                  │
│              │   - GET /runtime/info        │                  │
│              └────────────┬─────────────────┘                  │
│                           │ via VPC Endpoint                    │
│                           ▼                                     │
│              ┌──────────────────────────────┐                  │
│              │   AgentCore Runtime          │                  │
│              │   (Docker Container)         │                  │
│              │   - Private subnet           │                  │
│              │   - No public IP             │                  │
│              │   - Bedrock Models           │                  │
│              └──────────────────────────────┘                  │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

## Key Features

### 1. **HTTP API Gateway (API Gateway v2)**
- ✅ Fully managed, serverless
- ✅ Auto-scaling
- ✅ Built-in monitoring
- ✅ Lower cost than REST API Gateway
- ✅ Native HTTP proxy support

### 2. **HTTP_PROXY Integration**
- Direct Lambda integration
- Payload format version 2.0
- Automatic request/response transformation
- Express.js-friendly

### 3. **CORS Configuration**
- Pre-configured CORS headers
- Supports common HTTP methods
- 1-day cache for preflight requests
- Customizable origins

### 4. **Security**
- TLS 1.2+ encryption
- Lambda in private VPC
- No public access to backend
- Ready for API keys/authorizers

## API Endpoints

### Base URL
Your API Gateway URL will be in the format:
```
https://{api-id}.execute-api.{region}.amazonaws.com
```

Get it from stack outputs:
```bash
aws cloudformation describe-stacks \
  --stack-name AgentcorePocStack \
  --query "Stacks[0].Outputs[?OutputKey=='ApiGatewayUrl'].OutputValue" \
  --output text
```

### Available Endpoints

#### 1. Health Check
```bash
GET /health

Response:
{
  "status": "healthy",
  "timestamp": "2025-12-12T...",
  "runtime": "runtime-id",
  "region": "us-east-1",
  "vpcMode": true
}
```

Example:
```bash
curl https://your-api-id.execute-api.us-east-1.amazonaws.com/health
```

#### 2. Invoke Agent
```bash
POST /invoke
Content-Type: application/json

Body:
{
  "message": "Your question here",
  "sessionId": "optional-session-id",
  "userId": "optional-user-id"
}

Response:
{
  "success": true,
  "sessionId": "session-xxx",
  "response": "Agent response text",
  "metadata": {
    "runtimeId": "...",
    "timestamp": "...",
    "vpcMode": true,
    "memoryEnabled": true
  }
}
```

Example:
```bash
curl -X POST https://your-api-id.execute-api.us-east-1.amazonaws.com/invoke \
  -H "Content-Type: application/json" \
  -d '{
    "message": "What is AWS Lambda?",
    "sessionId": "my-session-123",
    "userId": "user-456"
  }'
```

#### 3. Runtime Information
```bash
GET /runtime/info

Response:
{
  "runtimeId": "...",
  "endpointName": "DEFAULT",
  "region": "us-east-1",
  "memoryEnabled": true,
  "vpcMode": true,
  "timestamp": "..."
}
```

Example:
```bash
curl https://your-api-id.execute-api.us-east-1.amazonaws.com/runtime/info
```

#### 4. Session History
```bash
GET /session/{sessionId}

Response:
{
  "sessionId": "...",
  "message": "Session history retrieval...",
  "memoryArn": "..."
}
```

Example:
```bash
curl https://your-api-id.execute-api.us-east-1.amazonaws.com/session/my-session-123
```

## Testing

### Quick Test Script
```bash
./test-api-gateway.sh
```

This runs comprehensive tests including:
- Health checks
- Agent invocations
- Session continuity
- CORS configuration
- Error handling
- Response times

### Manual Testing

**1. Test health endpoint:**
```bash
API_URL="https://your-api-id.execute-api.us-east-1.amazonaws.com"
curl $API_URL/health | jq '.'
```

**2. Test agent invocation:**
```bash
curl -X POST $API_URL/invoke \
  -H "Content-Type: application/json" \
  -d '{"message":"Hello, agent!"}' | jq '.'
```

**3. Test with session:**
```bash
SESSION_ID="user-123-$(date +%s)"

# First message
curl -X POST $API_URL/invoke \
  -H "Content-Type: application/json" \
  -d "{\"message\":\"My name is Alice\",\"sessionId\":\"$SESSION_ID\"}" | jq '.'

# Follow-up message
curl -X POST $API_URL/invoke \
  -H "Content-Type: application/json" \
  -d "{\"message\":\"What is my name?\",\"sessionId\":\"$SESSION_ID\"}" | jq '.'
```

## Frontend Integration Examples

### JavaScript/TypeScript (Fetch API)

```typescript
const API_URL = 'https://your-api-id.execute-api.us-east-1.amazonaws.com';

async function invokeAgent(message: string, sessionId?: string) {
  const response = await fetch(`${API_URL}/invoke`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message,
      sessionId: sessionId || `session-${Date.now()}`,
      userId: 'current-user-id',
    }),
  });

  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }

  return await response.json();
}

// Usage
const result = await invokeAgent('What is AWS?', 'my-session');
console.log(result.response);
```

### Python (requests)

```python
import requests

API_URL = 'https://your-api-id.execute-api.us-east-1.amazonaws.com'

def invoke_agent(message, session_id=None):
    response = requests.post(
        f'{API_URL}/invoke',
        json={
            'message': message,
            'sessionId': session_id or f'session-{int(time.time())}',
            'userId': 'current-user-id'
        }
    )
    response.raise_for_status()
    return response.json()

# Usage
result = invoke_agent('What is AWS?', 'my-session')
print(result['response'])
```

### React Component

```typescript
import React, { useState } from 'react';

const API_URL = 'https://your-api-id.execute-api.us-east-1.amazonaws.com';

export function AgentChat() {
  const [message, setMessage] = useState('');
  const [response, setResponse] = useState('');
  const [sessionId] = useState(`session-${Date.now()}`);
  const [loading, setLoading] = useState(false);

  const sendMessage = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/invoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, sessionId }),
      });
      const data = await res.json();
      setResponse(data.response);
    } catch (error) {
      console.error('Error:', error);
      setResponse('Error communicating with agent');
    }
    setLoading(false);
  };

  return (
    <div>
      <input
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder="Ask something..."
      />
      <button onClick={sendMessage} disabled={loading}>
        {loading ? 'Sending...' : 'Send'}
      </button>
      {response && <div className="response">{response}</div>}
    </div>
  );
}
```

## Adding Authentication

### Option 1: API Keys

Add to CDK stack:
```typescript
const apiKey = httpApi.addApiKey('ApiKey', {
  apiKeyName: 'agentcore-api-key',
});

// Associate with usage plan
const usagePlan = httpApi.addUsagePlan('UsagePlan', {
  name: 'Standard',
  throttle: {
    rateLimit: 100,
    burstLimit: 200,
  },
  quota: {
    limit: 10000,
    period: apigateway.Period.MONTH,
  },
});

usagePlan.addApiKey(apiKey);
```

Usage:
```bash
curl -H "x-api-key: YOUR_API_KEY" $API_URL/invoke
```

### Option 2: JWT Authorizer (Cognito)

```typescript
const authorizer = new apigateway.HttpJwtAuthorizer('JwtAuthorizer', {
  jwtAudience: ['your-audience'],
  jwtIssuer: 'https://cognito-idp.region.amazonaws.com/pool-id',
});

httpApi.addRoutes({
  path: '/invoke',
  methods: [apigateway.HttpMethod.POST],
  integration: lambdaIntegration,
  authorizer,
});
```

### Option 3: Lambda Authorizer

```typescript
const authorizerFunction = new lambda.Function(this, 'Authorizer', {
  // ... authorizer logic
});

const authorizer = new apigateway.HttpLambdaAuthorizer('LambdaAuthorizer', {
  authorizerName: 'CustomAuthorizer',
  handler: authorizerFunction,
});
```

## Custom Domain Name

### 1. Create Certificate in ACM
```bash
aws acm request-certificate \
  --domain-name api.yourdomain.com \
  --validation-method DNS \
  --region us-east-1
```

### 2. Add to CDK Stack
```typescript
const domainName = new apigateway.DomainName(this, 'CustomDomain', {
  domainName: 'api.yourdomain.com',
  certificate: acm.Certificate.fromCertificateArn(
    this,
    'Certificate',
    'arn:aws:acm:...'
  ),
});

httpApi.addDomainName('DomainMapping', {
  domainName,
});
```

### 3. Update DNS
Point `api.yourdomain.com` to the API Gateway domain name (from DomainName resource).

## Monitoring and Logging

### CloudWatch Metrics

API Gateway automatically provides:
- Request count
- Latency (4xx, 5xx errors)
- Integration latency
- Data processed

View in CloudWatch:
```bash
aws cloudwatch get-metric-statistics \
  --namespace AWS/ApiGateway \
  --metric-name Count \
  --dimensions Name=ApiId,Value=YOUR_API_ID \
  --start-time 2025-12-12T00:00:00Z \
  --end-time 2025-12-12T23:59:59Z \
  --period 3600 \
  --statistics Sum
```

### Access Logs

Enable in CDK:
```typescript
const logGroup = new logs.LogGroup(this, 'ApiLogs', {
  retention: logs.RetentionDays.ONE_WEEK,
});

const stage = httpApi.defaultStage as apigateway.HttpStage;
stage.node.defaultChild.accessLogSettings = {
  destinationArn: logGroup.logGroupArn,
  format: JSON.stringify({
    requestId: '$context.requestId',
    ip: '$context.identity.sourceIp',
    requestTime: '$context.requestTime',
    httpMethod: '$context.httpMethod',
    routeKey: '$context.routeKey',
    status: '$context.status',
    protocol: '$context.protocol',
    responseLength: '$context.responseLength',
  }),
};
```

## Rate Limiting and Throttling

### Add Throttling
```typescript
const stage = httpApi.defaultStage as apigateway.HttpStage;
stage.throttle({
  rateLimit: 100,    // requests per second
  burstLimit: 200,   // max concurrent requests
});
```

### Per-Route Throttling
```typescript
httpApi.addRoutes({
  path: '/invoke',
  methods: [apigateway.HttpMethod.POST],
  integration: lambdaIntegration,
  throttle: {
    rateLimit: 50,
    burstLimit: 100,
  },
});
```

## Cost Estimation

### API Gateway HTTP API Pricing

**Requests:**
- First 300M requests/month: $1.00 per million
- Next 700M requests/month: $0.90 per million
- Over 1B requests/month: $0.80 per million

**Data Transfer:**
- $0.09 per GB out

**Example (100K requests/day):**
- Requests: 3M/month = $3.00
- Data transfer (10KB avg): 30GB = $2.70
- **Total:** ~$5.70/month

### Lambda Pricing
- Requests: $0.20 per 1M requests
- Duration: $0.0000166667 per GB-second
- 100K requests/day @ 500ms, 512MB:
  - Requests: ~$0.60/month
  - Compute: ~$6.50/month
  - **Total:** ~$7.10/month

## Troubleshooting

### 502 Bad Gateway
**Cause:** Lambda function error or timeout

**Solutions:**
1. Check Lambda logs in CloudWatch
2. Verify Lambda has VPC connectivity
3. Increase Lambda timeout
4. Check security groups

### 504 Gateway Timeout
**Cause:** Lambda timeout (> 30 seconds)

**Solutions:**
1. Increase Lambda timeout setting
2. Optimize Lambda code
3. Check VPC endpoint connectivity

### CORS Errors
**Cause:** Missing or incorrect CORS headers

**Solutions:**
1. Verify CORS configuration in CDK
2. Check preflight requests (OPTIONS)
3. Ensure `Access-Control-Allow-Origin` is set

### High Latency
**Possible causes:**
- Cold Lambda starts
- VPC endpoint latency
- AgentCore runtime delays

**Solutions:**
1. Enable Lambda provisioned concurrency
2. Optimize Lambda code
3. Monitor VPC endpoint performance

## Production Checklist

- [ ] Enable access logging
- [ ] Set up CloudWatch alarms
- [ ] Configure throttling
- [ ] Add authentication (API keys/JWT)
- [ ] Set up custom domain
- [ ] Enable X-Ray tracing
- [ ] Configure WAF rules
- [ ] Set up backup and DR
- [ ] Document API endpoints
- [ ] Create runbooks
- [ ] Load test the API
- [ ] Set up cost alerts

## Next Steps

1. **Add Authentication** - Secure your API
2. **Custom Domain** - Use your own domain name
3. **API Documentation** - Generate OpenAPI spec
4. **SDK Generation** - Create client libraries
5. **Rate Limiting** - Protect from abuse
6. **Caching** - Reduce backend calls
7. **Monitoring** - Set up dashboards and alerts

## Resources

- [API Gateway HTTP API Documentation](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api.html)
- [Lambda Integration](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-integrations-lambda.html)
- [CORS Configuration](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-cors.html)

---

**Version**: 3.0 (API Gateway + VPC)  
**Last Updated**: December 2025

