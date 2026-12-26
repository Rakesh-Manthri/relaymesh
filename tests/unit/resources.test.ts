import { describe, expect, it } from "vitest";
import { CreateBranchSchema, hasPermission } from "@relaymesh/shared";
import { extractTextFromUpload, imageType } from "@/lib/rag";
import { withImage } from "@/lib/llm-router";

describe("Resource formats", () => {
  it.each([
    ["89504e470d0a1a0a0000", "image/png"],
    ["ffd8ffe00000", "image/jpeg"],
    ["4749463839610000", "image/gif"],
    ["524946460000000057454250", "image/webp"],
  ])("recognizes %s from the bytes and skips the text index", async (hex, mime) => {
    const file = Buffer.from(hex, "hex");
    expect(imageType(file)).toBe(mime);
    expect(await extractTextFromUpload(file, "file", "application/octet-stream")).toBe("");
  });

  it("indexes UTF-8 and never indexes opaque binary data", async () => {
    const read = (buffer: Buffer) => extractTextFromUpload(buffer, "document", "application/octet-stream");
    expect(await read(Buffer.from("  你好 café\n"))).toBe("你好 café");
    expect(await read(Buffer.from([0xff, 0xfe, 0xfa]))).toBe("");
    expect(await read(Buffer.from([0x41, 0, 0x42]))).toBe("");
    await expect(read(Buffer.alloc(0))).rejects.toMatchObject({ status: 400, code: "INVALID_FILE" });
    await expect(extractTextFromUpload(Buffer.from("invalid"), "bad.pdf", "application/pdf"))
      .rejects.toMatchObject({ status: 400, code: "INVALID_PDF" });
  });

  it("attaches an image only to the current user turn in each provider's format", () => {
    const messages = [
      { role: "user" as const, content: "First" },
      { role: "assistant" as const, content: "Hello" },
      { role: "user" as const, content: "What is this?" },
    ];
    const image = { mimeType: "image/jpeg", data: "YWJj" };
    const openai = withImage(messages, image, "openai");
    const anthropic = withImage(messages, image, "anthropic");
    expect(openai.slice(0, 2)).toEqual(messages.slice(0, 2));
    expect(openai[2]?.content).toEqual([
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,YWJj" } },
      { type: "text", text: "What is this?" },
    ]);
    expect(anthropic[2]?.content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "YWJj" } },
      { type: "text", text: "What is this?" },
    ]);
    expect(withImage(messages, undefined, "openai")).toBe(messages);
    expect(messages[2]?.content).toBe("What is this?");
  });
});

describe("Branch permissions", () => {
  it("allows channel creators and requires a named message boundary", () => {
    expect(hasPermission("guest", "branch:use")).toBe(false);
    expect(hasPermission("member", "branch:use")).toBe(true);
    const messageId = crypto.randomUUID();
    expect(CreateBranchSchema.safeParse({ messageId, name: "  " }).success).toBe(false);
    expect(CreateBranchSchema.safeParse({ messageId: "no", name: "Test" }).success).toBe(false);
    expect(CreateBranchSchema.parse({ messageId, name: " Exploration  " }).name).toBe("Exploration");
  });
});
