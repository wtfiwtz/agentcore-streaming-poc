import express, { Request, Response, NextFunction } from 'express';
import serverless from 'serverless-http';

// Environment variables
const RUNTIME_ID = process.env.RUNTIME_ID!;
const RUNTIME_ENDPOINT_NAME = process.env.RUNTIME_ENDPOINT_NAME || 'DEFAULT';
const AWS_REGION = process.env.AWS_REGION || 'us-east-1';
const MEMORY_ARN = process.env.MEMORY_ARN;

// Create Express app
const app = express();

// Middleware
app.use(express.json());

// Request logging middleware
app.use((req: Request, res: Response, next: NextFunction) => {
  console.log(`${req.method} ${req.path}`, {
    body: req.body,
    query: req.query,
  });
  next();
});

// Health check endpoint
app.get('/health', (req: Request, res: Response) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    runtime: RUNTIME_ID,
    region: AWS_REGION,
    vpcMode: true,
  });
});

// Agent invocation endpoint
app.post('/invoke', async (req: Request, res: Response) => {
  try {
    const { message, sessionId, userId } = req.body;

    if (!message) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Missing required field: message',
      });
    }

    // Generate session ID if not provided
    const effectiveSessionId = sessionId || `session-${Date.now()}-${Math.random().toString(36).substring(7)}`;
    const effectiveUserId = userId || 'anonymous';

    console.log('Invoking agent runtime:', {
      runtimeId: RUNTIME_ID,
      sessionId: effectiveSessionId,
      userId: effectiveUserId,
      messageLength: message.length,
    });

    // NOTE: The actual invocation SDK will be imported once the AWS SDK for Bedrock AgentCore Runtime is available
    // For now, this is a placeholder that demonstrates the structure
    
    // TODO: Replace with actual SDK call when available:
    // import { BedrockAgentCoreClient, InvokeAgentRuntimeCommand } from '@aws-sdk/client-bedrock-agentcore';
    // const client = new BedrockAgentCoreClient({ region: AWS_REGION });
    // const command = new InvokeAgentRuntimeCommand({...});
    // const response = await client.send(command);

    // Placeholder response
    const agentResponse = `Received message: "${message}". This is a placeholder response. 
The actual agent runtime invocation will be implemented once the AWS SDK API is finalized.
Runtime ID: ${RUNTIME_ID}
Session ID: ${effectiveSessionId}
VPC Mode: Enabled`;

    console.log('Agent response generated:', {
      responseLength: agentResponse.length,
      sessionId: effectiveSessionId,
    });

    // Return response
    return res.json({
      success: true,
      sessionId: effectiveSessionId,
      response: agentResponse,
      metadata: {
        runtimeId: RUNTIME_ID,
        timestamp: new Date().toISOString(),
        vpcMode: true,
        memoryEnabled: !!MEMORY_ARN,
        note: 'Placeholder implementation - SDK integration pending',
      },
    });

  } catch (error: any) {
    console.error('Error invoking agent:', error);
    
    return res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to invoke agent',
      code: error.code || 'UNKNOWN_ERROR',
    });
  }
});

// Get session history
app.get('/session/:sessionId', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;

    // This would integrate with Memory to retrieve session history
    // For now, return a placeholder
    return res.json({
      sessionId,
      message: 'Session history retrieval - integrate with AgentCore Memory',
      memoryArn: MEMORY_ARN,
    });

  } catch (error: any) {
    console.error('Error retrieving session:', error);
    return res.status(500).json({
      error: 'Internal Server Error',
      message: error.message,
    });
  }
});

// Runtime info endpoint
app.get('/runtime/info', (req: Request, res: Response) => {
  res.json({
    runtimeId: RUNTIME_ID,
    endpointName: RUNTIME_ENDPOINT_NAME,
    region: AWS_REGION,
    memoryEnabled: !!MEMORY_ARN,
    vpcMode: true,
    timestamp: new Date().toISOString(),
  });
});

// Error handling middleware
app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    error: 'Internal Server Error',
    message: err.message,
  });
});

// 404 handler
app.use((req: Request, res: Response) => {
  res.status(404).json({
    error: 'Not Found',
    path: req.path,
    message: 'The requested endpoint does not exist',
  });
});

// Export handler for Lambda
export const handler = serverless(app);

// For local testing
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Agent invoker running on port ${PORT}`);
    console.log(`Runtime ID: ${RUNTIME_ID}`);
    console.log(`VPC Mode: enabled`);
  });
}
