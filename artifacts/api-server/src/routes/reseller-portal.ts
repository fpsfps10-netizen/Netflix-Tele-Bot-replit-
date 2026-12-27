import { Router, type Request, type Response } from "express";
import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  customerPortalAccessTable,
  db,
  netflixAccountsTable,
  resellerAccountsTable,
  resellersTable,
  subscribersTable,
  suppliersTable,
  withDbRetry,
} from "@workspace/db";
import { isDateExpired, todayInAlgiers } from "../lib/renewal-policy.js";
import {
  generateCustomerPortalToken,
  hashCustomerPortalToken,
} from "../lib/customer-portal.js";
import { generateUniqueCode } from "../lib/subscriber-codes.js";
import { botPanelOrigins } from "../lib/bot-panel-origins.js";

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

function shadowSubscriberId(resellerId: number, email: string): number {
  const digest = createHash("sha256")
    .update(`reseller-shadow:${resellerId}:${email.toLowerCase()}`)
    .digest();
  const suffix = digest.readBigUInt64BE(0) & ((1n << 48n) - 1n);
  return Number(1_000_000_000_000_000n + suffix);
}

async function syncSupplierAccountsForReseller(
  reseller: { id: number; name: string },
  existingAccounts: Array<{ id: number; resellerId: number; email: string; expiryDate: string }>,
): Promise<Array<{ id: number; resellerId: number; email: string; expiryDate: string }>> {
  const normName = reseller.name.trim().toLowerCase();
  if (!normName) return existingAccounts;

  const [matchingSupplier] = await withDbRetry(() =>
    db
      .select({ id: suppliersTable.id, name: suppliersTable.name })
      .from(suppliersTable)
      .where(sql`lower(trim(${suppliersTable.name})) = ${normName}`)
      .limit(1),
  );
  if (!matchingSupplier) return existingAccounts;

  const supplierAccounts = await withDbRetry(() =>
    db
      .select({
        id: netflixAccountsTable.id,
        email: netflixAccountsTable.email,
        expiryDate: netflixAccountsTable.expiryDate,
      })
      .from(netflixAccountsTable)
      .where(eq(netflixAccountsTable.supplierId, matchingSupplier.id)),
  );
  if (!supplierAccounts.length) return existingAccounts;

  const today = todayInAlgiers();
  const existingEmails = new Set(existingAccounts.map((a) => a.email.trim().toLowerCase()));
  const merged = [...existingAccounts];

  for (const supAcc of supplierAccounts) {
    const email = (supAcc.email ?? "").trim().toLowerCase();
    if (!email || existingEmails.has(email)) continue;

    // Default expiry to 30 days ahead if supplier account has no explicit expiryDate
    const fallbackExpiry = (() => {
      const d = new Date(`${today}T00:00:00.000Z`);
      d.setUTCDate(d.getUTCDate() + 30);
      return d.toISOString().slice(0, 10);
    })();
    const expiryDate =
      supAcc.expiryDate && isValidDate(supAcc.expiryDate)
        ? supAcc.expiryDate
        : fallbackExpiry;

    // Skip already-expired supplier accounts
    if (isDateExpired(expiryDate, today)) continue;

    try {
      const [inserted] = await withDbRetry(() =>
        db.insert(resellerAccountsTable).values({ resellerId: reseller.id, email, expiryDate }).returning(),
      );
      if (inserted) {
        merged.push(inserted);
        existingEmails.add(email);
      }

      // Ensure incoming email codes are captured even if no retail subscriber exists
      const shadowId = shadowSubscriberId(reseller.id, email);
      const [existingSub] = await withDbRetry(() =>
        db.select({ id: subscribersTable.id }).from(subscribersTable).where(eq(subscribersTable.id, shadowId)).limit(1),
      );
      if (!existingSub) {
        const code = await generateUniqueCode();
        await withDbRetry(() =>
          db.insert(subscribersTable).values({
            id: shadowId,
            code,
            name: `جملة: ${reseller.name}`,
            email,
            profileName: "جملة",
            expiryDate,
            supplierId: matchingSupplier.id,
            netflixAccountId: supAcc.id,
          }),
        );
        await withDbRetry(() =>
          db.insert(customerPortalAccessTable).values({
            subscriberId: shadowId,
            tokenHash: hashCustomerPortalToken(generateCustomerPortalToken()),
            code: null,
            codeLink: null,
            codeReceivedAt: null,
            codeExpiresAt: null,
          }).onConflictDoNothing(),
        );
      }
    } catch {
      // Ignore transient duplicate insert races
    }
  }

  return merged;
}

