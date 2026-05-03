import { Telegraf, Markup } from "telegraf";
import { db } from "@workspace/db";
import { subscribersTable, suppliersTable } from "@workspace/db";
import { eq, ilike } from "drizzle-orm";
import { logger } from "./logger.js";

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error("TELEGRAM_BOT_TOKEN is required");

const ADMIN_IDS = (process.env.ADMIN_USER_IDS ?? process.env.ADMIN_USER_ID ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export const bot = new Telegraf(token);

const tempState: Record<
  number,
  {
    step: string;
    targetId?: string;
    role?: "admin" | "supplier";
    supplierId?: number;
    newSub?: { name?: string; email?: string; profileName?: string };
  }
> = {};

function isAdmin(id: number) {
  return ADMIN_IDS.includes(String(id));
}

async function getSupplier(telegramId: number) {
  const [supplier] = await db
    .select()
    .from(suppliersTable)
    .where(eq(suppliersTable.telegramId, telegramId));
  return supplier ?? null;
}

// ─── /start ────────────────────────────────────────────────────────────────
bot.start(async (ctx) => {
  const userId = ctx.from.id;

  const existing = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.id, userId));
  if (existing.length === 0) {
    await db.insert(subscribersTable).values({
      id: userId,
      name: ctx.from.first_name ?? "",
      email: "",
      profileName: "",
      expiryDate: "",
    });
  }

  const supplier = await getSupplier(userId);

  if (isAdmin(userId)) {
    const keyboard = [
      ["📋 حالتي", "🏠 طلب كود نيتفليكس"],
      ["📞 الدعم"],
      ["⚙️ إدارة المشتركين", "🔍 البحث عن زبون"],
    ];
    return ctx.reply("مرحباً بك في Mrnflix (مشرف):", Markup.keyboard(keyboard).resize());
  }

  if (supplier) {
    const keyboard = [
      ["➕ إضافة زبون", "👥 زبائني"],
      ["📋 حالتي", "📞 الدعم"],
    ];
    return ctx.reply(
      `مرحباً ${supplier.name}! أنت مسجّل كمورد.`,
      Markup.keyboard(keyboard).resize(),
    );
  }

  const keyboard = [
    ["📋 حالتي", "🏠 طلب كود نيتفليكس"],
    ["📞 الدعم"],
  ];
  ctx.reply("مرحباً بك في Mrnflix:", Markup.keyboard(keyboard).resize());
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
  ctx.reply("⚙️ قائمة آخر المشتركين للتعديل:", Markup.inlineKeyboard(list));
});

bot.hears("🔍 البحث عن زبون", (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  tempState[ctx.from.id] = { step: "searching", role: "admin" };
  ctx.reply("🔎 أرسل اسم الزبون للبحث عنه:");
});

// ─── Supplier: إضافة زبون ──────────────────────────────────────────────────
bot.hears("➕ إضافة زبون", async (ctx) => {
  const supplier = await getSupplier(ctx.from.id);
  if (!supplier) return;
  tempState[ctx.from.id] = { step: "sup_name", role: "supplier", supplierId: supplier.id, newSub: {} };
  ctx.reply("📝 أرسل اسم الزبون الجديد:");
});

