import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres, { type Sql } from "postgres";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "../..");

function loadEnvFileIfPresent(): void {
  if (process.env.DATABASE_URL) return;
  const envPath = path.join(REPO_ROOT, ".env");
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export function getDatabaseUrl(): string {
  loadEnvFileIfPresent();
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set. Configure DATABASE_URL in .env or environment variables (see .env.example)."
    );
  }
  return url;
}

export function createDbClient(connectionString?: string): Sql {
  const url = connectionString ?? getDatabaseUrl();
  return postgres(url, {
    max: 5,
    idle_timeout: 10,
    connect_timeout: 15,
    onnotice: () => {},
  });
}
