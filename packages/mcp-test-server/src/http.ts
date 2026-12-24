import { createServer } from "node:http";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { createDemoMcpServer } from "./server.js";

const PORT = Number.parseInt(process.env.MCP_PORT ?? "4010", 10);

async function main() {
  const httpServer = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? `localhost:${PORT}`}`);
    if (url.pathname === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, server: "relaymesh-demo-mcp", transport: "streamable_http" }));
      return;
    }

    if (url.pathname !== "/mcp") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Not found. Use POST /mcp" }));
      return;
    }

    const bodyChunks: Buffer[] = [];
    for await (const chunk of req) {
      bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const rawBody = Buffer.concat(bodyChunks);

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
      else if (value !== undefined) headers.set(key, value);
    }

    const webRequest = new Request(url.toString(), {
      method: req.method ?? "POST",
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : rawBody,
    });

    const server = createDemoMcpServer();
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    await server.connect(transport);
    const webResponse = await transport.handleRequest(webRequest);

    res.statusCode = webResponse.status;
    webResponse.headers.forEach((value, key) => res.setHeader(key, value));
    const responseBuffer = Buffer.from(await webResponse.arrayBuffer());
    res.end(responseBuffer);
    await server.close();
  });

  httpServer.listen(PORT, "127.0.0.1", () => {
    console.log(`RelayMesh Demo MCP Streamable HTTP server listening on http://127.0.0.1:${PORT}/mcp`);
  });
}

main().catch((err) => {
  console.error("Failed to start MCP HTTP server:", err);
  process.exit(1);
});
