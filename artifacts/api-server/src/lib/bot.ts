import { Telegraf, Markup } from "telegraf";
import { db } from "@workspace/db";
import { subscribersTable, suppliersTable, netflixAccountsTable } from "@workspace/db";
import { eq, ilike } from "drizzle-orm";
import { logger } from "./logger.js";

/** Generate a unique subscriber code like MRN-4F2K */
async function generateUniqueCode(): Promise<string> {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I/O/0/1 to avoid confusion
  for (let attempt = 0; attempt < 20; attempt++) {
    let suffix = "";
    for (let i = 0; i < 4; i++) suffix += chars[Math.floor(Math.random() * chars.length)];
    const code = `MRN-${suffix}`;
    const [existing] = await db.select({ id: subscribersTable.id })
      .from(subscribersTable)
      .where(eq(subscribersTable.code, code));
    if (!existing) return code;
  }
  // Fallback: use timestamp suffix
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
    accountPage?: number;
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
    // Assign code to existing subscribers who joined before this feature
    const code = await generateUniqueCode();
    await db.update(subscribersTable)
      .set({ code, updatedAt: new Date() })
      .where(eq(subscribersTable.id, userId));
  }

  const supplier = await getSupplier(userId);

  if (isAdmin(userId)) {
    return ctx.reply(
      "مرحباً بك في Mrnflix (مشرف):",
      Markup.keyboard([
        ["📋 حالتي", "🏠 طلب كود نيتفليكس"],
        ["📞 الدعم"],
        ["⚙️ إدارة المشتركين", "🔍 البحث عن زبون"],
      ]).resize(),
    );
  }

  if (supplier) {
    return ctx.reply(
      `مرحباً ${supplier.name}! أنت مورد في Mrnflix.`,
      Markup.keyboard([
        ["➕ إضافة زبون", "👥 زبائني"],
        ["💿 حساباتي (Netflix)", "📞 الدعم"],
      ]).resize(),
    );
  }

  ctx.reply(
    "مرحباً بك في Mrnflix:",
    Markup.keyboard([
      ["📋 حالتي", "🏠 طلب كود نيتفليكس"],
      ["📞 الدعم"],
    ]).resize(),
  );
});

