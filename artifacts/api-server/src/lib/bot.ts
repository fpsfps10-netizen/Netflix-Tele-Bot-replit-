import { Telegraf, Markup, Context } from "telegraf";
import { db, withDbRetry } from "@workspace/db";
import { subscribersTable, suppliersTable, netflixAccountsTable } from "@workspace/db";
import { eq, ilike, inArray, or, count, ne, desc } from "drizzle-orm";
import { logger } from "./logger.js";
import { registerRenewals, RENEWALS_LABEL } from "./bot-renewals.js";
import { isDateExpired, todayInAlgiers, validDate } from "./renewal-policy.js";
import { registerRenewalRequests, REQUEST_RENEWAL_LABEL, requestRenewalButton } from "./bot-renewal-requests.js";
import { registerAccountRequests, ADD_EMAIL_LABEL, EMAIL_REQUESTS_LABEL } from "./bot-account-requests.js";
import { replyWithLongText } from "./telegram-text.js";
import { generateUniqueCode } from "./subscriber-codes.js";
import { storeCustomerPortalCode } from "./customer-portal.js";

const WHATSAPP_LINK = "https://wa.me/213555862000";
const DASHBOARD_URL = "https://mrnflix-admin.onrender.com/";
/** Safe answerCbQuery — never throws */
async function safeAnswer(ctx: Context, text?: string) {
  try { await ctx.answerCbQuery(text); } catch { /* ignore */ }
}

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error("TELEGRAM_BOT_TOKEN is required");

const ADMIN_IDS = (process.env.ADMIN_USER_IDS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export const bot = new Telegraf(token);

// ─── Global error handler — prevents ANY unhandled error from crashing the process
bot.catch((err, ctx) => {
  logger.error({ err, update: ctx.update }, "Unhandled bot error");
});

type BotStep =
  | "searching"
  | "email" | "profile" | "date"
  | "sup_name" | "sup_account_select" | "sup_profile" | "sup_date"
  | "sup_link_code" | "sup_link_account_select" | "sup_link_date"
  | "sup_quicklink_account_select" | "sup_quicklink_date"
  | "admin_quicklink_email" | "admin_quicklink_date";

const tempState: Record<
  number,
  {
    step: BotStep;
    role?: "admin" | "supplier";
    supplierId?: number;
    targetId?: number;
    selectedAccountId?: number;
    newSub?: { name?: string; profileName?: string };
    linkTargetCode?: string;
    linkTargetId?: number;
    manualEmail?: string;
  }
> = {};

function isAdmin(id: number) {
  return ADMIN_IDS.includes(String(id));
}

registerRenewals(bot, isAdmin);
registerRenewalRequests(bot, ADMIN_IDS, WHATSAPP_LINK);
registerAccountRequests(bot, ADMIN_IDS);

async function getSupplier(telegramId: number) {
  const [sup] = await withDbRetry(() =>
    db
      .select()
      .from(suppliersTable)
      .where(eq(suppliersTable.telegramId, telegramId)),
  );
  return sup ?? null;
}

// ─── Activation by subscriber code (deep link OR plain text message) ────────
// Returns true if the subscriber was activated and a confirmation was sent.
async function activateByCode(ctx: Context, payload: string): Promise<boolean> {
  const userId = ctx.from!.id;
  const firstName = ctx.from!.first_name;

  const [pending] = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.code, payload));

  if (!pending || pending.id === userId) return false;

  // Check if this Telegram user already has a row
  const [alreadyExists] = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.id, userId));

  if (alreadyExists) {
    // Merge: copy pending subscription data into the existing row, then delete pending
    await db
      .update(subscribersTable)
      .set({
        email: pending.email || alreadyExists.email,
        profileName: pending.profileName || alreadyExists.profileName,
        expiryDate: pending.expiryDate || alreadyExists.expiryDate,
        supplierId: pending.supplierId ?? alreadyExists.supplierId,
        netflixAccountId: pending.netflixAccountId ?? alreadyExists.netflixAccountId,
        updatedAt: new Date(),
      })
      .where(eq(subscribersTable.id, userId));
    await db
      .delete(subscribersTable)
      .where(eq(subscribersTable.code, payload));
  } else {
    // Update the pending (offline) subscriber's ID to the real Telegram ID
    await db
      .update(subscribersTable)
      .set({ id: userId, name: firstName ?? pending.name, updatedAt: new Date() })
      .where(eq(subscribersTable.code, payload));
  }

  const [activated] = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.id, userId));

  await ctx.replyWithHTML(
    `🎉 <b>تم تفعيل اشتراكك بنجاح!</b>\n\n` +
      `👤 الاسم: <b>${activated?.name ?? firstName}</b>\n` +
      `🔖 رمزك: <code>${activated?.code ?? payload}</code>\n` +
      `📅 الانتهاء: ${activated?.expiryDate ?? "—"}\n\n` +
      `ستصلك أكواد Netflix تلقائياً هنا.`,
    Markup.keyboard([
      ["📋 حالتي", "🏠 طلب كود نيتفليكس"],
      [REQUEST_RENEWAL_LABEL],
      ["📞 الدعم"],
    ]).resize(),
  );
  return true;
}

