import { Router } from "express";
import { db } from "@workspace/db";
import { subscribersTable, updateSubscriberSchema } from "@workspace/db";
import { eq } from "drizzle-orm";

const router = Router();

router.get("/subscribers", async (req, res) => {
  const users = await db
    .select()
    .from(subscribersTable)
    .orderBy(subscribersTable.createdAt);
  res.json(users);
});

router.get("/subscribers/:id", async (req, res) => {
  const id = Number(req.params.id);
  const [user] = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.id, id));
  if (!user) return res.status(404).json({ error: "Not found" });
  res.json(user);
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
  res.json(updated);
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
