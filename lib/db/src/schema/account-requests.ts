import { pgTable, serial, integer, bigint, text, timestamp, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { suppliersTable } from "./suppliers";

export const accountRequestsTable = pgTable("account_requests", {
  id: serial("id").primaryKey(),
  supplierId: integer("supplier_id").notNull().references(() => suppliersTable.id, { onDelete: "cascade" }),
  requesterId: bigint("requester_id", { mode: "number" }).notNull(),
  email: text("email").notNull(),
  status: text("status").notNull().default("pending"),
  reason: text("reason").notNull().default(""),
  reviewedBy: bigint("reviewed_by", { mode: "number" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
}, table => [
  uniqueIndex("account_requests_pending_email").on(table.email).where(sql`${table.status} = 'pending'`),
  check("account_requests_status", sql`${table.status} in ('pending', 'approved', 'rejected')`),
]);

export const insertAccountRequestSchema = createInsertSchema(accountRequestsTable).pick({
  supplierId: true, requesterId: true, email: true,
});
export type AccountRequest = typeof accountRequestsTable.$inferSelect;
