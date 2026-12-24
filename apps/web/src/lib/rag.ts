import { eq } from "drizzle-orm";
import {
  chunkDocument,
  computeDeterministicEmbedding,
  formatVectorLiteral,
  type CitationItem,
} from "@relaymesh/shared";
import { getDb, getPool } from "@/db";
import { resources } from "@/db/schema";
import { uploadResourceObject } from "./storage";

/**
 * Extracts readable UTF-8 text from supported formats:
 * Markdown, TXT, CSV, JSON, code files, and basic PDF text streams.
 */
export function extractTextFromUpload(buffer: Buffer, filename: string, mimeType: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf") || mimeType === "application/pdf") {
    const raw = buffer.toString("latin1");
    // Extract readable parenthesized PDF string literals without crashing on compressed PDFs
    const matches = raw.match(/\(([^()\\]{3,})\)/g) ?? [];
    const extracted = matches
      .map((s) => s.slice(1, -1))
      .filter((s) => /[a-zA-Z0-9]{3,}/.test(s))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (extracted.length >= 20) return extracted;
    return buffer.toString("utf8").replace(/[^\x20-\x7E\n\r\t]/g, " ").trim().slice(0, 50_000);
  }
  return buffer.toString("utf8").trim();
}

export async function ingestRoomResource(input: {
  workspaceId: string;
  roomId: string;
  uploadedBy: string;
  title: string;
  filename: string;
  mimeType: string;
  buffer: Buffer;
  visibility?: "room" | "private";
}) {
  const db = getDb();
  const pool = getPool();
  const text = extractTextFromUpload(input.buffer, input.filename, input.mimeType);
  if (!text || text.length < 5) {
    throw new Error("Document appears empty or contains no extractable text.");
  }

  const stored = await uploadResourceObject(input.roomId, input.filename, input.buffer, input.mimeType);
  const chunks = chunkDocument(text);

  const [resource] = await db
    .insert(resources)
    .values({
      workspaceId: input.workspaceId,
      roomId: input.roomId,
      uploadedBy: input.uploadedBy,
      title: input.title.trim(),
      filename: input.filename.trim(),
      mimeType: input.mimeType,
      sizeBytes: input.buffer.byteLength,
      storageKey: stored.storageKey,
      visibility: input.visibility ?? "room",
      rawContentFallback: text.slice(0, 100_000),
      chunkCount: chunks.length,
      status: "ready",
    })
    .returning();

  for (const chunk of chunks) {
    const vec = computeDeterministicEmbedding(
      `${input.title} ${chunk.heading ?? ""} ${chunk.content}`,
    );
    await pool.query(
      `INSERT INTO resource_chunks
        (workspace_id, room_id, resource_id, chunk_index, heading, content, token_count, embedding, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::vector, $9::jsonb)`,
      [
        input.workspaceId,
        input.roomId,
        resource!.id,
        chunk.index,
        chunk.heading,
        chunk.content,
        chunk.tokenCount,
        formatVectorLiteral(vec),
        JSON.stringify({ filename: input.filename, title: input.title }),
      ],
    );
  }

  return resource!;
}

/**
 * HARD TENANT & ROOM ISOLATION:
 * Every vector similarity search strictly filters by BOTH workspace_id AND room_id,
 * plus resource visibility (`room` or uploaded by invoking user).
 */
export async function retrieveRoomCitations(input: {
  workspaceId: string;
  roomId: string;
  userId: string;
  query: string;
  topK?: number;
}): Promise<CitationItem[]> {
  const pool = getPool();
  const topK = Math.min(8, Math.max(1, input.topK ?? 3));
  const queryVec = computeDeterministicEmbedding(input.query);
  const literal = formatVectorLiteral(queryVec);

  const res = await pool.query(
    `SELECT
       rc.id AS chunk_id,
       rc.resource_id,
       rc.chunk_index,
       rc.heading,
       rc.content,
       r.title AS resource_title,
       r.filename,
       (1 - (rc.embedding <=> $3::vector)) AS score
     FROM resource_chunks rc
     INNER JOIN resources r ON r.id = rc.resource_id
     WHERE rc.workspace_id = $1
       AND rc.room_id = $2
       AND r.workspace_id = $1
       AND r.room_id = $2
       AND (r.visibility = 'room' OR r.uploaded_by = $4)
     ORDER BY rc.embedding <=> $3::vector ASC
     LIMIT $5`,
    [input.workspaceId, input.roomId, literal, input.userId, topK],
  );

  const queryTerms = input.query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 3);

  return res.rows
    .map((row, idx) => {
      const baseScore = Number(row.score ?? 0);
      const lowerContent = `${row.resource_title} ${row.heading ?? ""} ${row.content}`.toLowerCase();
      const lexicalBoost = queryTerms.some((t) => lowerContent.includes(t)) ? 0.15 : 0;
      return {
        index: idx + 1,
        resourceId: row.resource_id as string,
        resourceTitle: row.resource_title as string,
        filename: row.filename as string,
        chunkId: row.chunk_id as string,
        chunkIndex: Number(row.chunk_index),
        heading: (row.heading as string | null) ?? null,
        snippet: String(row.content).slice(0, 600),
        score: Number(Math.max(0, Math.min(1, baseScore + lexicalBoost)).toFixed(3)),
      };
    })
    .filter((item) => item.score > 0.05 || queryTerms.length === 0);
}

export async function deleteRoomResource(
  workspaceId: string,
  roomId: string,
  resourceId: string,
): Promise<boolean> {
  const db = getDb();
  const deleted = await db
    .delete(resources)
    .where(eq(resources.id, resourceId))
    .returning({ id: resources.id, workspaceId: resources.workspaceId, roomId: resources.roomId });
  const row = deleted[0];
  return Boolean(row && row.workspaceId === workspaceId && row.roomId === roomId);
}
