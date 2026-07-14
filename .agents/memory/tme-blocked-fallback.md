---
name: t.me blocked fallback
description: Registration deep links may fail on networks blocking t.me; plain-text MRN code activation is the fallback.
---
Some customer networks (Algeria) block the t.me website in browsers while the Telegram app works fine. Registration deep links (`https://t.me/<bot>?start=MRN-XXXX`) then show "Impossible d'accéder au site Web".

**Why:** ISP-level blocking of Telegram web domains; not a bot outage. Verified once with curl HTTP 000 to t.me while the bot webhook was healthy.

**How to apply:** The bot accepts a plain-text MRN code message as an activation fallback (skips when a tempState flow is active). Registration-link messages include these fallback instructions. If a user reports the link not opening, first check t.me reachability, not the bot.
