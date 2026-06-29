import { Router } from "express";
import { db } from "@workspace/db";
import {
  netflixAccountsTable,
  subscribersTable,
  insertNetflixAccountSchema,
  updateNetflixAccountSchema,
} from "@workspace/db";
import { eq, count } from "drizzle-orm";

const router = Router();

// List all Netflix accounts (optionally filtered by supplierId)
router.get("/netflix-accounts", async (req, res) => {
  const supplierId = req.query.supplierId ? Number(req.query.supplierId) : undefined;

  const query = db
    .select({
      id: netflixAccountsTable.id,
      supplierId: netflixAccountsTable.supplierId,
      email: netflixAccountsTable.email,
      password: netflixAccountsTable.password,
      maxProfiles: netflixAccountsTable.maxProfiles,
      notes: netflixAccountsTable.notes,
      expiryDate: netflixAccountsTable.expiryDate,
      createdAt: netflixAccountsTable.createdAt,
      updatedAt: netflixAccountsTable.updatedAt,
      subscriberCount: count(subscribersTable.id),
    })
    .from(netflixAccountsTable)
    .leftJoin(subscribersTable, eq(subscribersTable.netflixAccountId, netflixAccountsTable.id))
    .groupBy(netflixAccountsTable.id)
    .orderBy(netflixAccountsTable.createdAt);

  const accounts = supplierId
    ? await query.where(eq(netflixAccountsTable.supplierId, supplierId))
    : await query;

  res.json(accounts);
});

// Get single Netflix account with subscribers
router.get("/netflix-accounts/:id", async (req, res) => {
  const id = Number(req.params.id);
  const [account] = await db
    .select()
    .from(netflixAccountsTable)
    .where(eq(netflixAccountsTable.id, id));
  if (!account) return res.status(404).json({ error: "Not found" });

  const subscribers = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.netflixAccountId, id));

  return res.json({ ...account, subscribers });
});

// Create Netflix account
router.post("/netflix-accounts", async (req, res) => {
  const parsed = insertNetflixAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const [created] = await db
    .insert(netflixAccountsTable)
    .values(parsed.data)
    .returning();
  return res.status(201).json(created);
});

// Update Netflix account
router.patch("/netflix-accounts/:id", async (req, res) => {
  const id = Number(req.params.id);
  const parsed = updateNetflixAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const [updated] = await db
    .update(netflixAccountsTable)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(netflixAccountsTable.id, id))
    .returning();
  if (!updated) return res.status(404).json({ error: "Not found" });
  return res.json(updated);
});

// Delete Netflix account
router.delete("/netflix-accounts/:id", async (req, res) => {
  const id = Number(req.params.id);
  await db.delete(netflixAccountsTable).where(eq(netflixAccountsTable.id, id));
  res.status(204).send();
});

export default router;
