import * as cdk from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import * as agentcore from '@aws-cdk/aws-bedrock-agentcore-alpha';
import * as bedrock from '@aws-cdk/aws-bedrock-alpha';
import * as ecr from 'aws-cdk-lib/aws-ecr';

export class AgentcorePocStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // ============================================
    // 1. Create ECR Repository for Agent Runtime
    // ============================================
    const agentRepository = new ecr.Repository(this, 'AgentRepository', {
      repositoryName: 'typescript-agent-runtime',
      removalPolicy: cdk.RemovalPolicy.DESTROY, // Be careful in production!
      emptyOnDelete: true,
      imageScanOnPush: true,
    });

    // Output the repository URI for easy reference
    new cdk.CfnOutput(this, 'AgentRepositoryUri', {
      value: agentRepository.repositoryUri,
      description: 'ECR Repository URI for the TypeScript agent',
      exportName: 'TypeScriptAgentRepositoryUri',
    });

    // ============================================
    // 2. Create Memory for Agent Conversations
    // ============================================
    const agentMemory = new agentcore.Memory(this, 'AgentMemory', {
      memoryName: 'typescript_agent_memory',
      description: 'Memory storage for TypeScript agent conversations and context',
      expirationDuration: cdk.Duration.days(90),
      memoryStrategies: [
        // Use built-in summarization strategy
        agentcore.MemoryStrategy.usingBuiltInSummarization(),
        // Use semantic memory for better context retrieval
        agentcore.MemoryStrategy.usingBuiltInSemantic(),
        // Track user preferences
        agentcore.MemoryStrategy.usingUserPreference({
          name: 'UserPreferences',
          namespaces: ['/agent/users/{actorId}/preferences'],
        }),
      ],
    });

    new cdk.CfnOutput(this, 'MemoryArn', {
      value: agentMemory.memoryArn,
      description: 'ARN of the AgentCore Memory',
    });

    // ============================================
    // 3. Create Code Interpreter (Custom Tool)
    // ============================================
    const codeInterpreter = new agentcore.CodeInterpreterCustom(this, 'CodeInterpreter', {
      codeInterpreterCustomName: 'typescript_code_interpreter',
      description: 'Code interpreter for executing Python code snippets',
    });

    new cdk.CfnOutput(this, 'CodeInterpreterArn', {
      value: codeInterpreter.codeInterpreterArn,
      description: 'ARN of the Code Interpreter',
    });

    // ============================================
    // 4. Create Browser Tool
    // ============================================
    const browserTool = new agentcore.BrowserCustom(this, 'BrowserTool', {
      browserCustomName: 'typescript_browser_tool',
      description: 'Browser tool for web interactions',
    });

    new cdk.CfnOutput(this, 'BrowserArn', {
      value: browserTool.browserArn,
      description: 'ARN of the Browser Tool',
    });

    // ============================================
    // 5. Create Agent Runtime
    // ============================================
    // Note: You need to build and push the Docker image to ECR first
    // Run these commands after deploying:
    // 1. aws ecr get-login-password --region <region> | docker login --username AWS --password-stdin <account-id>.dkr.ecr.<region>.amazonaws.com
    // 2. cd agent-runtime
    // 3. docker build -t typescript-agent-runtime .
    // 4. docker tag typescript-agent-runtime:latest <repository-uri>:latest
    // 5. docker push <repository-uri>:latest

    const runtime = new agentcore.Runtime(this, 'AgentRuntime', {
      runtimeName: 'typescript_agent_runtime',
      description: 'TypeScript-based agent runtime for Bedrock AgentCore',
      agentRuntimeArtifact: agentcore.AgentRuntimeArtifact.fromEcrRepository(
        agentRepository,
        'latest'
      ),
      networkConfiguration: agentcore.RuntimeNetworkConfiguration.usingPublicNetwork(),
    });

    // Grant the runtime permission to invoke Bedrock models
    // The grantInvoke method grants the runtime's execution role permission to invoke models
    bedrock.BedrockFoundationModel.ANTHROPIC_CLAUDE_3_5_SONNET_V2_0.grantInvoke(runtime);
    bedrock.BedrockFoundationModel.ANTHROPIC_CLAUDE_3_5_HAIKU_V1_0.grantInvoke(runtime);

    new cdk.CfnOutput(this, 'RuntimeArn', {
      value: runtime.agentRuntimeArn,
      description: 'ARN of the Agent Runtime',
    });

    new cdk.CfnOutput(this, 'RuntimeId', {
      value: runtime.agentRuntimeId,
      description: 'ID of the Agent Runtime - use this to invoke the runtime',
    });

    new cdk.CfnOutput(this, 'RuntimeName', {
      value: runtime.agentRuntimeName,
      description: 'Name of the Agent Runtime',
    });

    // ============================================
    // 6. Create Gateway for External Integrations
    // ============================================
    const gateway = new agentcore.Gateway(this, 'AgentGateway', {
      gatewayName: 'typescript-agent-gateway',
      description: 'Gateway for external tool integrations',
      // Gateway uses default MCP protocol configuration
    });

    new cdk.CfnOutput(this, 'GatewayArn', {
      value: gateway.gatewayArn,
      description: 'ARN of the Agent Gateway',
    });

    new cdk.CfnOutput(this, 'GatewayId', {
      value: gateway.gatewayId,
      description: 'ID of the Agent Gateway',
    });

    // ============================================
    // 7. Output Important Information
    // ============================================
    new cdk.CfnOutput(this, 'DeploymentInstructions', {
      value: [
        'To deploy the agent runtime:',
        '1. Build and push Docker image to ECR',
        `   aws ecr get-login-password --region ${cdk.Stack.of(this).region} | docker login --username AWS --password-stdin ${agentRepository.repositoryUri}`,
        '   cd agent-runtime && docker build -t typescript-agent-runtime .',
        `   docker tag typescript-agent-runtime:latest ${agentRepository.repositoryUri}:latest`,
        `   docker push ${agentRepository.repositoryUri}:latest`,
        '2. Update the runtime to use the new image',
        '3. Test your agent using the runtime endpoint',
      ].join('\n'),
      description: 'Instructions to deploy the agent',
    });

    // ============================================
    // 8. Tags for Resource Organization
    // ============================================
    cdk.Tags.of(this).add('Project', 'AgentCore-POC');
    cdk.Tags.of(this).add('Environment', 'Development');
    cdk.Tags.of(this).add('ManagedBy', 'CDK');
  }
}
