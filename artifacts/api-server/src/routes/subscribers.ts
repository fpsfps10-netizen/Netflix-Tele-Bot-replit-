import { Router } from "express";
import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { db, withDbRetry } from "@workspace/db";
import { subscribersTable, updateSubscriberSchema, netflixAccountsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { generateUniqueCode } from "../lib/subscriber-codes.js";
import { bot } from "../lib/bot.js";

const router = Router();
const FIREBASE_PROJECT_ID = "netflix-manager-14d0c";
const firebaseKeys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function pendingSubscriberId(panelId: string): number {
  const digest = createHash("sha256").update(panelId).digest();
  const suffix = digest.readBigUInt64BE(0) & ((1n << 48n) - 1n);
  return Number(1_000_000_000_000_000n + suffix);
}

async function isAuthorizedPanelAdmin(authorization: string | undefined): Promise<boolean> {
  const allowedEmails = (process.env.FIREBASE_ADMIN_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  if (allowedEmails.length === 0 || !authorization?.startsWith("Bearer ")) {
    return false;
  }

  const token = authorization.slice("Bearer ".length).trim();
  if (!token) return false;

  const { payload } = await jwtVerify(token, firebaseKeys, {
    algorithms: ["RS256"],
    issuer: `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`,
    audience: FIREBASE_PROJECT_ID,
  });
  const email = typeof payload.email === "string" ? payload.email.toLowerCase() : "";
  return payload.email_verified === true && allowedEmails.includes(email);
}

router.post("/bot-panel/subscribers", async (req, res) => {
  if (!process.env.FIREBASE_ADMIN_EMAILS?.trim()) {
    return res.status(503).json({ error: "Bot panel access is not configured." });
  }

  try {
    if (!(await isAuthorizedPanelAdmin(req.header("authorization")))) {
      return res.status(403).json({ error: "Only the approved Firebase administrator can register bot subscribers." });
    }
  } catch {
    return res.status(401).json({ error: "Firebase sign-in could not be verified. Sign in again and retry." });
  }

  const body = req.body as Record<string, unknown>;
  const panelId = typeof body.panelId === "string" ? body.panelId.trim() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const profileName = typeof body.profileName === "string" ? body.profileName.trim() : "";
  const expiryDate = typeof body.expiryDate === "string" ? body.expiryDate.trim() : "";

  if (
    !panelId || panelId.length > 200 ||
    !name || name.length > 200 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320 ||
    profileName.length > 200 ||
    !isValidDate(expiryDate)
  ) {
    return res.status(400).json({ error: "Enter a customer name, valid Netflix email, and valid expiry date." });
  }

  try {
    const id = pendingSubscriberId(panelId);
    const [existing] = await withDbRetry(() =>
      db.select().from(subscribersTable).where(eq(subscribersTable.id, id)),
    );

    let code: string;
    if (existing) {
      if (
        existing.name !== name ||
        existing.email !== email ||
        existing.expiryDate !== expiryDate ||
        existing.profileName !== profileName
      ) {
        return res.status(409).json({ error: "This panel record is already linked to a different bot subscriber." });
      }
      if (!existing.code) {
        return res.status(409).json({ error: "The bot record has already been activated but its link is no longer available." });
      }
      code = existing.code;
    } else {
      code = await generateUniqueCode();
      await withDbRetry(() =>
        db.insert(subscribersTable).values({
          id,
          code,
          name,
          email,
          profileName,
          expiryDate,
        }),
      );
    }

    const { username } = await bot.telegram.getMe();
    return res.status(existing ? 200 : 201).json({
      code,
      activationLink: `https://t.me/${username}?start=${encodeURIComponent(code)}`,
    });
  } catch (error) {
    req.log?.error({ err: error }, "Failed to register subscriber from the subscription panel");
    return res.status(500).json({ error: "Could not register this customer in the bot. Please retry." });
  }
});

router.get("/subscribers", async (req, res) => {
  const users = await db
    .select({
      id: subscribersTable.id,
      code: subscribersTable.code,
      name: subscribersTable.name,
      email: subscribersTable.email,
      profileName: subscribersTable.profileName,
      expiryDate: subscribersTable.expiryDate,
      supplierId: subscribersTable.supplierId,
      netflixAccountId: subscribersTable.netflixAccountId,
      createdAt: subscribersTable.createdAt,
      updatedAt: subscribersTable.updatedAt,
      netflixEmail: netflixAccountsTable.email,
    })
    .from(subscribersTable)
    .leftJoin(netflixAccountsTable, eq(subscribersTable.netflixAccountId, netflixAccountsTable.id))
    .orderBy(netflixAccountsTable.email, subscribersTable.name);
  res.json(users);
});

router.get("/subscribers/:id", async (req, res) => {
  const id = Number(req.params.id);
  const [user] = await db
    .select({
      id: subscribersTable.id,
      code: subscribersTable.code,
      name: subscribersTable.name,
      email: subscribersTable.email,
      profileName: subscribersTable.profileName,
      expiryDate: subscribersTable.expiryDate,
      supplierId: subscribersTable.supplierId,
      netflixAccountId: subscribersTable.netflixAccountId,
      createdAt: subscribersTable.createdAt,
      updatedAt: subscribersTable.updatedAt,
      netflixEmail: netflixAccountsTable.email,
    })
    .from(subscribersTable)
    .leftJoin(netflixAccountsTable, eq(subscribersTable.netflixAccountId, netflixAccountsTable.id))
    .where(eq(subscribersTable.id, id));
  if (!user) return res.status(404).json({ error: "Not found" });
  return res.json(user);
});

router.patch("/subscribers/:id", async (req, res) => {
  const id = Number(req.params.id);
  const parsed = updateSubscriberSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const [updated] = await db
    .update(subscribersTable)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(subscribersTable.id, id))
    .returning();
  if (!updated) return res.status(404).json({ error: "Not found" });
  return res.json(updated);
});

router.delete("/subscribers/:id", async (req, res) => {
  const id = Number(req.params.id);
  await db.delete(subscribersTable).where(eq(subscribersTable.id, id));
  res.status(204).send();
});

router.post("/subscribers/check-expiry", async (req, res) => {
  const { checkExpiryAndNotify } = await import("../lib/bot.js");
  await checkExpiryAndNotify();
  res.json({ ok: true });
});

router.post("/subscribers/admin-digest", async (req, res) => {
  const { sendAdminDigest } = await import("../lib/bot.js");
  await sendAdminDigest();
  res.json({ ok: true });
});

export default router;
