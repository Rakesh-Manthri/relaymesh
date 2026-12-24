import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Pool } from "pg";

async function migrate() {
  const databaseUrl =
    process.env.DATABASE_URL ?? "postgresql://relaymesh:relaymesh_dev_password@localhost:5432/relaymesh";
  const isLocal =
    databaseUrl.includes("localhost") ||
    databaseUrl.includes("127.0.0.1") ||
    databaseUrl.includes("sslmode=disable");

  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });

  try {
    const sqlPath = resolve(process.cwd(), "drizzle/0000_init.sql");
    const sql = readFileSync(sqlPath, "utf8");
    await pool.query(sql);
    console.log("Migration 0000_init.sql applied successfully.");
  } finally {
    await pool.end();
  }
}

migrate().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