// ─── /start ────────────────────────────────────────────────────────────────
bot.start(async (ctx) => {
  const userId = ctx.from.id;
  const payload = ctx.startPayload?.trim().toUpperCase();

  // ── Activation via deep link (supplier added subscriber offline) ──────────
  if (payload && /^MRN-[A-Z0-9]{4,6}$/.test(payload)) {
    if (await activateByCode(ctx, payload)) return;
  }

  // ── Normal /start ─────────────────────────────────────────────────────────
  const [existing] = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.id, userId));

  if (!existing) {
    const code = await generateUniqueCode();
    await db.insert(subscribersTable).values({
      id: userId,
      code,
      name: ctx.from.first_name ?? "",
    });
  } else if (!existing.code) {
    const code = await generateUniqueCode();
    await db
      .update(subscribersTable)
      .set({ code, updatedAt: new Date() })
      .where(eq(subscribersTable.id, userId));
  }

  const [user] = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.id, userId));

  const supplier = await getSupplier(userId);

  if (isAdmin(userId)) {
    return ctx.replyWithHTML(
      `مرحباً بك في Mrnflix <b>(مشرف)</b>\nرمزك: <code>${user?.code ?? "—"}</code>`,
      Markup.keyboard([
        ["📋 حالتي", "🏠 طلب كود نيتفليكس"],
        ["📞 الدعم"],
        ["⚙️ إدارة المشتركين", "🔍 البحث عن زبون"],
        ["📲 رابط تسجيل جديد", "🖥️ لوحة التحكم"],
        [RENEWALS_LABEL],
        [EMAIL_REQUESTS_LABEL],
      ]).resize(),
    );
  }

  if (supplier) {
    return ctx.replyWithHTML(
      `مرحباً <b>${supplier.name}</b>! أنت مورد في Mrnflix.\n\n` +
        `🔖 رمزك التعريفي: <code>${user?.code ?? "—"}</code>`,
      Markup.keyboard([
        ["📲 رابط تسجيل جديد", "➕ إضافة زبون"],
        ["🔗 ربط زبون بحساب"],
        ["👥 زبائني", "💿 حساباتي (Netflix)"],
        [RENEWALS_LABEL],
        [REQUEST_RENEWAL_LABEL],
        [ADD_EMAIL_LABEL, EMAIL_REQUESTS_LABEL],
        ["📞 الدعم"],
      ]).resize(),
    );
  }

  return ctx.replyWithHTML(
    `مرحباً بك في <b>Mrnflix</b> 👋\n\n` +
      `🔖 رمزك التعريفي: <code>${user?.code ?? "—"}</code>\n\n` +
      `أعطِ هذا الرمز للمورد حتى يربط حسابك.`,
    Markup.keyboard([
      ["📋 حالتي", "🏠 طلب كود نيتفليكس"],
      [REQUEST_RENEWAL_LABEL],
      ["📞 الدعم"],
    ]).resize(),
  );
});

// ─── Supplier: حساباتي (Netflix) ───────────────────────────────────────────
bot.hears("💿 حساباتي (Netflix)", async (ctx) => {
  const supplier = await getSupplier(ctx.from.id);
  if (!supplier) return;

  const accounts = await withDbRetry(() =>
    db
      .select()
      .from(netflixAccountsTable)
      .where(eq(netflixAccountsTable.supplierId, supplier.id)),
  );

  if (accounts.length === 0) {
    return ctx.reply("ℹ️ لا يوجد حسابات Netflix مضافة لحسابك بعد.\nتواصل مع المشرف لإضافة حساباتك.");
  }

  const countRows = await withDbRetry(() =>
    db
      .select({
        netflixAccountId: subscribersTable.netflixAccountId,
        total: count(subscribersTable.id),
      })
      .from(subscribersTable)
      .where(eq(subscribersTable.supplierId, supplier.id))
      .groupBy(subscribersTable.netflixAccountId),
  );

  const countMap = new Map(countRows.map((r) => [r.netflixAccountId, r.total]));

  const today = new Date(); today.setHours(0, 0, 0, 0);

  const lines = accounts.map((acc) => {
    const subsLine = `المشتركون: ${countMap.get(acc.id) ?? 0}/${acc.maxProfiles}`;
    let expiryLine = "";
    if (acc.expiryDate) {
      const expiry = new Date(acc.expiryDate); expiry.setHours(0, 0, 0, 0);
      const diff = Math.ceil((expiry.getTime() - today.getTime()) / 86400000);
      if (diff < 0) {
        expiryLine = `\n  📅 الانتهاء: ${acc.expiryDate} ⚠️ منتهي!`;
      } else if (diff === 0) {
        expiryLine = `\n  📅 الانتهاء: ${acc.expiryDate} ⚠️ اليوم!`;
      } else if (diff <= 5) {
        expiryLine = `\n  📅 الانتهاء: ${acc.expiryDate} (⚠️ متبقي ${diff} أيام)`;
      } else {
        expiryLine = `\n  📅 الانتهاء: ${acc.expiryDate} (✅ متبقي ${diff} يوم)`;
      }
    }
    return `• ${acc.email}\n  ${subsLine}${expiryLine}`;
  });

  return replyWithLongText(text => ctx.reply(text),
    `💿 حساباتك على Netflix (${accounts.length}):\n\n${lines.join("\n\n")}`);
});

// ─── رابط تسجيل جديد (admin + supplier) ───────────────────────────────────
bot.hears("📲 رابط تسجيل جديد", async (ctx) => {
  const userId = ctx.from.id;

  if (isAdmin(userId)) {
    tempState[userId] = { step: "admin_quicklink_email", role: "admin" };
    return ctx.reply("📧 أرسل إيميل Netflix للزبون الجديد:");
  }

  const supplier = await getSupplier(userId);
  if (!supplier) return;

  const accounts = await withDbRetry(() =>
    db
      .select()
      .from(netflixAccountsTable)
      .where(eq(netflixAccountsTable.supplierId, supplier.id)),
  );

  if (accounts.length === 0) {
    return ctx.reply("⚠️ لا يوجد حسابات Netflix مضافة لك.\nتواصل مع المشرف لإضافة حساباتك أولاً.");
  }

  tempState[userId] = {
    step: "sup_quicklink_account_select",
    role: "supplier",
    supplierId: supplier.id,
  };

  return ctx.reply(
    "💿 اختر حساب Netflix للزبون الجديد:",
    Markup.inlineKeyboard(
      accounts.map((a) => [Markup.button.callback(a.email, `acc_${a.id}`)]),
    ),
  );
});

// ─── Supplier: إضافة زبون (offline — no Telegram) ──────────────────────────
bot.hears("➕ إضافة زبون", async (ctx) => {
  const supplier = await getSupplier(ctx.from.id);
  if (!supplier) return;

  const accounts = await withDbRetry(() =>
    db
      .select()
      .from(netflixAccountsTable)
      .where(eq(netflixAccountsTable.supplierId, supplier.id)),
  );

  if (accounts.length === 0) {
    return ctx.reply("⚠️ لا يوجد حسابات Netflix مضافة لك.\nتواصل مع المشرف لإضافة حساباتك أولاً.");
  }

  tempState[ctx.from.id] = {
    step: "sup_name",
    role: "supplier",
    supplierId: supplier.id,
    newSub: {},
  };
  return ctx.reply("📝 أرسل اسم الزبون الجديد:");
});

