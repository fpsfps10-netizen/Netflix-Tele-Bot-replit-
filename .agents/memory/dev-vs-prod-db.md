---
name: Dev vs prod databases
description: The development environment and the published app use separate databases — debug prod issues against prod.
---

# Dev vs prod databases

The development DATABASE_URL and the published/deployed app point at **separate
databases**. They hold different data (dev had 1 account/1 supplier while prod
had 5 accounts/3 suppliers).

**Why:** Time was lost debugging a user-reported issue against the dev database
(which showed "only 1 account") when the user was actually using the published
app backed by the production database (which already had both accounts).

**How to apply:** For any user-reported issue on the live/published app, inspect
the production data and behavior, not dev:
- Production DB (read-only): `executeSql({ ..., environment: "production" })`.
- Live production API: `curl https://netflix-tele-bot--fpsfps10.replit.app/api/...`
  (healthz at `/api/healthz`).
Only fall back to dev once you've confirmed what production actually shows.
