#!/bin/bash

# Test script for VPC-based Lambda AgentCore Invoker
# This script tests the Lambda function that invokes the AgentCore runtime

set -e

echo "🧪 Testing VPC-based AgentCore Lambda Invoker"
echo "=============================================="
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

# Get Lambda function name from stack outputs
echo "📋 Getting Lambda function name..."
FUNCTION_NAME=$(aws cloudformation describe-stacks \
  --stack-name $STACK_NAME \
  --region $REGION \
  --query "Stacks[0].Outputs[?OutputKey=='LambdaFunctionName'].OutputValue" \
  --output text 2>/dev/null || echo "")

if [ -z "$FUNCTION_NAME" ]; then
    echo -e "${RED}❌ Could not find Lambda function. Have you deployed the stack?${NC}"
    echo "   Run: cdk deploy"
    exit 1
fi

echo -e "${GREEN}✓ Found Lambda function: $FUNCTION_NAME${NC}"
echo ""

# Test 1: Health Check
echo -e "${YELLOW}Test 1: Health Check${NC}"
echo "-------------------"
cat > /tmp/health-payload.json <<EOF
{
  "httpMethod": "GET",
  "path": "/health",
  "headers": {
    "Content-Type": "application/json"
  }
}
EOF

echo "Invoking health endpoint..."
aws lambda invoke \
  --function-name $FUNCTION_NAME \
  --region $REGION \
  --payload file:///tmp/health-payload.json \
  /tmp/health-response.json > /dev/null 2>&1

if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Health check successful${NC}"
    echo "Response:"
    cat /tmp/health-response.json | jq '.'
else
    echo -e "${RED}✗ Health check failed${NC}"
fi
echo ""

# Test 2: Runtime Info
echo -e "${YELLOW}Test 2: Runtime Info${NC}"
echo "--------------------"
cat > /tmp/info-payload.json <<EOF
{
  "httpMethod": "GET",
  "path": "/runtime/info",
  "headers": {
    "Content-Type": "application/json"
  }
}
EOF

echo "Getting runtime info..."
aws lambda invoke \
  --function-name $FUNCTION_NAME \
  --region $REGION \
  --payload file:///tmp/info-payload.json \
  /tmp/info-response.json > /dev/null 2>&1

if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Runtime info retrieved${NC}"
    echo "Response:"
    cat /tmp/info-response.json | jq '.'
else
    echo -e "${RED}✗ Runtime info failed${NC}"
fi
echo ""

# Test 3: Simple Agent Invocation
echo -e "${YELLOW}Test 3: Agent Invocation${NC}"
echo "------------------------"
SESSION_ID="test-session-$(date +%s)"

cat > /tmp/invoke-payload.json <<EOF
{
  "httpMethod": "POST",
  "path": "/invoke",
  "headers": {
    "Content-Type": "application/json"
  },
  "body": "{\"message\":\"Hello! Can you introduce yourself?\",\"sessionId\":\"$SESSION_ID\",\"userId\":\"test-user\"}"
}
EOF

echo "Invoking agent with message: 'Hello! Can you introduce yourself?'"
echo "Session ID: $SESSION_ID"
echo ""

aws lambda invoke \
  --function-name $FUNCTION_NAME \
  --region $REGION \
  --payload file:///tmp/invoke-payload.json \
  /tmp/invoke-response.json > /dev/null 2>&1

if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Agent invocation successful${NC}"
    echo "Response:"
    cat /tmp/invoke-response.json | jq '.'
else
    echo -e "${RED}✗ Agent invocation failed${NC}"
    cat /tmp/invoke-response.json
fi
echo ""

# Test 4: Follow-up Message (Same Session)
echo -e "${YELLOW}Test 4: Follow-up Message (Testing Memory)${NC}"
echo "-------------------------------------------"

cat > /tmp/followup-payload.json <<EOF
{
  "httpMethod": "POST",
  "path": "/invoke",
  "headers": {
    "Content-Type": "application/json"
  },
  "body": "{\"message\":\"What did I just ask you?\",\"sessionId\":\"$SESSION_ID\",\"userId\":\"test-user\"}"
}
EOF

echo "Sending follow-up message to test memory..."
echo "Using same session ID: $SESSION_ID"
echo ""

aws lambda invoke \
  --function-name $FUNCTION_NAME \
  --region $REGION \
  --payload file:///tmp/followup-payload.json \
  /tmp/followup-response.json > /dev/null 2>&1

if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Follow-up message successful${NC}"
    echo "Response:"
    cat /tmp/followup-response.json | jq '.'
else
    echo -e "${RED}✗ Follow-up message failed${NC}"
    cat /tmp/followup-response.json
fi
echo ""

# Test 5: Check Lambda Logs
echo -e "${YELLOW}Test 5: Lambda Logs${NC}"
echo "-------------------"
echo "Recent Lambda logs:"
aws logs tail /aws/lambda/$FUNCTION_NAME \
  --region $REGION \
  --since 5m \
  --format short 2>/dev/null || echo "Could not retrieve logs"

echo ""

# Test 6: VPC Connectivity Check
echo -e "${YELLOW}Test 6: VPC Configuration${NC}"
echo "-------------------------"
echo "Checking Lambda VPC configuration..."

VPC_CONFIG=$(aws lambda get-function-configuration \
  --function-name $FUNCTION_NAME \
  --region $REGION \
  --query 'VpcConfig' 2>/dev/null)

if [ ! -z "$VPC_CONFIG" ]; then
    echo -e "${GREEN}✓ Lambda is deployed in VPC${NC}"
    echo "$VPC_CONFIG" | jq '.'
else
    echo -e "${RED}✗ Lambda is not in VPC${NC}"
fi
echo ""

# Summary
echo "═══════════════════════════════════"
echo -e "${BLUE}Test Summary${NC}"
echo "═══════════════════════════════════"
echo ""
echo "Stack: $STACK_NAME"
echo "Region: $REGION"
echo "Function: $FUNCTION_NAME"
echo "Session ID: $SESSION_ID"
echo ""
echo "All tests completed!"
echo ""
echo -e "${YELLOW}Next Steps:${NC}"
echo "1. Check CloudWatch Logs for detailed execution traces"
echo "2. Monitor VPC Flow Logs for network traffic"
echo "3. Review agent responses for quality"
echo "4. Test with more complex queries"
echo ""
echo "View logs:"
echo "  aws logs tail /aws/lambda/$FUNCTION_NAME --follow"
echo ""
echo "Get VPC info:"
echo "  aws cloudformation describe-stacks --stack-name $STACK_NAME \\"
echo "    --query 'Stacks[0].Outputs[?contains(OutputKey, \`VPC\`)]'"
echo ""

# Cleanup temp files
rm -f /tmp/health-payload.json /tmp/health-response.json
rm -f /tmp/info-payload.json /tmp/info-response.json
rm -f /tmp/invoke-payload.json /tmp/invoke-response.json
rm -f /tmp/followup-payload.json /tmp/followup-response.json

echo -e "${GREEN}✅ Testing complete!${NC}"

