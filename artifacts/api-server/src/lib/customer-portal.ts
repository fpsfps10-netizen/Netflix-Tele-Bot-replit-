import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNotNull, lte } from "drizzle-orm";
import {
  db,
  withDbRetry,
  customerPortalAccessTable,
  netflixAccountsTable,
  subscribersTable,
  type Subscriber,
} from "@workspace/db";
import { isDateExpired, todayInAlgiers, validDate } from "./renewal-policy.js";

export const CUSTOMER_PORTAL_CODE_TTL_MS = 10 * 60 * 1000;

export function generateCustomerPortalToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashCustomerPortalToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function getCustomerPortalSubscriber(
  subscriberId: number,
): Promise<Subscriber | undefined> {
  const [subscriber] = await withDbRetry(() =>
    db.select()
      .from(subscribersTable)
      .where(eq(subscribersTable.id, subscriberId))
      .limit(1),
  );
  return subscriber;
}

export async function isCustomerPortalAccessActive(
  subscriber: Subscriber,
  today = todayInAlgiers(),
): Promise<boolean> {
  if (!validDate(subscriber.expiryDate) || isDateExpired(subscriber.expiryDate, today)) {
    return false;
  }

  const accounts = subscriber.netflixAccountId != null
    ? await withDbRetry(() =>
        db.select({
          expiryDate: netflixAccountsTable.expiryDate,
        })
          .from(netflixAccountsTable)
          .where(eq(netflixAccountsTable.id, subscriber.netflixAccountId!)),
      )
    : await withDbRetry(() =>
        db.select({
          expiryDate: netflixAccountsTable.expiryDate,
        })
          .from(netflixAccountsTable)
          .where(and(
            eq(netflixAccountsTable.email, subscriber.email),
            subscriber.supplierId == null
              ? undefined
              : eq(netflixAccountsTable.supplierId, subscriber.supplierId),
          )),
      );

  if (accounts.length === 0) return true;
  return accounts.some((account) =>
    !account.expiryDate ||
    (validDate(account.expiryDate) && !isDateExpired(account.expiryDate, today)),
  );
}

export async function storeCustomerPortalCode(
  subscriberId: number,
  code: string | null,
  codeLink: string | null,
): Promise<void> {
  if (!code && !codeLink) return;

  const [access] = await withDbRetry(() =>
    db.select({ subscriberId: customerPortalAccessTable.subscriberId })
      .from(customerPortalAccessTable)
      .where(eq(customerPortalAccessTable.subscriberId, subscriberId))
      .limit(1),
  );
  if (!access) return;

  const receivedAt = new Date();
  await withDbRetry(() =>
    db.update(customerPortalAccessTable)
      .set({
        code,
        codeLink,
        codeReceivedAt: receivedAt,
        codeExpiresAt: new Date(receivedAt.getTime() + CUSTOMER_PORTAL_CODE_TTL_MS),
        updatedAt: receivedAt,
      })
      .where(eq(customerPortalAccessTable.subscriberId, subscriberId)),
  );
}

export async function clearExpiredCustomerPortalCodes(): Promise<void> {
  await withDbRetry(() =>
    db.update(customerPortalAccessTable)
      .set({
        code: null,
        codeLink: null,
        codeReceivedAt: null,
        codeExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(and(
        isNotNull(customerPortalAccessTable.codeExpiresAt),
        lte(customerPortalAccessTable.codeExpiresAt, new Date()),
      )),
  );
}
