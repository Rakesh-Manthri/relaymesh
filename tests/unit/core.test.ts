import { describe, expect, it } from "vitest";
import {
  buildSpeakerAttributedPrompt,
  SendMessageSchema, UpdateWorkspaceSettingsSchema, CreateResourceNoteSchema,
  canAccessConnector,
  canApproveToolExecution,
  canCancelStream,
  canManageByokKey,
  chunkDocument,
  computeDeterministicEmbedding,
  computeLineDiff,
  cosineSimilarity,
  decryptSecret,
  encryptSecret,
  extractArtifactsFromMarkdown,
  hasPermission,
  mapCitedChunks,
  maskSecret,
  parseMentions,
  resolveModel,
  validateExternalHttpUrl,
} from "@relaymesh/shared";
import { executeFallbackChain, GEMINI_3_FALLBACK_MODELS, RateLimitError } from "@/lib/llm-router";
import { classifyToolRisk } from "@/lib/mcp-client";

const TEST_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("AES-256-GCM Encryption & Secret Masking", () => {
  it("encrypts and decrypts secrets round-trip with random IVs", () => {
    const plain = "sk-test-super-secret-value-987654321";
    const c1 = encryptSecret(plain, TEST_KEY);
    const c2 = encryptSecret(plain, TEST_KEY);
    expect(c1).not.toEqual(c2);
    expect(c1).not.toContain(plain);
    expect(decryptSecret(c1, TEST_KEY)).toBe(plain);
    expect(decryptSecret(c2, TEST_KEY)).toBe(plain);
  });

  it("rejects tampered ciphertext or wrong auth tag", () => {
    const encrypted = encryptSecret("AIzaSySecretKey123456", TEST_KEY);
    const parts = encrypted.split(":");
    parts[3] = (parts[3]![0] === "a" ? "b" : "a") + parts[3]!.slice(1);
    expect(() => decryptSecret(parts.join(":"), TEST_KEY)).toThrow();
    expect(() => decryptSecret(encrypted, "ffffffffffffffffffffffffffffffff")).toThrow();
  });

  it("masks secrets without leaking middle bytes", () => {
    const masked = maskSecret("AIzaSyVerySecretKey1234");
    expect(masked).toBe("AIza••••1234");
    expect(masked).not.toContain("VerySecret");
  });
});

describe("RBAC Matrix & Access Isolation", () => {
  it("enforces permissions across owner, admin, member, guest", () => {
    expect(hasPermission("owner", "workspace:delete")).toBe(true);
    expect(hasPermission("admin", "workspace:delete")).toBe(false);
    expect(hasPermission("admin", "mcp:approve_mutating")).toBe(true);
    expect(hasPermission("member", "mcp:approve_mutating")).toBe(false);
    expect(hasPermission("member", "rag:upload")).toBe(true);
    expect(hasPermission("guest", "rag:upload")).toBe(false);
    expect(hasPermission("guest", "whisper:use")).toBe(true);
    expect(hasPermission("guest", "key:manage_personal")).toBe(false);
  });

  it("enforces connector, BYOK key, cancel, and approval scoping", () => {
    expect(canAccessConnector("user-a", "member", "user-a")).toBe(true);
    expect(canAccessConnector("user-b", "admin", "user-a")).toBe(false); // Personal connector strictly isolated even from Admins
    expect(canAccessConnector("user-b", "member", null)).toBe(true);
    expect(canAccessConnector("user-g", "guest", null)).toBe(false);

    expect(canManageByokKey("u1", "member", "u1")).toBe(true);
    expect(canManageByokKey("u1", "member", null)).toBe(false);
    expect(canManageByokKey("admin", "admin", null)).toBe(true);

    expect(canCancelStream("member", "u1", "u1")).toBe(true);
    expect(canCancelStream("member", "u2", "u1")).toBe(false);
    expect(canCancelStream("admin", "u2", "u1")).toBe(true);

    expect(canApproveToolExecution("member", "admin")).toBe(false);
    expect(canApproveToolExecution("admin", "admin")).toBe(true);
    expect(canApproveToolExecution("owner", "admin")).toBe(true);
  });
});

