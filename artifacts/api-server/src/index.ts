import app from "./app";
import { logger } from "./lib/logger";
import cron from "node-cron";
import { setupBotWebhook, checkExpiryAndNotify, sendAdminDigest } from "./lib/bot.js";

// ─── Prevent unhandled rejections from crashing the process ────────────────
process.on("unhandledRejection", (reason) => {
  logger.error({ reason }, "Unhandled promise rejection — process kept alive");
});
process.on("uncaughtException", (err) => {
  logger.error({ err }, "Uncaught exception — process kept alive");
});

const rawPort = process.env["PORT"];
if (!rawPort) throw new Error("PORT environment variable is required but was not provided.");
const port = Number(rawPort);
if (Number.isNaN(port) || port <= 0) throw new Error(`Invalid PORT value: "${rawPort}"`);

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  // Prefer the production .replit.app domain for the webhook
  const allDomains = (process.env.REPLIT_DOMAINS ?? "").split(",").map((d) => d.trim()).filter(Boolean);
  const prodDomain = allDomains.find((d) => d.endsWith(".replit.app")) ?? allDomains[0];

  if (prodDomain) {
    const webhookUrl = `https://${prodDomain}/api/bot/webhook`;
    setupBotWebhook(webhookUrl);
  } else {
    logger.warn("REPLIT_DOMAINS not set — starting bot in polling mode");
    import("./lib/bot.js").then(({ bot }) => {
      bot.launch().catch((err) => logger.error({ err }, "Bot launch error"));
    });
  }

  // ── Cron jobs ─────────────────────────────────────────────────────────
  cron.schedule("0 10 * * *", async () => {
    logger.info("Running daily expiry check");
    await checkExpiryAndNotify().catch((err) => logger.error({ err }, "Expiry check failed"));
  });

  cron.schedule("30 10 * * *", async () => {
    logger.info("Running admin digest");
    await sendAdminDigest().catch((err) => logger.error({ err }, "Admin digest failed"));
  });

  // Keep-alive ping every 4 minutes to prevent cold starts
  cron.schedule("*/4 * * * *", async () => {
    try {
      const res = await fetch(`http://localhost:${port}/api/healthz`);
      if (!res.ok) logger.warn({ status: res.status }, "Keep-alive ping failed");
    } catch (err) {
      logger.warn({ err }, "Keep-alive ping error");
    }
  });
});