// ─── Supplier: ربط زبون بحساب (existing Telegram user) ────────────────────
bot.hears("🔗 ربط زبون بحساب", async (ctx) => {
  const supplier = await getSupplier(ctx.from.id);
  if (!supplier) return;

  const accounts = await withDbRetry(() =>
    db
      .select()
      .from(netflixAccountsTable)
      .where(eq(netflixAccountsTable.supplierId, supplier.id)),
  );

  if (accounts.length === 0) {
    return ctx.reply("⚠️ لا يوجد حسابات Netflix مضافة لك.\nتواصل مع المشرف لإضافة حساباتك أولاً.");
  }

  tempState[ctx.from.id] = {
    step: "sup_link_code",
    role: "supplier",
    supplierId: supplier.id,
  };

  return ctx.replyWithHTML(
    `🔗 <b>ربط زبون بحساب Netflix</b>\n\n` +
      `الزبون يجب أن يكون قد فتح البوت أولاً وحصل على رمزه.\n\n` +
      `📝 أرسل رمز الزبون (مثال: <code>MRN-AB4F</code>):`,
  );
});

// ─── Supplier: زبائني ──────────────────────────────────────────────────────
bot.hears("👥 زبائني", async (ctx) => {
  const supplier = await getSupplier(ctx.from.id);
  if (!supplier) return;

  const subs = await db
    .select({
      id: subscribersTable.id,
      code: subscribersTable.code,
      name: subscribersTable.name,
      profileName: subscribersTable.profileName,
      expiryDate: subscribersTable.expiryDate,
      netflixAccountId: subscribersTable.netflixAccountId,
    })
    .from(subscribersTable)
    .where(eq(subscribersTable.supplierId, supplier.id));

  if (subs.length === 0) {
    return ctx.reply("ℹ️ لا يوجد زبائن مسجّلون لحسابك بعد.");
  }

  const accounts = await withDbRetry(() =>
    db
      .select()
      .from(netflixAccountsTable)
      .where(eq(netflixAccountsTable.supplierId, supplier.id)),
  );
  const accountMap = new Map(accounts.map((a) => [a.id, a.email]));

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const lines = subs.map((s) => {
    const accountEmail = s.netflixAccountId ? accountMap.get(s.netflixAccountId) ?? "—" : "—";
    const codePart = s.code ? `[${s.code}] ` : "";
    if (!s.expiryDate) return `• ${codePart}${s.name} — غير مفعّل`;
    const exp = new Date(s.expiryDate);
    exp.setHours(0, 0, 0, 0);
    const diff = Math.ceil((exp.getTime() - today.getTime()) / 86400000);
    const status = diff < 0 ? "❌ منتهي" : diff === 0 ? "⚠️ ينتهي اليوم" : `✅ ${diff} يوم`;
    return `• ${codePart}${s.name} | ${s.profileName ?? "—"}\n  ${accountEmail} — ${status}`;
  });

  return replyWithLongText(text => ctx.reply(text),
    `👥 زبائنك (${subs.length}):\n\n${lines.join("\n\n")}`);
});

// ─── Admin: إدارة المشتركين ────────────────────────────────────────────────
bot.hears("⚙️ إدارة المشتركين", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  delete tempState[ctx.from.id];
  const users = await db
    .select()
    .from(subscribersTable)
    .limit(30)
    .orderBy(desc(subscribersTable.createdAt));
  const list = users.map((u) => [
    Markup.button.callback(
      `${u.code ? `[${u.code}] ` : ""}${u.name || String(u.id)}`,
      `select_${u.id}`,
    ),
  ]);
  ctx.reply("⚙️ قائمة آخر المشتركين:", Markup.inlineKeyboard(list));
});

bot.hears("🔍 البحث عن زبون", (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  tempState[ctx.from.id] = { step: "searching", role: "admin" };
  ctx.reply("🔎 أرسل اسم الزبون أو رمزه (مثال: MRN-XXXX):");
});

// ─── Admin: لوحة التحكم (dashboard link) ───────────────────────────────────
bot.hears("🖥️ لوحة التحكم", (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  return ctx.reply(
    "🖥️ اضغط على الزر لفتح لوحة التحكم:",
    Markup.inlineKeyboard([[Markup.button.url("🖥️ فتح لوحة التحكم", DASHBOARD_URL)]]),
  );
});

// ─── المشترك: حالتي ────────────────────────────────────────────────────────
bot.hears("📋 حالتي", async (ctx) => {
  delete tempState[ctx.from.id];
  const [user] = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.id, ctx.from.id));

  if (!user) return ctx.reply("ℹ️ لم يتم العثور على حسابك. جرّب /start أولاً.");

  if (!user.expiryDate) {
    return ctx.replyWithHTML(
      `👤 الاسم: ${user.name}\n` +
        `🔖 رمزك: <code>${user.code ?? "—"}</code>\n\n` +
        `⏳ لم يتم تفعيل اشتراكك بعد.\n` +
        `أعطِ رمزك للمورد حتى يربط حسابك.`,
    );
  }

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const expiry = new Date(user.expiryDate); expiry.setHours(0, 0, 0, 0);
  const diff = Math.ceil((expiry.getTime() - today.getTime()) / 86400000);
  const statusLine =
    diff < 0 ? "❌ <b>منتهي</b>"
    : diff === 0 ? "⚠️ <b>ينتهي اليوم</b>"
    : `✅ متبقي <b>${diff} يوم</b>`;

  return ctx.replyWithHTML(
    `👤 الاسم: ${user.name}\n` +
      `🔖 رمزك: <code>${user.code ?? "—"}</code>\n` +
      `👤 البروفايل: <b>${user.profileName ?? "—"}</b>\n` +
      `📅 الانتهاء: <code>${user.expiryDate}</code>\n` +
      `الحالة: ${statusLine}`,
    Markup.inlineKeyboard([[requestRenewalButton()]]),
  );
});

