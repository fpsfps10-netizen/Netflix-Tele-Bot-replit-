import app from "./app";
import { logger } from "./lib/logger";
import cron from "node-cron";
import { setupBotWebhook, checkExpiryAndNotify, sendAdminDigest } from "./lib/bot.js";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  const domains = process.env.REPLIT_DOMAINS?.split(",")[0];
  if (domains) {
    const webhookUrl = `https://${domains}/api/bot/webhook`;
    setupBotWebhook(webhookUrl);
  } else {
    logger.warn("REPLIT_DOMAINS not set — Telegram webhook not registered. Bot will work via polling instead.");
    import("./lib/bot.js").then(({ bot }) => {
      bot.launch().catch((err) => logger.error({ err }, "Bot launch error"));
    });
  }

  cron.schedule("0 10 * * *", async () => {
    logger.info("Running daily expiry check");
    await checkExpiryAndNotify();
  });

  cron.schedule("30 10 * * *", async () => {
    logger.info("Running admin digest");
    await sendAdminDigest();
  });
});
