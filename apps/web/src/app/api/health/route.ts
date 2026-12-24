import { eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb, getPool } from "@/db";
import { getEnv } from "@/lib/env";

export async function GET() {
  try {
    const pool = getPool();
    await pool.query("SELECT 1");
    const env = getEnv();
    return NextResponse.json({
      ok: true,
      service: "relaymesh",
      version: "0.1.0",
      realtimeDriver: env.REALTIME_DRIVER,
      storageDriver: env.STORAGE_DRIVER,
      demoMode: env.NEXT_PUBLIC_DEMO_MODE === "true",
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[Healthcheck Error]", err instanceof Error ? err.message : "DB error");
    return NextResponse.json(
      { ok: false, service: "relaymesh", error: "Database unreachable" },
      { status: 503 },
    );
  }
}

// Unused imports guard
void eq;
void sql;
void getDb;