async function requirePanelAdmin(req: Request, res: Response): Promise<boolean> {
  const allowedEmails = (process.env.FIREBASE_ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (allowedEmails.length === 0) {
    res.status(503).json({ error: "Bot panel access is not configured." });
    return false;
  }
  const authorization = req.header("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    res.status(403).json({ error: "غير مصرّح لك بالوصول." });
    return false;
  }
  try {
    const token = authorization.slice("Bearer ".length).trim();
    const { payload } = await jwtVerify(token, firebaseKeys, {
      algorithms: ["RS256"],
      issuer: `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`,
      audience: FIREBASE_PROJECT_ID,
    });
    const email = typeof payload.email === "string" ? payload.email.toLowerCase() : "";
    if (payload.email_verified !== true || !allowedEmails.includes(email)) {
      res.status(403).json({ error: "غير مصرّح لك بالوصول." });
      return false;
    }
    return true;
  } catch {
    res.status(401).json({ error: "تعذر التحقق من جلسة Firebase. أعد تسجيل الدخول." });
    return false;
  }
}

// ─── Admin Routes (for index.html -> tab "الجملة") ───

router.get("/bot-panel/resellers", async (req, res): Promise<void> => {
  if (!(await requirePanelAdmin(req, res))) return;
  try {
    const [resellers, accounts] = await Promise.all([
      withDbRetry(() => db.select().from(resellersTable).orderBy(desc(resellersTable.id))),
      withDbRetry(() => db.select().from(resellerAccountsTable).orderBy(resellerAccountsTable.email)),
    ]);
    const byReseller = new Map<number, typeof accounts>();
    for (const acc of accounts) {
      const list = byReseller.get(acc.resellerId) ?? [];
      list.push(acc);
      byReseller.set(acc.resellerId, list);
    }
    res.json({
      resellers: resellers.map((r) => ({
        id: r.id,
        name: r.name,
        phone: r.phone,
        isFrozen: r.isFrozen,
        accounts: (byReseller.get(r.id) ?? []).map((a) => ({
          id: a.id,
          email: a.email,
          expiryDate: a.expiryDate,
        })),
      })),
    });
  } catch {
    res.status(500).json({ error: "تعذر تحميل قائمة زبائن الجملة." });
  }
});

router.post("/bot-panel/resellers", async (req, res): Promise<void> => {
  if (!(await requirePanelAdmin(req, res))) return;
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const phone = typeof req.body?.phone === "string" ? req.body.phone.trim() : "";
  if (!name || name.length > 200) {
    res.status(400).json({ error: "يرجى إدخال اسم زبون الجملة." });
    return;
  }
  try {
    const [created] = await withDbRetry(() =>
      db.insert(resellersTable).values({ name, phone }).returning(),
    );
    res.status(201).json({ reseller: created });
  } catch {
    res.status(500).json({ error: "تعذر إنشاء زبون الجملة." });
  }
});

router.delete("/bot-panel/resellers/:id", async (req, res): Promise<void> => {
  if (!(await requirePanelAdmin(req, res))) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(400).json({ error: "معرّف غير صالح." });
    return;
  }
  try {
    await withDbRetry(() => db.delete(resellersTable).where(eq(resellersTable.id, id)));
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: "تعذر حذف زبون الجملة." });
  }
});

router.patch("/bot-panel/resellers/:id/freeze", async (req, res): Promise<void> => {
  if (!(await requirePanelAdmin(req, res))) return;
  const id = Number(req.params.id);
  const isFrozen = Boolean(req.body?.isFrozen);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(400).json({ error: "معرّف غير صالح." });
    return;
  }
  try {
    const [updated] = await withDbRetry(() =>
      db.update(resellersTable).set({ isFrozen }).where(eq(resellersTable.id, id)).returning(),
    );
    if (!updated) {
      res.status(404).json({ error: "زبون الجملة غير موجود." });
      return;
    }
    res.json({ ok: true, isFrozen: updated.isFrozen });
  } catch {
    res.status(500).json({ error: "تعذر تحديث حالة التجميد." });
  }
});

