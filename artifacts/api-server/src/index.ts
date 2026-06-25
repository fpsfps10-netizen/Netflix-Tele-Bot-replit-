import app from "./app";
import { logger } from "./lib/logger";
import cron from "node-cron";
import { setupBotWebhook, checkExpiryAndNotify, sendAdminDigest, bot } from "./lib/bot.js";
import { pool } from "@workspace/db";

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

// ─── Wake up Neon DB on startup (prevents first-request cold-start failure) ─
async function wakeDatabase(retries = 5, delayMs = 2000): Promise<void> {
  for (let i = 1; i <= retries; i++) {
    try {
      await pool.query("SELECT 1");
      logger.info("Database connection established");
      return;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.warn({ attempt: i, err: msg }, "DB wake-up attempt failed — retrying...");
      if (i < retries) await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  logger.error("Could not wake database after all retries — continuing anyway");
}

app.listen(port, async (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port, isProduction }, "Server listening");

  // Wake DB immediately so the first real request doesn't fail
  await wakeDatabase();

  if (isProduction) {
    // ── PRODUCTION: always use the stable .replit.app webhook ─────────────
    const allDomains = (process.env.REPLIT_DOMAINS ?? "")
      .split(",")
      .map((d) => d.trim())
      .filter(Boolean);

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

  // ── Keep-alive: ping DB every 4 minutes to prevent Neon from suspending ──
  // Note: to prevent Replit deployment from sleeping, use an EXTERNAL service
  // like UptimeRobot (free) pointing to /api/healthz every 5 minutes.
  // Self-pinging from within the process does NOT prevent Replit from sleeping.
  const DB_PING_INTERVAL_MS = 4 * 60 * 1000; // 4 minutes
  setInterval(async () => {
    try {
      await pool.query("SELECT 1");
      logger.debug("DB keep-alive ping OK");
    } catch (dbErr: unknown) {
      const msg = dbErr instanceof Error ? dbErr.message : String(dbErr);
      logger.warn({ err: msg }, "DB keep-alive ping failed");
    }
  }, DB_PING_INTERVAL_MS);
});
