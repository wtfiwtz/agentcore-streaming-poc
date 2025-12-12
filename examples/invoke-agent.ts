/**
 * Example of how to invoke the Bedrock AgentCore Runtime using AWS SDK
 * 
 * Install dependencies first:
 * npm install @aws-sdk/client-bedrock-agentcore @aws-sdk/client-bedrock-runtime
 */

import { 
  BedrockAgentCoreClient, 
  InvokeRuntimeCommand,
  InvokeRuntimeCommandInput 
} from "@aws-sdk/client-bedrock-agentcore";

// Configuration
const REGION = process.env.AWS_REGION || "us-east-1";
const RUNTIME_ID = process.env.RUNTIME_ID || "your-runtime-id"; // From CDK outputs
const ENDPOINT_NAME = "DEFAULT"; // Or your custom endpoint name

// Create client
const client = new BedrockAgentCoreClient({ region: REGION });

/**
 * Invoke the agent with a simple message
 */
async function invokeAgent(message: string, sessionId?: string) {
  try {
    console.log(`\n📤 Sending message: "${message}"`);
    
    const input: InvokeRuntimeCommandInput = {
      runtimeId: RUNTIME_ID,
      endpointName: ENDPOINT_NAME,
      body: JSON.stringify({
        sessionId: sessionId || `session-${Date.now()}`,
        input: message,
        context: {
          timestamp: new Date().toISOString(),
        }
      })
    };

    const command = new InvokeRuntimeCommand(input);
    const response = await client.send(command);

    // Parse response
    const responseBody = JSON.parse(
      new TextDecoder().decode(response.body)
    );

    console.log(`\n📥 Agent Response:`, responseBody);
    return responseBody;

  } catch (error) {
    console.error("❌ Error invoking agent:", error);
    throw error;
  }
}

/**
 * Test conversation with multiple turns
 */
async function testConversation() {
  console.log("🧪 Starting Agent Conversation Test\n");
  console.log("=====================================\n");

  const sessionId = `test-session-${Date.now()}`;

  // Test messages
  const messages = [
    "Hello! Can you introduce yourself?",
    "What can you help me with?",
    "Tell me a joke about TypeScript",
  ];

  for (const message of messages) {
    await invokeAgent(message, sessionId);
    
    // Wait a bit between messages
    await new Promise(resolve => setTimeout(resolve, 1000));
  }

  console.log("\n✅ Conversation test complete!");
}

/**
 * Test with memory integration
 */
async function testWithMemory() {
  console.log("🧪 Testing Agent with Memory\n");
  console.log("=============================\n");

  const sessionId = `memory-session-${Date.now()}`;

  // First interaction - establish context
  await invokeAgent(
    "My name is Alice and I'm interested in learning about AI agents",
    sessionId
  );

  // Wait for memory to process
  await new Promise(resolve => setTimeout(resolve, 2000));

  // Second interaction - should remember context
  await invokeAgent(
    "What did I tell you about my interests?",
    sessionId
  );

  console.log("\n✅ Memory test complete!");
}

/**
 * Main function
 */
async function main() {
  // Check if runtime ID is set
  if (RUNTIME_ID === "your-runtime-id") {
    console.error("❌ Please set RUNTIME_ID environment variable");
    console.log("\nGet your Runtime ID from CDK outputs:");
    console.log("aws cloudformation describe-stacks --stack-name AgentcorePocStack --query \"Stacks[0].Outputs[?OutputKey=='RuntimeArn'].OutputValue\" --output text");
    process.exit(1);
  }

  try {
    // Run tests
    await testConversation();
    console.log("\n" + "=".repeat(50) + "\n");
    await testWithMemory();

  } catch (error) {
    console.error("❌ Test failed:", error);
    process.exit(1);
  }
}

// Run if called directly
if (require.main === module) {
  main().catch(console.error);
}

// Export for use as module
export { invokeAgent, testConversation, testWithMemory };