// ─── المشترك: طلب كود نيتفليكس ────────────────────────────────────────────
bot.hears("🏠 طلب كود نيتفليكس", async (ctx) => {
  delete tempState[ctx.from.id];
  const [user] = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.id, ctx.from.id));

  if (!user || !user.expiryDate) {
    return ctx.reply("ℹ️ لا يوجد اشتراك مفعّل.\nأعطِ رمزك للمورد حتى يربط حسابك.");
  }

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const expiry = new Date(user.expiryDate); expiry.setHours(0, 0, 0, 0);

  if (expiry < today) {
    return ctx.reply(
      `❌ اشتراكك منتهٍ منذ ${user.expiryDate}.\nيرجى التجديد للاستمرار.`,
      Markup.inlineKeyboard([
        [requestRenewalButton()],
      ]),
    );
  }
  return ctx.replyWithHTML(
    `✅ اشتراكك نشط — متبقي حتى ${user.expiryDate}.\n\n` +
      `📺 <b>كيف تحصل على الكود؟</b>\n` +
      `1️⃣ افتح Netflix على التلفزيون أو الجهاز.\n` +
      `2️⃣ عند طلب التحقق اختر <b>"إرسال رمز"</b> (أو "أنا أسافر").\n` +
      `3️⃣ خلال ثوانٍ سيصلك الكود هنا في البوت تلقائياً. 📩`,
  );
});

// ─── Activation fallback: user sends MRN code as a plain message ───────────
// (For customers whose network blocks the t.me website — they open Telegram,
//  search for the bot, and just send their code.)
bot.hears(/^\s*MRN-[A-Z0-9]{4,6}\s*$/i, async (ctx, next) => {
  // If the user is in the middle of a flow (e.g. admin search), let it handle the text
  if (tempState[ctx.from.id]) return next();

  const payload = ctx.message.text.trim().toUpperCase();
  const activated = await activateByCode(ctx, payload);
  if (!activated) {
    return ctx.reply(
      "ℹ️ هذا الرمز غير صالح أو تم تفعيله من قبل.\nتأكد من الرمز أو تواصل مع المورد.",
    );
  }
});

// ─── الدعم → WhatsApp ──────────────────────────────────────────────────────
bot.hears("📞 الدعم", (ctx) =>
  ctx.reply(
    "📞 للدعم تواصل معنا مباشرة عبر WhatsApp:",
    Markup.inlineKeyboard([[Markup.button.url("💬 تواصل معنا", WHATSAPP_LINK)]]),
  ),
);

// ─── Admin: inline select ──────────────────────────────────────────────────
bot.action(/select_(.+)/, async (ctx) => {
  const targetId = Number(ctx.match[1]);
  tempState[ctx.from.id] = { targetId, step: "email", role: "admin" };
  await safeAnswer(ctx);

  const [target] = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.id, targetId));

  ctx.replyWithHTML(
    `تعديل بيانات: <b>${target?.name ?? targetId}</b> [${target?.code ?? "—"}]\n\n📧 أرسل إيميل Netflix للمشترك:`,
  );
});

// ─── Supplier: skip profile name (full account purchase) ─────────────────────
bot.action("skip_profile", async (ctx) => {
  const state = tempState[ctx.from.id];
  if (!state || state.role !== "supplier" || state.step !== "sup_profile") return safeAnswer(ctx);
  state.newSub!.profileName = "";
  state.step = "sup_date";
  await safeAnswer(ctx);
  return ctx.reply("📅 أرسل تاريخ الانتهاء (YYYY-MM-DD):\nمثال: 2026-06-01");
});

// ─── Supplier: account selection for NEW subscriber ─────────────────────────
bot.action(/acc_(.+)/, async (ctx) => {
  const accountId = Number(ctx.match[1]);
  const state = tempState[ctx.from.id];
  if (!state || state.role !== "supplier") return safeAnswer(ctx);

  state.selectedAccountId = accountId;

  if (state.step === "sup_account_select") {
    state.step = "sup_profile";
    await safeAnswer(ctx);
    return ctx.reply(
      "👤 أرسل اسم البروفايل (Profile) لهذا الزبون:\n\n_(إذا اشترى حساباً كاملاً اضغط تخطي)_",
      {
        parse_mode: "Markdown",
        ...Markup.inlineKeyboard([[Markup.button.callback("⏭️ تخطي (حساب كامل)", "skip_profile")]]),
      },
    );
  }

  if (state.step === "sup_link_account_select") {
    state.step = "sup_link_date";
    await safeAnswer(ctx);
    return ctx.reply("📅 أرسل تاريخ انتهاء الاشتراك (YYYY-MM-DD):");
  }

  if (state.step === "sup_quicklink_account_select") {
    state.step = "sup_quicklink_date";
    await safeAnswer(ctx);
    return ctx.reply("📅 أرسل تاريخ انتهاء الاشتراك (YYYY-MM-DD):\nمثال: 2026-06-01");
  }

  safeAnswer(ctx);
});

// ─── Helpers ───────────────────────────────────────────────────────────────
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Keyboard button texts — if user presses these during a flow, cancel the flow
const KEYBOARD_BUTTONS = [
  "📋 حالتي", "🏠 طلب كود نيتفليكس", "📞 الدعم",
  "⚙️ إدارة المشتركين", "🔍 البحث عن زبون", "🖥️ لوحة التحكم",
  "📲 رابط تسجيل جديد", "➕ إضافة زبون", "🔗 ربط زبون بحساب", "👥 زبائني", "💿 حساباتي (Netflix)",
];

