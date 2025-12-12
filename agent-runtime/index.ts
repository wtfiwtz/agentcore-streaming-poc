import express, { Request, Response } from 'express';

const app = express();
const PORT = process.env.PORT || 8080;

// Middleware to parse JSON
app.use(express.json());

// Health check endpoint
app.get('/health', (req: Request, res: Response) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

// Main agent endpoint - processes requests from Bedrock AgentCore
app.post('/invoke', async (req: Request, res: Response) => {
  try {
    const { sessionId, input, context } = req.body;
    
    console.log('Received request:', {
      sessionId,
      input: input?.substring(0, 100),
      context: context ? 'present' : 'none'
    });

    // Simple agent logic - you can expand this with actual AI/ML capabilities
    const response = await processAgentRequest(input, context);

    res.json({
      sessionId,
      output: response,
      metadata: {
        processedAt: new Date().toISOString(),
        model: 'typescript-agent-v1'
      }
    });
  } catch (error) {
    console.error('Error processing request:', error);
    res.status(500).json({
      error: 'Failed to process agent request',
      message: error instanceof Error ? error.message : 'Unknown error'
    });
  }
});

// Agent processing logic
async function processAgentRequest(input: string, context?: any): Promise<string> {
  // This is a simple example. In a real agent, you might:
  // 1. Call foundation models via Bedrock
  // 2. Retrieve information from knowledge bases
  // 3. Execute tools/functions
  // 4. Maintain conversation state
  
  if (!input) {
    return 'I need some input to help you. What would you like to know?';
  }

  // Simple response logic (replace with actual agent logic)
  const lowerInput = input.toLowerCase();
  
  if (lowerInput.includes('hello') || lowerInput.includes('hi')) {
    return 'Hello! I\'m a TypeScript-based agent running on Bedrock AgentCore. How can I assist you today?';
  }
  
  if (lowerInput.includes('weather')) {
    return 'I\'m a demo agent and don\'t have real-time weather data access yet. You could integrate me with a weather API!';
  }
  
  if (lowerInput.includes('help')) {
    return 'I\'m a TypeScript agent demonstrating Bedrock AgentCore capabilities. I can process your requests and maintain conversations. Try asking me questions!';
  }

  // Default response
  return `I received your message: "${input}". This is a demo agent showing how to build TypeScript-based agents with Bedrock AgentCore. You can extend this with actual AI capabilities!`;
}

// Start the server
app.listen(PORT, () => {
  console.log(`Agent runtime listening on port ${PORT}`);
  console.log('Environment:', {
    nodeVersion: process.version,
    port: PORT,
    timestamp: new Date().toISOString()
  });
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM signal received: closing HTTP server');
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('SIGINT signal received: closing HTTP server');
  process.exit(0);
});

