import * as cdk from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import * as agentcore from '@aws-cdk/aws-bedrock-agentcore-alpha';
import * as bedrock from '@aws-cdk/aws-bedrock-alpha';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as ecsPatterns from 'aws-cdk-lib/aws-ecs-patterns';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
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

    // ============================================
    // 12. Create ECS Fargate Service with ALB (HTTP_PROXY Alternative)
    // ============================================
    
    // Create ECR repository for the Fargate service
    const fargateAppRepository = new ecr.Repository(this, 'FargateAppRepository', {
      repositoryName: 'agentcore-fargate-app',
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteImages: true,
      imageScanOnPush: true,
    });

    // Create ECS Cluster
    const ecsCluster = new ecs.Cluster(this, 'AgentCoreCluster', {
      clusterName: 'agentcore-cluster',
      vpc,
      containerInsights: true,
    });

    // Create security group for ALB
    const albSecurityGroup = new ec2.SecurityGroup(this, 'AlbSecurityGroup', {
      vpc,
      description: 'Security group for Application Load Balancer',
      allowAllOutbound: true,
    });

    // Allow HTTP traffic from anywhere to ALB
    albSecurityGroup.addIngressRule(
      ec2.Peer.anyIpv4(),
      ec2.Port.tcp(80),
      'Allow HTTP from anywhere'
    );

    // Create security group for Fargate service
    const fargateSecurityGroup = new ec2.SecurityGroup(this, 'FargateSecurityGroup', {
      vpc,
      description: 'Security group for Fargate service',
      allowAllOutbound: true,
    });

    // Allow traffic from ALB to Fargate
    fargateSecurityGroup.addIngressRule(
      albSecurityGroup,
      ec2.Port.tcp(8080),
      'Allow traffic from ALB'
    );

    // Allow Fargate to access AgentCore Runtime
    runtimeSecurityGroup.addIngressRule(
      fargateSecurityGroup,
      ec2.Port.tcp(443),
      'Allow Fargate to access AgentCore Runtime'
    );

    // Create task definition
    const fargateTaskDefinition = new ecs.FargateTaskDefinition(this, 'FargateTaskDef', {
      memoryLimitMiB: 1024,
      cpu: 512,
      family: 'agentcore-fargate-task',
    });

    // Grant Bedrock permissions to task role
    fargateTaskDefinition.taskRole.addManagedPolicy(
      iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonBedrockFullAccess')
    );

    // Add container to task definition
    const fargateContainer = fargateTaskDefinition.addContainer('AgentCoreApp', {
      containerName: 'agentcore-app',
      image: ecs.ContainerImage.fromEcrRepository(fargateAppRepository, 'latest'),
      logging: ecs.LogDrivers.awsLogs({
        streamPrefix: 'agentcore-fargate',
        logRetention: logs.RetentionDays.ONE_WEEK,
      }),
      environment: {
        RUNTIME_ID: runtime.agentRuntimeId,
        RUNTIME_ENDPOINT_NAME: 'DEFAULT',
        AWS_REGION: cdk.Stack.of(this).region,
        PORT: '8080',
      },
      portMappings: [
        {
          containerPort: 8080,
          protocol: ecs.Protocol.TCP,
        },
      ],
      healthCheck: {
        command: ['CMD-SHELL', 'curl -f http://localhost:8080/health || exit 1'],
        interval: cdk.Duration.seconds(30),
        timeout: cdk.Duration.seconds(5),
        retries: 3,
        startPeriod: cdk.Duration.seconds(60),
      },
    });

    // Create Application Load Balancer
    const alb = new elbv2.ApplicationLoadBalancer(this, 'AgentCoreAlb', {
      vpc,
      internetFacing: true,
      loadBalancerName: 'agentcore-alb',
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroup: albSecurityGroup,
    });

    // Create target group
    const targetGroup = new elbv2.ApplicationTargetGroup(this, 'FargateTargetGroup', {
      vpc,
      port: 8080,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      healthCheck: {
        path: '/health',
        interval: cdk.Duration.seconds(30),
        timeout: cdk.Duration.seconds(5),
        healthyThresholdCount: 2,
        unhealthyThresholdCount: 3,
      },
      deregistrationDelay: cdk.Duration.seconds(30),
    });

    // Add listener to ALB
    const listener = alb.addListener('HttpListener', {
      port: 80,
      protocol: elbv2.ApplicationProtocol.HTTP,
      defaultTargetGroups: [targetGroup],
    });

    // Create Fargate Service
    const fargateService = new ecs.FargateService(this, 'FargateService', {
      cluster: ecsCluster,
      taskDefinition: fargateTaskDefinition,
      serviceName: 'agentcore-fargate-service',
      desiredCount: 1, // Start with 1, increase for production
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [fargateSecurityGroup],
      assignPublicIp: false,
      healthCheckGracePeriod: cdk.Duration.seconds(60),
    });

    // Attach Fargate service to target group
    fargateService.attachToApplicationTargetGroup(targetGroup);

    // Note: For HTTP_PROXY integration with ALB, we have two options:
    // 1. Use VPC Link with NLB -> ALB (private)
    // 2. Use public ALB with HTTP integration (simpler for POC)
    // We'll use option 2 for simplicity (ALB is internet-facing)

    // ============================================
    // 13. Create Second REST API with HTTP_PROXY Integration
    // ============================================
    
    const httpProxyApi = new apigateway.RestApi(this, 'AgentCoreHttpProxyApi', {
      restApiName: 'agentcore-http-proxy-api',
      description: 'REST API Gateway with HTTP_PROXY streaming to ALB/ECS',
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

    // Create HTTP_PROXY integration to ALB (internet-facing)
    const httpProxyIntegration = new apigateway.Integration({
      type: apigateway.IntegrationType.HTTP_PROXY,
      integrationHttpMethod: 'ANY',
      uri: `http://${alb.loadBalancerDnsName}/{proxy}`,
      options: {
        connectionType: apigateway.ConnectionType.INTERNET,
        requestParameters: {
          'integration.request.path.proxy': 'method.request.path.proxy',
        },
      },
    });

    // Add proxy resource for HTTP_PROXY
    const httpProxyResource = httpProxyApi.root.addProxy({
      anyMethod: false,
    });

    // Add ANY method with HTTP_PROXY integration
    const httpProxyMethod = httpProxyResource.addMethod('ANY', httpProxyIntegration, {
      requestParameters: {
        'method.request.path.proxy': true,
      },
    });

    // Enable streaming for HTTP_PROXY integration
    const cfnHttpProxyMethod = httpProxyMethod.node.defaultChild as apigateway.CfnMethod;
    if (cfnHttpProxyMethod) {
      cfnHttpProxyMethod.addPropertyOverride('Integration.ResponseTransferMode', 'STREAM');
      cfnHttpProxyMethod.addPropertyOverride('Integration.TimeoutInMillis', 900000); // 15 minutes
    }

    // ============================================
    // 14. Outputs for Both Implementations
    // ============================================

    // Lambda-based API Gateway outputs
    new cdk.CfnOutput(this, 'ApiGatewayUrl', {
      value: restApi.url,
      description: 'REST API Gateway endpoint URL (Lambda integration with streaming)',
      exportName: 'AgentCoreApiUrl',
    });

    new cdk.CfnOutput(this, 'ApiGatewayId', {
      value: restApi.restApiId,
      description: 'REST API Gateway ID (Lambda)',
    });

    new cdk.CfnOutput(this, 'LambdaFunctionUrl', {
      value: functionUrl.url,
      description: 'Lambda Function URL (direct access with streaming)',
    });

    // HTTP_PROXY-based API Gateway outputs
    new cdk.CfnOutput(this, 'HttpProxyApiUrl', {
      value: httpProxyApi.url,
      description: 'REST API Gateway with HTTP_PROXY integration (ALB/ECS with streaming)',
      exportName: 'AgentCoreHttpProxyApiUrl',
    });

    new cdk.CfnOutput(this, 'HttpProxyApiId', {
      value: httpProxyApi.restApiId,
      description: 'REST API Gateway ID (HTTP_PROXY)',
    });

    new cdk.CfnOutput(this, 'AlbDnsName', {
      value: alb.loadBalancerDnsName,
      description: 'Application Load Balancer DNS Name (direct access)',
    });

    new cdk.CfnOutput(this, 'FargateRepositoryUri', {
      value: fargateAppRepository.repositoryUri,
      description: 'ECR Repository URI for Fargate application',
    });

    new cdk.CfnOutput(this, 'EcsClusterName', {
      value: ecsCluster.clusterName,
      description: 'ECS Cluster name',
    });

    new cdk.CfnOutput(this, 'FargateServiceName', {
      value: fargateService.serviceName,
      description: 'Fargate Service name',
    });

    // Example curl commands for Lambda integration
    new cdk.CfnOutput(this, 'ApiUsageExamples', {
      value: [
        '=== Lambda Integration (AWS_PROXY) ===',
        `1. Health check: curl ${restApi.url}health`,
        `2. Invoke agent: curl -X POST ${restApi.url}invoke -H "Content-Type: application/json" -d '{"message":"Hello!"}'`,
        `3. Stream response: curl --no-buffer -X POST ${restApi.url}invoke/stream -H "Content-Type: application/json" -d '{"message":"Tell me a story"}'`,
        `4. Runtime info: curl ${restApi.url}runtime/info`,
        '',
        '=== HTTP_PROXY Integration (ALB/ECS) ===',
        `1. Health check: curl ${httpProxyApi.url}health`,
        `2. Invoke agent: curl -X POST ${httpProxyApi.url}invoke -H "Content-Type: application/json" -d '{"message":"Hello!"}'`,
        `3. Stream response: curl --no-buffer -X POST ${httpProxyApi.url}invoke/stream -H "Content-Type: application/json" -d '{"message":"Tell me a story"}'`,
        '',
        'Both integrations have ResponseTransferMode: STREAM enabled',
        'Note: Use --no-buffer with curl to see streaming in real-time',
      ].join('\n'),
      description: 'API Gateway usage examples (both Lambda and HTTP_PROXY)',
    });

    // ============================================
    // 15. VPC and Networking Outputs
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
