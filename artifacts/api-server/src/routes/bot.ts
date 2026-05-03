import { Router } from "express";
import { bot, sendCodeToUser } from "../lib/bot.js";

const router = Router();

router.post("/bot/webhook", async (req, res) => {
  try {
    if (req.body?.to && req.body?.content) {
      const code = (req.body.content.match(/\b\d{4,8}\b/) || [])[0];
      if (code) {
        await sendCodeToUser(req.body.to, code);
      }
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
