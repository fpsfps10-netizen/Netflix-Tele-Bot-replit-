import { Router } from "express";
import { db } from "@workspace/db";
import { subscribersTable, updateSubscriberSchema, netflixAccountsTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const router = Router();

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
