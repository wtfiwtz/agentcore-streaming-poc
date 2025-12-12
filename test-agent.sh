#!/bin/bash

# Test script for the TypeScript Agent
# This script invokes the agent runtime endpoint

set -e

echo "🧪 Testing Bedrock AgentCore Agent"
echo "=================================="
echo ""

# Get AWS region
REGION=${AWS_REGION:-us-east-1}
STACK_NAME="AgentcorePocStack"

# Get runtime endpoint from stack outputs
ENDPOINT_URL=$(aws cloudformation describe-stacks \
  --stack-name $STACK_NAME \
  --region $REGION \
  --query "Stacks[0].Outputs[?OutputKey=='RuntimeEndpointUrl'].OutputValue" \
  --output text 2>/dev/null || echo "")

if [ -z "$ENDPOINT_URL" ]; then
    echo "❌ Could not find RuntimeEndpointUrl. Have you deployed the CDK stack?"
    exit 1
fi

echo "📍 Runtime Endpoint: $ENDPOINT_URL"
echo ""

# Test messages
TEST_MESSAGES=(
  "Hello, how are you?"
  "What can you help me with?"
  "What's the weather like?"
)

for i in "${!TEST_MESSAGES[@]}"; do
  MESSAGE="${TEST_MESSAGES[$i]}"
  echo "Test $((i+1)): $MESSAGE"
  echo "---"
  
  # Create request payload
  REQUEST_PAYLOAD=$(cat <<EOF
{
  "sessionId": "test-session-$(date +%s)",
  "input": "$MESSAGE",
  "context": {
    "timestamp": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  }
}
EOF
)
  
  # Make the request (you'll need to implement the actual API call based on your setup)
  echo "Request: $REQUEST_PAYLOAD"
  echo ""
  
  # Note: Actual invocation would use AWS SDK or signed HTTP requests
  # This is a placeholder for the test structure
  
  echo ""
done

echo "✅ Test script complete"
echo ""
echo "Note: To actually test the agent, use the AWS SDK or AWS CLI with proper IAM credentials"

