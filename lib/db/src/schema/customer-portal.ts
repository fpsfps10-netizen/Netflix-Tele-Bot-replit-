import {
  bigint,
  pgTable,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { subscribersTable } from "./subscribers";

export const customerPortalAccessTable = pgTable("customer_portal_access", {
  subscriberId: bigint("subscriber_id", { mode: "number" })
    .primaryKey()
    .references(() => subscribersTable.id, { onDelete: "cascade" }),
  tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
  code: text("code"),
  codeLink: text("code_link"),
  codeReceivedAt: timestamp("code_received_at", { withTimezone: true }),
  codeExpiresAt: timestamp("code_expires_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertCustomerPortalAccessSchema = createInsertSchema(
  customerPortalAccessTable,
).omit({ createdAt: true, updatedAt: true });

export type CustomerPortalAccess = typeof customerPortalAccessTable.$inferSelect;
export type InsertCustomerPortalAccess = z.infer<
  typeof insertCustomerPortalAccessSchema
>;
