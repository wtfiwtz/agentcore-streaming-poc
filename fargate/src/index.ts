import {
  BedrockAgentCoreClient,
  InvokeRuntimeCommand,
  InvokeRuntimeCommandInput,
} from '@aws-sdk/client-bedrock-agentcore';
import express, { Request, Response, NextFunction } from 'express';
import { Readable } from 'stream';

// ============================================
// Configuration
// ============================================
const PORT = process.env.PORT || 8080;
const RUNTIME_ID = process.env.RUNTIME_ID || '';
const RUNTIME_ENDPOINT_NAME = process.env.RUNTIME_ENDPOINT_NAME || 'DEFAULT';
const AWS_REGION = process.env.AWS_REGION || 'us-east-1';

// Initialize Bedrock AgentCore client
const bedrockAgentClient = new BedrockAgentCoreClient({ region: AWS_REGION });

// ============================================
// Express Application Setup
// ============================================
const app = express();

// Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Request logging middleware
app.use((req: Request, res: Response, next: NextFunction) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.path}`);
  next();
});

// CORS middleware
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  
  next();
});

// ============================================
// Route Handlers
// ============================================

// Health check endpoint
app.get('/health', (req: Request, res: Response) => {
  res.status(200).json({
    status: 'healthy',
    service: 'agentcore-fargate-invoker',
    timestamp: new Date().toISOString(),
    runtime: RUNTIME_ID,
    region: AWS_REGION,
  });
});

// Runtime info endpoint
app.get('/runtime/info', (req: Request, res: Response) => {
  res.status(200).json({
    runtimeId: RUNTIME_ID,
    endpointName: RUNTIME_ENDPOINT_NAME,
    region: AWS_REGION,
    capabilities: ['invoke', 'stream', 'session'],
  });
});

// Agent invocation endpoint (non-streaming)
app.post('/invoke', async (req: Request, res: Response) => {
  try {
    const { message, sessionId, userId } = req.body;

    if (!message) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Missing required field: message',
      });
    }

    const effectiveSessionId = sessionId || `session-${Date.now()}-${Math.random().toString(36).substring(7)}`;
    const effectiveUserId = userId || 'anonymous';

    console.log('Invoking agent runtime:', {
      runtimeId: RUNTIME_ID,
      sessionId: effectiveSessionId,
      messageLength: message.length,
    });

    const commandInput: InvokeRuntimeCommandInput = {
      runtimeId: RUNTIME_ID,
      runtimeAliasId: RUNTIME_ENDPOINT_NAME,
      sessionId: effectiveSessionId,
      inputText: message,
      enableTrace: true,
      sessionState: {
        sessionAttributes: {
          userId: effectiveUserId,
          timestamp: new Date().toISOString(),
        },
      },
    };

    const command = new InvokeRuntimeCommand(commandInput);
    const response = await bedrockAgentClient.send(command);

    // Collect all chunks for non-streaming response
    let fullResponse = '';
    const traces: any[] = [];

    if (response.body instanceof Readable) {
      for await (const event of response.body) {
        if (event.chunk && event.chunk.bytes) {
          const chunkText = new TextDecoder().decode(event.chunk.bytes);
          fullResponse += chunkText;
        }

        if (event.trace) {
          traces.push(event.trace);
        }
      }
    }

    res.status(200).json({
      sessionId: effectiveSessionId,
      response: fullResponse,
      traces: traces.length > 0 ? traces : undefined,
      timestamp: new Date().toISOString(),
    });

  } catch (error: any) {
    console.error('Error invoking agent runtime:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message || 'Failed to invoke agent',
      timestamp: new Date().toISOString(),
    });
  }
});

// Agent streaming endpoint (for real-time responses)
app.post('/invoke/stream', async (req: Request, res: Response) => {
  try {
    const { message, sessionId, userId } = req.body;

    if (!message) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Missing required field: message',
      });
    }

    const effectiveSessionId = sessionId || `session-${Date.now()}-${Math.random().toString(36).substring(7)}`;
    const effectiveUserId = userId || 'anonymous';

    console.log('Starting streaming invocation:', {
      runtimeId: RUNTIME_ID,
      sessionId: effectiveSessionId,
    });

    // Set headers for Server-Sent Events
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // Disable nginx buffering if present

    // Send initial connection event
    res.write(`data: ${JSON.stringify({ 
      type: 'connected', 
      sessionId: effectiveSessionId,
      timestamp: new Date().toISOString()
    })}\n\n`);

    // Invoke the agent with streaming
    const commandInput: InvokeRuntimeCommandInput = {
      runtimeId: RUNTIME_ID,
      runtimeAliasId: RUNTIME_ENDPOINT_NAME,
      sessionId: effectiveSessionId,
      inputText: message,
      enableTrace: true,
      sessionState: {
        sessionAttributes: {
          userId: effectiveUserId,
          timestamp: new Date().toISOString(),
        },
      },
    };

    const command = new InvokeRuntimeCommand(commandInput);
    const response = await bedrockAgentClient.send(command);

    // Stream the response
    if (response.body instanceof Readable) {
      for await (const event of response.body) {
        if (event.chunk && event.chunk.bytes) {
          const chunkText = new TextDecoder().decode(event.chunk.bytes);
          res.write(`data: ${JSON.stringify({ type: 'chunk', content: chunkText })}\n\n`);
        }

        if (event.trace) {
          res.write(`data: ${JSON.stringify({ type: 'trace', content: event.trace })}\n\n`);
        }
      }
    }

    // Send completion event
    res.write(`data: ${JSON.stringify({ 
      type: 'complete', 
      sessionId: effectiveSessionId,
      timestamp: new Date().toISOString()
    })}\n\n`);
    
    res.end();

  } catch (error: any) {
    console.error('Error in streaming invocation:', error);
    res.write(`data: ${JSON.stringify({ type: 'error', error: error.message })}\n\n`);
    res.end();
  }
});

// Session management endpoint
app.get('/session/:sessionId', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.params;

    // In a real implementation, you would fetch session data from memory/database
    res.status(200).json({
      sessionId,
      exists: true,
      created: new Date().toISOString(),
      lastActivity: new Date().toISOString(),
    });

  } catch (error: any) {
    console.error('Error fetching session:', error);
    res.status(500).json({
      error: 'Internal Server Error',
      message: error.message,
    });
  }
});

// 404 handler
app.use((req: Request, res: Response) => {
  res.status(404).json({
    error: 'Not Found',
    message: `Route ${req.method} ${req.path} not found`,
    availableRoutes: [
      'GET /health',
      'GET /runtime/info',
      'POST /invoke',
      'POST /invoke/stream',
      'GET /session/:sessionId',
    ],
  });
});

// Error handler
app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    error: 'Internal Server Error',
    message: err.message,
  });
});

// ============================================
// Server Startup
// ============================================

// Start server
const server = app.listen(PORT, () => {
  console.log(`🚀 AgentCore Fargate Service running on port ${PORT}`);
  console.log(`📍 Region: ${AWS_REGION}`);
  console.log(`🤖 Runtime ID: ${RUNTIME_ID}`);
  console.log(`⏰ Started at: ${new Date().toISOString()}`);
  console.log('\nAvailable endpoints:');
  console.log(`  GET  http://localhost:${PORT}/health`);
  console.log(`  GET  http://localhost:${PORT}/runtime/info`);
  console.log(`  POST http://localhost:${PORT}/invoke`);
  console.log(`  POST http://localhost:${PORT}/invoke/stream`);
  console.log(`  GET  http://localhost:${PORT}/session/:sessionId`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM signal received: closing HTTP server');
  server.close(() => {
    console.log('HTTP server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT signal received: closing HTTP server');
  server.close(() => {
    console.log('HTTP server closed');
    process.exit(0);
  });
});

// Export for testing
export { app };

