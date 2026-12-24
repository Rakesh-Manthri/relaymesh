import { Client, StreamableHTTPClientTransport, InMemoryTransport } from "@modelcontextprotocol/client";
import { createDemoMcpServer } from "@relaymesh/mcp-test-server";
import {
  decryptSecret,
  validateExternalHttpUrl,
  type McpToolDefinition,
  type ToolRiskLevel,
} from "@relaymesh/shared";
import { getEnv } from "./env";

export interface McpConnectorRecord {
  id: string;
  workspaceId: string;
  ownerUserId: string | null;
  name: string;
  slug: string;
  transport: "streamable_http" | "stdio";
  endpointUrl: string;
  headersEncrypted: string | null;
  isBuiltinDemo: boolean;
  toolPolicies: Record<string, ToolRiskLevel>;
}

function decryptConnectorHeaders(connector: McpConnectorRecord): Record<string, string> {
  if (!connector.headersEncrypted) return {};
  const env = getEnv();
  const raw = decryptSecret(connector.headersEncrypted, env.ENCRYPTION_KEY);
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object") return {};
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof v === "string") headers[k] = v;
  }
  return headers;
}

export function classifyToolRisk(
  toolName: string,
  policies: Record<string, ToolRiskLevel>,
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean },
): ToolRiskLevel {
  const override = policies[toolName];
  if (override) return override;
  if (annotations?.destructiveHint === true) return "mutating";
  if (annotations?.readOnlyHint === true) return "read_only";
  if (/(create|delete|update|write|deploy|send|drop|execute|merge|ticket|post|patch)/i.test(toolName)) {
    return "mutating";
  }
  return "read_only";
}

async function withMcpClient<T>(
  connector: McpConnectorRecord,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const env = getEnv();
  const client = new Client({
    name: "relaymesh-host",
    version: "0.1.0",
  });

  if (connector.isBuiltinDemo) {
    // Use official MCP InMemoryTransport wired directly to our real @relaymesh/mcp-test-server McpServer
    // (works reliably on serverless Vercel without self-deadlocking HTTP loopback calls).
    const server = createDemoMcpServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      return await fn(client);
    } finally {
      await client.close();
      await server.close();
    }
  }

  const check = validateExternalHttpUrl(connector.endpointUrl, {
    allowPrivateNetwork: env.MCP_ALLOW_PRIVATE_NETWORK,
    allowHttp: env.MCP_ALLOW_PRIVATE_NETWORK,
  });
  if (!check.allowed || !check.normalizedUrl) {
    throw new Error(check.reason ?? "Blocked MCP endpoint URL (SSRF check failed).");
  }

  const headers = decryptConnectorHeaders(connector);
  const transport = new StreamableHTTPClientTransport(new URL(check.normalizedUrl), {
    requestInit: {
      headers,
    },
  });

  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close();
  }
}

export async function discoverConnectorTools(
  connector: McpConnectorRecord,
): Promise<McpToolDefinition[]> {
  return withMcpClient(connector, async (client) => {
    const listed = await client.listTools();
    return (listed.tools ?? []).map((t) => ({
      name: t.name,
      description: t.description ?? "",
      inputSchema: (t.inputSchema as Record<string, unknown>) ?? { type: "object", properties: {} },
      riskLevel: classifyToolRisk(
        t.name,
        connector.toolPolicies,
        t.annotations as { readOnlyHint?: boolean; destructiveHint?: boolean } | undefined,
      ),
    }));
  });
}

export async function executeConnectorTool(
  connector: McpConnectorRecord,
  toolName: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return withMcpClient(connector, async (client) => {
    const res = await client.callTool({
      name: toolName,
      arguments: args,
    });
    const content = Array.isArray(res.content) ? res.content : [];
    const textParts = content
      .filter((c): c is { type: "text"; text: string } => c.type === "text" && typeof c.text === "string")
      .map((c) => c.text);
    const joined = textParts.join("\n");
    try {
      const parsed = JSON.parse(joined) as Record<string, unknown>;
      return { ok: !res.isError, ...parsed };
    } catch {
      return { ok: !res.isError, text: joined, raw: content };
    }
  });
}
