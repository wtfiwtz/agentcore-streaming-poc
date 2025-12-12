#!/bin/bash

# Test script for API Gateway with VPC Lambda backend and streaming support
# Tests the public REST API Gateway with ResponseTransferMode: STREAM
# Reference: https://aws.amazon.com/blogs/compute/building-responsive-apis-with-amazon-api-gateway-response-streaming/

set -e

echo "🧪 Testing REST API Gateway with Response Streaming"
echo "====================================================="
echo ""

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;36m'
NC='\033[0m' # No Color

# Get AWS region
REGION=${AWS_REGION:-us-east-1}
STACK_NAME="AgentcorePocStack"

echo -e "${BLUE}📍 Using region: $REGION${NC}"
echo ""

# Get API Gateway URL from stack outputs
echo "📋 Getting API Gateway URL..."
API_URL=$(aws cloudformation describe-stacks \
  --stack-name $STACK_NAME \
  --region $REGION \
  --query "Stacks[0].Outputs[?OutputKey=='ApiGatewayUrl'].OutputValue" \
  --output text 2>/dev/null || echo "")

if [ -z "$API_URL" ]; then
    echo -e "${RED}❌ Could not find API Gateway URL. Have you deployed the stack?${NC}"
    echo "   Run: cdk deploy"
    exit 1
fi

echo -e "${GREEN}✓ Found API Gateway: $API_URL${NC}"
echo ""

# Test 1: Health Check
echo -e "${YELLOW}Test 1: Health Check (GET /health)${NC}"
echo "-----------------------------------"
echo "Request: curl $API_URL/health"
echo ""

RESPONSE=$(curl -s -w "\nHTTP_CODE:%{http_code}" "$API_URL/health")
HTTP_CODE=$(echo "$RESPONSE" | grep "HTTP_CODE:" | cut -d':' -f2)
BODY=$(echo "$RESPONSE" | sed '/HTTP_CODE:/d')

if [ "$HTTP_CODE" = "200" ]; then
    echo -e "${GREEN}✓ Health check successful (HTTP $HTTP_CODE)${NC}"
    echo "Response:"
    echo "$BODY" | jq '.' 2>/dev/null || echo "$BODY"
else
    echo -e "${RED}✗ Health check failed (HTTP $HTTP_CODE)${NC}"
    echo "$BODY"
fi
echo ""

# Test 2: Runtime Info
echo -e "${YELLOW}Test 2: Runtime Info (GET /runtime/info)${NC}"
echo "----------------------------------------"
echo "Request: curl $API_URL/runtime/info"
echo ""

RESPONSE=$(curl -s -w "\nHTTP_CODE:%{http_code}" "$API_URL/runtime/info")
HTTP_CODE=$(echo "$RESPONSE" | grep "HTTP_CODE:" | cut -d':' -f2)
BODY=$(echo "$RESPONSE" | sed '/HTTP_CODE:/d')

if [ "$HTTP_CODE" = "200" ]; then
    echo -e "${GREEN}✓ Runtime info retrieved (HTTP $HTTP_CODE)${NC}"
    echo "Response:"
    echo "$BODY" | jq '.' 2>/dev/null || echo "$BODY"
else
    echo -e "${RED}✗ Runtime info failed (HTTP $HTTP_CODE)${NC}"
    echo "$BODY"
fi
echo ""

# Test 3: Agent Invocation
echo -e "${YELLOW}Test 3: Agent Invocation (POST /invoke)${NC}"
echo "---------------------------------------"
SESSION_ID="test-session-$(date +%s)"

PAYLOAD=$(cat <<EOF
{
  "message": "Hello! Can you introduce yourself?",
  "sessionId": "$SESSION_ID",
  "userId": "test-user"
}
EOF
)

echo "Request: curl -X POST $API_URL/invoke"
echo "Payload:"
echo "$PAYLOAD" | jq '.'
echo ""

RESPONSE=$(curl -s -w "\nHTTP_CODE:%{http_code}" \
  -X POST \
  -H "Content-Type: application/json" \
  -d "$PAYLOAD" \
  "$API_URL/invoke")

HTTP_CODE=$(echo "$RESPONSE" | grep "HTTP_CODE:" | cut -d':' -f2)
BODY=$(echo "$RESPONSE" | sed '/HTTP_CODE:/d')

if [ "$HTTP_CODE" = "200" ]; then
    echo -e "${GREEN}✓ Agent invocation successful (HTTP $HTTP_CODE)${NC}"
    echo "Response:"
    echo "$BODY" | jq '.' 2>/dev/null || echo "$BODY"
else
    echo -e "${RED}✗ Agent invocation failed (HTTP $HTTP_CODE)${NC}"
    echo "$BODY"
fi
echo ""

# Test 4: Streaming Response with REST API
echo -e "${YELLOW}Test 4: Streaming Response (ResponseTransferMode: STREAM)${NC}"
echo "--------------------------------------------------------"
echo "Request: curl --no-buffer -X POST $API_URL/invoke/stream"
echo "Note: This uses the November 2024 REST API streaming feature"
echo ""

STREAM_PAYLOAD=$(cat <<EOF
{
  "message": "Tell me a very short story about cloud computing",
  "sessionId": "$SESSION_ID",
  "userId": "test-user"
}
EOF
)

