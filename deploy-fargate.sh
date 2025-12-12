#!/bin/bash

# Build and deploy Fargate application to ECR
# This script builds the Docker image and pushes it to ECR

set -e

echo "🚀 Building and Deploying Fargate Application"
echo "=============================================="
echo ""

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

# Get AWS region
REGION=${AWS_REGION:-us-east-1}
STACK_NAME="AgentcorePocStack"

echo -e "${BLUE}📍 Using region: $REGION${NC}"
echo ""

# Get ECR repository URI from CloudFormation
echo "📋 Getting ECR repository URI from stack..."
REPOSITORY_URI=$(aws cloudformation describe-stacks \
  --stack-name $STACK_NAME \
  --region $REGION \
  --query "Stacks[0].Outputs[?OutputKey=='FargateRepositoryUri'].OutputValue" \
  --output text 2>/dev/null || echo "")

if [ -z "$REPOSITORY_URI" ]; then
    echo -e "${RED}❌ Could not find Fargate repository URI. Have you deployed the stack?${NC}"
    echo "   Run: cdk deploy"
    exit 1
fi

echo -e "${GREEN}✓ Found repository: $REPOSITORY_URI${NC}"
echo ""

# Parse repository details
ACCOUNT_ID=$(echo $REPOSITORY_URI | cut -d'.' -f1)
REPOSITORY_NAME=$(echo $REPOSITORY_URI | cut -d'/' -f2)

# Login to ECR
echo "🔐 Logging in to Amazon ECR..."
aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin $ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com

if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Successfully logged in to ECR${NC}"
else
    echo -e "${RED}❌ Failed to login to ECR${NC}"
    exit 1
fi
echo ""

# Build Docker image
echo "🔨 Building Docker image..."
cd fargate

docker build -t agentcore-fargate-app:latest -f Dockerfile ..

if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Docker image built successfully${NC}"
else
    echo -e "${RED}❌ Failed to build Docker image${NC}"
    exit 1
fi
echo ""

# Tag image for ECR
echo "🏷️  Tagging image for ECR..."
docker tag agentcore-fargate-app:latest $REPOSITORY_URI:latest
docker tag agentcore-fargate-app:latest $REPOSITORY_URI:$(date +%Y%m%d-%H%M%S)

echo -e "${GREEN}✓ Image tagged${NC}"
echo ""

# Push to ECR
echo "📤 Pushing image to ECR..."
docker push $REPOSITORY_URI:latest

if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Image pushed successfully${NC}"
else
    echo -e "${RED}❌ Failed to push image${NC}"
    exit 1
fi
echo ""

# Push timestamped version
echo "📤 Pushing timestamped version..."
docker push $REPOSITORY_URI:$(date +%Y%m%d-%H%M%S)
echo ""

# Get ECS details
echo "📋 Getting ECS service details..."
CLUSTER_NAME=$(aws cloudformation describe-stacks \
  --stack-name $STACK_NAME \
  --region $REGION \
  --query "Stacks[0].Outputs[?OutputKey=='EcsClusterName'].OutputValue" \
  --output text 2>/dev/null || echo "")

SERVICE_NAME=$(aws cloudformation describe-stacks \
  --stack-name $STACK_NAME \
  --region $REGION \
  --query "Stacks[0].Outputs[?OutputKey=='FargateServiceName'].OutputValue" \
  --output text 2>/dev/null || echo "")

if [ -n "$CLUSTER_NAME" ] && [ -n "$SERVICE_NAME" ]; then
    echo -e "${GREEN}✓ Found ECS service: $SERVICE_NAME in cluster $CLUSTER_NAME${NC}"
    echo ""
    
    # Force new deployment
    echo "🔄 Forcing new deployment to pick up new image..."
    aws ecs update-service \
      --cluster $CLUSTER_NAME \
      --service $SERVICE_NAME \
      --force-new-deployment \
      --region $REGION > /dev/null
    
    if [ $? -eq 0 ]; then
        echo -e "${GREEN}✓ Service update initiated${NC}"
        echo ""
        echo -e "${YELLOW}ℹ️  The new deployment will take 2-3 minutes to complete${NC}"
        echo ""
        echo "Monitor deployment status:"
        echo "  aws ecs describe-services --cluster $CLUSTER_NAME --services $SERVICE_NAME --region $REGION"
        echo ""
        echo "View service logs:"
        echo "  aws logs tail /ecs/agentcore-fargate --follow --region $REGION"
    else
        echo -e "${RED}❌ Failed to update service${NC}"
    fi
else
    echo -e "${YELLOW}⚠️  Could not find ECS service details${NC}"
fi

echo ""
echo -e "${GREEN}✅ Deployment complete!${NC}"
echo ""
echo "Next steps:"
echo "1. Wait for ECS tasks to reach RUNNING state (2-3 minutes)"
echo "2. Test the HTTP_PROXY API endpoint"
echo ""
echo "Get the API URL:"
echo "  aws cloudformation describe-stacks --stack-name $STACK_NAME --region $REGION --query \"Stacks[0].Outputs[?OutputKey=='HttpProxyApiUrl'].OutputValue\" --output text"

