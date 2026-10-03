import { Markup, type Context, type Telegraf } from "telegraf";
import { db, subscribersTable, netflixAccountsTable, suppliersTable } from "@workspace/db";
import { and, eq, lte, asc } from "drizzle-orm";
import { logger } from "./logger.js";
import { renewalAllowed, todayInAlgiers, validDate } from "./renewal-policy.js";
import { requestRenewalButton } from "./bot-renewal-requests.js";

export const RENEWALS_LABEL = "تجديد الاشتراكات المنتهية";

export function registerRenewals(bot: Telegraf<Context>, isAdmin: (id: number) => boolean) {
  async function showPage(ctx: Context, page = 0) {
    if (!ctx.from) return;
    const admin = isAdmin(ctx.from.id);
    const [supplier] = await db.select().from(suppliersTable)
      .where(eq(suppliersTable.telegramId, ctx.from.id));
    if (!admin && !supplier) return ctx.reply("هذه الخدمة للمشرف والمورد فقط.");
    const rows = await db.select({ sub: subscribersTable, account: netflixAccountsTable })
      .from(subscribersTable)
      .leftJoin(netflixAccountsTable, eq(subscribersTable.netflixAccountId, netflixAccountsTable.id))
      .where(and(
        lte(subscribersTable.expiryDate, todayInAlgiers()),
        admin ? undefined : eq(subscribersTable.supplierId, supplier.id),
      ))
      .orderBy(asc(subscribersTable.id)).limit(6).offset(page * 5);
    if (!rows.length) return ctx.reply("لا توجد اشتراكات منتهية أو تنتهي اليوم.");
    for (const { sub, account } of rows.slice(0, 5)) {
      const allowed = !!account && (admin || account.supplierId === supplier.id) &&
        renewalAllowed(sub.expiryDate, account.expiryDate);
      const text = `المشترك: ${sub.name || "—"}\nالإيميل: ${account?.email || sub.email || "—"}\n` +
        `اسم البروفايل: ${sub.profileName || "—"}\nانتهاء اشتراك الزبون: ${sub.expiryDate || "غير محدد"}\n` +
        `انتهاء الحساب: ${account?.expiryDate || "غير محدد"}\n\n` +
        (allowed ? `التجديد حتى ${account!.expiryDate}، دون تجاوز مدة الحساب.`
          : "التجديد غير متاح: يجب أن يجدّد المشرف الحساب ويحدد تاريخاً صالحاً، وأن يكون الزبون مرتبطاً به.");
      await ctx.reply(text, allowed ? Markup.inlineKeyboard([
        [Markup.button.callback(`تجديد حتى ${account!.expiryDate}`,
          `rn:${sub.id}:${sub.expiryDate}:${account!.expiryDate}`)],
      ]) : Markup.inlineKeyboard([[requestRenewalButton()]]));
    }
    const navigation = [];
    if (page > 0) navigation.push(Markup.button.callback("السابق", `rnp:${page - 1}`));
    if (rows.length > 5) navigation.push(Markup.button.callback("التالي", `rnp:${page + 1}`));
    if (navigation.length) await ctx.reply("باقي الاشتراكات", Markup.inlineKeyboard([navigation]));
    return;
  }

  async function safely(ctx: Context, action: () => Promise<unknown>) {
    try { await action(); }
    catch {
      logger.error("Renewal operation failed");
      await ctx.reply("تعذر إكمال العملية. أعد فتح قائمة التجديد للتحقق من الحالة قبل المحاولة مجدداً.");
    }
  }
  bot.hears(RENEWALS_LABEL, (ctx) => safely(ctx, () => showPage(ctx)));
  bot.command("renewals", (ctx) => safely(ctx, () => showPage(ctx)));
  bot.action(/^rnp:(\d{1,6})$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    await safely(ctx, () => showPage(ctx, Number(ctx.match[1])));
  });
  bot.action(/^rn:(-?\d+):(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    await safely(ctx, async () => {
      const id = Number(ctx.match[1]);
      const expectedExpiry = ctx.match[2];
      const target = ctx.match[3];
      if (!Number.isSafeInteger(id) || !validDate(target)) return;
      // Lock current records and recheck authorization on every press. A stale or
      // repeated callback cannot extend twice, even across processes/restarts.
      const result = await db.transaction(async (tx) => {
        const [sub] = await tx.select().from(subscribersTable)
          .where(eq(subscribersTable.id, id)).for("update");
        if (!sub?.netflixAccountId) return null;
        const [account] = await tx.select().from(netflixAccountsTable)
          .where(eq(netflixAccountsTable.id, sub.netflixAccountId)).for("update");
        if (!account) return null;
        if (!isAdmin(ctx.from.id)) {
          const [supplier] = await tx.select().from(suppliersTable)
            .where(eq(suppliersTable.telegramId, ctx.from.id)).for("share");
          if (!supplier || sub.supplierId !== supplier.id || account.supplierId !== supplier.id) return null;
        }
        if (sub.expiryDate !== expectedExpiry || account.expiryDate !== target ||
            !renewalAllowed(sub.expiryDate, account.expiryDate)) return null;
        const [updated] = await tx.update(subscribersTable)
          .set({ expiryDate: target, updatedAt: new Date() })
          .where(eq(subscribersTable.id, id)).returning();
        return { sub: updated, email: account.email };
      });
      if (!result) {
        await ctx.reply("لم يتم التجديد: تغيّرت البيانات، أو تم التجديد سابقاً، أو الحساب غير مجدّد، أو ليست لديك الصلاحية. افتح قائمة التجديد مجدداً.");
        return;
      }
      await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => {});
      const summary = `تم تجديد الاشتراك حتى ${target}\nالمشترك: ${result.sub.name || "—"}\n` +
        `الإيميل: ${result.email}\nاسم البروفايل: ${result.sub.profileName || "—"}`;
      await ctx.reply(summary);
      if (id > 0 && id !== ctx.from.id) {
        try { await bot.telegram.sendMessage(id, summary); }
        catch {
          await ctx.reply("تم حفظ التجديد، لكن تعذر إرسال الإشعار للزبون. عليه بدء المحادثة مع البوت الجديد.");
        }
      }
    });
  });
}