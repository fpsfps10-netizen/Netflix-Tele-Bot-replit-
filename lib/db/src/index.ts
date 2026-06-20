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
  idleTimeoutMillis: 0,
  connectionTimeoutMillis: 10000,
});

export const db = drizzle(pool, { schema });

export * from "./schema";

/**
 * Retry a DB operation up to `retries` times when Neon returns
 * "endpoint disabled" (the compute was suspended between keepalive pings).
 * Each retry waits `delayMs` ms to give Neon time to wake up.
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
      const msg = err instanceof Error ? err.message : String(err);
      const isNeonSuspended =
        msg.includes("endpoint") && msg.includes("disabled");
      if (isNeonSuspended && attempt < retries) {
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      throw err;
    }
  }
  // TypeScript needs this — the loop always returns or throws
  throw new Error("withDbRetry: unreachable");
}
