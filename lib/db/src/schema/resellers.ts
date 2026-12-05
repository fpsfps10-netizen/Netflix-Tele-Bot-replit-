import { pgTable, serial, text, boolean, integer, timestamp } from "drizzle-orm/pg-core";

export const resellersTable = pgTable("resellers", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  phone: text("phone").notNull().default(""),
  tokenHash: text("token_hash"),
  isFrozen: boolean("is_frozen").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const resellerAccountsTable = pgTable("reseller_accounts", {
  id: serial("id").primaryKey(),
  resellerId: integer("reseller_id")
    .notNull()
    .references(() => resellersTable.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  expiryDate: text("expiry_date").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
