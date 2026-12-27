import { Router, type Request, type Response } from "express";
import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import {
  customerPortalAccessTable,
  db,
  netflixAccountsTable,
  subscribersTable,
  suppliersTable,
  updateSubscriberSchema,
  withDbRetry,
} from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import {
  CreateCustomerPortalLinkBody,
  CreateCustomerPortalLinkResponse,
  RegisterBotPanelSubscriberBody,
  RegisterBotPanelSubscriberResponse,
} from "@workspace/api-zod";
import { generateUniqueCode } from "../lib/subscriber-codes.js";
import { isDateExpired, todayInAlgiers } from "../lib/renewal-policy.js";
import {
  generateCustomerPortalToken,
  getCustomerPortalSubscriber,
  hashCustomerPortalToken,
  isCustomerPortalAccessActive,
} from "../lib/customer-portal.js";
import { botPanelOrigins } from "../lib/bot-panel-origins.js";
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

function dateBefore(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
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
  missingConfigStatus: 403 | 503 = 503,
): Promise<boolean> {
  if (!process.env.FIREBASE_ADMIN_EMAILS?.trim()) {
    res.status(missingConfigStatus).json({ error: "Bot panel access is not configured." });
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
          expiryDate: netflixAccountsTable.expiryDate,
        })
          .from(netflixAccountsTable)
          .orderBy(netflixAccountsTable.email),
      ),
    ]);

    const accountsBySupplier = new Map<number, Array<{ id: number; email: string; expiryDate: string | null }>>();
    for (const account of accounts) {
      const supplierAccounts = accountsBySupplier.get(account.supplierId) ?? [];
      supplierAccounts.push({ id: account.id, email: account.email, expiryDate: account.expiryDate ?? null });
      accountsBySupplier.set(account.supplierId, supplierAccounts);
    }

    // Send directly without ListBotPanelSuppliersResponse.parse() so Zod doesn't strip expiryDate
    res.json(
      suppliers.map((supplier) => ({
        id: supplier.id,
        name: supplier.name,
        accounts: accountsBySupplier.get(supplier.id) ?? [],
      })),
    );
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

  if (supplierId === null && netflixAccountId !== null) {
    res.status(400).json({ error: "A Netflix account cannot be selected without its supplier." });
    return;
  }

  try {
    const id = pendingSubscriberId(panelId);
    type RegistrationOutcome =
      | { ok: true; status: 200 | 201; code: string; netflixAccountId: number | null }
      | { ok: false; status: 400 | 409; error: string };

    const outcome = await db.transaction(async (tx): Promise<RegistrationOutcome> => {
      if (supplierId !== null) {
        const [supplier] = await tx.select({ id: suppliersTable.id })
          .from(suppliersTable)
          .where(eq(suppliersTable.id, supplierId))
          .for("update");
        if (!supplier) {
          return { ok: false, status: 400, error: "The selected supplier does not exist." };
        }
      }

      const [existing] = await tx.select()
        .from(subscribersTable)
        .where(eq(subscribersTable.id, id))
        .for("update");

      if (existing && (
        existing.name !== name ||
        existing.email !== email ||
        existing.expiryDate !== expiryDate ||
        existing.profileName !== profileName ||
        existing.supplierId !== supplierId
      )) {
        return {
          ok: false,
          status: 409,
          error: "This panel record is already linked to a different bot subscriber.",
        };
      }
      if (existing && !existing.code) {
        return {
          ok: false,
          status: 409,
          error: "The bot record has already been activated but its link is no longer available.",
        };
      }

      let resolvedNetflixAccountId: number | null = null;
      if (supplierId !== null) {
        let account: {
          id: number;
          supplierId: number;
          email: string;
        } | undefined;

        if (netflixAccountId !== null) {
          [account] = await tx.select({
            id: netflixAccountsTable.id,
            supplierId: netflixAccountsTable.supplierId,
            email: netflixAccountsTable.email,
          })
            .from(netflixAccountsTable)
            .where(eq(netflixAccountsTable.id, netflixAccountId))
            .for("share");
        } else {
          if (existing?.netflixAccountId !== null && existing?.netflixAccountId !== undefined) {
            [account] = await tx.select({
              id: netflixAccountsTable.id,
              supplierId: netflixAccountsTable.supplierId,
              email: netflixAccountsTable.email,
            })
              .from(netflixAccountsTable)
              .where(and(
                eq(netflixAccountsTable.id, existing.netflixAccountId),
                eq(netflixAccountsTable.supplierId, supplierId),
                sql`lower(${netflixAccountsTable.email}) = ${email}`,
              ))
              .for("share");
          }
          if (!account) {
            [account] = await tx.select({
              id: netflixAccountsTable.id,
              supplierId: netflixAccountsTable.supplierId,
              email: netflixAccountsTable.email,
            })
              .from(netflixAccountsTable)
              .where(and(
                eq(netflixAccountsTable.supplierId, supplierId),
                sql`lower(${netflixAccountsTable.email}) = ${email}`,
              ))
              .limit(1)
              .for("share");
          }
        }

        if (account && account.supplierId !== supplierId) {
          return {
            ok: false,
            status: 400,
            error: "The Netflix account does not belong to the selected supplier.",
          };
        }
        if (account && account.email.trim().toLowerCase() !== email) {
          return {
            ok: false,
            status: 400,
            error: "The Netflix email must match the selected supplier account.",
          };
        }

        if (!account) {
          if (netflixAccountId !== null) {
            return {
              ok: false,
              status: 400,
              error: "The selected Netflix account does not exist.",
            };
          }
          if (existing?.netflixAccountId !== null && existing?.netflixAccountId !== undefined) {
            return {
              ok: false,
              status: 409,
              error: "The existing bot subscriber is linked to a different Netflix account.",
            };
          }
          const [createdAccount] = await tx.insert(netflixAccountsTable)
            .values({ supplierId, email })
            .returning({ id: netflixAccountsTable.id });
          if (!createdAccount) {
            throw new Error("Could not create the supplier Netflix account.");
          }
          resolvedNetflixAccountId = createdAccount.id;
        } else {
          resolvedNetflixAccountId = account.id;
        }
      }

      if (existing) {
        if (existing.netflixAccountId !== null &&
            existing.netflixAccountId !== resolvedNetflixAccountId) {
          return {
            ok: false,
            status: 409,
            error: "This panel record is already linked to a different Netflix account.",
          };
        }
        if (existing.netflixAccountId === null && resolvedNetflixAccountId !== null) {
          await tx.update(subscribersTable)
            .set({ netflixAccountId: resolvedNetflixAccountId, updatedAt: new Date() })
            .where(eq(subscribersTable.id, id));
        }
        return {
          ok: true,
          status: 200,
          code: existing.code!,
          netflixAccountId: resolvedNetflixAccountId,
        };
      }

      const code = await generateUniqueCode();
      await tx.insert(subscribersTable).values({
        id,
        code,
        name,
        email,
        profileName,
        expiryDate,
        supplierId,
        netflixAccountId: resolvedNetflixAccountId,
      });
      return {
        ok: true,
        status: 201,
        code,
        netflixAccountId: resolvedNetflixAccountId,
      };
    });

    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    const { username } = await bot.telegram.getMe();
    res.status(outcome.status).json(RegisterBotPanelSubscriberResponse.parse({
      code: outcome.code,
      activationLink: `https://t.me/${username}?start=${encodeURIComponent(outcome.code)}`,
      netflixAccountId: outcome.netflixAccountId,
    }));
  } catch (error) {
    req.log?.error({ err: error }, "Failed to register subscriber from the subscription panel");
    res.status(500).json({ error: "Could not register this customer in the bot. Please retry." });
  }
});