router.post("/bot-panel/resellers/:id/link", async (req, res): Promise<void> => {
  if (!(await requirePanelAdmin(req, res))) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(400).json({ error: "معرّف غير صالح." });
    return;
  }
  const reqOrigin = req.header("origin");
  const baseOrigin =
    reqOrigin && botPanelOrigins.has(reqOrigin)
      ? reqOrigin
      : "https://bespoke-quokka-080074.netlify.app";

  try {
    const token = generateCustomerPortalToken();
    const tokenHash = hashCustomerPortalToken(token);
    const [updated] = await withDbRetry(() =>
      db.update(resellersTable).set({ tokenHash }).where(eq(resellersTable.id, id)).returning(),
    );
    if (!updated) {
      res.status(404).json({ error: "زبون الجملة غير موجود." });
      return;
    }
    res.json({
      url: `${baseOrigin}/reseller-portal.html#access=${encodeURIComponent(token)}`,
    });
  } catch {
    res.status(500).json({ error: "تعذر إنشاء رابط البوابة." });
  }
});

router.post("/bot-panel/resellers/:id/accounts", async (req, res): Promise<void> => {
  if (!(await requirePanelAdmin(req, res))) return;
  const resellerId = Number(req.params.id);
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const expiryDate = typeof req.body?.expiryDate === "string" ? req.body.expiryDate.trim() : "";
  if (!Number.isSafeInteger(resellerId) || resellerId < 1 || !email || !isValidDate(expiryDate)) {
    res.status(400).json({ error: "أدخل إيميلاً وتاريخ انتهاء صحيحاً (YYYY-MM-DD)." });
    return;
  }
  try {
    const [reseller] = await withDbRetry(() =>
      db.select().from(resellersTable).where(eq(resellersTable.id, resellerId)).limit(1),
    );
    if (!reseller) {
      res.status(404).json({ error: "زبون الجملة غير موجود." });
      return;
    }

    const [created] = await withDbRetry(() =>
      db.insert(resellerAccountsTable).values({ resellerId, email, expiryDate }).returning(),
    );

    // Ensure code listener captures incoming emails for this account even if no retail subscriber exists
    const shadowId = shadowSubscriberId(resellerId, email);
    const [existingSub] = await withDbRetry(() =>
      db.select({ id: subscribersTable.id }).from(subscribersTable).where(eq(subscribersTable.id, shadowId)).limit(1),
    );
    if (!existingSub) {
      const code = await generateUniqueCode();
      await withDbRetry(() =>
        db.insert(subscribersTable).values({
          id: shadowId,
          code,
          name: `جملة: ${reseller.name}`,
          email,
          profileName: "جملة",
          expiryDate,
          supplierId: null,
          netflixAccountId: null,
        }),
      );
      await withDbRetry(() =>
        db.insert(customerPortalAccessTable).values({
          subscriberId: shadowId,
          tokenHash: hashCustomerPortalToken(generateCustomerPortalToken()),
          code: null,
          codeLink: null,
          codeReceivedAt: null,
          codeExpiresAt: null,
        }).onConflictDoNothing(),
      );
    } else {
      await withDbRetry(() =>
        db.update(subscribersTable).set({ expiryDate, updatedAt: new Date() }).where(eq(subscribersTable.id, shadowId)),
      );
    }

    res.status(201).json({ account: created });
  } catch {
    res.status(500).json({ error: "تعذر إسناد الحساب للموزّع." });
  }
});

router.delete("/bot-panel/resellers/:id/accounts/:accountId", async (req, res): Promise<void> => {
  if (!(await requirePanelAdmin(req, res))) return;
  const resellerId = Number(req.params.id);
  const accountId = Number(req.params.accountId);
  if (!Number.isSafeInteger(resellerId) || !Number.isSafeInteger(accountId)) {
    res.status(400).json({ error: "معرّف غير صالح." });
    return;
  }
  try {
    await withDbRetry(() =>
      db.delete(resellerAccountsTable).where(
        and(eq(resellerAccountsTable.id, accountId), eq(resellerAccountsTable.resellerId, resellerId)),
      ),
    );
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: "تعذر حذف الحساب." });
  }
});