// ─── Text handler ──────────────────────────────────────────────────────────
bot.on("text", async (ctx, next) => {
  const state = tempState[ctx.from.id];
  if (!state) return next();

  const text = ctx.message.text;

  // ── Cancel if user sends a command ("/...") or presses a keyboard button ──
  if (text.startsWith("/") || KEYBOARD_BUTTONS.includes(text)) {
    delete tempState[ctx.from.id];
    await ctx.reply("⚠️ تم إلغاء العملية الحالية.");
    return next();
  }

  // ── Supplier: link existing subscriber ───────────────────────────────────
  if (state.role === "supplier" && state.supplierId) {
    // Date-entry flows must not bypass the account's renewal limit.
    if (["sup_link_date", "sup_quicklink_date", "sup_date"].includes(state.step)) {
      const supplier = await getSupplier(ctx.from.id);
      const [account] = await db.select().from(netflixAccountsTable)
        .where(eq(netflixAccountsTable.id, state.selectedAccountId!));
      const requested = ctx.message.text.trim();
      if (!supplier || supplier.id !== state.supplierId || !account ||
          account.supplierId !== supplier.id) {
        delete tempState[ctx.from.id];
        return ctx.reply("ليست لديك صلاحية تعديل هذا الحساب.");
      }
      if (!validDate(requested) || !validDate(account.expiryDate) ||
          account.expiryDate < todayInAlgiers() || requested < todayInAlgiers() ||
          requested > account.expiryDate) {
        return ctx.reply(`لا يمكن منح مدة تتجاوز اشتراك الحساب. يجب أن يجدّد المشرف الحساب أولاً.\nالإيميل: ${account.email}\nانتهاء الحساب: ${account.expiryDate || "غير محدد"}\nأرسل تاريخاً صالحاً من اليوم وحتى انتهاء الحساب.`);
      }
      if (state.step === "sup_link_date") {
        const [target] = await db.select().from(subscribersTable)
          .where(eq(subscribersTable.id, state.linkTargetId!));
        if (!target || (target.supplierId !== null && target.supplierId !== supplier.id)) {
          delete tempState[ctx.from.id];
          return ctx.reply("لا يمكنك تعديل زبون مرتبط بمورد آخر.");
        }
      }
    }

    // Step 1: receive MRN code
    if (state.step === "sup_link_code") {
      const inputCode = ctx.message.text.trim().toUpperCase();
      const [target] = await db
        .select()
        .from(subscribersTable)
        .where(eq(subscribersTable.code, inputCode));

      if (!target) {
        return ctx.reply(`❌ لم يتم العثور على زبون بالرمز "${inputCode}".\nتأكد من الرمز وأعد المحاولة:`);
      }

      state.linkTargetCode = inputCode;
      state.linkTargetId = target.id;
      state.step = "sup_link_account_select";

      const accounts = await db
        .select()
        .from(netflixAccountsTable)
        .where(eq(netflixAccountsTable.supplierId, state.supplierId));

      return ctx.replyWithHTML(
        `✅ تم العثور على الزبون: <b>${target.name}</b>\n\n💿 اختر حساب Netflix:`,
        Markup.inlineKeyboard(
          accounts.map((a) => [Markup.button.callback(a.email, `acc_${a.id}`)]),
        ),
      );
    }

    // Step 2: receive expiry date (after account selected via callback)
    if (state.step === "sup_link_date") {
      const expiryDate = ctx.message.text.trim();
      if (!DATE_RE.test(expiryDate)) {
        return ctx.reply("❌ صيغة التاريخ غير صحيحة.\nأرسل التاريخ بهذا الشكل: YYYY-MM-DD\nمثال: 2026-06-01");
      }
      const [account] = await db
        .select()
        .from(netflixAccountsTable)
        .where(eq(netflixAccountsTable.id, state.selectedAccountId!));

      await db
        .update(subscribersTable)
        .set({
          email: account?.email ?? "",
          netflixAccountId: state.selectedAccountId,
          supplierId: state.supplierId,
          expiryDate,
          updatedAt: new Date(),
        })
        .where(eq(subscribersTable.id, state.linkTargetId!));

      const [updated] = await db
        .select()
        .from(subscribersTable)
        .where(eq(subscribersTable.id, state.linkTargetId!));

      delete tempState[ctx.from.id];

      // Notify the subscriber
      try {
        await bot.telegram.sendMessage(
          state.linkTargetId!,
          `🎉 تم ربط حسابك بـ Netflix!\n\n` +
            `💿 الإيميل: ${account?.email ?? "—"}\n` +
            `📅 الاشتراك حتى: ${expiryDate}\n\n` +
            `ستصلك أكواد Netflix تلقائياً هنا.`,
        );
      } catch {
        // Subscriber might not have started the bot yet
      }

      return ctx.replyWithHTML(
        `✅ تم ربط الزبون بنجاح!\n\n` +
          `👤 الاسم: <b>${updated?.name}</b>\n` +
          `🔖 الرمز: <code>${updated?.code}</code>\n` +
          `💿 الحساب: <code>${account?.email ?? "—"}</code>\n` +
          `📅 الانتهاء: ${expiryDate}`,
      );
    }

    // ── Supplier: quick link (no name — taken from Telegram on activation) ──
    if (state.step === "sup_quicklink_date") {
      const expiryDate = ctx.message.text.trim();
      if (!DATE_RE.test(expiryDate)) {
        return ctx.reply("❌ صيغة التاريخ غير صحيحة.\nأرسل التاريخ بهذا الشكل: YYYY-MM-DD\nمثال: 2026-06-01");
      }

      const [account] = await db
        .select()
        .from(netflixAccountsTable)
        .where(eq(netflixAccountsTable.id, state.selectedAccountId!));

      const code = await generateUniqueCode();
      const tempId = Date.now();

      await db.insert(subscribersTable).values({
        id: tempId,
        code,
        name: "زبون جديد",
        email: account?.email ?? "",
        profileName: "",
        expiryDate,
        supplierId: state.supplierId,
        netflixAccountId: state.selectedAccountId,
      });

      delete tempState[ctx.from.id];
      const botUsername = ctx.botInfo.username;
      const activationLink = `https://t.me/${botUsername}?start=${code}`;

      return ctx.replyWithHTML(
        `✅ <b>تم إنشاء رابط التسجيل!</b>\n\n` +
          `💿 الحساب: <code>${account?.email ?? "—"}</code>\n` +
          `📅 الانتهاء: ${expiryDate}\n\n` +
          `🔗 <b>أرسل هذا الرابط للزبون:</b>\n${activationLink}\n\n` +
          `عند ضغطه على الرابط سيُسجَّل تلقائياً باسمه من Telegram ويبدأ باستقبال أكواد Netflix.\n\n` +
          `⚠️ <b>إذا لم يفتح الرابط عنده:</b> يفتح Telegram ويبحث عن <b>@${botUsername}</b> ثم يرسل الرمز <code>${code}</code> كرسالة عادية.`,
      );
    }

    // ── Supplier: add offline subscriber ─────────────────────────────────
    if (state.step === "sup_name") {
      state.newSub!.name = ctx.message.text;
      state.step = "sup_account_select";

      const accounts = await db
        .select()
        .from(netflixAccountsTable)
        .where(eq(netflixAccountsTable.supplierId, state.supplierId));

      return ctx.reply(
        "💿 اختر حساب Netflix لهذا الزبون:",
        Markup.inlineKeyboard(
          accounts.map((a) => [Markup.button.callback(a.email, `acc_${a.id}`)]),
        ),
      );
    }

    if (state.step === "sup_profile") {
      const raw = ctx.message.text.trim();
      state.newSub!.profileName = raw === "-" ? "" : raw;
      state.step = "sup_date";
      return ctx.reply("📅 أرسل تاريخ الانتهاء (YYYY-MM-DD):\nمثال: 2026-06-01");
    }

    if (state.step === "sup_date") {
      const { name, profileName } = state.newSub!;
      const expiryDate = ctx.message.text.trim();
      if (!DATE_RE.test(expiryDate)) {
        return ctx.reply("❌ صيغة التاريخ غير صحيحة.\nأرسل التاريخ بهذا الشكل: YYYY-MM-DD\nمثال: 2026-06-01");
      }

      const [account] = await db
        .select()
        .from(netflixAccountsTable)
        .where(eq(netflixAccountsTable.id, state.selectedAccountId!));

      const code = await generateUniqueCode();
      const tempId = Date.now();

      await db.insert(subscribersTable).values({
        id: tempId,
        code,
        name: name ?? "",
        email: account?.email ?? "",
        profileName: profileName ?? "",
        expiryDate,
        supplierId: state.supplierId,
        netflixAccountId: state.selectedAccountId,
      });

      delete tempState[ctx.from.id];
      const botUsername = ctx.botInfo.username;
      const activationLink = `https://t.me/${botUsername}?start=${code}`;

      return ctx.replyWithHTML(
        `🎉 تم إضافة الزبون!\n\n` +
          `👤 الاسم: <b>${name}</b>\n` +
          `🔖 الرمز: <code>${code}</code>\n` +
          `💿 الحساب: <code>${account?.email ?? "—"}</code>\n` +
          `👤 البروفايل: ${profileName}\n` +
          `📅 الانتهاء: ${expiryDate}\n\n` +
          `🔗 <b>رابط التفعيل — أرسله للزبون:</b>\n${activationLink}\n\n` +
          `عند ضغطه على الرابط سيُفعَّل حسابه ويبدأ باستقبال أكواد Netflix تلقائياً.\n\n` +
          `⚠️ <b>إذا لم يفتح الرابط عنده:</b> يفتح Telegram ويبحث عن <b>@${botUsername}</b> ثم يرسل الرمز <code>${code}</code> كرسالة عادية.`,
      );
    }
    return next();
  }

  // ── Admin flow ───────────────────────────────────────────────────────────
  if (!isAdmin(ctx.from.id)) return next();

  if (state.step === "searching") {
    const query = ctx.message.text.trim();
    const results = await db
      .select()
      .from(subscribersTable)
      .where(
        or(
          ilike(subscribersTable.name, `%${query}%`),
          ilike(subscribersTable.code, `%${query}%`),
        ),
      );
    delete tempState[ctx.from.id];
    if (results.length === 0) return ctx.reply("❌ لم يتم العثور على زبون.");
    return ctx.reply(
      "نتائج البحث:",
      Markup.inlineKeyboard(
        results.map((u) => [
          Markup.button.callback(
            `${u.code ? `[${u.code}] ` : ""}${u.name || String(u.id)}`,
            `select_${u.id}`,
          ),
        ]),
      ),
    );
  }

  // ── Admin: quick link — receive email ────────────────────────────────────
  if (state.step === "admin_quicklink_email") {
    const email = ctx.message.text.trim();
    if (!EMAIL_RE.test(email)) {
      return ctx.reply("❌ الإيميل غير صحيح.\nأرسل إيميلاً صحيحاً مثل: example@gmail.com");
    }
    tempState[ctx.from.id] = { ...state, step: "admin_quicklink_date", manualEmail: email };
    return ctx.reply("📅 أرسل تاريخ انتهاء الاشتراك (YYYY-MM-DD):\nمثال: 2026-06-01");
  }

  // ── Admin: quick link — receive date & generate link ─────────────────────
  if (state.step === "admin_quicklink_date") {
    const expiryDate = ctx.message.text.trim();
    if (!DATE_RE.test(expiryDate)) {
      return ctx.reply("❌ صيغة التاريخ غير صحيحة.\nأرسل التاريخ بهذا الشكل: YYYY-MM-DD\nمثال: 2026-06-01");
    }

    const email = state.manualEmail ?? "";
    const code = await generateUniqueCode();
    const tempId = Date.now();

    await db.insert(subscribersTable).values({
      id: tempId,
      code,
      name: "زبون جديد",
      email,
      profileName: "",
      expiryDate,
    });

    delete tempState[ctx.from.id];
    const botUsername = ctx.botInfo.username;
    const activationLink = `https://t.me/${botUsername}?start=${code}`;

    return ctx.replyWithHTML(
      `✅ <b>تم إنشاء رابط التسجيل!</b>\n\n` +
        `📧 الإيميل: <code>${email}</code>\n` +
        `📅 الانتهاء: ${expiryDate}\n\n` +
        `🔗 <b>أرسل هذا الرابط للزبون:</b>\n${activationLink}\n\n` +
        `عند ضغطه على الرابط سيُسجَّل تلقائياً باسمه من Telegram ويبدأ باستقبال أكواد Netflix.\n\n` +
        `⚠️ <b>إذا لم يفتح الرابط عنده:</b> يفتح Telegram ويبحث عن <b>@${botUsername}</b> ثم يرسل الرمز <code>${code}</code> كرسالة عادية.`,
    );
  }

  const targetId = state.targetId!;
  if (state.step === "email") {
    const email = ctx.message.text.trim();
    if (!EMAIL_RE.test(email)) {
      return ctx.reply("❌ الإيميل غير صحيح.\nأرسل إيميلاً صحيحاً مثل: example@gmail.com");
    }
    await db
      .update(subscribersTable)
      .set({ email, updatedAt: new Date() })
      .where(eq(subscribersTable.id, targetId));
    tempState[ctx.from.id] = { ...state, step: "profile" };
    return ctx.reply("✅ تم حفظ الإيميل. الآن أرسل اسم البروفايل:");
  }
  if (state.step === "profile") {
    await db
      .update(subscribersTable)
      .set({ profileName: ctx.message.text.trim(), updatedAt: new Date() })
      .where(eq(subscribersTable.id, targetId));
    tempState[ctx.from.id] = { ...state, step: "date" };
    return ctx.reply("✅ تم حفظ البروفايل. الآن أرسل تاريخ الانتهاء:\nالصيغة: YYYY-MM-DD  مثال: 2026-06-01");
  }
  if (state.step === "date") {
    const expiryDate = ctx.message.text.trim();
    if (!DATE_RE.test(expiryDate)) {
      return ctx.reply("❌ صيغة التاريخ غير صحيحة.\nأرسل التاريخ بهذا الشكل: YYYY-MM-DD\nمثال: 2026-06-01");
    }
    await db
      .update(subscribersTable)
      .set({ expiryDate, updatedAt: new Date() })
      .where(eq(subscribersTable.id, targetId));
    delete tempState[ctx.from.id];
    return ctx.reply("🎉 تم تحديث بيانات الزبون بنجاح!");
  }
});

