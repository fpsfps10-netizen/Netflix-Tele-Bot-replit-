import { Markup, type Context, type Telegraf } from "telegraf";
import { db, accountRequestsTable, suppliersTable } from "@workspace/db";
import { and, desc, eq } from "drizzle-orm";
import { submitAccountRequest, reviewAccountRequest, setAccountRequestReason } from "./account-requests.js";
import { logger } from "./logger.js";

export const ADD_EMAIL_LABEL = "طلب إضافة إيميل حساب";
export const EMAIL_REQUESTS_LABEL = "طلبات إضافة الإيميلات";
const PROMPT = "أرسل إيميل حساب Netflix فقط بالرد على هذه الرسالة.";
const statuses: Record<string, string> = { pending: "قيد المراجعة", approved: "موافق عليه", rejected: "مرفوض" };

export function registerAccountRequests(bot: Telegraf<Context>, adminIds: string[]) {
  const admin = (id: number) => adminIds.includes(String(id));
  const privateChat = (ctx: Context) => ctx.chat?.type === "private";
  const reviewButtons = (id: number) => Markup.inlineKeyboard([[
    Markup.button.callback("موافقة وإضافة", `er:approve:${id}`),
    Markup.button.callback("رفض", `er:reject:${id}`),
  ]]);
  async function safe(ctx: Context, fn: () => Promise<void>) {
    try { await fn(); } catch {
      logger.warn("Account request operation failed");
      await ctx.reply("تعذر إكمال العملية. راجع «طلبات إضافة الإيميلات» لمعرفة الحالة قبل المحاولة مجدداً.");
    }
  }
  async function prompt(ctx: Context) {
    if (!ctx.from || !privateChat(ctx)) return;
    const [supplier] = await db.select().from(suppliersTable).where(eq(suppliersTable.telegramId, ctx.from.id));
    if (!supplier) { await ctx.reply("هذه الخدمة للموردين فقط."); return; }
    await ctx.reply(`${PROMPT}\nلا ترسل كلمة المرور. لن تصلك الأكواد قبل موافقة المشرف.\nيمكنك إلغاء الإدخال بإرسال /start.`,
      Markup.forceReply().selective());
  }
  async function list(ctx: Context, page = 0) {
    if (!ctx.from || !privateChat(ctx)) return;
    const isAdmin = admin(ctx.from.id);
    const [supplier] = await db.select().from(suppliersTable).where(eq(suppliersTable.telegramId, ctx.from.id));
    if (!isAdmin && !supplier) { await ctx.reply("هذه الخدمة للمورد والمشرف فقط."); return; }
    const rows = await db.select({ request: accountRequestsTable, supplier: suppliersTable })
      .from(accountRequestsTable).innerJoin(suppliersTable, eq(suppliersTable.id, accountRequestsTable.supplierId))
      .where(isAdmin ? eq(accountRequestsTable.status, "pending")
        : and(eq(accountRequestsTable.supplierId, supplier.id), eq(accountRequestsTable.requesterId, ctx.from.id)))
      .orderBy(desc(accountRequestsTable.createdAt), desc(accountRequestsTable.id)).limit(6).offset(page * 5);
    if (!rows.length) { await ctx.reply(isAdmin ? "لا توجد طلبات معلّقة." : "لا توجد طلبات إضافة إيميل لك."); return; }
    for (const { request: r, supplier: s } of rows.slice(0, 5)) {
      await ctx.reply(`طلب #${r.id}\nالمورد: ${s.name}\nالإيميل: ${r.email}\n` +
        `التاريخ: ${r.createdAt.toLocaleString("ar-DZ", { timeZone: "Africa/Algiers" })}\n` +
        `الحالة: ${statuses[r.status] || r.status}${r.reason ? `\nسبب الرفض: ${r.reason}` : ""}`,
        isAdmin ? reviewButtons(r.id) : undefined);
    }
    const buttons = [];
    if (page > 0) buttons.push(Markup.button.callback("السابق", `er:page:${page - 1}`));
    if (rows.length > 5) buttons.push(Markup.button.callback("التالي", `er:page:${page + 1}`));
    if (buttons.length) await ctx.reply("باقي الطلبات", Markup.inlineKeyboard([buttons]));
  }
  bot.hears(ADD_EMAIL_LABEL, ctx => safe(ctx, () => prompt(ctx)));
  bot.command("add_email", ctx => safe(ctx, () => prompt(ctx)));
  bot.hears(EMAIL_REQUESTS_LABEL, ctx => safe(ctx, () => list(ctx)));
  bot.command("email_requests", ctx => safe(ctx, () => list(ctx)));
  bot.action(/^er:page:(\d{1,6})$/, async ctx => {
    await ctx.answerCbQuery().catch(() => {});
    await safe(ctx, () => list(ctx, Number(ctx.match[1])));
  });
  bot.action(/^er:(approve|reject):(\d+)$/, async ctx => {
    await ctx.answerCbQuery().catch(() => {});
    if (!privateChat(ctx) || !admin(ctx.from.id)) { await ctx.reply("الموافقة والرفض للمشرف فقط."); return; }
    await safe(ctx, async () => {
      const result = await reviewAccountRequest(Number(ctx.match[2]), ctx.from.id, ctx.match[1] === "approve");
      if (result.error !== undefined) { await ctx.reply(result.error); return; }
      const r = result.request;
      const text = `طلب #${r.id}\nالإيميل: ${r.email}\nالحالة: ${statuses[r.status]}`;
      await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => {});
      await ctx.reply(text, r.status === "rejected" ? Markup.inlineKeyboard([[
        Markup.button.callback("إضافة سبب الرفض (اختياري)", `er:reason:${r.id}`),
      ]]) : undefined);
      try {
        await bot.telegram.sendMessage(r.requesterId, text + (r.status === "approved"
          ? "\nتم ربط الحساب بك. لاستقبال الأكواد يجب إعداد تحويل رسائل هذا الإيميل إلى النظام. الموافقة لا تجدّد الاشتراك."
          : "\nيمكنك التواصل مع المشرف للاستفسار."));
      } catch { await ctx.reply("تم حفظ القرار، لكن تعذر إشعار المورد. يمكنه مراجعة حالة الطلب في البوت."); }
    });
  });
  bot.action(/^er:reason:(\d+)$/, async ctx => {
    await ctx.answerCbQuery().catch(() => {});
    if (!privateChat(ctx) || !admin(ctx.from.id)) return;
    await safe(ctx, async () => {
      await ctx.reply(`سبب رفض طلب الإيميل #${ctx.match[1]}\nاكتب السبب بالرد على هذه الرسالة (حتى 500 حرف).`,
        Markup.forceReply().selective());
    });
  });
  // Reply-bound input survives restarts and cannot consume other bot workflows.
  bot.on("text", async (ctx, next) => {
    const reply = ctx.message.reply_to_message;
    if (!privateChat(ctx) || ctx.message.text.startsWith("/") ||
        !reply || reply.from?.id !== ctx.botInfo.id || !("text" in reply)) return next();
    const reasonMatch = reply.text.match(/^سبب رفض طلب الإيميل #(\d+)\n/);
    if (!reply.text.startsWith(PROMPT) && !reasonMatch) return next();
    await safe(ctx, async () => {
      if (reasonMatch) {
        if (!admin(ctx.from.id)) { await ctx.reply("هذه الخدمة للمشرف فقط."); return; }
        const reason = ctx.message.text.trim();
        if (!reason || reason.length > 500) { await ctx.reply("أرسل سبباً من 1 إلى 500 حرف بالرد على رسالة طلب السبب."); return; }
        const updated = await setAccountRequestReason(Number(reasonMatch[1]), ctx.from.id, reason);
        if (!updated) { await ctx.reply("لا يمكنك تغيير سبب هذا الطلب؛ يجب أن تكون أنت من رفضه."); return; }
        await ctx.reply("تم حفظ سبب الرفض.");
        try { await bot.telegram.sendMessage(updated.requesterId, `سبب رفض إضافة ${updated.email}:\n${reason}`); }
        catch { await ctx.reply("تعذر إشعار المورد بالسبب؛ يمكنه الاطلاع عليه في قائمة طلباته."); }
        return;
      }
      const result = await submitAccountRequest(ctx.from.id, ctx.message.text);
      if (result.error !== undefined) { await ctx.reply(result.error); return; }
      const r = result.request;
      await ctx.reply(`تم حفظ طلب #${r.id} لإضافة ${r.email}، وهو قيد المراجعة.\nلم يتم ربط الحساب بعد. تابع حالته من «${EMAIL_REQUESTS_LABEL}».`);
      const results = await Promise.allSettled([...new Set(adminIds)].map(id =>
        bot.telegram.sendMessage(id,
          `طلب إضافة إيميل #${r.id}\nالمورد: ${result.supplierName}\nالإيميل: ${r.email}\n` +
          `التاريخ: ${r.createdAt.toLocaleString("ar-DZ", { timeZone: "Africa/Algiers" })}\nالموافقة لا تمنح تجديداً للاشتراك.`,
          reviewButtons(r.id))));
      if (!results.some(r => r.status === "fulfilled")) {
        await ctx.reply("حُفظ الطلب، لكن تعذر إرسال إشعار للمشرف. يمكنه فتح قائمة الطلبات المعلّقة.");
      }
    });
    return;
  });
}
