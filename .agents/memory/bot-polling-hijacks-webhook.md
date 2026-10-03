---
name: Dev bot polling hijacks the production webhook
description: Why a single-token Telegram bot must never run bot.launch() (polling) in dev — it silently steals all production traffic.
---

# Dev bot polling hijacks the production Telegram webhook

**Rule:** With ONE shared `TELEGRAM_BOT_TOKEN` across dev and prod, the dev
environment must NOT call `bot.launch()` (long polling). Production uses a
webhook; dev polling is opt-in only via `ENABLE_DEV_BOT_POLLING=true`.

**Why:** Telegraf's `bot.launch()` (polling) calls `deleteWebhook` and then
long-polls `getUpdates`. A Telegram bot token can have only ONE update consumer.
So whenever the dev workflow runs polling, it deletes the production webhook and
consumes ALL real customer messages into the **dev** database. Meanwhile Netflix
code emails (Instaddr) still POST to the production `/api/bot/webhook`, so
`sendCodeToUser` looks customers up in the **production** DB where they don't
exist → activation shows success but the customer never gets a code. This is a
split-brain: customer registrations land in dev, code delivery happens in prod.
A restart of the dev api-server workflow is enough to trigger it.

**How to apply:**
- Never re-enable unconditional `bot.launch()` in dev for the shared token.
- After any incident, confirm the live consumer with Telegram `getWebhookInfo`
  (empty `url` means no webhook is registered; it does not prove polling is active).
- Restore prod by `setWebhook` → `https://<prod .replit.app>/api/bot/webhook`
  (or redeploy prod, which runs `setupBotWebhook` on startup). The prod DB is
  read-only from the dev shell, so the prod app is the only writer — customers
  stranded in dev during a hijack must be re-added/re-activated in prod.
- A separate dev bot token would be the only safe way to truly test the bot in dev.

**Bot replacement:** Confirm the published process uses the replacement token
before routing the replacement bot's webhook to it.
**Why:** Updating the workspace secret does not establish which credential the
already-running production process uses; premature routing can send replies
through the old bot.
**How to apply:** Update production secrets and let production startup register
the webhook on publishing, then verify the replacement bot's webhook.
