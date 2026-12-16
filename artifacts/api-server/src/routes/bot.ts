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

/**
 * Extract only genuine Netflix verification / Get Code / Household links.
 * Strictly ignores help.netflix.com, footer links, and password-reset URLs.
 */
function extractNetflixCodeLink(content: string): string | null {
  const matches = content.match(/https?:\/\/[^\s"'<>()]+/gi) || [];
  const candidates: string[] = [];

  for (const raw of matches) {
    const cleaned = raw
      .replace(/&amp;/gi, "&")
      .replace(/[.,;!?)\]]+$/, "");

    try {
      const parsed = new URL(cleaned);
      const host = parsed.hostname.toLowerCase();
      const path = parsed.pathname.toLowerCase();

      if (!/(^|\.)netflix\.com$/i.test(host)) continue;
      if (/^(help|assets|media|jobs|about|ir|devices)\./i.test(host)) continue;

      if (
        /^\/(password|loginhelp|login|signout|logout|notificationsettings|account\/notification|manageaccount|unsubscribe|privacy|terms|contactus|support|node|browse|title|youraccount|help)(\/|$)/i.test(
          path,
        )
      ) {
        continue;
      }

      candidates.push(parsed.toString());
    } catch {
      // Ignore malformed URLs
    }
  }

  const priorityMatch = candidates.find((url) =>
    /(travel|tmpaccess|verify|update-primary-location|household|gate|nftoken)/i.test(
      url,
    ),
  );

  return priorityMatch ?? null;
}

router.post("/bot/webhook", async (req, res) => {
  try {
    if (req.body?.to && req.body?.content) {
      const rawContent: string = req.body.content;

      // Decode QP so multi-line URLs are joined back together
      const content = decodeQuotedPrintable(rawContent);

      // Match a 4-8 digit number that stands alone on its own line
      const code = (content.match(/^\s*(\d{4,8})\s*$/m) || [])[1];

      // Extract only genuine Netflix verification / Get Code links
      const getCodeLink = extractNetflixCodeLink(content);

      req.log.info(
        {
          hasCode: !!code,
          hasLink: !!getCodeLink,
        },
        "Netflix verification email received",
      );

      await sendCodeToUser(req.body.to, code ?? null, getCodeLink);

      return res.status(200).send("OK");
    }
    if (req.body?.update_id) {
      await bot.handleUpdate(req.body);
    }
  } catch {
    req.log.error("Bot webhook failed to process an incoming update");
  }
  return res.status(200).send("OK");
});

export default router;
