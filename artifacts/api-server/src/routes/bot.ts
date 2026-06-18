import { Router } from "express";
import { bot, sendCodeToUser } from "../lib/bot.js";

const router = Router();

router.post("/bot/webhook", async (req, res) => {
  try {
    if (req.body?.to && req.body?.content) {
      const content: string = req.body.content;

      // Match a 4-8 digit number that stands alone on its own line
      // (avoids matching numbers embedded in UUIDs like d2159632-5904-4d18)
      const code = (content.match(/^\s*(\d{4,8})\s*$/m) || [])[1];

      // Try to extract the Netflix "Get Code" / travel-verify link.
      // Priority 1: travel/verify/tmpaccess action URLs (the real "Get Code" button)
      // Priority 2: any netflix.com URL that is NOT a notification-settings or unsubscribe link
      const getCodeLink =
        (content.match(/https?:\/\/[^\s"<>]*netflix\.com[^\s"<>]*(?:travel|tmpaccess|verify|gate|nftoken)[^\s"<>]*/i) || [])[0] ??
        (content.match(/https?:\/\/[^\s"<>]*netflix\.com\/(?!notificationsettings|account\/notification|manageaccount|unsubscribe)[^\s"<>]{15,}/i) || [])[0] ??
        null;

      req.log.info(
        {
          to: req.body.to,
          hasCode: !!code,
          code: code ?? null,
          hasLink: !!getCodeLink,
          link: getCodeLink ?? null,
          contentSnippet: content.slice(0, 300),
        },
        "Email webhook received",
      );

      await sendCodeToUser(req.body.to, code ?? null, getCodeLink);

      return res.status(200).send("OK");
    }
    if (req.body?.update_id) {
      await bot.handleUpdate(req.body);
    }
  } catch (e) {
    req.log.error({ err: e }, "Bot webhook error");
  }
  res.status(200).send("OK");
});

export default router;