// ─── Utilities ─────────────────────────────────────────────────────────────
export async function sendCodeToUser(
  email: string,
  code: string | null,
  tvLink: string | null,
) {
  const users = await withDbRetry(() =>
    db.select().from(subscribersTable).where(eq(subscribersTable.email, email)),
  );

  const today = todayInAlgiers();
  const linkedAccountIds = [
    ...new Set(
      users
        .map((user) => user.netflixAccountId)
        .filter((id): id is number => id != null),
    ),
  ];
  const accountRecords = await (async () => {
    try {
      const accountsForEmail = await withDbRetry(() =>
        db.select().from(netflixAccountsTable).where(eq(netflixAccountsTable.email, email)),
      );
      const linkedAccounts = linkedAccountIds.length
        ? await withDbRetry(() =>
            db.select().from(netflixAccountsTable).where(inArray(netflixAccountsTable.id, linkedAccountIds)),
          )
        : [];
      return [...new Map([...accountsForEmail, ...linkedAccounts].map((account) => [account.id, account])).values()];
    } catch (err) {
      logger.warn({ email, err }, "Code delivery skipped because account expiry could not be verified");
      return null;
    }
  })();
  if (!accountRecords) return;
  const accountsForEmail = accountRecords.filter((account) => account.email === email);
  const accountsById = new Map(accountRecords.map((account) => [account.id, account]));
  const accountIsExpired = (account: (typeof accountRecords)[number]) =>
    !!account.expiryDate &&
    (!validDate(account.expiryDate) || isDateExpired(account.expiryDate, today));

  // Track chat IDs already messaged so a person who is both subscriber and
  // supplier on the same account doesn't get the code twice.
  const notifiedChatIds = new Set<number>();

  for (const user of users) {
    if (!validDate(user.expiryDate)) {
      logger.info({ userId: user.id }, "Skipping subscriber without a valid expiry date");
      continue;
    }
    const associatedAccounts = user.netflixAccountId != null
      ? [accountsById.get(user.netflixAccountId)].filter(
          (account): account is (typeof accountRecords)[number] => account != null,
        )
      : accountsForEmail.filter(
          (account) => user.supplierId == null || account.supplierId === user.supplierId,
        );
    if (associatedAccounts.length > 0 && associatedAccounts.every(accountIsExpired)) {
      logger.info(
        { userId: user.id, email },
        "Skipping subscriber because the linked Netflix account is expired",
      );
      continue;
    }
    if (isDateExpired(user.expiryDate, today)) {
      logger.info({ userId: user.id }, "Skipping expired subscriber");
      continue;
    }

    const isHousehold = /(update-primary-location|household)/i.test(tvLink ?? "");
    const isTvUser = /\btv\b|تلفاز|شاشة/i.test(user.profileName ?? "");
    const allowedLink = isHousehold && !isTvUser ? null : tvLink;

    if (isHousehold && !isTvUser) {
      logger.info(
        { userId: user.id, email, profileName: user.profileName },
        "Skipping Netflix Household link for non-TV subscriber",
      );
      if (!code) continue;
    }

    try {
      await storeCustomerPortalCode(user.id, code, allowedLink);
    } catch {
      logger.warn(
        { userId: user.id },
        "Could not save a Netflix verification message to the customer portal",
      );
    }

    try {
      if (code) {
        await bot.telegram.sendMessage(
          user.id,
          `📩 <b>وصلك كود Netflix!</b>\n🔢 الكود: <code>${code}</code>`,
          { parse_mode: "HTML" },
        );
        notifiedChatIds.add(user.id);
      } else if (allowedLink) {
        await bot.telegram.sendMessage(
          user.id,
          `🔑 <b>وصلك طلب كود Netflix!</b>\n\nاضغط على الزر للحصول على الكود:`,
          {
            parse_mode: "HTML",
            reply_markup: {
              inline_keyboard: [[{ text: "🎬 احصل على الكود", url: allowedLink }]],
            },
          },
        );
        notifiedChatIds.add(user.id);
      }
      logger.info(
        { userId: user.id, email, hasCode: !!code, hasLink: !!tvLink },
        "Code delivered to subscriber",
      );
    } catch (err: unknown) {
      logger.warn({ userId: user.id, err }, "Failed to send code to subscriber");

      // Notify admins on ANY delivery failure so no code is ever lost
      const errMessage =
        typeof err === "object" &&
        err !== null &&
        "message" in err &&
        typeof (err as { message: unknown }).message === "string"
          ? (err as { message: string }).message
          : "";

      const isChatNotFound = errMessage.includes("chat not found");
      const isBlocked =
        errMessage.includes("bot was blocked") ||
        errMessage.includes("user is deactivated") ||
        errMessage.includes("blocked");

      const reason = isChatNotFound
        ? "الزبون لم يفعّل حسابه بعد (لم يضغط رابط التفعيل)."
        : isBlocked
          ? "الزبون قام بحظر البوت."
          : "خطأ غير متوقع أثناء الإرسال.";

      for (const adminId of ADMIN_IDS) {
        try {
          const codeOrLink = code
            ? `🔢 الكود: <code>${code}</code>`
            : `🔗 رابط الكود: ${tvLink}`;
          await bot.telegram.sendMessage(
            adminId,
            `⚠️ <b>كود لم يصل للزبون!</b>\n\n` +
              `👤 الزبون: <b>${user.name || String(user.id)}</b> [${user.code ?? "—"}]\n` +
              `📧 الإيميل: <code>${user.email}</code>\n` +
              `${codeOrLink}\n\n` +
              `السبب: ${reason}\n` +
              `أرسل له الكود يدوياً أو أعطه رابط التفعيل.`,
            { parse_mode: "HTML" },
          );
        } catch (adminErr) {
          logger.warn({ adminId, adminErr }, "Failed to notify admin of undelivered code");
        }
      }
    }
  }

  // ── Also notify the supplier(s) who own the Netflix account for this email ──
  try {
    const eligibleAccounts = accountsForEmail.filter((account) => {
      if (!account.expiryDate) return true;
      if (!validDate(account.expiryDate) || isDateExpired(account.expiryDate, today)) {
        logger.info(
          {
            accountId: account.id,
            supplierId: account.supplierId,
            email,
            expiryDate: account.expiryDate,
          },
          "Skipping code notification for expired or invalid Netflix account",
        );
        return false;
      }
      return true;
    });
    const supplierIds = [
      ...new Set(
        eligibleAccounts
          .map((a) => a.supplierId)
          .filter((id): id is number => id != null),
      ),
    ];

    for (const supplierId of supplierIds) {
      const [supplier] = await withDbRetry(() =>
        db.select().from(suppliersTable).where(eq(suppliersTable.id, supplierId)),
      );
      if (!supplier?.telegramId) continue;
      if (notifiedChatIds.has(supplier.telegramId)) continue;

      try {
        if (code) {
          await bot.telegram.sendMessage(
            supplier.telegramId,
            `📩 <b>وصل كود Netflix لحسابك</b>\n📧 الحساب: <code>${email}</code>\n🔢 الكود: <code>${code}</code>`,
            { parse_mode: "HTML" },
          );
          notifiedChatIds.add(supplier.telegramId);
        } else if (tvLink) {
          await bot.telegram.sendMessage(
            supplier.telegramId,
            `🔑 <b>وصل طلب كود Netflix لحسابك</b>\n📧 الحساب: <code>${email}</code>\n\nاضغط على الزر للحصول على الكود:`,
            {
              parse_mode: "HTML",
              reply_markup: {
                inline_keyboard: [[{ text: "🎬 احصل على الكود", url: tvLink }]],
              },
            },
          );
          notifiedChatIds.add(supplier.telegramId);
        }
        logger.info(
          { supplierId, email, hasCode: !!code, hasLink: !!tvLink },
          "Code delivered to supplier",
        );
      } catch (err) {
        logger.warn(
          { supplierId, err },
          "Failed to send code to supplier",
        );
      }
    }
  } catch (err) {
    logger.warn({ email, err }, "Failed to notify suppliers of code");
  }
}

