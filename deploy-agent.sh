#!/bin/bash

# Bedrock AgentCore - Agent Deployment Script
# This script builds and deploys the TypeScript agent to ECR

set -e

echo "🚀 Bedrock AgentCore Agent Deployment"
echo "======================================"
echo ""

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Check if AWS CLI is installed
if ! command -v aws &> /dev/null; then
    echo -e "${RED}❌ AWS CLI is not installed. Please install it first.${NC}"
    exit 1
fi

# Check if Docker is running
if ! docker info &> /dev/null; then
    echo -e "${RED}❌ Docker is not running. Please start Docker.${NC}"
    exit 1
fi

# Get AWS region
REGION=${AWS_REGION:-us-east-1}
echo -e "${YELLOW}📍 Using region: $REGION${NC}"

# Get stack outputs
echo "📋 Getting stack information..."
STACK_NAME="AgentcorePocStack"

REPOSITORY_URI=$(aws cloudformation describe-stacks \
  --stack-name $STACK_NAME \
  --region $REGION \
  --query "Stacks[0].Outputs[?OutputKey=='AgentRepositoryUri'].OutputValue" \
  --output text 2>/dev/null || echo "")

if [ -z "$REPOSITORY_URI" ]; then
    echo -e "${RED}❌ Could not find AgentRepositoryUri. Have you deployed the CDK stack?${NC}"
    echo "   Run: cdk deploy"
    exit 1
fi

echo -e "${GREEN}✓ Found repository: $REPOSITORY_URI${NC}"

# Login to ECR
echo ""
echo "🔐 Logging in to ECR..."
aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin $REPOSITORY_URI

# Build Docker image
echo ""
echo "🔨 Building Docker image..."
cd agent-runtime
docker build -t typescript-agent-runtime .

if [ $? -ne 0 ]; then
    echo -e "${RED}❌ Docker build failed${NC}"
    exit 1
fi

echo -e "${GREEN}✓ Docker image built successfully${NC}"

# Tag image
echo ""
echo "🏷️  Tagging image..."
docker tag typescript-agent-runtime:latest $REPOSITORY_URI:latest
docker tag typescript-agent-runtime:latest $REPOSITORY_URI:$(date +%Y%m%d-%H%M%S)

# Push to ECR
echo ""
echo "⬆️  Pushing image to ECR..."
docker push $REPOSITORY_URI:latest

if [ $? -ne 0 ]; then
    echo -e "${RED}❌ Docker push failed${NC}"
    exit 1
fi

echo -e "${GREEN}✓ Image pushed successfully${NC}"

# Return to root directory
cd ..

echo ""
echo -e "${GREEN}✅ Agent deployment complete!${NC}"
echo ""
echo "Next steps:"
echo "1. Update the CDK stack to deploy the runtime: cdk deploy"
echo "2. Check the runtime status in the AWS Console"
echo "3. Test your agent using the runtime endpoint"
echo ""
echo "Repository URI: $REPOSITORY_URI"

