import { Pool } from "pg";
import { loadEnvOnce } from "./env";

loadEnvOnce();

const isProduction = process.env.NODE_ENV === "production";
const isHostedRuntime = isProduction;
let schemaHealthCheckStarted = false;

function normalizeDatabaseUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const sslMode = (parsed.searchParams.get("sslmode") || "").toLowerCase();

    // Future-proof pg/libpq behavior and silence the pg-connection-string warning.
    if (sslMode === "require") {
      parsed.searchParams.set("sslmode", "verify-full");
      return parsed.toString();
    }

    return url;
  } catch {
    return url;
  }
}

function resolveDatabaseUrl(): string {
  const envUrl =
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    process.env.POSTGRES_URL_NON_POOLING;

  if (envUrl) {
    return normalizeDatabaseUrl(envUrl);
  }

  if (isHostedRuntime) {
    throw new Error(
      "Database connection URL is required in production/runtime environment. Set DATABASE_URL or POSTGRES_URL."
    );
  }

  return "postgresql://localhost/construction_db";
}

const databaseUrl = resolveDatabaseUrl();

function isLocalOrInternalDatabaseHost(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = (parsed.hostname || "").toLowerCase();
    // Local loopback or internal single-label container service names (e.g. `postgres`)
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || !host.includes(".");
  } catch {
    return /localhost|127\.0\.0\.1/i.test(url);
  }
}

function resolveSslOption(url: string) {
  const explicitSsl = String(process.env.DATABASE_SSL || "").trim().toLowerCase();
  if (explicitSsl === "disable" || explicitSsl === "false") {
    return undefined;
  }
  if (explicitSsl === "require-no-verify") {
    return { rejectUnauthorized: false };
  }

  if (!isHostedRuntime || isLocalOrInternalDatabaseHost(url)) {
    return undefined;
  }

  try {
    const parsed = new URL(url);
    const sslMode = (parsed.searchParams.get("sslmode") || "").toLowerCase();

    if (sslMode === "disable" || sslMode) {
      return undefined;
    }
  } catch {
    // Ignore parse failures and use production-safe fallback.
  }

  return { rejectUnauthorized: false };
}

if (isHostedRuntime && /localhost|127\.0\.0\.1/i.test(databaseUrl)) {
  console.warn(
    "[DB Config] Database URL points to localhost in production environment. Set DATABASE_URL in Voroa service variables."
  );
}

console.log("[DB Config] Connecting to:", databaseUrl.replace(/:[^@]*@/, ":***@")); // Log without password

export const pool = new Pool({
  connectionString: databaseUrl,
  ssl: resolveSslOption(databaseUrl),
  connectionTimeoutMillis: 15000,
});

pool.on("error", (err) => {
  console.error("[DB Pool Error]", err.message);
});

export async function testDbConnection() {
  const client = await pool.connect();
  try {
    const res = await client.query("SELECT NOW()");
    console.log("✅ DB connected at:", res.rows[0].now);
  } finally {
    client.release();
  }
}

export async function logCriticalSchemaHealth() {
  const query =
    `SELECT table_name, column_name
     FROM information_schema.columns
     WHERE table_schema = 'public'
       AND (
         (table_name = 'users' AND column_name = 'org_role')
         OR (table_name = 'user_invites' AND column_name = 'org_role')
       )`;

  try {
    let rows: any[] = [];
    let lastError: any = null;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const result = await pool.query(query);
        rows = result.rows;
        lastError = null;
        break;
      } catch (error: any) {
        lastError = error;
        const isTransientTls = /secure TLS connection|socket disconnected/i.test(error?.message || "");

        if (!isTransientTls || attempt === 3) {
          throw error;
        }

        await new Promise((resolve) => setTimeout(resolve, attempt * 400));
      }
    }

    if (lastError) {
      throw lastError;
    }

    const found = new Set(rows.map((row: any) => `${row.table_name}.${row.column_name}`));
    const required = ["users.org_role", "user_invites.org_role"];
    const missing = required.filter((item) => !found.has(item));

    if (missing.length) {
      console.error(
        `[DB Schema] Missing required columns: ${missing.join(", ")}. Apply migration 010_add_org_role_for_architects.sql to this database.`
      );
      return;
    }

    console.log("[DB Schema] Critical migration columns are present.");
  } catch (err: any) {
    console.error("[DB Schema] Unable to verify schema health:", err?.message || err);
  }
}

export function startSchemaHealthCheckOnce() {
  if (schemaHealthCheckStarted) {
    return;
  }
  schemaHealthCheckStarted = true;

  void logCriticalSchemaHealth();
}
