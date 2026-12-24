import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createDemoMcpServer } from "./server.js";

async function main() {
  const server = createDemoMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Failed to start MCP stdio server:", err);
  process.exit(1);
});
