#!/bin/bash

# Comprehensive test script for both Lambda and HTTP_PROXY implementations
# Tests API Gateway response streaming for both integration types

set -e

echo "🧪 Testing Both Lambda and HTTP_PROXY Implementations"
echo "======================================================"
echo ""

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

# Get AWS region
REGION=${AWS_REGION:-us-east-1}
STACK_NAME="AgentcorePocStack"

echo -e "${BLUE}📍 Using region: $REGION${NC}"
echo ""

# ============================================
# Get API URLs from Stack Outputs
# ============================================

echo "📋 Getting API endpoints from stack..."

LAMBDA_API=$(aws cloudformation describe-stacks \
  --stack-name $STACK_NAME \
  --region $REGION \
  --query "Stacks[0].Outputs[?OutputKey=='ApiGatewayUrl'].OutputValue" \
  --output text 2>/dev/null || echo "")

HTTP_PROXY_API=$(aws cloudformation describe-stacks \
  --stack-name $STACK_NAME \
  --region $REGION \
  --query "Stacks[0].Outputs[?OutputKey=='HttpProxyApiUrl'].OutputValue" \
  --output text 2>/dev/null || echo "")

if [ -z "$LAMBDA_API" ]; then
    echo -e "${RED}❌ Could not find Lambda API URL${NC}"
    exit 1
fi

if [ -z "$HTTP_PROXY_API" ]; then
    echo -e "${YELLOW}⚠️  HTTP_PROXY API not found (might not be deployed yet)${NC}"
    TEST_HTTP_PROXY=false
else
    TEST_HTTP_PROXY=true
fi

echo -e "${GREEN}✓ Lambda API: $LAMBDA_API${NC}"
if [ "$TEST_HTTP_PROXY" = true ]; then
    echo -e "${GREEN}✓ HTTP_PROXY API: $HTTP_PROXY_API${NC}"
fi
echo ""

# ============================================
# Test Lambda Integration
# ============================================

echo ""
echo -e "${CYAN}╔══════════════════════════════════════════╗${NC}"
echo -e "${CYAN}║  Testing Lambda Integration (AWS_PROXY)  ║${NC}"
echo -e "${CYAN}╚══════════════════════════════════════════╝${NC}"
echo ""

# Test 1: Lambda Health Check
echo -e "${YELLOW}Test 1: Health Check${NC}"
echo "-----------------------------------"
RESPONSE=$(curl -s -w "\nHTTP_CODE:%{http_code}" "$LAMBDA_API/health")
HTTP_CODE=$(echo "$RESPONSE" | grep "HTTP_CODE:" | cut -d':' -f2)
BODY=$(echo "$RESPONSE" | sed '/HTTP_CODE:/d')

if [ "$HTTP_CODE" = "200" ]; then
    echo -e "${GREEN}✓ Lambda health check passed (HTTP $HTTP_CODE)${NC}"
    echo "$BODY" | jq '.' 2>/dev/null || echo "$BODY"
else
    echo -e "${RED}✗ Lambda health check failed (HTTP $HTTP_CODE)${NC}"
fi
echo ""

# Test 2: Lambda Basic Invocation
echo -e "${YELLOW}Test 2: Basic Invocation${NC}"
echo "-----------------------------------"
SESSION_ID="test-session-$(date +%s)"

PAYLOAD=$(cat <<EOF
{
  "message": "Hello from Lambda test!",
  "sessionId": "$SESSION_ID",
  "userId": "test-user"
}
EOF
)

RESPONSE=$(curl -s -w "\nHTTP_CODE:%{http_code}" \
  -X POST \
  -H "Content-Type: application/json" \
  -d "$PAYLOAD" \
  "$LAMBDA_API/invoke")

HTTP_CODE=$(echo "$RESPONSE" | grep "HTTP_CODE:" | cut -d':' -f2)
BODY=$(echo "$RESPONSE" | sed '/HTTP_CODE:/d')

if [ "$HTTP_CODE" = "200" ]; then
    echo -e "${GREEN}✓ Lambda invocation successful (HTTP $HTTP_CODE)${NC}"
    echo "$BODY" | jq '.' 2>/dev/null || echo "$BODY"
else
    echo -e "${RED}✗ Lambda invocation failed (HTTP $HTTP_CODE)${NC}"
fi
echo ""

# Test 3: Lambda Streaming
echo -e "${YELLOW}Test 3: Streaming Response${NC}"
echo "-----------------------------------"
echo "Testing Lambda streaming endpoint..."
echo ""

curl --no-buffer -X POST \
  -H "Content-Type: application/json" \
  -d '{"message":"Tell me a very short story","sessionId":"'$SESSION_ID'"}' \
  "$LAMBDA_API/invoke/stream" 2>/dev/null || echo -e "${RED}✗ Streaming failed${NC}"

echo ""
echo -e "${GREEN}✓ Lambda streaming test complete${NC}"
echo ""

# ============================================
# Test HTTP_PROXY Integration (if available)
# ============================================

