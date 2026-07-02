---
name: Netflix code delivery flow
description: How verification codes reach subscribers, and why "codes not arriving" is usually not a bug
---

The bot never requests codes from Netflix. The chain is: someone presses "send code / I'm travelling" **on the Netflix device** → Netflix emails the account's Instaddr address → Instaddr forwards to `/api/bot/webhook` → `sendCodeToUser` matches subscribers/suppliers by email and sends via Telegram.

**Why:** A user report "supplier linked subscriber but codes never arrive" turned out to be: all Netflix emails arrived *before* the account/subscriber existed in the DB (nothing to match), and after linking nobody triggered a code from the device — so no email ever came. The system was working.

**How to apply:** When debugging "code didn't arrive", check in order:
1. Deployment logs for `Email webhook received` with the account email — did Netflix email arrive at all, and when?
2. Compare email arrival time vs subscriber `updated_at` / account `created_at` in the **production** DB (email match only works after linking).
3. `Code delivered to subscriber/supplier` success logs and `Failed to send code` warnings.
Note: log timestamps are UTC; Algeria local time is UTC+1.

**Instaddr quota:** Auto-forwarding is capped at 100 forwards per 24h. A catch-all "All messages" rule lets spam (e.g. TOD.tv floods) exhaust the quota, silently stopping Netflix code forwarding. Fix: set the rule to "Only mails specified in filter" with a From-contains-netflix filter. When counter shows 0/100, no email reaches the webhook until the window resets.
