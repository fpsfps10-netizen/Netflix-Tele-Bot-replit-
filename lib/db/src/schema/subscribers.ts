import { pgTable, text, bigint, timestamp, varchar, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { suppliersTable } from "./suppliers";
import { netflixAccountsTable } from "./netflix-accounts";

export const subscribersTable = pgTable("subscribers", {
  id: bigint("id", { mode: "number" }).primaryKey(), // Telegram user ID
  code: varchar("code", { length: 10 }).unique(),    // Unique short code e.g. MRN-4F2K
  name: text("name").notNull().default(""),
  email: text("email").notNull().default(""),
  profileName: text("profile_name").notNull().default(""),
  expiryDate: varchar("expiry_date", { length: 20 }).notNull().default(""),
  supplierId: integer("supplier_id").references(() => suppliersTable.id, { onDelete: "set null" }),
  netflixAccountId: integer("netflix_account_id").references(() => netflixAccountsTable.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertSubscriberSchema = createInsertSchema(subscribersTable).omit({
  createdAt: true,
  updatedAt: true,
});
export const updateSubscriberSchema = insertSubscriberSchema.partial().omit({ id: true });

export type Subscriber = typeof subscribersTable.$inferSelect;
export type InsertSubscriber = z.infer<typeof insertSubscriberSchema>;
export type UpdateSubscriber = z.infer<typeof updateSubscriberSchema>;
