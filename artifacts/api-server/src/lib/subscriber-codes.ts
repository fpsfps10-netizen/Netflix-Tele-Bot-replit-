import { eq } from "drizzle-orm";
import { db, withDbRetry, subscribersTable } from "@workspace/db";

/** Generate a unique subscriber code like MRN-4F2K. */
export async function generateUniqueCode(): Promise<string> {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let attempt = 0; attempt < 20; attempt++) {
    let suffix = "";
    for (let i = 0; i < 4; i++) {
      suffix += chars[Math.floor(Math.random() * chars.length)];
    }
    const code = `MRN-${suffix}`;
    const [existing] = await withDbRetry(() =>
      db
        .select({ id: subscribersTable.id })
        .from(subscribersTable)
        .where(eq(subscribersTable.code, code)),
    );
    if (!existing) return code;
  }
  return `MRN-${Date.now().toString(36).slice(-4).toUpperCase()}`;
}
