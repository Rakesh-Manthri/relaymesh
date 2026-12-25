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
    for (const file of ["0000_init.sql", "0001_fk_indexes.sql", "0002_projects.sql"]) {
      const sqlPath = resolve(process.cwd(), "drizzle", file);
      const sql = readFileSync(sqlPath, "utf8");
      await pool.query(sql);
      console.log(`Migration ${file} applied successfully.`);
    }
  } finally {
    await pool.end();
  }
}

migrate().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
