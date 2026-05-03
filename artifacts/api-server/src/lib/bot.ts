import { Telegraf, Markup } from "telegraf";
import { db } from "@workspace/db";
import { subscribersTable } from "@workspace/db";
import { eq, ilike } from "drizzle-orm";
import { logger } from "./logger.js";

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error("TELEGRAM_BOT_TOKEN is required");

const ADMIN_IDS = (process.env.ADMIN_USER_IDS ?? process.env.ADMIN_USER_ID ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export const bot = new Telegraf(token);

const tempState: Record<number, { step: string; targetId?: string }> = {};

function isAdmin(id: number) {
  return ADMIN_IDS.includes(String(id));
}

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
  const keyboard = [
    ["📋 حالتي", "🏠 طلب كود نيتفليكس"],
    ["📞 الدعم"],
  ];
  if (isAdmin(userId)) {
    keyboard.push(["⚙️ إدارة المشتركين", "🔍 البحث عن زبون"]);
  }
  ctx.reply("مرحباً بك في Mrnflix:", Markup.keyboard(keyboard).resize());
});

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
  tempState[ctx.from.id] = { step: "searching" };
  ctx.reply("🔎 أرسل اسم الزبون للبحث عنه:");
});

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

bot.action(/select_(.+)/, (ctx) => {
  tempState[ctx.from.id] = { targetId: ctx.match[1], step: "email" };
  ctx.answerCbQuery();
  ctx.reply("📧 أرسل إيميل Instaddr لهذا المشترك:");
});

bot.on("text", async (ctx, next) => {
  const state = tempState[ctx.from.id];
  if (!state || !isAdmin(ctx.from.id)) return next();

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
    } else if (!isTv && code) {
      await bot.telegram.sendMessage(
        user.id,
        `📩 <b>وصلك كود جديد!</b>\n🔢 الكود: <code>${code}</code>`,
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
  const msg = `📊 تقرير الإدارة:\n\n👥 إجمالي المشتركين: ${users.length}\n✅ النظام يعمل بشكل جيد.`;
  await bot.telegram.sendMessage(adminId, msg);
}

export function setupBotWebhook(webhookUrl: string) {
  bot.telegram
    .setWebhook(webhookUrl)
    .then(() => logger.info({ webhookUrl }, "Telegram webhook set"))
    .catch((err) => logger.error({ err }, "Failed to set Telegram webhook"));
}
