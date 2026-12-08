import fs from "node:fs";
import path from "node:path";
import type { Sql } from "postgres";
import { createDbClient, REPO_ROOT } from "./db.js";

export async function runMigrations(sql: Sql): Promise<void> {
  const migrationsDir = path.join(REPO_ROOT, "supabase/migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const ddl = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    await sql.unsafe(ddl);
  }
}

async function main(): Promise<void> {
  const sql = createDbClient();
  try {
    console.log("[db:migrate] Applying supabase/migrations/*.sql ...");
    await runMigrations(sql);
    console.log("[db:migrate] Schema applied cleanly.");
  } finally {
    await sql.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error("[db:migrate] Failed:", err);
    process.exit(1);
  });
}
