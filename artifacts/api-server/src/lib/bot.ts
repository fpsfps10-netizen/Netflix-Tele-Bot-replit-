import { Telegraf, Markup } from "telegraf";
import { db } from "@workspace/db";
import { subscribersTable, suppliersTable, netflixAccountsTable } from "@workspace/db";
import { eq, ilike, or, count } from "drizzle-orm";
import { logger } from "./logger.js";

/** Generate a unique subscriber code like MRN-4F2K */
async function generateUniqueCode(): Promise<string> {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I/O/0/1 to avoid confusion
  for (let attempt = 0; attempt < 20; attempt++) {
    let suffix = "";
    for (let i = 0; i < 4; i++) suffix += chars[Math.floor(Math.random() * chars.length)];
    const code = `MRN-${suffix}`;
    const [existing] = await db
      .select({ id: subscribersTable.id })
      .from(subscribersTable)
      .where(eq(subscribersTable.code, code));
    if (!existing) return code;
  }
  return `MRN-${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error("TELEGRAM_BOT_TOKEN is required");

const ADMIN_IDS = (process.env.ADMIN_USER_IDS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export const bot = new Telegraf(token);

type BotStep =
  | "searching"
  | "email" | "profile" | "date"
  | "sup_name" | "sup_account_select" | "sup_profile" | "sup_date";

const tempState: Record<
  number,
  {
    step: BotStep;
    role?: "admin" | "supplier";
    supplierId?: number;
    targetId?: number;
    selectedAccountId?: number;
    newSub?: { name?: string; profileName?: string };
  }
> = {};

function isAdmin(id: number) {
  return ADMIN_IDS.includes(String(id));
}

async function getSupplier(telegramId: number) {
  const [sup] = await db
    .select()
    .from(suppliersTable)
    .where(eq(suppliersTable.telegramId, telegramId));
  return sup ?? null;
}

// ─── /start ────────────────────────────────────────────────────────────────
bot.start(async (ctx) => {
  const userId = ctx.from.id;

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

  // Re-fetch to get code for welcome message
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
      ]).resize(),
    );
  }

  if (supplier) {
    return ctx.replyWithHTML(
      `مرحباً <b>${supplier.name}</b>! أنت مورد في Mrnflix.\nرمزك: <code>${user?.code ?? "—"}</code>`,
      Markup.keyboard([
        ["➕ إضافة زبون", "👥 زبائني"],
        ["💿 حساباتي (Netflix)", "📞 الدعم"],
      ]).resize(),
    );
  }

  ctx.replyWithHTML(
    `مرحباً بك في <b>Mrnflix</b> 👋\nرمزك التعريفي: <code>${user?.code ?? "—"}</code>\n\nاحتفظ بهذا الرمز — يساعد المشرف في تحديد حسابك بسرعة.`,
    Markup.keyboard([
      ["📋 حالتي", "🏠 طلب كود نيتفليكس"],
      ["📞 الدعم"],
    ]).resize(),
  );
});

// ─── Supplier: حساباتي (Netflix) ───────────────────────────────────────────
bot.hears("💿 حساباتي (Netflix)", async (ctx) => {
  const supplier = await getSupplier(ctx.from.id);
  if (!supplier) return;

  const accounts = await db
    .select()
    .from(netflixAccountsTable)
    .where(eq(netflixAccountsTable.supplierId, supplier.id));

  if (accounts.length === 0) {
    return ctx.reply(
      "ℹ️ لا يوجد حسابات Netflix مضافة لحسابك بعد.\nتواصل مع المشرف لإضافة حساباتك.",
    );
  }

  // FIX: use proper count() from drizzle-orm instead of db.$count()
  const countRows = await db
    .select({
      netflixAccountId: subscribersTable.netflixAccountId,
      total: count(subscribersTable.id),
    })
    .from(subscribersTable)
    .where(eq(subscribersTable.supplierId, supplier.id))
    .groupBy(subscribersTable.netflixAccountId);

  const countMap = new Map(countRows.map((r) => [r.netflixAccountId, r.total]));

  const lines = accounts.map(
    (acc) =>
      `• ${acc.email}\n  المشتركون: ${countMap.get(acc.id) ?? 0}/${acc.maxProfiles}`,
  );

  ctx.reply(`💿 حساباتك على Netflix (${accounts.length}):\n\n${lines.join("\n\n")}`);
});

// ─── Supplier: إضافة زبون ──────────────────────────────────────────────────
bot.hears("➕ إضافة زبون", async (ctx) => {
  const supplier = await getSupplier(ctx.from.id);
  if (!supplier) return;

  const accounts = await db
    .select()
    .from(netflixAccountsTable)
    .where(eq(netflixAccountsTable.supplierId, supplier.id));

  if (accounts.length === 0) {
    return ctx.reply(
      "⚠️ لا يوجد حسابات Netflix مضافة لك بعد.\nتواصل مع المشرف لإضافة حساباتك أولاً.",
    );
  }

  tempState[ctx.from.id] = {
    step: "sup_name",
    role: "supplier",
    supplierId: supplier.id,
    newSub: {},
  };
  ctx.reply("📝 أرسل اسم الزبون الجديد:");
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

  const accounts = await db
    .select()
    .from(netflixAccountsTable)
    .where(eq(netflixAccountsTable.supplierId, supplier.id));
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
    return `• ${codePart}${s.name} | ${s.profileName}\n  ${accountEmail} — ${status}`;
  });

  ctx.reply(`👥 زبائنك (${subs.length}):\n\n${lines.join("\n\n")}`);
});

// ─── Admin: إدارة المشتركين ────────────────────────────────────────────────
bot.hears("⚙️ إدارة المشتركين", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  delete tempState[ctx.from.id];
  const users = await db
    .select()
    .from(subscribersTable)
    .limit(15)
    .orderBy(subscribersTable.createdAt);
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
  ctx.reply("🔎 أرسل اسم الزبون أو رمزه (مثال: MRN-XXXX) للبحث:");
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
      `👤 الاسم: ${user.name}\n🔖 رمزك: <code>${user.code ?? "—"}</code>\n\n⏳ لم يتم تفعيل اشتراكك بعد.\nتواصل مع المشرف للتفعيل.`,
    );
  }

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const expiry = new Date(user.expiryDate); expiry.setHours(0, 0, 0, 0);
  const diff = Math.ceil((expiry.getTime() - today.getTime()) / 86400000);
  const statusLine =
    diff < 0
      ? "❌ <b>منتهي</b>"
      : diff === 0
      ? "⚠️ <b>ينتهي اليوم</b>"
      : `✅ متبقي <b>${diff} يوم</b>`;

  ctx.replyWithHTML(
    `👤 الاسم: ${user.name}\n🔖 رمزك: <code>${user.code ?? "—"}</code>\n` +
    `👤 البروفايل: <b>${user.profileName}</b>\n` +
    `📅 الانتهاء: <code>${user.expiryDate}</code>\n` +
    `الحالة: ${statusLine}`,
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
    return ctx.reply("ℹ️ لا يوجد اشتراك مفعّل. تواصل مع المشرف للتفعيل.");
  }

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const expiry = new Date(user.expiryDate); expiry.setHours(0, 0, 0, 0);

  if (expiry < today) {
    return ctx.reply(
      `❌ اشتراكك منتهٍ منذ ${user.expiryDate}.\nيرجى التجديد للاستمرار.`,
      Markup.inlineKeyboard([
        [Markup.button.url("🟢 تجديد الآن", "https://wa.me/213555862000")],
      ]),
    );
  }
  ctx.reply("✅ اشتراكك نشط. سيصلك كود Netflix تلقائياً عند الطلب من حسابك.");
});

bot.hears("📞 الدعم", (ctx) => ctx.reply("📞 للدعم تواصل مع المشرف عبر: @mrnflix_support"));

// ─── Admin: inline select ──────────────────────────────────────────────────
bot.action(/select_(.+)/, async (ctx) => {
  const targetId = Number(ctx.match[1]);
  tempState[ctx.from.id] = { targetId, step: "email", role: "admin" };
  ctx.answerCbQuery();

  const [target] = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.id, targetId));

  ctx.replyWithHTML(
    `تعديل بيانات: <b>${target?.name ?? targetId}</b> [${target?.code ?? "—"}]\n\n📧 أرسل إيميل Netflix للمشترك:`,
  );
});

// ─── Supplier: account selection callback ──────────────────────────────────
bot.action(/acc_(.+)/, async (ctx) => {
  const accountId = Number(ctx.match[1]);
  const state = tempState[ctx.from.id];
  if (!state || state.role !== "supplier") return ctx.answerCbQuery();

  state.selectedAccountId = accountId;
  state.step = "sup_profile";
  ctx.answerCbQuery();
  ctx.reply("👤 أرسل اسم البروفايل (Profile) لهذا الزبون:");
});

// ─── Text handler ──────────────────────────────────────────────────────────
bot.on("text", async (ctx, next) => {
  const state = tempState[ctx.from.id];
  if (!state) return next();

  // ── Supplier flow ────────────────────────────────────────────────────────
  if (state.role === "supplier" && state.supplierId) {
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
      state.newSub!.profileName = ctx.message.text;
      state.step = "sup_date";
      return ctx.reply("📅 أرسل تاريخ الانتهاء (YYYY-MM-DD):");
    }

    if (state.step === "sup_date") {
      const { name, profileName } = state.newSub!;
      const expiryDate = ctx.message.text;

      const [account] = await db
        .select()
        .from(netflixAccountsTable)
        .where(eq(netflixAccountsTable.id, state.selectedAccountId!));

      // FIX: generate unique code for new subscriber added by supplier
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
      return ctx.replyWithHTML(
        `🎉 تم إضافة الزبون بنجاح!\n\n` +
          `👤 الاسم: <b>${name}</b>\n` +
          `🔖 الرمز: <code>${code}</code>\n` +
          `💿 الحساب: <code>${account?.email ?? "—"}</code>\n` +
          `👤 البروفايل: ${profileName}\n` +
          `📅 الانتهاء: ${expiryDate}`,
      );
    }
    return next();
  }

  // ── Admin flow ───────────────────────────────────────────────────────────
  if (!isAdmin(ctx.from.id)) return next();

  if (state.step === "searching") {
    const query = ctx.message.text.trim();
    // FIX: search by name OR by code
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

  const targetId = state.targetId!;
  if (state.step === "email") {
    await db
      .update(subscribersTable)
      .set({ email: ctx.message.text, updatedAt: new Date() })
      .where(eq(subscribersTable.id, targetId));
    tempState[ctx.from.id] = { ...state, step: "profile" };
    return ctx.reply("✅ تم حفظ الإيميل. الآن أرسل اسم البروفايل:");
  }
  if (state.step === "profile") {
    await db
      .update(subscribersTable)
      .set({ profileName: ctx.message.text, updatedAt: new Date() })
      .where(eq(subscribersTable.id, targetId));
    tempState[ctx.from.id] = { ...state, step: "date" };
    return ctx.reply("✅ تم حفظ البروفايل. الآن أرسل تاريخ الانتهاء (YYYY-MM-DD):");
  }
  if (state.step === "date") {
    await db
      .update(subscribersTable)
      .set({ expiryDate: ctx.message.text, updatedAt: new Date() })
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
  const users = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.email, email));

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (const user of users) {
    // FIX: skip subscribers with no expiry date (not yet activated)
    if (!user.expiryDate) {
      logger.info({ userId: user.id }, "Skipping unactivated subscriber");
      continue;
    }

    const expiry = new Date(user.expiryDate);
    expiry.setHours(0, 0, 0, 0);
    if (expiry < today) {
      logger.info({ userId: user.id }, "Skipping expired subscriber");
      continue;
    }

    const isTv = /tv/i.test(user.name);
    if (isTv && tvLink) {
      await bot.telegram.sendMessage(
        user.id,
        `📺 <b>رابط تأكيد التلفاز!</b>\n\n${tvLink}`,
        { parse_mode: "HTML" },
      );
    } else if (code) {
      await bot.telegram.sendMessage(
        user.id,
        `📩 <b>وصلك كود جديد!</b>\n🔢 الكود: <code>${code}</code>`,
        { parse_mode: "HTML" },
      );
    }
  }
}

export async function checkExpiryAndNotify() {
  const users = await db
    .select()
    .from(subscribersTable)
    .where(
      // only check subscribers with expiry dates
      ilike(subscribersTable.expiryDate, "____-__-__"),
    );

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (const user of users) {
    const expiry = new Date(user.expiryDate);
    expiry.setHours(0, 0, 0, 0);
    const diff = Math.ceil((expiry.getTime() - today.getTime()) / 86400000);

    if (diff === 3 || diff === 1) {
      try {
        await bot.telegram.sendMessage(
          user.id,
          `⚠️ تنبيه: اشتراكك ينتهي خلال ${diff === 1 ? "يوم واحد" : "3 أيام"}.`,
          Markup.inlineKeyboard([
            [Markup.button.url("🟢 تجديد الآن", "https://wa.me/213555862000")],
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

  const [subResult] = await db
    .select({ total: count() })
    .from(subscribersTable);
  const [supResult] = await db
    .select({ total: count() })
    .from(suppliersTable);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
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

  await bot.telegram.sendMessage(
    adminId,
    `📊 <b>التقرير اليومي — Mrnflix</b>\n\n` +
      `👥 إجمالي المشتركين: <b>${subResult.total}</b>\n` +
      `❌ منتهو الاشتراك: <b>${expiredCount}</b>\n` +
      `⚠️ ينتهون خلال 3 أيام: <b>${expiringCount}</b>\n` +
      `🏪 الموردون: <b>${supResult.total}</b>`,
    { parse_mode: "HTML" },
  );
}

export function setupBotWebhook(webhookUrl: string) {
  bot.telegram
    .setWebhook(webhookUrl)
    .then(() => logger.info({ webhookUrl }, "Telegram webhook set"))
    .catch((err) => logger.error({ err }, "Failed to set Telegram webhook"));
}
