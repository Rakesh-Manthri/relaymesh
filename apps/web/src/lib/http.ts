import { NextResponse } from "next/server";
import { ZodError } from "zod";

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code = "HTTP_ERROR") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function jsonOk<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof HttpError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status },
    );
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: "Validation failed",
        code: "VALIDATION_ERROR",
        issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }
  // Never echo database credentials, keys, or raw stack traces to clients
  const message =
    err instanceof Error && process.env.NODE_ENV !== "production"
      ? err.message
      : "Internal server error";
  console.error("[RelayMesh API Error]", err instanceof Error ? err.message : "Unknown error");
  return NextResponse.json({ error: message, code: "INTERNAL_ERROR" }, { status: 500 });
}

export async function parseJsonBody<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, "Invalid JSON request body", "INVALID_JSON");
  }
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "room";
}

export function redactSecrets(text: string): string {
  return text
    .replace(/(sk-[a-zA-Z0-9_-]{12,})/g, "[REDACTED_KEY]")
    .replace(/(AIza[a-zA-Z0-9_-]{16,})/g, "[REDACTED_KEY]")
    .replace(/(gsk_[a-zA-Z0-9_-]{12,})/g, "[REDACTED_KEY]")
    .replace(/(Bearer\s+)[a-zA-Z0-9._-]{12,}/gi, "$1[REDACTED_TOKEN]");
}
