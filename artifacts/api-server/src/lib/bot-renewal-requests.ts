import { Markup, type Context, type Telegraf } from "telegraf";
import { db, subscribersTable, suppliersTable, netflixAccountsTable } from "@workspace/db";
import { and, asc, eq } from "drizzle-orm";
import { logger } from "./logger.js";
import { RENEWAL_EMAIL_PROMPT, RENEWAL_PROFILE_PROMPT, renewalEmail, renewalProfile, readRenewalInput, type RenewalInput } from "./renewal-request-input.js";

export const REQUEST_RENEWAL_LABEL = "طلب تجديد الاشتراك";
export const requestRenewalButton = () =>
  Markup.button.callback(REQUEST_RENEWAL_LABEL, "rr:menu");

export function registerRenewalRequests(
  bot: Telegraf<Context>, adminIds: string[], whatsappLink: string,
) {
  const recentlySent = new Map<string, number>();
  const pending = new Set<string>();
  const compact = (s: string | null | undefined) => s?.replace(/[\r\n]/g, " ").slice(0, 180) || "غير محدد";

  async function details(userId: number, kind: string, id: number, input?: RenewalInput): Promise<string | null> {
    if (kind === "s") {
      if (id !== userId) return null;
      const [sub] = await db.select().from(subscribersTable).where(eq(subscribersTable.id, userId));
      return `طلب تجديد اشتراك زبون\nالاسم: ${compact(sub?.name)}\nرمز الزبون: ${compact(sub?.code)}\n` +
        `الإيميل المدخل: ${input?.email || "غير مذكور"}\nاسم البروفايل المدخل: ${input?.profile || "غير مذكور"}\n` +
        `انتهاء الاشتراك المسجل: ${compact(sub?.expiryDate)}\n` +
        "الإيميل والبروفايل اختياريان؛ لم تُعدّل بيانات الاشتراك المحفوظة.";
    }
    const [supplier] = await db.select().from(suppliersTable).where(eq(suppliersTable.telegramId, userId));
    if (!supplier) return null;
    const [account] = await db.select().from(netflixAccountsTable)
      .where(and(eq(netflixAccountsTable.id, id), eq(netflixAccountsTable.supplierId, supplier.id)));
    if (!account || account.supplierId !== supplier.id) return null;
    const subs = await db.select().from(subscribersTable)
      .where(and(eq(subscribersTable.netflixAccountId, id), eq(subscribersTable.supplierId, supplier.id)))
      .orderBy(asc(subscribersTable.id)).limit(11);
    const profiles = subs.slice(0, 10).map(s =>
      `• ${compact(s.profileName)} — ${compact(s.name)} — الانتهاء: ${compact(s.expiryDate)}`).join("\n");
    return (`طلب تجديد حساب من مورد\nالمورد: ${compact(supplier.name)}\nرقم الحساب: ${account.id}\n` +
      `الإيميل: ${compact(account.email)}\nانتهاء الحساب: ${compact(account.expiryDate)}\n` +
      `البروفايلات:\n${profiles || "لا توجد بروفايلات مسجلة"}${subs.length > 10 ? "\nوبروفايلات أخرى في لوحة التحكم." : ""}`).slice(0, 3000);
  }

  async function beginCustomerRequest(ctx: Context) {
    if (!ctx.from || ctx.chat?.type !== "private") return;
    await ctx.reply(`${RENEWAL_EMAIL_PROMPT}\nاختياري: أرسل الإيميل أو اكتب «تخطي». لا ترسل كلمة المرور.\nيمكنك استخدام زر واتساب في الرسالة السابقة مباشرة.`,
      Markup.forceReply().selective());
  }

  async function showOptions(ctx: Context, kind: string, id: number, input?: RenewalInput) {
    if (!ctx.from || ctx.chat?.type !== "private") return;
    const text = await details(ctx.from.id, kind, id, input);
    if (!text) { await ctx.reply("لا يوجد اشتراك متاح لك بهذا الاختيار. افتح قائمة طلب التجديد مجدداً."); return; }
    const message = `${text}\nمعرّف مقدم الطلب في تيليغرام: ${ctx.from.id}`;
    await ctx.reply(`${text}\n\nيمكنك التواصل عبر واتساب مباشرة دون إدخال الإيميل أو البروفايل. اضغط إرسال بعد فتح الرسالة.\nالطلب لا يمدّد الاشتراك تلقائياً.`,
      Markup.inlineKeyboard([
        [Markup.button.url("تواصل معنا على واتساب", `${whatsappLink}?text=${encodeURIComponent(message)}`)],
        [Markup.button.callback("إرسال طلب للمشرف في البوت", `rr:send:${kind}:${id}`)],
        ...(kind === "s" ? [[Markup.button.callback("إضافة الإيميل والبروفايل (اختياري)", "rr:details")]] : []),
      ]));
  }

  async function showMenu(ctx: Context, page = 0) {
    if (!ctx.from) return;
    if (ctx.chat?.type !== "private") { await ctx.reply("افتح محادثة خاصة مع البوت لطلب التجديد."); return; }
    const [supplier] = await db.select().from(suppliersTable).where(eq(suppliersTable.telegramId, ctx.from.id));
    if (!supplier) { await showOptions(ctx, "s", ctx.from.id); return; }
    const accounts = await db.select().from(netflixAccountsTable)
      .where(eq(netflixAccountsTable.supplierId, supplier.id))
      .orderBy(asc(netflixAccountsTable.id)).limit(6).offset(page * 5);
    if (!accounts.length) { await ctx.reply("لا توجد حسابات مضافة لك لطلب تجديدها."); return; }
    await ctx.reply("اختر الحساب الذي تريد طلب تجديده:", Markup.inlineKeyboard([
      ...accounts.slice(0, 5).map(a => [
        Markup.button.callback(`${compact(a.email)} | ${a.expiryDate || "بدون تاريخ"}`, `rr:open:a:${a.id}`),
      ]),
      ...(page > 0 ? [[Markup.button.callback("السابق", `rr:page:${page - 1}`)]] : []),
      ...(accounts.length > 5 ? [[Markup.button.callback("التالي", `rr:page:${page + 1}`)]] : []),
    ]));
  }

  async function safely(ctx: Context, fn: () => Promise<void>) {
    try { await fn(); }
    catch {
      logger.warn("Renewal request operation failed");
      await ctx.reply("تعذر تنفيذ الطلب الآن. حاول مجدداً أو استخدم خيار واتساب.");
    }
  }
  bot.hears(REQUEST_RENEWAL_LABEL, ctx => safely(ctx, () => showMenu(ctx)));
  bot.command("request_renewal", ctx => safely(ctx, () => showMenu(ctx)));
  bot.on("text", async (ctx, next) => {
    const reply = ctx.message.reply_to_message;
    if (ctx.chat.type !== "private" || ctx.message.text.startsWith("/") ||
        !reply || reply.from?.id !== ctx.botInfo.id || !("text" in reply)) return next();
    const emailStep = reply.text.startsWith(`${RENEWAL_EMAIL_PROMPT}\n`);
    const profileStep = reply.text.startsWith(`${RENEWAL_PROFILE_PROMPT}\n`);
    if (!emailStep && !profileStep) return next();
    await safely(ctx, async () => {
      if (emailStep) {
        const skip = ["", "-", "تخطي"].includes(ctx.message.text.trim());
        const email = skip ? "" : renewalEmail(ctx.message.text);
        if (email === null) {
          await ctx.reply(`${RENEWAL_EMAIL_PROMPT}\nصيغة الإيميل غير صحيحة. أرسل إيميلاً صالحاً أو اكتب «تخطي».`,
            Markup.forceReply().selective());
          return;
        }
        await ctx.reply(`${RENEWAL_PROFILE_PROMPT}\nالإيميل: ${email || "غير مذكور"}\nاختياري: اكتب اسم البروفايل (حتى 100 حرف) أو «تخطي».`,
          Markup.forceReply().selective());
        return;
      }
      const rawEmail = reply.text.match(/\nالإيميل: ([^\n]+)\n/)?.[1] ?? "";
      const email = rawEmail === "غير مذكور" ? "" : renewalEmail(rawEmail);
      const profile = ["", "-", "تخطي"].includes(ctx.message.text.trim()) ? "" : renewalProfile(ctx.message.text);
      if (email === null) { await beginCustomerRequest(ctx); return; }
      if (profile === null) {
        await ctx.reply(`${RENEWAL_PROFILE_PROMPT}\nالإيميل: ${email || "غير مذكور"}\nاكتب الاسم في سطر واحد حتى 100 حرف أو اكتب «تخطي».`,
          Markup.forceReply().selective());
        return;
      }
      await showOptions(ctx, "s", ctx.from.id, { email, profile });
    });
    return;
  });
  bot.action("rr:menu", async ctx => {
    await ctx.answerCbQuery().catch(() => {});
    await safely(ctx, () => showMenu(ctx));
  });
  bot.action("rr:details", async ctx => {
    await ctx.answerCbQuery().catch(() => {});
    await safely(ctx, () => beginCustomerRequest(ctx));
  });
  bot.action(/^rr:page:(\d{1,6})$/, async ctx => {
    await ctx.answerCbQuery().catch(() => {});
    await safely(ctx, () => showMenu(ctx, Number(ctx.match[1])));
  });
  bot.action(/^rr:open:(a|s):(\d+)$/, async ctx => {
    await ctx.answerCbQuery().catch(() => {});
    await safely(ctx, () => showOptions(ctx, ctx.match[1], Number(ctx.match[2])));
  });
  bot.action(/^rr:send:(a|s):(\d+)$/, async ctx => {
    await ctx.answerCbQuery().catch(() => {});
    await safely(ctx, async () => {
      if (ctx.chat?.type !== "private") return;
      const kind = ctx.match[1], id = Number(ctx.match[2]);
      if (!Number.isSafeInteger(id)) return;
      const source = ctx.callbackQuery.message;
      const input = kind === "s" && source && "text" in source && source.from?.id === ctx.botInfo.id
        ? readRenewalInput(source.text) : null;
      const text = await details(ctx.from.id, kind, id, input ?? undefined);
      if (!text) { await ctx.reply("ليست لديك صلاحية إرسال طلب لهذا الاشتراك."); return; }
      const key = `${ctx.from.id}:${kind}:${id}`;
      const now = Date.now();
      for (const [k, time] of recentlySent) if (now - time >= 60000) recentlySent.delete(k);
      if (pending.has(key) || recentlySent.has(key)) {
        await ctx.reply("الطلب قيد الإرسال أو أُرسل قبل قليل. انتظر دقيقة قبل إعادة الإرسال."); return;
      }
      pending.add(key);
      try {
        const results = await Promise.allSettled([...new Set(adminIds)].map(adminId =>
          bot.telegram.sendMessage(adminId,
            `${text}\n\nمقدم الطلب: ${compact(ctx.from.first_name)}\n` +
            `معرّف تيليغرام: ${ctx.from.id}\n` +
            (ctx.from.username ? `اسم المستخدم: @${ctx.from.username}\n` : "") +
            "طلب فقط — لم يتم تغيير تاريخ الاشتراك.",
            Markup.inlineKeyboard([[Markup.button.url("مراسلة مقدم الطلب", `tg://user?id=${ctx.from.id}`)]]))));
        if (results.some(r => r.status === "fulfilled")) {
          recentlySent.set(key, Date.now());
          await ctx.reply("تم إرسال طلب التجديد للمشرف داخل البوت. انتظر تأكيده؛ لم يتغير اشتراكك بعد.");
        } else {
          await ctx.reply("تعذر إيصال الطلب للمشرف داخل البوت. استخدم زر واتساب الموجود في الرسالة السابقة.");
        }
      } finally { pending.delete(key); }
    });
  });
}