// ─── Supplier: حساباتي ─────────────────────────────────────────────────────
bot.hears("💿 حساباتي (Netflix)", async (ctx) => {
  const supplier = await getSupplier(ctx.from.id);
  if (!supplier) return;

  const accounts = await db
    .select()
    .from(netflixAccountsTable)
    .where(eq(netflixAccountsTable.supplierId, supplier.id));

  if (accounts.length === 0) {
    return ctx.reply(
      "ℹ️ لا يوجد حسابات Netflix مضافة لحسابك بعد.\nيمكنك إضافتها من لوحة التحكم أو تواصل مع المشرف.",
    );
  }

  // Show each account with subscriber count
  const lines = await Promise.all(
    accounts.map(async (acc) => {
      const [{ subscriberCount }] = await db
        .select({ subscriberCount: db.$count(subscribersTable, eq(subscribersTable.netflixAccountId, acc.id)) })
        .from(netflixAccountsTable)
        .where(eq(netflixAccountsTable.id, acc.id));
      return `• ${acc.email} — ${subscriberCount ?? 0}/${acc.maxProfiles} مشترك`;
    }),
  );

  ctx.reply(`💿 حساباتك على Netflix (${accounts.length}):\n\n${lines.join("\n")}`);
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

  // Get account emails for reference
  const accounts = await db
    .select()
    .from(netflixAccountsTable)
    .where(eq(netflixAccountsTable.supplierId, supplier.id));
  const accountMap = new Map(accounts.map((a) => [a.id, a.email]));

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const lines = subs.map((s) => {
    const accountEmail = s.netflixAccountId
      ? accountMap.get(s.netflixAccountId) ?? "—"
      : "—";
    if (!s.expiryDate) return `• ${s.name} (${accountEmail}) — غير مفعّل`;
    const exp = new Date(s.expiryDate);
    exp.setHours(0, 0, 0, 0);
    const diff = Math.ceil((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    const status =
      diff < 0 ? "❌ منتهي" : diff === 0 ? "⚠️ ينتهي اليوم" : `✅ ${diff} يوم`;
    return `• ${s.name} | ${s.profileName} | ${accountEmail}\n  → ${status}`;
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
    Markup.button.callback(u.name || String(u.id), `select_${u.id}`),
  ]);
  ctx.reply("⚙️ قائمة آخر المشتركين:", Markup.inlineKeyboard(list));
});

bot.hears("🔍 البحث عن زبون", (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  tempState[ctx.from.id] = { step: "searching", role: "admin" };
  ctx.reply("🔎 أرسل اسم الزبون للبحث عنه:");
});

// ─── المشترك: حالتي ────────────────────────────────────────────────────────
bot.hears("📋 حالتي", async (ctx) => {
  delete tempState[ctx.from.id];
  const [user] = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.id, ctx.from.id));
  if (!user || !user.expiryDate)
    return ctx.reply("ℹ️ لا يوجد اشتراك مسجل.");
  ctx.replyWithHTML(
    `👤 البروفايل: ${user.profileName}\n📅 الانتهاء: <code>${user.expiryDate}</code>`,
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
    return ctx.reply("ℹ️ لا يوجد اشتراك مسجل. تواصل مع المشرف للتفعيل.");
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const expiry = new Date(user.expiryDate);
  expiry.setHours(0, 0, 0, 0);

  if (expiry < today) {
    return ctx.reply(
      `❌ اشتراكك منتهٍ منذ ${user.expiryDate}.\nيرجى التجديد للاستمرار.`,
      Markup.inlineKeyboard([
        [Markup.button.url("🟢 تجديد الآن", "https://wa.me/213555862000")],
      ]),
    );
  }
  ctx.reply("✅ اشتراكك نشط. سيصلك كود نيتفليكس تلقائياً عند الطلب.");
});

bot.hears("📞 الدعم", (ctx) => ctx.reply("📞 للدعم تواصل مع المشرف."));

// ─── Admin: inline select ──────────────────────────────────────────────────
bot.action(/select_(.+)/, (ctx) => {
  tempState[ctx.from.id] = { targetId: Number(ctx.match[1]), step: "email", role: "admin" };
  ctx.answerCbQuery();
  ctx.reply("📧 أرسل إيميل Netflix لهذا المشترك:");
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
          accounts.map((a) => [Markup.button.callback(`${a.email}`, `acc_${a.id}`)]),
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

      // Derive email from the selected Netflix account
      const [account] = await db
        .select()
        .from(netflixAccountsTable)
        .where(eq(netflixAccountsTable.id, state.selectedAccountId!));

      const tempId = Date.now();
      await db.insert(subscribersTable).values({
        id: tempId,
        name: name ?? "",
        email: account?.email ?? "",
        profileName: profileName ?? "",
        expiryDate,
        supplierId: state.supplierId,
        netflixAccountId: state.selectedAccountId,
      });

      delete tempState[ctx.from.id];
      return ctx.reply(
        `🎉 تم إضافة الزبون "${name}" بنجاح!\n` +
          `💿 الحساب: ${account?.email ?? "—"}\n` +
          `👤 البروفايل: ${profileName}\n` +
          `📅 الانتهاء: ${expiryDate}`,
      );
    }
    return next();
  }

  // ── Admin flow ───────────────────────────────────────────────────────────
  if (!isAdmin(ctx.from.id)) return next();

  if (state.step === "searching") {
    const query = ctx.message.text;
    const results = await db
      .select()
      .from(subscribersTable)
      .where(ilike(subscribersTable.name, `%${query}%`));
    delete tempState[ctx.from.id];
    if (results.length === 0) return ctx.reply("❌ لم يتم العثور على زبون.");
    return ctx.reply(
      "نتائج البحث:",
      Markup.inlineKeyboard(
        results.map((u) => [Markup.button.callback(u.name, `select_${u.id}`)]),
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
    if (user.expiryDate) {
      const expiry = new Date(user.expiryDate);
      expiry.setHours(0, 0, 0, 0);
      if (expiry < today) {
        logger.info({ userId: user.id }, "Skipping expired subscriber");
        continue;
      }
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
  const users = await db.select().from(subscribersTable);
  const today = new Date();
  for (const user of users) {
    if (!user.expiryDate) continue;
    const expiry = new Date(user.expiryDate);
    const diff = Math.ceil(
      (expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
    );
    if (diff === 3 || diff === 1) {
      await bot.telegram.sendMessage(
        user.id,
        `⚠️ تنبيه: اشتراكك ينتهي خلال ${diff} يوم.`,
        Markup.inlineKeyboard([
          [Markup.button.url("🟢 تجديد الآن", "https://wa.me/213555862000")],
        ]),
      );
    }
  }
}

export async function sendAdminDigest() {
  const adminId = ADMIN_IDS[0];
  if (!adminId) return;
  const users = await db.select().from(subscribersTable);
  const suppliers = await db.select().from(suppliersTable);
  await bot.telegram.sendMessage(
    adminId,
    `📊 تقرير:\n👥 المشتركون: ${users.length}\n🏪 الموردون: ${suppliers.length}`,
  );
}

export function setupBotWebhook(webhookUrl: string) {
  bot.telegram
    .setWebhook(webhookUrl)
    .then(() => logger.info({ webhookUrl }, "Telegram webhook set"))
    .catch((err) => logger.error({ err }, "Failed to set Telegram webhook"));
}