// ─── Supplier: زبائني ──────────────────────────────────────────────────────
bot.hears("👥 زبائني", async (ctx) => {
  const supplier = await getSupplier(ctx.from.id);
  if (!supplier) return;
  const subs = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.supplierId, supplier.id));

  if (subs.length === 0) {
    return ctx.reply("ℹ️ لا يوجد زبائن مسجّلون لحسابك بعد.");
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const lines = subs.map((s) => {
    if (!s.expiryDate) return `• ${s.name} — غير مفعّل`;
    const exp = new Date(s.expiryDate);
    exp.setHours(0, 0, 0, 0);
    const diff = Math.ceil((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    const status = diff < 0 ? "❌ منتهي" : diff === 0 ? "⚠️ ينتهي اليوم" : `✅ متبقي ${diff} يوم`;
    return `• ${s.name} (${s.profileName}) — ${status}`;
  });

  ctx.reply(`👥 زبائنك (${subs.length}):\n\n${lines.join("\n")}`);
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

  const expiry = new Date(user.expiryDate);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  expiry.setHours(0, 0, 0, 0);

  if (expiry < today) {
    return ctx.reply(
      `❌ اشتراكك منتهٍ منذ ${user.expiryDate}.\nيرجى التجديد للاستمرار في استقبال الأكواد.`,
      Markup.inlineKeyboard([
        [Markup.button.url("🟢 تجديد الآن", "https://wa.me/213555862000")],
      ]),
    );
  }

  ctx.reply("✅ اشتراكك نشط. سيصلك كود نيتفليكس تلقائياً عند الطلب.");
});

bot.hears("📞 الدعم", (ctx) => {
  ctx.reply("📞 للدعم تواصل مع المشرف.");
});

// ─── Admin: inline select ──────────────────────────────────────────────────
bot.action(/select_(.+)/, (ctx) => {
  tempState[ctx.from.id] = { targetId: ctx.match[1], step: "email", role: "admin" };
  ctx.answerCbQuery();
  ctx.reply("📧 أرسل إيميل Instaddr لهذا المشترك:");
});

// ─── Text handler ──────────────────────────────────────────────────────────
bot.on("text", async (ctx, next) => {
  const state = tempState[ctx.from.id];
  if (!state) return next();

  // ── Supplier flow ────────────────────────────────────────────────────────
  if (state.role === "supplier" && state.supplierId) {
    if (state.step === "sup_name") {
      state.newSub = { name: ctx.message.text };
      state.step = "sup_email";
      return ctx.reply("📧 أرسل إيميل Instaddr لهذا الزبون:");
    }

    if (state.step === "sup_email") {
      state.newSub!.email = ctx.message.text;
      state.step = "sup_profile";
      return ctx.reply("👤 أرسل اسم البروفايل (Profile):");
    }

    if (state.step === "sup_profile") {
      state.newSub!.profileName = ctx.message.text;
      state.step = "sup_date";
      return ctx.reply("📅 أرسل تاريخ الانتهاء (YYYY-MM-DD):");
    }

    if (state.step === "sup_date") {
      const { name, email, profileName } = state.newSub!;
      const expiryDate = ctx.message.text;

      const tempId = Date.now();
      await db.insert(subscribersTable).values({
        id: tempId,
        name: name ?? "",
        email: email ?? "",
        profileName: profileName ?? "",
        expiryDate,
        supplierId: state.supplierId,
      });

      delete tempState[ctx.from.id];
      return ctx.reply(
        `🎉 تم إضافة الزبون "${name}" بنجاح!\n👤 البروفايل: ${profileName}\n📅 الانتهاء: ${expiryDate}`,
      );
    }
    return next();
  }

  // ── Admin flow ───────────────────────────────────────────────────────────
  if (!isAdmin(ctx.from.id)) return next();

  if (state.step === "searching") {
    const query = ctx.message.text.toLowerCase();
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

  const targetId = Number(state.targetId);
  const [target] = await db
    .select()
    .from(subscribersTable)
    .where(eq(subscribersTable.id, targetId));
  if (!target) return;

  if (state.step === "email") {
    await db
      .update(subscribersTable)
      .set({ email: ctx.message.text, updatedAt: new Date() })
      .where(eq(subscribersTable.id, targetId));
    tempState[ctx.from.id] = { ...state, step: "profile" };
    ctx.reply("✅ تم حفظ الإيميل. الآن أرسل اسم البروفايل:");
  } else if (state.step === "profile") {
    await db
      .update(subscribersTable)
      .set({ profileName: ctx.message.text, updatedAt: new Date() })
      .where(eq(subscribersTable.id, targetId));
    tempState[ctx.from.id] = { ...state, step: "date" };
    ctx.reply("✅ تم حفظ البروفايل. الآن أرسل تاريخ الانتهاء (YYYY-MM-DD):");
  } else if (state.step === "date") {
    await db
      .update(subscribersTable)
      .set({ expiryDate: ctx.message.text, updatedAt: new Date() })
      .where(eq(subscribersTable.id, targetId));
    delete tempState[ctx.from.id];
    ctx.reply("🎉 تم تحديث بيانات الزبون بنجاح!");
  }
});

// ─── Shared utilities ──────────────────────────────────────────────────────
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
    if (!user.expiryDate) continue;

    const expiry = new Date(user.expiryDate);
    expiry.setHours(0, 0, 0, 0);

    if (expiry < today) {
      logger.info({ userId: user.id, email }, "Skipping expired subscriber for code forwarding");
      continue;
    }

    const isTv = /tv/i.test(user.name);

    if (isTv && tvLink) {
      await bot.telegram.sendMessage(
        user.id,
        `📺 <b>رابط تأكيد التلفاز!</b>\n\nاضغط على الرابط أدناه لتأكيد دخول التلفاز:\n${tvLink}`,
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
  const msg = `📊 تقرير الإدارة:\n\n👥 إجمالي المشتركين: ${users.length}\n🏪 الموردون: ${suppliers.length}\n✅ النظام يعمل بشكل جيد.`;
  await bot.telegram.sendMessage(adminId, msg);
}

export function setupBotWebhook(webhookUrl: string) {
  bot.telegram
    .setWebhook(webhookUrl)
    .then(() => logger.info({ webhookUrl }, "Telegram webhook set"))
    .catch((err) => logger.error({ err }, "Failed to set Telegram webhook"));
}
