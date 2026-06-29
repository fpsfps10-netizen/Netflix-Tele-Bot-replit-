import { Router } from "express";
import { bot, sendCodeToUser } from "../lib/bot.js";

const router = Router();

/**
 * Decode Quoted-Printable encoding (used by Netflix emails).
 * - Joins soft line breaks: `=\r\n` and `=\n` → ""
 * - Decodes `=XX` hex sequences → actual character
 * - Decodes `=3D` (encoded `=`) so href=3D"..." becomes href="..."
 */
function decodeQuotedPrintable(input: string): string {
  return input
    .replace(/=\r\n/g, "")
    .replace(/=\n/g, "")
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
}

router.post("/bot/webhook", async (req, res) => {
  try {
    if (req.body?.to && req.body?.content) {
      const rawContent: string = req.body.content;

      // Decode QP so multi-line URLs are joined back together
      const content = decodeQuotedPrintable(rawContent);

      // Match a 4-8 digit number that stands alone on its own line
      // (avoids matching numbers embedded in UUIDs like d2159632-5904-4d18)
      const code = (content.match(/^\s*(\d{4,8})\s*$/m) || [])[1];

      // Extract the Netflix "Get Code" / travel-verify link.
      // Priority 1: travel/verify/tmpaccess/nftoken action URLs (the real "Get Code" button).
      //   The path right after netflix.com/ must NOT be a password-reset or login-help
      //   page — those carry an nftoken too and would otherwise be sent by mistake.
      // Priority 2: any netflix.com URL that is NOT an account-management / settings link.
      const getCodeLink =
        (content.match(
          /https?:\/\/[^\s"<>]*netflix\.com\/(?!password|loginhelp)[^\s"<>]*(?:travel|tmpaccess|verify|gate|nftoken)[^\s"<>]*/i,
        ) || [])[0] ??
        (content.match(
          /https?:\/\/[^\s"<>]*netflix\.com\/(?!notificationsettings|account\/notification|manageaccount|unsubscribe|password|loginhelp)[^\s"<>]{15,}/i,
        ) || [])[0] ??
        null;

      req.log.info(
        {
          to: req.body.to,
          hasCode: !!code,
          code: code ?? null,
          hasLink: !!getCodeLink,
          link: getCodeLink ?? null,
          contentSnippet: content.slice(0, 500),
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
  return res.status(200).send("OK");
});

export default router;
