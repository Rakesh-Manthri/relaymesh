import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { createDemoMcpServer, getDemoTickets } from "@relaymesh/mcp-test-server";
import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    ok: true,
    server: "relaymesh-demo-mcp",
    transport: "streamable_http",
    protocol: "MCP SDK v2",
    tools: ["search_runbooks (read_only)", "create_deployment_ticket (mutating)"],
    ticketCount: getDemoTickets().length,
  });
}

export async function POST(req: Request) {
  const server = createDemoMcpServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  await server.connect(transport);
  try {
    const res = await transport.handleRequest(req);
    return res;
  } finally {
    await server.close();
  }
}
