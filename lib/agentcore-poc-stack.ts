import * as cdk from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import * as agentcore from '@aws-cdk/aws-bedrock-agentcore-alpha';
import * as bedrock from '@aws-cdk/aws-bedrock-alpha';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';

export class AgentcorePocStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // ============================================
    // 1. Create VPC for Private Network
    // ============================================
    const vpc = new ec2.Vpc(this, 'AgentCoreVpc', {
      vpcName: 'agentcore-vpc',
      maxAzs: 2,
      natGateways: 1, // Keep costs down, use 2+ for production
      subnetConfiguration: [
        {
          name: 'Public',
          subnetType: ec2.SubnetType.PUBLIC,
          cidrMask: 24,
        },
        {
          name: 'Private',
          subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS,
          cidrMask: 24,
        },
        {
          name: 'Isolated',
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
          cidrMask: 24,
        },
      ],
    });

    // ============================================
    // 2. Create VPC Endpoints for AWS Services
    // ============================================
    
    // VPC Endpoint for Bedrock Runtime (for model invocations)
    const bedrockRuntimeEndpoint = vpc.addInterfaceEndpoint('BedrockRuntimeEndpoint', {
      service: ec2.InterfaceVpcEndpointAwsService.BEDROCK_RUNTIME,
      privateDnsEnabled: true,
      subnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
    });

    // VPC Endpoint for Bedrock Agent Runtime (for agent operations)
    const bedrockAgentRuntimeEndpoint = vpc.addInterfaceEndpoint('BedrockAgentRuntimeEndpoint', {
      service: ec2.InterfaceVpcEndpointAwsService.BEDROCK_AGENT_RUNTIME,
      privateDnsEnabled: true,
      subnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
    });

    // ECR VPC Endpoints (for pulling container images)
    const ecrApiEndpoint = vpc.addInterfaceEndpoint('EcrApiEndpoint', {
      service: ec2.InterfaceVpcEndpointAwsService.ECR,
      privateDnsEnabled: true,
      subnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
    });

    const ecrDkrEndpoint = vpc.addInterfaceEndpoint('EcrDkrEndpoint', {
      service: ec2.InterfaceVpcEndpointAwsService.ECR_DOCKER,
      privateDnsEnabled: true,
      subnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
    });

    // S3 Gateway Endpoint (for ECR layers and logs)
    const s3Endpoint = vpc.addGatewayEndpoint('S3Endpoint', {
      service: ec2.GatewayVpcEndpointAwsService.S3,
      subnets: [{ subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS }],
    });

    // CloudWatch Logs Endpoint
    vpc.addInterfaceEndpoint('CloudWatchLogsEndpoint', {
      service: ec2.InterfaceVpcEndpointAwsService.CLOUDWATCH_LOGS,
      privateDnsEnabled: true,
      subnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
    });

    // ============================================
    // 3. Security Groups
    // ============================================
    
    // Security group for the agent runtime
    const runtimeSecurityGroup = new ec2.SecurityGroup(this, 'RuntimeSecurityGroup', {
      vpc,
      description: 'Security group for AgentCore Runtime',
      allowAllOutbound: true,
    });

    // Security group for the Lambda function
    const lambdaSecurityGroup = new ec2.SecurityGroup(this, 'LambdaSecurityGroup', {
      vpc,
      description: 'Security group for Lambda invoking AgentCore',
      allowAllOutbound: true,
    });

    // Allow Lambda to communicate with VPC endpoints
    lambdaSecurityGroup.addEgressRule(
      ec2.Peer.ipv4(vpc.vpcCidrBlock),
      ec2.Port.tcp(443),
      'Allow HTTPS to VPC endpoints'
    );

    // ============================================
    // 4. Create ECR Repository for Agent Runtime
    // ============================================
    const agentRepository = new ecr.Repository(this, 'AgentRepository', {
      repositoryName: 'typescript-agent-runtime',
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      emptyOnDelete: true,
      imageScanOnPush: true,
    });

    new cdk.CfnOutput(this, 'AgentRepositoryUri', {
      value: agentRepository.repositoryUri,
      description: 'ECR Repository URI for the TypeScript agent',
      exportName: 'TypeScriptAgentRepositoryUri',
    });

    // ============================================
    // 5. Create Memory for Agent Conversations
    // ============================================
    const agentMemory = new agentcore.Memory(this, 'AgentMemory', {
      memoryName: 'typescript_agent_memory',
      description: 'Memory storage for TypeScript agent conversations and context',
      expirationDuration: cdk.Duration.days(90),
      memoryStrategies: [
        agentcore.MemoryStrategy.usingBuiltInSummarization(),
        agentcore.MemoryStrategy.usingBuiltInSemantic(),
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
    // 6. Create Code Interpreter in VPC
    // ============================================
    const codeInterpreter = new agentcore.CodeInterpreterCustom(this, 'CodeInterpreter', {
      codeInterpreterCustomName: 'typescript_code_interpreter',
      description: 'Code interpreter for executing Python code snippets',
      networkConfiguration: agentcore.CodeInterpreterNetworkConfiguration.usingVpc(this, {
        vpc,
        vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      }),
    });

    new cdk.CfnOutput(this, 'CodeInterpreterArn', {
      value: codeInterpreter.codeInterpreterArn,
      description: 'ARN of the Code Interpreter',
    });

    // ============================================
    // 7. Create Browser Tool in VPC
    // ============================================
    const browserTool = new agentcore.BrowserCustom(this, 'BrowserTool', {
      browserCustomName: 'typescript_browser_tool',
      description: 'Browser tool for web interactions',
      networkConfiguration: agentcore.BrowserNetworkConfiguration.usingVpc(this, {
        vpc,
        vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      }),
    });

    new cdk.CfnOutput(this, 'BrowserArn', {
      value: browserTool.browserArn,
      description: 'ARN of the Browser Tool',
    });

    // ============================================
    // 8. Create Agent Runtime in VPC
    // ============================================
    const runtime = new agentcore.Runtime(this, 'AgentRuntime', {
      runtimeName: 'typescript_agent_runtime',
      description: 'TypeScript-based agent runtime in VPC for secure access',
      agentRuntimeArtifact: agentcore.AgentRuntimeArtifact.fromEcrRepository(
        agentRepository,
        'latest'
      ),
      networkConfiguration: agentcore.RuntimeNetworkConfiguration.usingVpc(this, {
        vpc,
        vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
        securityGroups: [runtimeSecurityGroup],
      }),
    });

    // Grant runtime permission to invoke Bedrock models
    bedrock.BedrockFoundationModel.ANTHROPIC_CLAUDE_3_5_SONNET_V2_0.grantInvoke(runtime);
    bedrock.BedrockFoundationModel.ANTHROPIC_CLAUDE_3_5_HAIKU_V1_0.grantInvoke(runtime);

    // Grant runtime access to memory
    agentMemory.grantRead(runtime);
    agentMemory.grantWrite(runtime);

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
    // 9. Create Gateway for External Integrations
    // ============================================
    const gateway = new agentcore.Gateway(this, 'AgentGateway', {
      gatewayName: 'typescript-agent-gateway',
      description: 'Gateway for external tool integrations',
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
    // 10. Create Lambda Function to Invoke Agent
    // ============================================
    const agentInvokerLambda = new lambdaNodejs.NodejsFunction(this, 'AgentInvokerLambda', {
      functionName: 'agentcore-invoker',
      description: 'Lambda function to invoke AgentCore runtime via VPC',
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'handler',
      entry: 'lambda/agent-invoker/index.ts',
      timeout: cdk.Duration.seconds(30),
      memorySize: 512,
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [lambdaSecurityGroup],
      environment: {
        RUNTIME_ID: runtime.agentRuntimeId,
        RUNTIME_ENDPOINT_NAME: 'DEFAULT',
        AWS_REGION: cdk.Stack.of(this).region,
        MEMORY_ARN: agentMemory.memoryArn,
      },
      bundling: {
        minify: true,
        sourceMap: true,
        externalModules: [
          '@aws-sdk/client-bedrock-agentcore',
          '@aws-sdk/client-bedrock-runtime',
        ],
      },
      logRetention: logs.RetentionDays.ONE_WEEK,
    });

    // Grant Lambda permission to invoke the runtime
    runtime.grantInvoke(agentInvokerLambda);

    // Grant Lambda permission to use memory
    agentMemory.grantRead(agentInvokerLambda);
    agentMemory.grantWrite(agentInvokerLambda);

    // Grant Lambda permission to invoke Bedrock Agent Runtime through VPC endpoint
    agentInvokerLambda.addToRolePolicy(new iam.PolicyStatement({
      actions: [
        'bedrock-agentcore:InvokeRuntime',
        'bedrock-agentcore:GetRuntime',
      ],
      resources: [runtime.agentRuntimeArn],
    }));

    new cdk.CfnOutput(this, 'LambdaFunctionName', {
      value: agentInvokerLambda.functionName,
      description: 'Name of the Lambda function that invokes the agent',
    });

    new cdk.CfnOutput(this, 'LambdaFunctionArn', {
      value: agentInvokerLambda.functionArn,
      description: 'ARN of the Lambda function',
    });

    // ============================================
    // 11. Create REST API Gateway with Streaming Support
    // ============================================
    
    // Create REST API with streaming support (November 2025 feature)
    // Reference: https://aws.amazon.com/blogs/compute/building-responsive-apis-with-amazon-api-gateway-response-streaming/
    const restApi = new apigateway.RestApi(this, 'AgentCoreRestApi', {
      restApiName: 'agentcore-streaming-api',
      description: 'REST API Gateway for AgentCore with response streaming support',
      deployOptions: {
        stageName: 'prod',
        throttlingRateLimit: 100,
        throttlingBurstLimit: 200,
        loggingLevel: apigateway.MethodLoggingLevel.INFO,
        dataTraceEnabled: true,
        metricsEnabled: true,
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

    // Create Lambda integration with response streaming enabled
    // Use AWS_PROXY integration with STREAM response transfer mode
    const streamingIntegration = new apigateway.LambdaIntegration(agentInvokerLambda, {
      proxy: true,
      allowTestInvoke: true,
      timeout: cdk.Duration.minutes(15), // Max timeout for streaming
    });

    // Add proxy resource to handle all paths
    const proxyResource = restApi.root.addProxy({
      defaultIntegration: streamingIntegration,
      anyMethod: true,
    });

    // Override the integration to enable streaming using L1 construct
    const cfnMethod = proxyResource.anyMethod?.node.defaultChild as apigateway.CfnMethod;

    // Access the integration and set responseTransferMode to STREAM
    if (cfnMethod) {
      cfnMethod.addPropertyOverride('Integration.ResponseTransferMode', 'STREAM');
      cfnMethod.addPropertyOverride('Integration.TimeoutInMillis', 900000); // 15 minutes
    }

    // Configure Lambda for streaming responses
    // Lambda must use streamifyResponse handler for streaming
    const functionUrl = agentInvokerLambda.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.AWS_IAM,
      invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
    });

    // Grant API Gateway permission to invoke Lambda
    agentInvokerLambda.grantInvoke(new iam.ServicePrincipal('apigateway.amazonaws.com'));

    // Output API Gateway URL
    new cdk.CfnOutput(this, 'ApiGatewayUrl', {
      value: restApi.url,
      description: 'REST API Gateway endpoint URL (with streaming support)',
      exportName: 'AgentCoreApiUrl',
    });

    new cdk.CfnOutput(this, 'ApiGatewayId', {
      value: restApi.restApiId,
      description: 'REST API Gateway ID',
    });

    new cdk.CfnOutput(this, 'LambdaFunctionUrl', {
      value: functionUrl.url,
      description: 'Lambda Function URL (direct access with streaming)',
    });

    // Example curl commands
    new cdk.CfnOutput(this, 'ApiUsageExamples', {
      value: [
        'Test the API with streaming:',
        `1. Health check: curl ${restApi.url}health`,
        `2. Invoke agent: curl -X POST ${restApi.url}invoke -H "Content-Type: application/json" -d '{"message":"Hello!"}'`,
        `3. Stream response: curl --no-buffer -X POST ${restApi.url}invoke/stream -H "Content-Type: application/json" -d '{"message":"Tell me a story"}'`,
        `4. Runtime info: curl ${restApi.url}runtime/info`,
        '',
        'Streaming enabled - responses use Server-Sent Events (SSE)',
        'Note: Use --no-buffer with curl to see streaming in real-time',
      ].join('\n'),
      description: 'REST API Gateway usage examples with streaming',
    });

    // ============================================
    // 12. VPC and Networking Outputs
    // ============================================
    new cdk.CfnOutput(this, 'VpcId', {
      value: vpc.vpcId,
      description: 'VPC ID',
      exportName: 'AgentCoreVpcId',
    });

    new cdk.CfnOutput(this, 'VpcCidr', {
      value: vpc.vpcCidrBlock,
      description: 'VPC CIDR Block',
    });

    new cdk.CfnOutput(this, 'BedrockRuntimeVpcEndpointId', {
      value: bedrockRuntimeEndpoint.vpcEndpointId,
      description: 'Bedrock Runtime VPC Endpoint ID',
    });

    new cdk.CfnOutput(this, 'BedrockAgentRuntimeVpcEndpointId', {
      value: bedrockAgentRuntimeEndpoint.vpcEndpointId,
      description: 'Bedrock Agent Runtime VPC Endpoint ID',
    });

    // ============================================
    // 13. Deployment Instructions
    // ============================================
    new cdk.CfnOutput(this, 'DeploymentInstructions', {
      value: [
        'VPC-based deployment with API Gateway:',
        '1. Build and push Docker image to ECR',
        `   aws ecr get-login-password --region ${cdk.Stack.of(this).region} | docker login --username AWS --password-stdin ${agentRepository.repositoryUri}`,
        '   cd agent-runtime && docker build -t typescript-agent-runtime .',
        `   docker tag typescript-agent-runtime:latest ${agentRepository.repositoryUri}:latest`,
        `   docker push ${agentRepository.repositoryUri}:latest`,
        '2. Update stack: cdk deploy',
        '3. Test via HTTP API:',
        `   curl ${restApi.url}health`,
        `   curl --no-buffer -X POST ${restApi.url}invoke -d '{"message":"Hello"}'`,
        '4. All backend traffic stays within VPC via VPC endpoints',
        '5. Streaming mode enabled with ResponseTransferMode: STREAM',
      ].join('\n'),
      description: 'VPC deployment instructions with REST API Gateway streaming',
    });

    // ============================================
    // 14. Tags for Resource Organization
    // ============================================
    cdk.Tags.of(this).add('Project', 'AgentCore-POC');
    cdk.Tags.of(this).add('Environment', 'Development');
    cdk.Tags.of(this).add('ManagedBy', 'CDK');
    cdk.Tags.of(this).add('NetworkType', 'VPC-Private');
  }
}
