import { db, accountRequestsTable, suppliersTable, netflixAccountsTable } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";

export function normalizeAccountEmail(input: string): string | null {
  const email = input.trim().toLowerCase();
  return email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(email)
    && !email.includes("..") ? email : null;
}

export async function submitAccountRequest(requesterId: number, input: string) {
  const email = normalizeAccountEmail(input);
  if (!email) return { error: "صيغة الإيميل غير صحيحة. أرسل الإيميل فقط." } as const;
  return db.transaction(async tx => {
    const [supplier] = await tx.select().from(suppliersTable)
      .where(eq(suppliersTable.telegramId, requesterId)).for("share");
    if (!supplier) return { error: "طلب إضافة الإيميل متاح للموردين فقط." } as const;
    const [existing] = await tx.select().from(netflixAccountsTable)
      .where(sql`lower(trim(${netflixAccountsTable.email})) = ${email}`);
    if (existing) return { error: existing.supplierId === supplier.id
      ? "هذا الإيميل مضاف لحساباتك بالفعل."
      : "هذا الإيميل مرتبط بمورد آخر. تواصل مع المشرف؛ لن يُنقل تلقائياً." } as const;
    const [request] = await tx.insert(accountRequestsTable)
      .values({ requesterId, supplierId: supplier.id, email }).onConflictDoNothing().returning();
    if (!request) return { error: "يوجد طلب قيد المراجعة لهذا الإيميل بالفعل. لم يتم إنشاء طلب مكرر." } as const;
    return { request, supplierName: supplier.name } as const;
  });
}

// Caller must verify the administrator's Telegram identity before invoking.
export async function reviewAccountRequest(id: number, adminId: number, approve: boolean) {
  return db.transaction(async tx => {
    const [request] = await tx.select().from(accountRequestsTable)
      .where(eq(accountRequestsTable.id, id)).for("update");
    if (!request || request.status !== "pending") return { error: "الطلب غير موجود أو تمت مراجعته سابقاً." } as const;
    const [supplier] = await tx.select().from(suppliersTable)
      .where(eq(suppliersTable.id, request.supplierId)).for("share");
    if (approve && (!supplier || supplier.telegramId !== request.requesterId)) {
      return { error: "تغيّر حساب المورد منذ تقديم الطلب. لا يمكن اعتماد هذا الطلب القديم." } as const;
    }
    if (approve) {
      // Serializes approval with other account writers, without changing existing
      // account uniqueness or data. Never transfer an existing email.
      await tx.execute(sql`LOCK TABLE netflix_accounts IN SHARE ROW EXCLUSIVE MODE`);
      const [existing] = await tx.select().from(netflixAccountsTable)
        .where(sql`lower(trim(${netflixAccountsTable.email})) = ${request.email}`);
      if (existing && existing.supplierId !== request.supplierId) {
        return { error: "تعارض: الإيميل مرتبط بمورد آخر. لم يتم نقله؛ يمكنك رفض الطلب." } as const;
      }
      if (!existing) {
        await tx.insert(netflixAccountsTable).values({
          supplierId: request.supplierId, email: request.email,
          // No expiry/renewal entitlement is granted by email approval.
          expiryDate: null,
        });
      }
    }
    const [updated] = await tx.update(accountRequestsTable).set({
      status: approve ? "approved" : "rejected", reviewedBy: adminId, reviewedAt: new Date(),
    }).where(eq(accountRequestsTable.id, id)).returning();
    return { request: updated } as const;
  });
}

export async function setAccountRequestReason(id: number, adminId: number, reason: string) {
  const [updated] = await db.update(accountRequestsTable).set({ reason })
    .where(and(eq(accountRequestsTable.id, id), eq(accountRequestsTable.status, "rejected"),
      eq(accountRequestsTable.reviewedBy, adminId))).returning();
  return updated;
}
