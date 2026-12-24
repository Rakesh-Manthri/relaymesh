import { estimateTokens } from "./prompt-builder.js";
import type { CitationItem } from "./types.js";

export const EMBEDDING_DIM = 384;

export interface TextChunk {
  index: number;
  heading: string | null;
  content: string;
  tokenCount: number;
}

/**
 * Splits Markdown, prose, JSON, CSV, or code documents into overlapping chunks
 * while preserving the nearest Markdown heading for citation context.
 */
export function chunkDocument(
  rawText: string,
  options: { maxChars?: number; overlapChars?: number } = {},
): TextChunk[] {
  const maxChars = options.maxChars ?? 900;
  const overlapChars = options.overlapChars ?? 140;
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const paragraphs = normalized.split(/\n{2,}/);
  const chunks: TextChunk[] = [];
  let currentHeading: string | null = null;
  let buffer = "";

  const flush = (carryOverlap: boolean) => {
    const text = buffer.trim();
    if (!text) return;
    chunks.push({
      index: chunks.length,
      heading: currentHeading,
      content: text,
      tokenCount: estimateTokens(text),
    });
    if (carryOverlap && overlapChars > 0) {
      buffer = text.slice(-overlapChars);
    } else {
      buffer = "";
    }
  };

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;

    const headingMatch = /^(#{1,4})\s+(.+)$/m.exec(trimmed);
    if (headingMatch && headingMatch[2]) {
      if (buffer.length > maxChars / 2) flush(false);
      currentHeading = headingMatch[2].trim().slice(0, 120);
    }

    if (buffer.length + trimmed.length + 2 > maxChars && buffer.length > 0) {
      flush(true);
    }

    if (trimmed.length > maxChars) {
      let offset = 0;
      while (offset < trimmed.length) {
        const piece = trimmed.slice(offset, offset + maxChars);
        buffer = buffer ? `${buffer}\n\n${piece}` : piece;
        if (buffer.length >= maxChars) flush(true);
        offset += Math.max(1, maxChars - overlapChars);
      }
    } else {
      buffer = buffer ? `${buffer}\n\n${trimmed}` : trimmed;
    }
  }

  flush(false);
  return chunks;
}

function hashTokenToBucket(token: string): { idx: number; sign: number } {
  let h = 2166136261;
  for (let i = 0; i < token.length; i += 1) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const unsigned = h >>> 0;
  return {
    idx: unsigned % EMBEDDING_DIM,
    sign: (unsigned & 1) === 0 ? 1 : -1,
  };
}

/**
 * Deterministic 384-dim signed feature-hashing + bigram embedding vector.
 * Guarantees working pgvector cosine search even when no external embedding API key is configured.
 */
export function computeDeterministicEmbedding(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9_\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  if (tokens.length === 0) return vec;

  const stop = new Set(["the", "and", "for", "with", "that", "this", "from", "are", "was", "were"]);
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (stop.has(tok)) continue;
    const weight = 1 + Math.min(tok.length, 10) * 0.08;
    const { idx, sign } = hashTokenToBucket(tok);
    vec[idx] = (vec[idx] ?? 0) + sign * weight;

    if (i + 1 < tokens.length) {
      const next = tokens[i + 1]!;
      const bg = hashTokenToBucket(`${tok}_${next}`);
      vec[bg.idx] = (vec[bg.idx] ?? 0) + bg.sign * 0.6;
    }
  }

  let normSq = 0;
  for (const v of vec) normSq += v * v;
  const norm = Math.sqrt(normSq);
  if (norm === 0) return vec;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function mapCitedChunks(
  answer: string,
  candidates: CitationItem[],
): CitationItem[] {
  const citedIndices = new Set<number>();
  const regex = /\[(\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(answer)) !== null) {
    const n = Number.parseInt(match[1] ?? "", 10);
    if (!Number.isNaN(n)) citedIndices.add(n);
  }
  if (citedIndices.size === 0) return candidates;
  return candidates.filter((c) => citedIndices.has(c.index));
}

export function formatVectorLiteral(embedding: number[]): string {
  return `[${embedding.map((n) => (Number.isFinite(n) ? n.toFixed(6) : "0")).join(",")}]`;
}
