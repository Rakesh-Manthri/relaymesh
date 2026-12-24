import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/server";

export interface DeploymentTicket {
  id: string;
  service: string;
  environment: "staging" | "production";
  version: string;
  reason: string;
  createdAt: string;
  status: "queued" | "approved";
}

const RUNBOOKS = [
  {
    id: "rb-streaming",
    title: "Serverless SSE Streaming Runbook",
    summary:
      "Always run LLM streaming routes on Node.js runtime (Fluid Compute), return ReadableStream with Cache-Control: no-cache, no-transform and X-Accel-Buffering: no, and broadcast chunks via Supabase Realtime or Redis Pub/Sub.",
    tags: ["sse", "streaming", "vercel", "realtime", "fluid-compute"],
  },
  {
    id: "rb-rag-isolation",
    title: "Multi-Tenant RAG Isolation Standard",
    summary:
      "Every pgvector similarity query must explicitly include WHERE workspace_id = $1 AND room_id = $2. Enforce HNSW cosine index on resource_chunks.embedding and expose inline [n] source citations.",
    tags: ["rag", "pgvector", "isolation", "security"],
  },
  {
    id: "rb-mcp-hitl",
    title: "MCP HITL Approval Policy",
    summary:
      "Classify MCP tools as read_only or mutating. Personal connectors are strictly scoped to owner_user_id. Mutating tools must pause in tool_approvals until an Admin or Owner clicks Approve Once.",
    tags: ["mcp", "hitl", "security", "approval"],
  },
  {
    id: "rb-fallback",
    title: "Free-Tier 429 Quota Fallback Guide",
    summary:
      "Pool BYOK free-tier keys (Gemini AI Studio, Groq, OpenRouter) per workspace/member. On HTTP 429 or timeout, automatically fall back to the next allowed model and record fallback_from in usage_ledger.",
    tags: ["quota", "429", "fallback", "byok"],
  },
];

const globalTickets = (globalThis as typeof globalThis & { __relaymeshDemoTickets?: DeploymentTicket[] });
if (!globalTickets.__relaymeshDemoTickets) {
  globalTickets.__relaymeshDemoTickets = [];
}

export function getDemoTickets(): DeploymentTicket[] {
  return [...(globalTickets.__relaymeshDemoTickets ?? [])];
}

export const DEMO_MCP_TOOL_METADATA = [
  {
    name: "search_runbooks",
    description: "Read-only search across RelayMesh engineering and operations runbooks.",
    riskLevel: "read_only" as const,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords to match against runbook titles, tags, or summaries." },
      },
      required: ["query"],
    },
  },
  {
    name: "create_deployment_ticket",
    description: "Mutating action: queues a deployment ticket for staging or production. Requires Admin HITL approval.",
    riskLevel: "mutating" as const,
    inputSchema: {
      type: "object",
      properties: {
        service: { type: "string", description: "Target service name, e.g. relaymesh-web" },
        environment: { type: "string", enum: ["staging", "production"] },
        version: { type: "string", description: "Release version tag, e.g. v0.1.0" },
        reason: { type: "string", description: "Short rationale for the deployment ticket" },
      },
      required: ["service", "environment", "version", "reason"],
    },
  },
];

export function createDemoMcpServer(): McpServer {
  const server = new McpServer({
    name: "relaymesh-demo-mcp",
    version: "0.1.0",
  });

  server.registerTool(
    "search_runbooks",
    {
      description: "Read-only search across RelayMesh engineering and operations runbooks.",
      inputSchema: z.object({
        query: z.string().min(1).max(200),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
      },
    },
    async ({ query }) => {
      const q = query.toLowerCase();
      const matches = RUNBOOKS.filter(
        (rb) =>
          rb.title.toLowerCase().includes(q) ||
          rb.summary.toLowerCase().includes(q) ||
          rb.tags.some((t) => t.includes(q) || q.includes(t)),
      );
      const result = matches.length > 0 ? matches : RUNBOOKS.slice(0, 2);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ query, count: result.length, matches: result }, null, 2),
          },
        ],
      };
    },
  );

  server.registerTool(
    "create_deployment_ticket",
    {
      description:
        "Mutating action: queues a deployment ticket for staging or production. Requires Admin HITL approval.",
      inputSchema: z.object({
        service: z.string().min(2).max(80),
        environment: z.enum(["staging", "production"]),
        version: z.string().min(1).max(40),
        reason: z.string().min(3).max(400),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
      },
    },
    async ({ service, environment, version, reason }) => {
      const ticket: DeploymentTicket = {
        id: `DEP-${Date.now().toString(36).toUpperCase()}`,
        service,
        environment,
        version,
        reason,
        createdAt: new Date().toISOString(),
        status: "approved",
      };
      globalTickets.__relaymeshDemoTickets!.push(ticket);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                ok: true,
                ticket,
                message: `Deployment ticket ${ticket.id} queued for ${service} (${environment} @ ${version}).`,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  return server;
}