echo "Streaming response (watch for real-time chunks):"
echo ""

# Use --no-buffer for curl to see streaming output in real-time
curl --no-buffer -X POST \
  -H "Content-Type: application/json" \
  -d "$STREAM_PAYLOAD" \
  "$API_URL/invoke/stream" || echo -e "${RED}✗ Streaming failed${NC}"

echo ""
echo -e "${GREEN}✓ Streaming test complete${NC}"
echo ""

# Test 5: Follow-up Message
# Test 5: Follow-up Message
echo -e "${YELLOW}Test 5: Follow-up Message (Testing Session)${NC}"
echo "-------------------------------------------"

FOLLOWUP_PAYLOAD=$(cat <<EOF
{
  "message": "What did I just ask you?",
  "sessionId": "$SESSION_ID",
  "userId": "test-user"
}
EOF
)

echo "Request: curl -X POST $API_URL/invoke"
echo "Using same session ID: $SESSION_ID"
echo ""

RESPONSE=$(curl -s -w "\nHTTP_CODE:%{http_code}" \
  -X POST \
  -H "Content-Type: application/json" \
  -d "$FOLLOWUP_PAYLOAD" \
  "$API_URL/invoke")

HTTP_CODE=$(echo "$RESPONSE" | grep "HTTP_CODE:" | cut -d':' -f2)
BODY=$(echo "$RESPONSE" | sed '/HTTP_CODE:/d')

if [ "$HTTP_CODE" = "200" ]; then
    echo -e "${GREEN}✓ Follow-up message successful (HTTP $HTTP_CODE)${NC}"
    echo "Response:"
    echo "$BODY" | jq '.' 2>/dev/null || echo "$BODY"
else
    echo -e "${RED}✗ Follow-up message failed (HTTP $HTTP_CODE)${NC}"
    echo "$BODY"
fi
echo ""

# Test 6: CORS Preflight
echo -e "${YELLOW}Test 6: CORS Preflight (OPTIONS)${NC}"
echo "----------------------------------"
echo "Request: curl -X OPTIONS $API_URL/invoke"
echo ""

RESPONSE=$(curl -s -i -X OPTIONS \
  -H "Origin: https://example.com" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: Content-Type" \
  "$API_URL/invoke")

if echo "$RESPONSE" | grep -q "access-control-allow-origin"; then
    echo -e "${GREEN}✓ CORS is properly configured${NC}"
    echo "CORS Headers:"
    echo "$RESPONSE" | grep -i "access-control" | sed 's/^/  /'
else
    echo -e "${YELLOW}⚠ CORS headers not found${NC}"
fi
echo ""

# Test 7: Error Handling (404)
echo -e "${YELLOW}Test 7: Error Handling (GET /nonexistent)${NC}"
echo "-------------------------------------------"
echo "Request: curl $API_URL/nonexistent"
echo ""

RESPONSE=$(curl -s -w "\nHTTP_CODE:%{http_code}" "$API_URL/nonexistent")
HTTP_CODE=$(echo "$RESPONSE" | grep "HTTP_CODE:" | cut -d':' -f2)
BODY=$(echo "$RESPONSE" | sed '/HTTP_CODE:/d')

if [ "$HTTP_CODE" = "404" ]; then
    echo -e "${GREEN}✓ 404 handling works correctly (HTTP $HTTP_CODE)${NC}"
    echo "Response:"
    echo "$BODY" | jq '.' 2>/dev/null || echo "$BODY"
else
    echo -e "${YELLOW}⚠ Unexpected status code: HTTP $HTTP_CODE${NC}"
    echo "$BODY"
fi
echo ""

# Performance Test
echo -e "${YELLOW}Test 7: Response Time Test${NC}"
echo "--------------------------"
echo "Measuring API Gateway latency..."
echo ""

for i in {1..3}; do
    START_TIME=$(date +%s%3N)
    curl -s -o /dev/null "$API_URL/health"
    END_TIME=$(date +%s%3N)
    LATENCY=$((END_TIME - START_TIME))
    echo "  Request $i: ${LATENCY}ms"
done
echo ""

# Summary
echo "═══════════════════════════════════"
echo -e "${BLUE}Test Summary${NC}"
echo "═══════════════════════════════════"
echo ""
echo "API Gateway URL: $API_URL"
echo "Stack: $STACK_NAME"
echo "Region: $REGION"
echo "Session ID: $SESSION_ID"
echo ""
echo -e "${GREEN}✅ API Gateway testing complete!${NC}"
echo ""
echo -e "${YELLOW}Architecture:${NC}"
echo "  Internet → API Gateway → Lambda (VPC) → AgentCore Runtime (VPC)"
echo "             (Public)     (Private)       (Private - No Public IP)"
echo ""
echo -e "${YELLOW}Next Steps:${NC}"
echo "1. Use this API endpoint in your frontend applications"
echo "2. Add authentication (API keys, Cognito, etc.)"
echo "3. Set up custom domain name"
echo "4. Configure rate limiting and throttling"
echo "5. Add CloudWatch dashboards for monitoring"
echo ""
echo "Example integration:"
echo "  curl -X POST $API_URL/invoke \\"
echo "    -H 'Content-Type: application/json' \\"
echo "    -d '{\"message\":\"Your question here\",\"sessionId\":\"user-123\"}'"
echo ""

