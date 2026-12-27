import { Router } from "express";
import { db } from "@workspace/db";
import {
  suppliersTable,
  subscribersTable,
  netflixAccountsTable,
  insertSupplierSchema,
  updateSupplierSchema,
} from "@workspace/db";
import { eq, count } from "drizzle-orm";

const router = Router();

// List all suppliers with account count and subscriber count
router.get("/suppliers", async (req, res) => {
  const suppliers = await db
    .select({
      id: suppliersTable.id,
      name: suppliersTable.name,
      telegramId: suppliersTable.telegramId,
      notes: suppliersTable.notes,
      createdAt: suppliersTable.createdAt,
      updatedAt: suppliersTable.updatedAt,
      accountCount: count(netflixAccountsTable.id),
    })
    .from(suppliersTable)
    .leftJoin(netflixAccountsTable, eq(netflixAccountsTable.supplierId, suppliersTable.id))
    .groupBy(suppliersTable.id)
    .orderBy(suppliersTable.createdAt);

  // Also get subscriber counts per supplier
  const subCounts = await db
    .select({
      supplierId: subscribersTable.supplierId,
      subscriberCount: count(subscribersTable.id),
    })
    .from(subscribersTable)
    .groupBy(subscribersTable.supplierId);

  const subCountMap = new Map(subCounts.map((r) => [r.supplierId, r.subscriberCount]));

  res.json(
    suppliers.map((s) => ({
      ...s,
      subscriberCount: subCountMap.get(s.id) ?? 0,
    })),
  );
});

// Get single supplier with Netflix accounts and subscribers
router.get("/suppliers/:id", async (req, res) => {
  const id = Number(req.params.id);
  const [supplier] = await db
    .select()
    .from(suppliersTable)
    .where(eq(suppliersTable.id, id));
  if (!supplier) return res.status(404).json({ error: "Not found" });

  const netflixAccounts = await db
    .select({
      id: netflixAccountsTable.id,
      supplierId: netflixAccountsTable.supplierId,
      email: netflixAccountsTable.email,
      password: netflixAccountsTable.password,
      maxProfiles: netflixAccountsTable.maxProfiles,
      expiryDate: netflixAccountsTable.expiryDate,
      notes: netflixAccountsTable.notes,
      createdAt: netflixAccountsTable.createdAt,
      updatedAt: netflixAccountsTable.updatedAt,
      subscriberCount: count(subscribersTable.id),
    })
    .from(netflixAccountsTable)
    .leftJoin(subscribersTable, eq(subscribersTable.netflixAccountId, netflixAccountsTable.id))
    .where(eq(netflixAccountsTable.supplierId, id))
    .groupBy(netflixAccountsTable.id)
    .orderBy(netflixAccountsTable.createdAt);

  const subscribers = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.supplierId, id));

  return res.json({ ...supplier, netflixAccounts, subscribers });
});

// Create supplier
router.post("/suppliers", async (req, res) => {
  const parsed = insertSupplierSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const [created] = await db.insert(suppliersTable).values(parsed.data).returning();
  return res.status(201).json(created);
});

// Update supplier
router.patch("/suppliers/:id", async (req, res) => {
  const id = Number(req.params.id);
  const parsed = updateSupplierSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const [updated] = await db
    .update(suppliersTable)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(suppliersTable.id, id))
    .returning();
  if (!updated) return res.status(404).json({ error: "Not found" });
  return res.json(updated);
});

// Delete supplier
router.delete("/suppliers/:id", async (req, res) => {
  const id = Number(req.params.id);
  await db.delete(suppliersTable).where(eq(suppliersTable.id, id));
  res.status(204).send();
});

// Promote a subscriber (bot user) to supplier
router.post("/suppliers/promote/:subscriberId", async (req, res) => {
  const subscriberId = Number(req.params.subscriberId);
  const [sub] = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.id, subscriberId));
  if (!sub) return res.status(404).json({ error: "Subscriber not found" });

  // Create supplier record linked to this Telegram user
  const [supplier] = await db
    .insert(suppliersTable)
    .values({ name: sub.name, telegramId: subscriberId })
    .returning();

  // Link the subscriber record to the new supplier
  await db
    .update(subscribersTable)
    .set({ supplierId: supplier.id, updatedAt: new Date() })
    .where(eq(subscribersTable.id, subscriberId));

  return res.status(201).json(supplier);
});

export default router;