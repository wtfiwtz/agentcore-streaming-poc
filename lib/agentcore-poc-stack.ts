import * as cdk from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import * as agentcore from '@aws-cdk/aws-bedrock-agentcore-alpha';
import * as bedrock from '@aws-cdk/aws-bedrock-alpha';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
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
    // 12. Create NLB pointing to Bedrock AgentCore VPC Endpoint (HTTP_PROXY Alternative)
    // ============================================
    
    // Create security group for NLB targets (VPC endpoint IPs)
    const nlbSecurityGroup = new ec2.SecurityGroup(this, 'NlbSecurityGroup', {
      vpc,
      description: 'Security group for NLB to access Bedrock AgentCore VPC endpoint',
      allowAllOutbound: true,
    });

    // Allow HTTPS traffic to Bedrock AgentCore VPC endpoint
    bedrockAgentRuntimeEndpoint.connections.allowFrom(
      nlbSecurityGroup,
      ec2.Port.tcp(443),
      'Allow NLB to access Bedrock AgentCore VPC endpoint'
    );

    // Create Network Load Balancer (private, internal)
    const nlb = new elbv2.NetworkLoadBalancer(this, 'AgentCoreNlb', {
      vpc,
      internetFacing: false, // Private NLB
      loadBalancerName: 'agentcore-nlb',
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      crossZoneEnabled: true,
    });

    // Get VPC endpoint IP addresses
    // Note: VPC endpoints typically have one IP per AZ
    // We'll create an IP target group pointing to the VPC endpoint
    const nlbTargetGroup = new elbv2.NetworkTargetGroup(this, 'BedrockVpcEndpointTargets', {
      vpc,
      port: 443,
      protocol: elbv2.Protocol.TCP,
      targetType: elbv2.TargetType.IP,
      healthCheck: {
        enabled: true,
        protocol: elbv2.Protocol.HTTPS,
        port: '443',
        interval: cdk.Duration.seconds(30),
      },
      deregistrationDelay: cdk.Duration.seconds(30),
    });

    // Add VPC endpoint IP addresses as targets
    // Note: We'll use a custom resource to dynamically get the IPs
    // For now, we'll use the VPC endpoint's DNS which resolves to IPs
    const vpcEndpointDnsName = `bedrock-agent-runtime.${cdk.Stack.of(this).region}.amazonaws.com`;
    
    // Add NLB listener
    const nlbListener = nlb.addListener('HttpsListener', {
      port: 443,
      protocol: elbv2.Protocol.TCP,
      defaultTargetGroups: [nlbTargetGroup],
    });

    // Create custom resource to get VPC endpoint IPs and add them as targets
    // This is necessary because VPC endpoint IPs are dynamic
    const getVpcEndpointIps = new cdk.CustomResource(this, 'GetVpcEndpointIps', {
      serviceToken: new lambda.Function(this, 'VpcEndpointIpResolver', {
        runtime: lambda.Runtime.PYTHON_3_12,
        handler: 'index.handler',
        code: lambda.Code.fromInline(`
import boto3
import cfnresponse
import json

def handler(event, context):
    try:
        if event['RequestType'] == 'Delete':
            cfnresponse.send(event, context, cfnresponse.SUCCESS, {})
            return
        
        ec2 = boto3.client('ec2')
        vpc_endpoint_id = event['ResourceProperties']['VpcEndpointId']
        
        # Get VPC endpoint details
        response = ec2.describe_vpc_endpoints(VpcEndpointIds=[vpc_endpoint_id])
        
        if not response['VpcEndpoints']:
            cfnresponse.send(event, context, cfnresponse.FAILED, {}, reason='VPC endpoint not found')
            return
        
        vpc_endpoint = response['VpcEndpoints'][0]
        network_interface_ids = vpc_endpoint.get('NetworkInterfaceIds', [])
        
        # Get private IP addresses from network interfaces
        ips = []
        if network_interface_ids:
            eni_response = ec2.describe_network_interfaces(NetworkInterfaceIds=network_interface_ids)
            for eni in eni_response['NetworkInterfaces']:
                private_ip = eni.get('PrivateIpAddress')
                if private_ip:
                    ips.append(private_ip)
        
        response_data = {
            'IpAddresses': ','.join(ips),
            'IpList': ips
        }
        
        cfnresponse.send(event, context, cfnresponse.SUCCESS, response_data)
    except Exception as e:
        print(f'Error: {str(e)}')
        cfnresponse.send(event, context, cfnresponse.FAILED, {}, reason=str(e))
        `),
        timeout: cdk.Duration.seconds(60),
        initialPolicy: [
          new iam.PolicyStatement({
            actions: [
              'ec2:DescribeVpcEndpoints',
              'ec2:DescribeNetworkInterfaces',
            ],
            resources: ['*'],
          }),
        ],
      }).functionArn,
      properties: {
        VpcEndpointId: bedrockAgentRuntimeEndpoint.vpcEndpointId,
      },
    });

    // Add VPC endpoint IPs as targets to NLB
    // Note: This uses a custom resource output which requires the Lambda to complete
    const vpcEndpointIps = cdk.Fn.split(',', getVpcEndpointIps.getAttString('IpAddresses'));
    
    // We'll add the targets using CfnTargetGroup to support dynamic IPs
    const cfnTargetGroup = nlbTargetGroup.node.defaultChild as elbv2.CfnTargetGroup;
    cfnTargetGroup.addPropertyOverride('Targets', 
      cdk.Fn.split(',', getVpcEndpointIps.getAttString('IpAddresses')).map((ip: string, index: number) => ({
        Id: cdk.Fn.select(index, vpcEndpointIps),
        Port: 443,
      }))
    );

    // Create VPC Link for API Gateway to NLB
    const vpcLink = new apigateway.VpcLink(this, 'VpcLink', {
      targets: [nlb],
      vpcLinkName: 'agentcore-vpc-link',
      description: 'VPC Link from API Gateway to NLB pointing at Bedrock AgentCore VPC endpoint',
    });

    // ============================================
    // 13. Create Second REST API with HTTP_PROXY Integration (Direct to Bedrock)
    // ============================================
    
    const httpProxyApi = new apigateway.RestApi(this, 'AgentCoreHttpProxyApi', {
      restApiName: 'agentcore-http-proxy-api',
      description: 'REST API Gateway with HTTP_PROXY streaming directly to Bedrock AgentCore via NLB',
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
          'X-Amz-Content-Sha256',
          'X-Amz-User-Agent',
        ],
        maxAge: cdk.Duration.days(1),
      },
    });

    // Create HTTP_PROXY integration to NLB (which points to Bedrock VPC endpoint)
    // This requires VPC Link for private integration
    const bedrockProxyIntegration = new apigateway.Integration({
      type: apigateway.IntegrationType.HTTP_PROXY,
      integrationHttpMethod: 'POST',
      uri: `https://bedrock-agent-runtime.${cdk.Stack.of(this).region}.amazonaws.com/`,
      options: {
        connectionType: apigateway.ConnectionType.VPC_LINK,
        vpcLink: vpcLink,
        requestParameters: {
          // Rewrite Host header to Bedrock service endpoint
          'integration.request.header.Host': `'bedrock-agent-runtime.${cdk.Stack.of(this).region}.amazonaws.com'`,
          'integration.request.path.proxy': 'method.request.path.proxy',
        },
      },
    });

    // Add proxy resource for HTTP_PROXY
    const httpProxyResource = httpProxyApi.root.addProxy({
      anyMethod: false,
    });

    // Add POST method for invoking the runtime
    const httpProxyMethod = httpProxyResource.addMethod('POST', bedrockProxyIntegration, {
      requestParameters: {
        'method.request.path.proxy': true,
        'method.request.header.Authorization': false,
        'method.request.header.X-Amz-Date': false,
        'method.request.header.X-Amz-Security-Token': false,
      },
      authorizationType: apigateway.AuthorizationType.IAM, // Require IAM auth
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
      description: 'REST API with HTTP_PROXY directly to Bedrock AgentCore (via NLB/VPC Link)',
      exportName: 'AgentCoreHttpProxyApiUrl',
    });

    new cdk.CfnOutput(this, 'HttpProxyApiId', {
      value: httpProxyApi.restApiId,
      description: 'REST API Gateway ID (HTTP_PROXY)',
    });

    new cdk.CfnOutput(this, 'NlbDnsName', {
      value: nlb.loadBalancerDnsName,
      description: 'Network Load Balancer DNS Name (private, points to Bedrock VPC endpoint)',
    });

    new cdk.CfnOutput(this, 'VpcLinkId', {
      value: vpcLink.vpcLinkId,
      description: 'VPC Link ID connecting API Gateway to NLB',
    });

    new cdk.CfnOutput(this, 'BedrockVpcEndpointId', {
      value: bedrockAgentRuntimeEndpoint.vpcEndpointId,
      description: 'Bedrock AgentCore VPC Endpoint ID',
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
        '=== HTTP_PROXY Integration (Direct to Bedrock via NLB) ===',
        `Note: This endpoint requires AWS SigV4 signing (IAM authentication)`,
        `The NLB forwards directly to Bedrock AgentCore VPC endpoint`,
        `Use AWS CLI or SDK with proper credentials to invoke`,
        '',
        'Both integrations have ResponseTransferMode: STREAM enabled',
        'Note: Use --no-buffer with curl to see streaming in real-time',
      ].join('\n'),
      description: 'API Gateway usage examples (Lambda and HTTP_PROXY)',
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