// ─── Public Reseller Portal Route (for reseller-portal.html) ───

router.get("/reseller-portal", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  const authorization = req.header("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    res.status(401).json({ error: "الرابط غير صالح أو منتهي الصلاحية." });
    return;
  }
  const token = authorization.slice("Bearer ".length).trim();
  if (token.length < 40 || token.length > 128) {
    res.status(401).json({ error: "الرابط غير صالح أو منتهي الصلاحية." });
    return;
  }

  try {
    const tokenHash = hashCustomerPortalToken(token);
    const [reseller] = await withDbRetry(() =>
      db.select().from(resellersTable).where(eq(resellersTable.tokenHash, tokenHash)).limit(1),
    );
    if (!reseller) {
      res.status(404).json({ error: "هذا الرابط غير صالح أو تم استبداله برابط جديد." });
      return;
    }
    if (reseller.isFrozen) {
      res.status(403).json({
        resellerName: reseller.name,
        error: "تم تجميد البوابة مؤقتاً. يرجى التواصل مع المورّد لتفعيلها.",
      });
      return;
    }

    const today = todayInAlgiers();
    const rawAccounts = await withDbRetry(() =>
      db.select().from(resellerAccountsTable).where(eq(resellerAccountsTable.resellerId, reseller.id)),
    );
    const allAccounts = await syncSupplierAccountsForReseller(reseller, rawAccounts);
    const activeAccounts = allAccounts
      .filter((a) => !isDateExpired(a.expiryDate, today))
      .map((a) => ({ id: a.id, email: a.email, expiryDate: a.expiryDate }));

    if (activeAccounts.length === 0) {
      res.json({
        resellerName: reseller.name,
        accounts: [],
        selectedEmail: null,
        code: null,
        link: null,
      });
      return;
    }

    const reqEmail = typeof req.query.email === "string" ? req.query.email.trim().toLowerCase() : "";
    const matched = activeAccounts.find((a) => a.email.toLowerCase() === reqEmail) ?? activeAccounts[0];
    const selectedEmail = matched.email;

    const [latest] = await withDbRetry(() =>
      db.select({
        code: customerPortalAccessTable.code,
        codeLink: customerPortalAccessTable.codeLink,
        codeReceivedAt: customerPortalAccessTable.codeReceivedAt,
        codeExpiresAt: customerPortalAccessTable.codeExpiresAt,
      })
        .from(customerPortalAccessTable)
        .innerJoin(subscribersTable, eq(customerPortalAccessTable.subscriberId, subscribersTable.id))
        .where(sql`lower(${subscribersTable.email}) = ${selectedEmail.toLowerCase()}`)
        .orderBy(desc(customerPortalAccessTable.codeReceivedAt))
        .limit(1),
    );

    const now = new Date();
    const isFresh =
      latest != null &&
      latest.codeExpiresAt != null &&
      latest.codeExpiresAt.getTime() > now.getTime();

    res.json({
      resellerName: reseller.name,
      accounts: activeAccounts,
      selectedEmail,
      code: isFresh ? latest.code : null,
      link: isFresh ? latest.codeLink : null,
      updatedAt: isFresh && latest.codeReceivedAt ? latest.codeReceivedAt.toISOString() : null,
      codeExpiresAt: isFresh && latest.codeExpiresAt ? latest.codeExpiresAt.toISOString() : null,
    });
  } catch {
    res.status(500).json({ error: "تعذر تحميل الأكواد حالياً. حاول مرة أخرى." });
  }
});


