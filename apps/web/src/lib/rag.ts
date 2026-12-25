import { and, desc, eq, or } from "drizzle-orm";
import {
  chunkDocument,
  computeDeterministicEmbedding,
  formatVectorLiteral,
  type CitationItem,
} from "@relaymesh/shared";
import { getDb, getPool } from "@/db";
import { resources, resourceChunks } from "@/db/schema";
import { HttpError } from "./http";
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
  visibility?: "room" | "private" | "project";
}) {
  const db = getDb();
  const text = extractTextFromUpload(input.buffer, input.filename, input.mimeType);
  if (!text || text.includes("\0")) {
    throw new HttpError(400, "Upload a non-empty text file or readable PDF.", "INVALID_FILE");
  }

  const stored = await uploadResourceObject(input.roomId, input.filename, input.buffer, input.mimeType);
  const chunks = chunkDocument(text);

  return db.transaction(async (tx) => {
    const [resource] = await tx.insert(resources).values({
      workspaceId: input.workspaceId,
      roomId: input.roomId,
      uploadedBy: input.uploadedBy,
      title: input.title.trim(),
      filename: input.filename.trim(),
      mimeType: input.mimeType,
      sizeBytes: input.buffer.byteLength,
      storageKey: stored.storageKey,
      visibility: input.visibility ?? "room",
      originalBytes: input.buffer,
      rawContentFallback: text.slice(0, 100_000),
      chunkCount: chunks.length,
      status: "ready",
    }).returning(resourceFields);

    for (let i = 0; i < chunks.length; i += 100) {
      await tx.insert(resourceChunks).values(chunks.slice(i, i + 100).map((chunk) => ({
        workspaceId: input.workspaceId,
        roomId: input.roomId,
        resourceId: resource!.id,
        chunkIndex: chunk.index,
        heading: chunk.heading,
        content: chunk.content,
        tokenCount: chunk.tokenCount,
        embedding: computeDeterministicEmbedding(`${input.title} ${chunk.heading ?? ""} ${chunk.content}`),
        metadata: { filename: input.filename, title: input.title },
      })));
    }
    return resource!;
  });
}

const resourceFields = {
  id: resources.id, title: resources.title, filename: resources.filename,
  mimeType: resources.mimeType, sizeBytes: resources.sizeBytes, visibility: resources.visibility,
  chunkCount: resources.chunkCount, status: resources.status, createdAt: resources.createdAt,
};

// Callers must first authorize access to the target room.
export function visibleResources(workspaceId: string, roomId: string, userId?: string) {
  return and(eq(resources.workspaceId, workspaceId), or(
    eq(resources.visibility, "project"),
    and(eq(resources.roomId, roomId), or(
      eq(resources.visibility, "room"),
      userId ? eq(resources.uploadedBy, userId) : undefined,
    )),
  ));
}

export function listResources(workspaceId: string, roomId: string, userId: string) {
  return getDb().select(resourceFields).from(resources)
    .where(visibleResources(workspaceId, roomId, userId)).orderBy(desc(resources.createdAt));
}

export async function retrieveRoomCitations(input: {
  workspaceId: string;
  roomId: string;
  userId: string;
  query: string;
  topK?: number;
  includePrivate?: boolean;
  resourceId?: string;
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
       AND rc.room_id = r.room_id
       AND r.workspace_id = $1
       AND (r.visibility = 'project' OR
            (r.room_id = $2 AND (r.visibility = 'room' OR ($6 AND r.uploaded_by = $4))))
       AND ($7::uuid IS NULL OR r.id = $7)
       AND r.status = 'ready'
     ORDER BY rc.embedding <=> $3::vector ASC
     LIMIT $5`,
    [input.workspaceId, input.roomId, literal, input.userId, topK, input.includePrivate ?? false, input.resourceId ?? null],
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
    .filter((item) => input.resourceId || item.score > 0.05 || queryTerms.length === 0)
    .map((item, idx) => ({ ...item, index: idx + 1 }));
}

export async function deleteRoomResource(
  workspaceId: string,
  roomId: string,
  resourceId: string,
  userId?: string,
  onlyPrivate = false,
): Promise<boolean> {
  const deleted = await getDb().delete(resources)
    .where(and(
      eq(resources.id, resourceId),
      visibleResources(workspaceId, roomId, userId),
      onlyPrivate ? eq(resources.visibility, "private") : undefined,
    ))
    .returning({ id: resources.id });
  return deleted.length > 0;
}
