import { Router, type Request, type Response } from "express";
import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { db, withDbRetry } from "@workspace/db";
import { subscribersTable, updateSubscriberSchema, netflixAccountsTable, suppliersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import {
  ListBotPanelSuppliersResponse,
  RegisterBotPanelSubscriberBody,
  RegisterBotPanelSubscriberResponse,
} from "@workspace/api-zod";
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

async function requirePanelAdmin(
  req: Request,
  res: Response,
): Promise<boolean> {
  if (!process.env.FIREBASE_ADMIN_EMAILS?.trim()) {
    res.status(503).json({ error: "Bot panel access is not configured." });
    return false;
  }

  try {
    if (!(await isAuthorizedPanelAdmin(req.header("authorization")))) {
      res.status(403).json({ error: "Only the approved Firebase administrator can use the subscription panel." });
      return false;
    }
  } catch {
    res.status(401).json({ error: "Firebase sign-in could not be verified. Sign in again and retry." });
    return false;
  }

  return true;
}

router.get("/bot-panel/suppliers", async (req, res): Promise<void> => {
  if (!(await requirePanelAdmin(req, res))) return;

  try {
    const [suppliers, accounts] = await Promise.all([
      withDbRetry(() =>
        db.select({ id: suppliersTable.id, name: suppliersTable.name })
          .from(suppliersTable)
          .orderBy(suppliersTable.name),
      ),
      withDbRetry(() =>
        db.select({
          id: netflixAccountsTable.id,
          supplierId: netflixAccountsTable.supplierId,
          email: netflixAccountsTable.email,
        })
          .from(netflixAccountsTable)
          .orderBy(netflixAccountsTable.email),
      ),
    ]);

    const accountsBySupplier = new Map<number, Array<{ id: number; email: string }>>();
    for (const account of accounts) {
      const supplierAccounts = accountsBySupplier.get(account.supplierId) ?? [];
      supplierAccounts.push({ id: account.id, email: account.email });
      accountsBySupplier.set(account.supplierId, supplierAccounts);
    }

    res.json(ListBotPanelSuppliersResponse.parse(
      suppliers.map((supplier) => ({
        ...supplier,
        accounts: accountsBySupplier.get(supplier.id) ?? [],
      })),
    ));
  } catch (error) {
    req.log?.error({ err: error }, "Failed to list suppliers for the subscription panel");
    res.status(500).json({ error: "Could not load suppliers. Please retry." });
  }
});

router.post("/bot-panel/subscribers", async (req, res): Promise<void> => {
  if (!(await requirePanelAdmin(req, res))) return;

  const parsedBody = RegisterBotPanelSubscriberBody.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({ error: parsedBody.error.flatten() });
    return;
  }

  const panelId = parsedBody.data.panelId.trim();
  const name = parsedBody.data.name.trim();
  const email = parsedBody.data.email.trim().toLowerCase();
  const profileName = parsedBody.data.profileName.trim();
  const expiryDate = parsedBody.data.expiryDate.trim();
  const supplierId = parsedBody.data.supplierId ?? null;
  const netflixAccountId = parsedBody.data.netflixAccountId ?? null;

  if (
    !panelId || panelId.length > 200 ||
    !name || name.length > 200 ||
    profileName.length > 200 ||
    !isValidDate(expiryDate)
  ) {
    res.status(400).json({ error: "Enter a customer name and valid expiry date." });
    return;
  }

  if (
    (supplierId !== null && (!Number.isSafeInteger(supplierId) || supplierId < 1)) ||
    (netflixAccountId !== null && (!Number.isSafeInteger(netflixAccountId) || netflixAccountId < 1))
  ) {
    res.status(400).json({ error: "Choose a valid supplier and Netflix account." });
    return;
  }

  if ((supplierId === null) !== (netflixAccountId === null)) {
    res.status(400).json({ error: "Choose both a supplier and one of its Netflix accounts." });
    return;
  }

  if (supplierId !== null && netflixAccountId !== null) {
    const [supplier] = await withDbRetry(() =>
      db.select({ id: suppliersTable.id })
        .from(suppliersTable)
        .where(eq(suppliersTable.id, supplierId)),
    );
    if (!supplier) {
      res.status(400).json({ error: "The selected supplier does not exist." });
      return;
    }

    const [account] = await withDbRetry(() =>
      db.select({
        id: netflixAccountsTable.id,
        supplierId: netflixAccountsTable.supplierId,
        email: netflixAccountsTable.email,
      })
        .from(netflixAccountsTable)
        .where(eq(netflixAccountsTable.id, netflixAccountId)),
    );
    if (!account || account.supplierId !== supplierId) {
      res.status(400).json({ error: "The Netflix account does not belong to the selected supplier." });
      return;
    }
    if (account.email.trim().toLowerCase() !== email) {
      res.status(400).json({ error: "The Netflix email must match the selected supplier account." });
      return;
    }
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
        existing.profileName !== profileName ||
        existing.supplierId !== supplierId ||
        existing.netflixAccountId !== netflixAccountId
      ) {
        res.status(409).json({ error: "This panel record is already linked to a different bot subscriber." });
        return;
      }
      if (!existing.code) {
        res.status(409).json({ error: "The bot record has already been activated but its link is no longer available." });
        return;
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
          supplierId,
          netflixAccountId,
        }),
      );
    }

    const { username } = await bot.telegram.getMe();
    res.status(existing ? 200 : 201).json(RegisterBotPanelSubscriberResponse.parse({
      code,
      activationLink: `https://t.me/${username}?start=${encodeURIComponent(code)}`,
    }));
  } catch (error) {
    req.log?.error({ err: error }, "Failed to register subscriber from the subscription panel");
    res.status(500).json({ error: "Could not register this customer in the bot. Please retry." });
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