// ─── Create an isolated single-account customer portal link for a reseller's customer ───
router.post("/reseller-portal/customer-link", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  const authorization = req.header("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    res.status(401).json({ error: "الرابط غير صالح أو منتهي الصلاحية." });
    return;
  }
  const token = authorization.slice("Bearer ".length).trim();
  if (token.length < 40 || token.length > 128) {
    res.status(401).json({ error: "الرابط غير صالح أو منتهي الصلاحية." });
    return;
  }

  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const rawName = typeof req.body?.customerName === "string" ? req.body.customerName.trim() : "";
  const customerName = (rawName || "زبون").slice(0, 120);
  const rawExpiry = typeof req.body?.expiryDate === "string" ? req.body.expiryDate.trim() : "";

  if (!email) {
    res.status(400).json({ error: "يرجى اختيار حساب أولاً." });
    return;
  }

  try {
    const tokenHash = hashCustomerPortalToken(token);
    const [reseller] = await withDbRetry(() =>
      db.select().from(resellersTable).where(eq(resellersTable.tokenHash, tokenHash)).limit(1),
    );
    if (!reseller) {
      res.status(404).json({ error: "هذا الرابط غير صالح أو تم استبداله برابط جديد." });
      return;
    }
    if (reseller.isFrozen) {
      res.status(403).json({
        resellerName: reseller.name,
        error: "تم تجميد البوابة مؤقتاً. يرجى التواصل مع المورّد لتفعيلها.",
      });
      return;
    }

    const today = todayInAlgiers();
    const rawResellerAccounts = await withDbRetry(() =>
      db.select().from(resellerAccountsTable).where(eq(resellerAccountsTable.resellerId, reseller.id)),
    );
    const resellerAccounts = await syncSupplierAccountsForReseller(reseller, rawResellerAccounts);
    const matched = resellerAccounts.find(
      (a) => a.email.toLowerCase() === email && !isDateExpired(a.expiryDate, today),
    );
    if (!matched) {
      res.status(403).json({ error: "هذا الحساب غير مرتبط ببوابتك أو انتهت صلاحيته." });
      return;
    }

    // Customer expiry cannot exceed the reseller's active account expiry
    let finalExpiry = matched.expiryDate;
    if (rawExpiry) {
      if (!isValidDate(rawExpiry)) {
        res.status(400).json({ error: "صيغة تاريخ الانتهاء غير صحيحة (YYYY-MM-DD)." });
        return;
      }
      if (isDateExpired(rawExpiry, today)) {
        res.status(400).json({ error: "تاريخ انتهاء الزبون لا يمكن أن يكون في الماضي." });
        return;
      }
      if (rawExpiry > matched.expiryDate) {
        res.status(400).json({
          error: `تاريخ انتهاء الزبون لا يمكن أن يتجاوز تاريخ انتهاء الحساب (${matched.expiryDate}).`,
        });
        return;
      }
      finalExpiry = rawExpiry;
    }

    const customerToken = generateCustomerPortalToken();
    const customerTokenHash = hashCustomerPortalToken(customerToken);
    const code = await generateUniqueCode();
    const digest = createHash("sha256")
      .update(`reseller-customer:${reseller.id}:${email}:${customerToken.slice(0, 16)}:${Date.now()}`)
      .digest();
    const suffix = digest.readBigUInt64BE(0) & ((1n << 48n) - 1n);
    const subId = Number(2_000_000_000_000_000n + suffix);

    await withDbRetry(() =>
      db.insert(subscribersTable).values({
        id: subId,
        code,
        name: customerName,
        email: matched.email,
        profileName: customerName,
        expiryDate: finalExpiry,
        supplierId: null,
        netflixAccountId: null,
      }),
    );

    await withDbRetry(() =>
      db.insert(customerPortalAccessTable).values({
        subscriberId: subId,
        tokenHash: customerTokenHash,
        code: null,
        codeLink: null,
        codeReceivedAt: null,
        codeExpiresAt: null,
      }),
    );

    const reqOrigin = req.header("origin");
    const baseOrigin =
      reqOrigin && botPanelOrigins.has(reqOrigin)
        ? reqOrigin
        : "https://bespoke-quokka-080074.netlify.app";

    res.status(201).json({
      url: `${baseOrigin}/customer-portal.html#access=${encodeURIComponent(customerToken)}`,
      email: matched.email,
      customerName,
      expiryDate: finalExpiry,
    });
  } catch {
    res.status(500).json({ error: "تعذر إنشاء رابط الزبون حالياً." });
  }
});

export default router;