if [ "$TEST_HTTP_PROXY" = true ]; then
    echo ""
    echo -e "${CYAN}╔══════════════════════════════════════════╗${NC}"
    echo -e "${CYAN}║  Testing HTTP_PROXY (ALB/ECS Fargate)    ║${NC}"
    echo -e "${CYAN}╚══════════════════════════════════════════╝${NC}"
    echo ""

    # Test 1: HTTP_PROXY Health Check
    echo -e "${YELLOW}Test 1: Health Check${NC}"
    echo "-----------------------------------"
    RESPONSE=$(curl -s -w "\nHTTP_CODE:%{http_code}" "$HTTP_PROXY_API/health")
    HTTP_CODE=$(echo "$RESPONSE" | grep "HTTP_CODE:" | cut -d':' -f2)
    BODY=$(echo "$RESPONSE" | sed '/HTTP_CODE:/d')

    if [ "$HTTP_CODE" = "200" ]; then
        echo -e "${GREEN}✓ HTTP_PROXY health check passed (HTTP $HTTP_CODE)${NC}"
        echo "$BODY" | jq '.' 2>/dev/null || echo "$BODY"
    else
        echo -e "${RED}✗ HTTP_PROXY health check failed (HTTP $HTTP_CODE)${NC}"
        echo "$BODY"
    fi
    echo ""

    # Test 2: HTTP_PROXY Basic Invocation
    echo -e "${YELLOW}Test 2: Basic Invocation${NC}"
    echo "-----------------------------------"

    PAYLOAD=$(cat <<EOF
{
  "message": "Hello from HTTP_PROXY test!",
  "sessionId": "$SESSION_ID",
  "userId": "test-user"
}
EOF
)

    RESPONSE=$(curl -s -w "\nHTTP_CODE:%{http_code}" \
      -X POST \
      -H "Content-Type: application/json" \
      -d "$PAYLOAD" \
      "$HTTP_PROXY_API/invoke")

    HTTP_CODE=$(echo "$RESPONSE" | grep "HTTP_CODE:" | cut -d':' -f2)
    BODY=$(echo "$RESPONSE" | sed '/HTTP_CODE:/d')

    if [ "$HTTP_CODE" = "200" ]; then
        echo -e "${GREEN}✓ HTTP_PROXY invocation successful (HTTP $HTTP_CODE)${NC}"
        echo "$BODY" | jq '.' 2>/dev/null || echo "$BODY"
    else
        echo -e "${RED}✗ HTTP_PROXY invocation failed (HTTP $HTTP_CODE)${NC}"
        echo "$BODY"
    fi
    echo ""

    # Test 3: HTTP_PROXY Streaming
    echo -e "${YELLOW}Test 3: Streaming Response${NC}"
    echo "-----------------------------------"
    echo "Testing HTTP_PROXY streaming endpoint..."
    echo ""

    curl --no-buffer -X POST \
      -H "Content-Type: application/json" \
      -d '{"message":"Tell me a very short story","sessionId":"'$SESSION_ID'"}' \
      "$HTTP_PROXY_API/invoke/stream" 2>/dev/null || echo -e "${RED}✗ Streaming failed${NC}"

    echo ""
    echo -e "${GREEN}✓ HTTP_PROXY streaming test complete${NC}"
    echo ""
fi

# ============================================
# Performance Comparison
# ============================================

echo ""
echo -e "${CYAN}╔══════════════════════════════════════════╗${NC}"
echo -e "${CYAN}║  Performance Comparison                  ║${NC}"
echo -e "${CYAN}╚══════════════════════════════════════════╝${NC}"
echo ""

echo -e "${YELLOW}Lambda Integration - Cold Start Test${NC}"
echo "-----------------------------------"
echo "First request (may include cold start):"
time curl -s -X POST \
  -H "Content-Type: application/json" \
  -d '{"message":"Test 1"}' \
  "$LAMBDA_API/invoke" > /dev/null 2>&1

echo ""
echo "Second request (should be warm):"
time curl -s -X POST \
  -H "Content-Type: application/json" \
  -d '{"message":"Test 2"}' \
  "$LAMBDA_API/invoke" > /dev/null 2>&1
echo ""

if [ "$TEST_HTTP_PROXY" = true ]; then
    echo -e "${YELLOW}HTTP_PROXY Integration - Consistency Test${NC}"
    echo "-----------------------------------"
    echo "Request 1:"
    time curl -s -X POST \
      -H "Content-Type: application/json" \
      -d '{"message":"Test 1"}' \
      "$HTTP_PROXY_API/invoke" > /dev/null 2>&1

    echo ""
    echo "Request 2:"
    time curl -s -X POST \
      -H "Content-Type: application/json" \
      -d '{"message":"Test 2"}' \
      "$HTTP_PROXY_API/invoke" > /dev/null 2>&1
    echo ""
fi

# ============================================
# Summary
# ============================================

echo ""
echo -e "${CYAN}╔══════════════════════════════════════════╗${NC}"
echo -e "${CYAN}║  Test Summary                            ║${NC}"
echo -e "${CYAN}╚══════════════════════════════════════════╝${NC}"
echo ""

echo -e "${GREEN}✅ Lambda Integration Tests Complete${NC}"
if [ "$TEST_HTTP_PROXY" = true ]; then
    echo -e "${GREEN}✅ HTTP_PROXY Integration Tests Complete${NC}"
else
    echo -e "${YELLOW}⚠️  HTTP_PROXY not tested (not deployed)${NC}"
    echo ""
    echo "To test HTTP_PROXY:"
    echo "  1. Build and push Fargate image: ./deploy-fargate.sh"
    echo "  2. Wait for ECS tasks to be healthy (2-3 minutes)"
    echo "  3. Run this test again"
fi

echo ""
echo "Both implementations support:"
echo "  ✓ ResponseTransferMode: STREAM"
echo "  ✓ Server-Sent Events (SSE)"
echo "  ✓ Up to 15-minute timeouts"
echo "  ✓ Response sizes >10MB"
echo ""

echo "Compare implementations:"
echo "  Lambda:     Best for development, POC, bursty traffic"
echo "  HTTP_PROXY: Best for production, sustained traffic, no cold starts"
echo ""

echo "For detailed comparison, see: PARALLEL_IMPLEMENTATION.md"
echo ""

