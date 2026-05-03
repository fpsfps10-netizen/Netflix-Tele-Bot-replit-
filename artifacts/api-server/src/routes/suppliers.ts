import { Router } from "express";
import { db } from "@workspace/db";
import { suppliersTable, subscribersTable, insertSupplierSchema, updateSupplierSchema } from "@workspace/db";
import { eq, count } from "drizzle-orm";

const router = Router();

router.get("/suppliers", async (req, res) => {
  const suppliers = await db
    .select({
      id: suppliersTable.id,
      name: suppliersTable.name,
      email: suppliersTable.email,
      password: suppliersTable.password,
      maxProfiles: suppliersTable.maxProfiles,
      notes: suppliersTable.notes,
      createdAt: suppliersTable.createdAt,
      updatedAt: suppliersTable.updatedAt,
      subscriberCount: count(subscribersTable.id),
    })
    .from(suppliersTable)
    .leftJoin(subscribersTable, eq(subscribersTable.supplierId, suppliersTable.id))
    .groupBy(suppliersTable.id)
    .orderBy(suppliersTable.createdAt);
  res.json(suppliers);
});

router.get("/suppliers/:id", async (req, res) => {
  const id = Number(req.params.id);
  const [supplier] = await db
    .select()
    .from(suppliersTable)
    .where(eq(suppliersTable.id, id));
  if (!supplier) return res.status(404).json({ error: "Not found" });

  const subscribers = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.supplierId, id));

  res.json({ ...supplier, subscribers });
});

router.post("/suppliers", async (req, res) => {
  const parsed = insertSupplierSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const [created] = await db
    .insert(suppliersTable)
    .values(parsed.data)
    .returning();
  res.status(201).json(created);
});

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
  res.json(updated);
});

router.delete("/suppliers/:id", async (req, res) => {
  const id = Number(req.params.id);
  await db.delete(suppliersTable).where(eq(suppliersTable.id, id));
  res.status(204).send();
});

export default router;