describe("Speaker Attribution Prompt Builder & Mention Parser", () => {
  it("parses models and personas cleanly from chat content", () => {
    const parsed = parseMentions(
      "Hey @demo-gemini @demo-claude and @reviewer please check auth",
      ["reviewer", "architect"],
    );
    expect(parsed.modelAliases).toEqual(["demo-gemini", "demo-claude"]);
    expect(parsed.personaSlugs).toEqual(["reviewer"]);
  });

  it("formats multi-party speaker tags and RAG citation context", () => {
    const built = buildSpeakerAttributedPrompt({
      roomName: "architecture",
      rollingSummary: "Earlier decision: Node.js Fluid Compute streaming.",
      citations: [
        {
          index: 1,
          resourceId: "res-1",
          resourceTitle: "Spec",
          filename: "spec.md",
          chunkId: "ch-1",
          chunkIndex: 0,
          heading: "Streaming",
          snippet: "Always disable proxy buffering.",
          score: 0.91,
        },
      ],
      history: [
        { role: "user", content: "Should we use SSE?", authorDisplayName: "Rakesh", authorHandle: "rakesh" },
        { role: "user", content: "Yes, with Broadcast.", authorDisplayName: "Maya", authorHandle: "maya" },
        { role: "assistant", content: "Agreed [1].", modelId: "demo-gemini" },
      ],
    });
    expect(built.systemPrompt).toContain("[1] Spec (spec.md");
    expect(built.messages[0]?.content).toBe("[Rakesh (@rakesh)]: Should we use SSE?");
    expect(built.messages[1]?.content).toBe("[Maya (@maya)]: Yes, with Broadcast.");
    expect(built.messages[2]?.content).toBe("[Model:demo-gemini]: Agreed [1].");
    expect(built.estimatedTokens).toBeGreaterThan(20);
  });
});

describe("LLM Router 429 Fallback Chain", () => {
  it("automatically falls back when primary throws RateLimitError 429", async () => {
    const calls: string[] = [];
    const res = await executeFallbackChain(["gemini", "groq", "demo-gemini"], async (alias) => {
      calls.push(alias);
      if (alias === "gemini") throw new RateLimitError("gemini", 429);
      return `ok-from-${alias}`;
    });
    expect(calls).toEqual(["gemini", "groq"]);
    expect(res.result).toBe("ok-from-groq");
    expect(res.selectedAlias).toBe("groq");
    expect(res.fallbackFrom).toBe("gemini");
  });

  it("restricts Gemini fallback strictly to 3.8 through 3.5 series models", () => {
    expect(resolveModel("gemini").providerModel).toBe("gemini-3.8-flash");
    expect(GEMINI_3_FALLBACK_MODELS).toEqual([
      "gemini-3.8-flash",
      "gemini-3.7-flash",
      "gemini-3.6-flash",
      "gemini-3.5-flash",
      "gemini-3.5-flash-lite",
    ]);
    for (const id of GEMINI_3_FALLBACK_MODELS) {
      expect(id).toMatch(/^gemini-3\.(5|6|7|8)-/);
    }
  });
});

describe("RAG Chunking, Embeddings & Citation Mapper", () => {
  it("chunks markdown with headings and generates consistent cosine scores", () => {
    const doc = `# Architecture\n\n## Streaming\nRelayMesh streams tokens via SSE and Supabase Realtime Broadcast without buffering.\n\n## Isolation\nEvery pgvector query strictly filters workspace_id and room_id.`;
    const chunks = chunkDocument(doc, { maxChars: 160, overlapChars: 30 });
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0]?.heading).toBe("Streaming");

    const v1 = computeDeterministicEmbedding("SSE realtime streaming broadcast");
    const v2 = computeDeterministicEmbedding("streaming tokens via SSE Broadcast");
    const v3 = computeDeterministicEmbedding("bananas apples citrus salad");
    expect(v1.length).toBe(384);
    expect(cosineSimilarity(v1, v2)).toBeGreaterThan(cosineSimilarity(v1, v3));
  });

  it("maps inline [n] citations accurately", () => {
    const candidates = [
      { index: 1, resourceId: "r1", resourceTitle: "A", filename: "a.md", chunkId: "c1", chunkIndex: 0, heading: null, snippet: "s1", score: 0.9 },
      { index: 2, resourceId: "r2", resourceTitle: "B", filename: "b.md", chunkId: "c2", chunkIndex: 0, heading: null, snippet: "s2", score: 0.8 },
    ];
    const cited = mapCitedChunks("See evidence in [2].", candidates);
    expect(cited).toHaveLength(1);
    expect(cited[0]?.index).toBe(2);
  });
});

