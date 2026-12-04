import { Router } from "express";
import { eq } from "drizzle-orm";
import {
  db,
  withDbRetry,
  customerPortalAccessTable,
  subscribersTable,
} from "@workspace/db";
import { GetCustomerPortalCodeResponse } from "@workspace/api-zod";
import {
  hashCustomerPortalToken,
  isCustomerPortalAccessActive,
} from "../lib/customer-portal.js";

const router = Router();

router.get("/customer-portal", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  const authorization = req.header("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    res.status(401).json({ error: "رابط الدخول غير صالح أو انتهت صلاحيته." });
    return;
  }

  const token = authorization.slice("Bearer ".length).trim();
  if (token.length < 40 || token.length > 128) {
    res.status(401).json({ error: "رابط الدخول غير صالح أو انتهت صلاحيته." });
    return;
  }

  try {
    const tokenHash = hashCustomerPortalToken(token);
    const [record] = await withDbRetry(() =>
      db.select({
        subscriber: subscribersTable,
        access: customerPortalAccessTable,
      })
        .from(customerPortalAccessTable)
        .innerJoin(
          subscribersTable,
          eq(customerPortalAccessTable.subscriberId, subscribersTable.id),
        )
        .where(eq(customerPortalAccessTable.tokenHash, tokenHash))
        .limit(1),
    );

    if (!record) {
      res.status(404).json({ error: "رابط الدخول غير صالح أو تم استبداله." });
      return;
    }

    if (!(await isCustomerPortalAccessActive(record.subscriber))) {
      await withDbRetry(() =>
        db.update(customerPortalAccessTable)
          .set({
            code: null,
            codeLink: null,
            codeReceivedAt: null,
            codeExpiresAt: null,
            updatedAt: new Date(),
          })
          .where(eq(customerPortalAccessTable.subscriberId, record.subscriber.id)),
      );
      res.status(403).json({
        error: "انتهى الاشتراك أو حساب Netflix المرتبط به، لذلك تم إيقاف الوصول إلى الأكواد.",
      });
      return;
    }

    const now = new Date();
    const codeIsAvailable =
      record.access.codeExpiresAt != null &&
      record.access.codeExpiresAt.getTime() > now.getTime();
    if (record.access.codeExpiresAt && !codeIsAvailable) {
      await withDbRetry(() =>
        db.update(customerPortalAccessTable)
          .set({
            code: null,
            codeLink: null,
            codeReceivedAt: null,
            codeExpiresAt: null,
            updatedAt: now,
          })
          .where(eq(customerPortalAccessTable.subscriberId, record.subscriber.id)),
      );
    }

    res.json(GetCustomerPortalCodeResponse.parse({
      subscriberName: record.subscriber.name,
      expiryDate: record.subscriber.expiryDate,
      code: codeIsAvailable ? record.access.code : null,
      codeLink: codeIsAvailable ? record.access.codeLink : null,
      codeReceivedAt: codeIsAvailable ? record.access.codeReceivedAt : null,
      codeExpiresAt: codeIsAvailable ? record.access.codeExpiresAt : null,
    }));
  } catch {
    req.log?.error("Failed to load customer portal state");
    res.status(500).json({ error: "تعذر تحميل الأكواد حالياً. حاول مرة أخرى." });
  }
});

export default router;