router.post("/bot-panel/subscribers/deactivate", async (req, res): Promise<void> => {
  if (!(await requirePanelAdmin(req, res, 403))) return;

  const body = req.body;
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== 1 ||
    typeof body.panelId !== "string" ||
    !body.panelId.trim() ||
    body.panelId.trim().length > 200
  ) {
    res.status(400).json({ error: "يجب إرسال panelId كنص غير فارغ فقط." });
    return;
  }

  const panelId = body.panelId.trim();
  const subscriberId = pendingSubscriberId(panelId);
  const today = todayInAlgiers();
  const deactivatedExpiryDate = dateBefore(today);

  try {
    const found = await withDbRetry(() =>
      db.transaction(async (tx) => {
        const [subscriber] = await tx.select({
          id: subscribersTable.id,
          expiryDate: subscribersTable.expiryDate,
        })
          .from(subscribersTable)
          .where(eq(subscribersTable.id, subscriberId))
          .for("update");
        if (!subscriber) return false;

        if (!isDateExpired(subscriber.expiryDate, today)) {
          await tx.update(subscribersTable)
            .set({ expiryDate: deactivatedExpiryDate, updatedAt: new Date() })
            .where(eq(subscribersTable.id, subscriberId));
        }
        await tx.update(customerPortalAccessTable)
          .set({
            code: null,
            codeLink: null,
            codeReceivedAt: null,
            codeExpiresAt: null,
            updatedAt: new Date(),
          })
          .where(eq(customerPortalAccessTable.subscriberId, subscriberId));
        return true;
      }),
    );

    if (!found) {
      res.status(404).json({ error: "لم يتم العثور على اشتراك مرتبط بهذا panelId." });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    req.log?.error({ err: error }, "Failed to deactivate subscriber from the subscription panel");
    res.status(500).json({ error: "تعذر تعطيل اشتراك الزبون." });
  }
});

