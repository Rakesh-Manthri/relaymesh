import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import { getEnv } from "@/lib/env";

export type RelayMeshDb = NodePgDatabase<typeof schema>;

const globalForDb = globalThis as typeof globalThis & {
  __relaymeshPool?: Pool;
  __relaymeshDb?: RelayMeshDb;
};

export function getPool(): Pool {
  if (!globalForDb.__relaymeshPool) {
    const { DATABASE_URL } = getEnv();
    const isLocal =
      DATABASE_URL.includes("localhost") ||
      DATABASE_URL.includes("127.0.0.1") ||
      DATABASE_URL.includes("sslmode=disable");
    globalForDb.__relaymeshPool = new Pool({
      connectionString: DATABASE_URL,
      max: 12,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      ssl: isLocal ? false : { rejectUnauthorized: false },
    });
  }
  return globalForDb.__relaymeshPool;
}

export function getDb(): RelayMeshDb {
  if (!globalForDb.__relaymeshDb) {
    globalForDb.__relaymeshDb = drizzle(getPool(), { schema });
  }
  return globalForDb.__relaymeshDb;
}

export async function closeDb(): Promise<void> {
  if (globalForDb.__relaymeshPool) {
    await globalForDb.__relaymeshPool.end();
    globalForDb.__relaymeshPool = undefined;
    globalForDb.__relaymeshDb = undefined;
  }
}

export { schema };
