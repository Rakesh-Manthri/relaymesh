import { and, desc, eq, or, sql } from "drizzle-orm";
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

// Never pass arbitrary file bytes through Postgres text columns or the text index.
export function imageType(buffer: Buffer) {
  if (buffer.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (buffer.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (/^GIF8[79]a/.test(buffer.subarray(0, 6).toString("ascii"))) return "image/gif";
  if (buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}

export async function extractTextFromUpload(buffer: Buffer, filename: string, mimeType: string) {
  if (!buffer.length) throw new HttpError(400, "The file is empty.", "INVALID_FILE");
  if (imageType(buffer)) return "";
  if (/\.pdf$/i.test(filename) || mimeType === "application/pdf" || buffer.subarray(0, 5).toString() === "%PDF-") {
    try {
      const { extractText } = await import("unpdf");
      const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
      return text.replaceAll("\0", "").trim();
    } catch {
      throw new HttpError(400, "Could not read this PDF. Check that it opens without a password.", "INVALID_PDF");
    }
  }
  if (mimeType.startsWith("image/") || buffer.includes(0)) return "";
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer).trim();
  } catch {
    return ""; // Other binary formats can be downloaded, but have no searchable text.
  }
}

// Before migration 0002, preserve exact bytes in the fallback column. Scope is
// encoded only by these server-generated storage schemes, never by a filename.
// They remain readable after an upgrade without changing existing private rows.
const legacyShared = "inline-project-v1://";
const legacyLocal = "inline-v1://";
async function supportsOriginals() {
  const result = await getPool().query(
    "SELECT 1 FROM pg_attribute WHERE attrelid = 'resources'::regclass AND attname = 'original_bytes' AND NOT attisdropped",
  );
  return result.rows.length > 0;
}

export async function readResource(workspaceId: string, roomId: string, resourceId: string, userId?: string) {
  const [file] = await getDb().select({
    filename: resources.filename, key: resources.storageKey, title: resources.title,
    bytes: await supportsOriginals() ? resources.originalBytes : sql<null>`null`,
    text: resources.rawContentFallback, mime: resources.mimeType, size: resources.sizeBytes,
  }).from(resources).where(and(
    eq(resources.id, resourceId), visibleResources(workspaceId, roomId, userId),
  ));
  if (!file) throw new HttpError(404, "File unavailable. Ask a member to upload it again.", "NOT_FOUND");
  let bytes = file.bytes;
  if (!bytes && file.text) {
    if (file.key.startsWith(legacyLocal) || file.key.startsWith(legacyShared)) {
      bytes = Buffer.from(file.text, "base64");
    } else if (file.mime !== "application/pdf") {
      bytes = Buffer.from(file.text);
    }
  }
  if (!bytes || bytes.length !== file.size) {
    throw new HttpError(410, "Original file unavailable. Please upload it again.", "FILE_UNAVAILABLE");
  }
  const isPdf =
    bytes.subarray(0, 5).toString("ascii") === "%PDF-" ||
    file.mime === "application/pdf" ||
    /\.pdf$/i.test(file.filename);
  return { filename: file.filename, title: file.title, bytes, image: imageType(bytes), pdf: isPdf };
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
  const text = await extractTextFromUpload(input.buffer, input.filename, input.mimeType);
  const chunks = chunkDocument(text);
  const modern = await supportsOriginals();
  const id = crypto.randomUUID();
  const mimeType = imageType(input.buffer) ?? (input.mimeType.startsWith("image/")
    ? "application/octet-stream" : input.mimeType);
  const visibility = input.visibility ?? "room";
  const stored = modern ? await uploadResourceObject(input.roomId, input.filename, input.buffer, mimeType) : null;
  return db.transaction(async (tx) => {
    if (stored) {
      await tx.insert(resources).values({
        id, workspaceId: input.workspaceId, roomId: input.roomId, uploadedBy: input.uploadedBy,
        title: input.title.trim(), filename: input.filename.trim(), mimeType, visibility,
        sizeBytes: input.buffer.length, storageKey: stored.storageKey, originalBytes: input.buffer,
        rawContentFallback: text.slice(0, 100_000), chunkCount: chunks.length, status: "ready",
      });
    } else {
      const key = (visibility === "project" ? legacyShared : legacyLocal) + id;
      await tx.execute(sql`INSERT INTO resources
        (id, workspace_id, room_id, uploaded_by, title, filename, mime_type, visibility,
         size_bytes, storage_key, raw_content_fallback, chunk_count, status)
        VALUES (${id}, ${input.workspaceId}, ${input.roomId}, ${input.uploadedBy}, ${input.title.trim()},
          ${input.filename.trim()}, ${mimeType}, ${visibility === "project" ? "room" : visibility},
          ${input.buffer.length}, ${key}, ${input.buffer.toString("base64")}, ${chunks.length}, 'ready')`);
    }
    for (let i = 0; i < chunks.length; i += 100) {
      await tx.insert(resourceChunks).values(chunks.slice(i, i + 100).map((chunk) => ({
        workspaceId: input.workspaceId,
        roomId: input.roomId,
        resourceId: id,
        chunkIndex: chunk.index,
        heading: chunk.heading,
        content: chunk.content,
        tokenCount: chunk.tokenCount,
        embedding: computeDeterministicEmbedding(`${input.title} ${chunk.heading ?? ""} ${chunk.content}`),
        metadata: { filename: input.filename, title: input.title },
      })));
    }
    const [resource] = await tx.select(resourceFields).from(resources).where(and(
      eq(resources.id, id), eq(resources.workspaceId, input.workspaceId), eq(resources.roomId, input.roomId),
    ));
    return resource!;
  });
}

const projectScope = sql`(${resources.visibility} = 'project' OR
  (${resources.visibility} = 'room' AND ${resources.storageKey} LIKE ${legacyShared + "%"}))`;

const resourceFields = {
  uploadedBy: resources.uploadedBy,
  id: resources.id, title: resources.title, filename: resources.filename,
  mimeType: resources.mimeType, sizeBytes: resources.sizeBytes, visibility: sql<"project" | "room" | "private">`CASE WHEN ${projectScope} THEN 'project' ELSE ${resources.visibility} END`,
  chunkCount: resources.chunkCount, status: resources.status, createdAt: resources.createdAt,
};

// Callers must first authorize access to the target room.
export function visibleResources(workspaceId: string, roomId: string, userId?: string) {
  return and(eq(resources.workspaceId, workspaceId), or(
    projectScope,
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
       AND (r.visibility = 'project' OR (r.visibility = 'room' AND r.storage_key LIKE $8) OR
            (r.room_id = $2 AND (r.visibility = 'room' OR ($6 AND r.uploaded_by = $4))))
       AND ($7::uuid IS NULL OR r.id = $7)
       AND r.status = 'ready'
     ORDER BY rc.embedding <=> $3::vector ASC
     LIMIT $5`,
    [input.workspaceId, input.roomId, literal, input.userId, topK, input.includePrivate ?? false, input.resourceId ?? null, legacyShared + "%"],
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

export async function renameResource(workspaceId: string, roomId: string, id: string, title: string, userId: string, admin: boolean) {
  return getDb().transaction(async (tx) => {
    const [resource] = await tx.update(resources).set({ title }).where(and(
      eq(resources.id, id), visibleResources(workspaceId, roomId, userId),
      admin ? undefined : eq(resources.uploadedBy, userId),
    )).returning({ ...resourceFields, sourceRoom: resources.roomId });
    if (!resource) throw new HttpError(404, "File unavailable or you cannot rename it.", "NOT_FOUND");
    const { sourceRoom, ...file } = resource;
    const chunks = await tx.select({
      id: resourceChunks.id, heading: resourceChunks.heading, content: resourceChunks.content,
    }).from(resourceChunks).where(and(
      eq(resourceChunks.resourceId, id), eq(resourceChunks.workspaceId, workspaceId), eq(resourceChunks.roomId, sourceRoom),
    ));
    for (let i = 0; i < chunks.length; i += 100) {
      const values = chunks.slice(i, i + 100).map((chunk) => {
        const vector = computeDeterministicEmbedding(`${title} ${chunk.heading ?? ""} ${chunk.content}`);
        return sql`(${chunk.id}::uuid, ${formatVectorLiteral(vector)}::vector)`;
      });
      await tx.execute(sql`UPDATE resource_chunks AS rc SET
        metadata = rc.metadata || jsonb_build_object('title', ${title}::text), embedding = batch.embedding
        FROM (VALUES ${sql.join(values, sql`, `)}) AS batch(id, embedding)
        WHERE rc.id = batch.id AND rc.workspace_id = ${workspaceId} AND rc.room_id = ${sourceRoom} AND rc.resource_id = ${id}`);
    }
    return file;
  });
}
