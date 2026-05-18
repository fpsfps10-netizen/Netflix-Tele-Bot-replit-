import { pgTable, text, serial, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { suppliersTable } from "./suppliers";

export const netflixAccountsTable = pgTable("netflix_accounts", {
  id: serial("id").primaryKey(),
  supplierId: integer("supplier_id")
    .notNull()
    .references(() => suppliersTable.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  password: text("password").notNull().default(""),
  maxProfiles: integer("max_profiles").notNull().default(5),
  notes: text("notes").notNull().default(""),
  expiryDate: text("expiry_date"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertNetflixAccountSchema = createInsertSchema(netflixAccountsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const updateNetflixAccountSchema = insertNetflixAccountSchema.partial();

export type NetflixAccount = typeof netflixAccountsTable.$inferSelect;
export type InsertNetflixAccount = z.infer<typeof insertNetflixAccountSchema>;
export type UpdateNetflixAccount = z.infer<typeof updateNetflixAccountSchema>;
