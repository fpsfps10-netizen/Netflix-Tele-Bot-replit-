import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  // Close idle connections after 30s so the client drops them BEFORE Neon
  // terminates them server-side (error 57P01). Holding connections forever
  // (idleTimeoutMillis: 0) left dead sockets in the pool, which surfaced as
  // FATAL "terminating connection due to administrator command" crashes.
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  // Enable TCP keepalive so dead connections are detected promptly.
  keepAlive: true,
});

// A connection can be killed by Neon while sitting idle in the pool. node-postgres
// emits an 'error' event for that idle client; without a listener it becomes an
// UNCAUGHT EXCEPTION and can take the whole process down. Swallow + log instead:
// the pool will discard the broken client and create a fresh one on next use.
pool.on("error", (err) => {
  console.error("[db] idle pool client error (recovered):", err.message);
});

export const db = drizzle(pool, { schema });

export * from "./schema";

/** Transient connection errors that are safe to retry (Neon suspend/recycle). */
function isRetryableDbError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code: unknown }).code)
      : "";
  return (
    // Neon compute was suspended between keepalive pings
    (msg.includes("endpoint") && msg.includes("disabled")) ||
    // Neon/Postgres terminated the connection (admin command, shutdown, etc.)
    msg.includes("terminating connection") ||
    msg.includes("connection terminated") ||
    msg.includes("connection terminated unexpectedly") ||
    msg.includes("connection refused") ||
    msg.includes("server closed the connection") ||
    msg.includes("econnreset") ||
    code === "57P01" || // admin_shutdown
    code === "57P02" || // crash_shutdown
    code === "57P03" || // cannot_connect_now
    code === "ETIMEDOUT" ||
    code === "ECONNRESET"
  );
}

/**
 * Retry a DB operation up to `retries` times on transient connection errors
 * (Neon compute suspended, connection terminated/recycled, reset). Each retry
 * waits `delayMs` ms to give the database time to recover.
 *
 * SAFETY: only wrap reads or idempotent operations. Retrying a non-idempotent
 * write after an ambiguous network failure can duplicate its effect (the write
 * may have committed before the connection dropped).
 */
export async function withDbRetry<T>(
  fn: () => Promise<T>,
  retries = 4,
  delayMs = 2500,
): Promise<T> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      if (isRetryableDbError(err) && attempt < retries) {
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
  // TypeScript needs this — the loop always returns or throws
  throw new Error("withDbRetry: unreachable");
}