describe("MCP SSRF Validator & Risk Policy", () => {
  it("blocks private, loopback, metadata, and non-HTTPS targets in cloud mode", () => {
    expect(validateExternalHttpUrl("http://127.0.0.1:8080/mcp").allowed).toBe(false);
    expect(validateExternalHttpUrl("http://localhost:3000/api").allowed).toBe(false);
    expect(validateExternalHttpUrl("https://169.254.169.254/latest/meta-data").allowed).toBe(false);
    expect(validateExternalHttpUrl("https://10.0.0.5/internal").allowed).toBe(false);
    expect(validateExternalHttpUrl("https://192.168.1.1/admin").allowed).toBe(false);
    expect(validateExternalHttpUrl("https://[::1]/mcp").allowed).toBe(false);
    expect(validateExternalHttpUrl("file:///etc/passwd").allowed).toBe(false);
    expect(validateExternalHttpUrl("https://api.example.com/mcp").allowed).toBe(true);
    expect(
      validateExternalHttpUrl("http://127.0.0.1:4010/mcp", { allowPrivateNetwork: true }).allowed,
    ).toBe(true);
  });

  it("classifies mutating vs read-only MCP tools conservatively", () => {
    expect(classifyToolRisk("search_runbooks", {})).toBe("read_only");
    expect(classifyToolRisk("create_deployment_ticket", {})).toBe("mutating");
    expect(classifyToolRisk("custom_action", { custom_action: "mutating" })).toBe("mutating");
  });
});

describe("Artifact Extraction & Line Diff", () => {
  it("extracts Mermaid and HTML artifacts and computes line diffs", () => {
    const md = `Here is a flow:\n\`\`\`mermaid title="Flow"\nflowchart LR\n  A["Start"] --> B["End"]\n\`\`\`\n`;
    const arts = extractArtifactsFromMarkdown(md);
    expect(arts).toHaveLength(1);
    expect(arts[0]?.kind).toBe("mermaid");
    expect(arts[0]?.title).toBe("Flow");

    const diff = computeLineDiff("line1\nold", "line1\nnew");
    expect(diff.some((d) => d.type === "remove" && d.text === "old")).toBe(true);
    expect(diff.some((d) => d.type === "add" && d.text === "new")).toBe(true);
  });
});

describe("Project context", () => {
  it("keeps instructions separate from reference material and speaker history", () => {
    const prompt = buildSpeakerAttributedPrompt({
      roomName: "design", projectInstructions: "Always include a design checklist.",
      personaPrompt: "Speak as a reviewer.",
      history: [{ role: "user", content: "Discuss the brief", authorDisplayName: "Lou" }],
    });
    expect(prompt.systemPrompt).toContain("Project instructions:\nAlways include a design checklist.");
    expect(prompt.systemPrompt).toContain("Speak as a reviewer.");
    expect(prompt.messages).toHaveLength(1);
    expect(prompt.messages[0]?.content).not.toContain("checklist");
    expect(buildSpeakerAttributedPrompt({ roomName: "another", history: [] }).systemPrompt)
      .not.toContain("checklist");
  });

  it("rejects empty messages, overlong instructions and more than three selections", () => {
    const msg = { roomId: crypto.randomUUID(), content: "Hello" };
    expect(SendMessageSchema.safeParse({ ...msg, content: "   " }).success).toBe(false);
    expect(SendMessageSchema.safeParse({ ...msg, selectedModels: ["a", "b", "c", "d"] }).success).toBe(false);
    expect(UpdateWorkspaceSettingsSchema.safeParse({ instructions: "x".repeat(4001) }).success).toBe(false);
    expect(CreateResourceNoteSchema.parse({ ...msg, title: "Note", content: "Only this room." }).visibility).toBe("room");
  });
});