router.post("/bot-panel/subscribers/renew", async (req, res): Promise<void> => {
  if (!(await requirePanelAdmin(req, res, 403))) return;

  const body = req.body;
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== 2 ||
    typeof body.panelId !== "string" ||
    !body.panelId.trim() ||
    body.panelId.trim().length > 200 ||
    typeof body.expiryDate !== "string" ||
    !isValidDate(body.expiryDate)
  ) {
    res.status(400).json({
      error: "يجب إرسال panelId غير فارغ وexpiryDate بصيغة YYYY-MM-DD فقط.",
    });
    return;
  }

  const panelId = body.panelId.trim();
  const expiryDate = body.expiryDate;
  const subscriberId = pendingSubscriberId(panelId);

  try {
    const [updatedSubscriber] = await withDbRetry(() =>
      db.update(subscribersTable)
        .set({ expiryDate })
        .where(eq(subscribersTable.id, subscriberId))
        .returning({ id: subscribersTable.id }),
    );

    if (!updatedSubscriber) {
      res.status(404).json({ error: "لم يتم العثور على اشتراك مرتبط بهذا panelId." });
      return;
    }

    res.json({ ok: true, expiryDate });
  } catch (error) {
    req.log?.error({ err: error }, "Failed to renew subscriber from the subscription panel");
    res.status(500).json({ error: "تعذر تحديث تاريخ انتهاء اشتراك الزبون." });
  }
});

router.post("/bot-panel/subscribers/customer-portal-link", async (req, res): Promise<void> => {
  if (!(await requirePanelAdmin(req, res, 403))) return;

  const parsed = CreateCustomerPortalLinkBody.safeParse(req.body);
  if (
    !parsed.success ||
    Object.keys(req.body ?? {}).length !== 1 ||
    !parsed.data?.panelId.trim()
  ) {
    res.status(400).json({ error: "يجب إرسال panelId كنص غير فارغ فقط." });
    return;
  }

  const origin = req.header("origin");
  if (!origin || !botPanelOrigins.has(origin)) {
    res.status(403).json({ error: "لا يمكن إنشاء الرابط من هذا الموقع." });
    return;
  }

  const subscriberId = pendingSubscriberId(parsed.data.panelId.trim());
  try {
    const subscriber = await getCustomerPortalSubscriber(subscriberId);
    if (!subscriber) {
      res.status(404).json({ error: "لم يتم العثور على اشتراك مرتبط بهذا الزبون." });
      return;
    }

    if (!(await isCustomerPortalAccessActive(subscriber))) {
      res.status(403).json({
        error: "لا يمكن إصدار رابط لأن اشتراك الزبون أو حساب Netflix غير نشط.",
      });
      return;
    }

    const token = generateCustomerPortalToken();
    await withDbRetry(() =>
      db.insert(customerPortalAccessTable)
        .values({
          subscriberId,
          tokenHash: hashCustomerPortalToken(token),
          code: null,
          codeLink: null,
          codeReceivedAt: null,
          codeExpiresAt: null,
        })
        .onConflictDoUpdate({
          target: customerPortalAccessTable.subscriberId,
          set: {
            tokenHash: hashCustomerPortalToken(token),
            code: null,
            codeLink: null,
            codeReceivedAt: null,
            codeExpiresAt: null,
            updatedAt: new Date(),
          },
        }),
    );

    res.json(CreateCustomerPortalLinkResponse.parse({
      url: `${origin}/customer-portal.html#access=${encodeURIComponent(token)}`,
      expiryDate: subscriber.expiryDate,
    }));
  } catch {
    req.log?.error("Failed to create customer portal link");
    res.status(500).json({ error: "تعذر إنشاء رابط الدخول للزبون." });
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