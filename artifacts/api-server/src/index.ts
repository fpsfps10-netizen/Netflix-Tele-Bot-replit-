import app from "./app";
import { logger } from "./lib/logger";
import cron from "node-cron";
import { setupBotWebhook, checkExpiryAndNotify, sendAdminDigest, bot } from "./lib/bot.js";

// ─── Prevent ANY unhandled error from crashing the process ─────────────────
process.on("unhandledRejection", (reason) => {
  logger.error({ reason }, "Unhandled promise rejection — process kept alive");
});
process.on("uncaughtException", (err) => {
  logger.error({ err }, "Uncaught exception — process kept alive");
});

const rawPort = process.env["PORT"];
if (!rawPort) throw new Error("PORT environment variable is required.");
const port = Number(rawPort);
if (Number.isNaN(port) || port <= 0) throw new Error(`Invalid PORT value: "${rawPort}"`);

const isProduction = process.env.NODE_ENV === "production";

app.listen(port, async (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port, isProduction }, "Server listening");

  if (isProduction) {
    // ── PRODUCTION: always use the stable .replit.app webhook ─────────────
    const allDomains = (process.env.REPLIT_DOMAINS ?? "")
      .split(",")
      .map((d) => d.trim())
      .filter(Boolean);

    // Prefer the permanent .replit.app domain over ephemeral preview domains
    const prodDomain =
      allDomains.find((d) => d.endsWith(".replit.app")) ?? allDomains[0];

    if (prodDomain) {
      const webhookUrl = `https://${prodDomain}/api/bot/webhook`;
      setupBotWebhook(webhookUrl);
      logger.info({ webhookUrl }, "Production webhook configured");
    } else {
      logger.error("No domain found in REPLIT_DOMAINS — bot will not receive updates");
    }
  } else {
    // ── DEVELOPMENT: use polling so we don't overwrite the production webhook
    logger.info("Development mode — starting bot in polling mode (production webhook is untouched)");
    try {
      await bot.launch();
      logger.info("Bot polling started");
    } catch (err) {
      logger.error({ err }, "Bot polling launch failed");
    }
  }

  // ── Cron jobs ─────────────────────────────────────────────────────────
  cron.schedule("0 10 * * *", async () => {
    logger.info("Running daily expiry check");
    await checkExpiryAndNotify().catch((err) =>
      logger.error({ err }, "Expiry check failed"),
    );
  });

  cron.schedule("30 10 * * *", async () => {
    logger.info("Running admin digest");
    await sendAdminDigest().catch((err) =>
      logger.error({ err }, "Admin digest failed"),
    );
  });

  // ── Keep-alive: ping the public health endpoint every 3 minutes ──────
  // Hitting the external URL (not localhost) ensures Replit sees real
  // inbound traffic and doesn't put the deployment to sleep.
  if (isProduction) {
    const allDomains2 = (process.env.REPLIT_DOMAINS ?? "")
      .split(",")
      .map((d) => d.trim())
      .filter(Boolean);
    const keepAliveDomain =
      allDomains2.find((d) => d.endsWith(".replit.app")) ?? allDomains2[0];

    if (keepAliveDomain) {
      const keepAliveUrl = `https://${keepAliveDomain}/api/healthz`;
      logger.info({ keepAliveUrl }, "Keep-alive pinger registered");
      cron.schedule("*/3 * * * *", async () => {
        try {
          await fetch(keepAliveUrl);
        } catch {
          // silent
        }
      });
    }
  }
});