export async function checkExpiryAndNotify() {
  const users = await db.select().from(subscribersTable);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (const user of users) {
    if (!user.expiryDate) continue;
    const expiry = new Date(user.expiryDate);
    expiry.setHours(0, 0, 0, 0);
    const diff = Math.ceil((expiry.getTime() - today.getTime()) / 86400000);

    if (diff === 3 || diff === 1) {
      try {
        await bot.telegram.sendMessage(
          user.id,
          `⚠️ تنبيه: اشتراكك ينتهي خلال ${diff === 1 ? "يوم واحد" : "3 أيام"}.`,
          Markup.inlineKeyboard([
            [requestRenewalButton()],
          ]),
        );
      } catch (err) {
        logger.warn({ userId: user.id, err }, "Failed to send expiry notification");
      }
    }
  }
}

export async function sendAdminDigest() {
  const adminId = ADMIN_IDS[0];
  if (!adminId) return;

  const [subResult] = await db.select({ total: count() }).from(subscribersTable);
  const [supResult] = await db.select({ total: count() }).from(suppliersTable);

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const allSubs = await db.select().from(subscribersTable);
  const expiredCount = allSubs.filter((s) => {
    if (!s.expiryDate) return false;
    const exp = new Date(s.expiryDate); exp.setHours(0, 0, 0, 0);
    return exp < today;
  }).length;
  const expiringCount = allSubs.filter((s) => {
    if (!s.expiryDate) return false;
    const exp = new Date(s.expiryDate); exp.setHours(0, 0, 0, 0);
    const diff = Math.ceil((exp.getTime() - today.getTime()) / 86400000);
    return diff >= 0 && diff <= 3;
  }).length;

  try {
    await bot.telegram.sendMessage(
      adminId,
      `📊 <b>التقرير اليومي — Mrnflix</b>\n\n` +
        `👥 إجمالي المشتركين: <b>${subResult.total}</b>\n` +
        `❌ منتهو الاشتراك: <b>${expiredCount}</b>\n` +
        `⚠️ ينتهون خلال 3 أيام: <b>${expiringCount}</b>\n` +
        `🏪 الموردون: <b>${supResult.total}</b>`,
      { parse_mode: "HTML" },
    );
  } catch (err) {
    logger.warn({ err }, "Failed to send admin digest");
  }
}

export function setupBotWebhook(webhookUrl: string) {
  bot.telegram
    .setWebhook(webhookUrl)
    .then(() => logger.info({ webhookUrl }, "Telegram webhook set"))
    .catch((err) => logger.error({ err }, "Failed to set Telegram webhook"));
}