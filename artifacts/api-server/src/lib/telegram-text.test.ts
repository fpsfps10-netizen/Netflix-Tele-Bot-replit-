import assert from "node:assert/strict";
import { splitTelegramText, replyWithLongText } from "./telegram-text.js";

async function run() {
  const cases = [
    "", "قائمة قصيرة", "a".repeat(3500), "a".repeat(3501),
    "a".repeat(3499) + "💿" + "b".repeat(3500),
    "💿".repeat(5000),
    Array.from({ length: 180 }, (_, i) =>
      `• account-${i}@example.invalid\nالمشتركون: 5/5\nالانتهاء: 2026-11-20`).join("\n\n"),
    ("اسم البروفايل — المشترك\n").repeat(500),
  ];
  for (const text of cases) {
    const chunks = splitTelegramText(text);
    assert.equal(chunks.join(""), text, "No records or characters may be dropped");
    for (const chunk of chunks) {
      assert.ok(chunk.length > 0 && chunk.length <= 3500);
      assert.ok(!/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(chunk), "Preserve emoji");
    }
    const delivered: string[] = [];
    await replyWithLongText(async part => {
      assert.ok(part.length <= 4096, "Telegram length limit");
      delivered.push(part);
    }, text);
    assert.deepEqual(delivered, chunks);
  }
  let calls = 0;
  await assert.rejects(replyWithLongText(async () => {
    calls++;
    throw new Error("Telegram delivery failed");
  }, "x".repeat(9000)));
  assert.equal(calls, 1, "Stop on failure, do not silently claim delivery");
  console.log("Telegram long-list tests passed: limits, exact content, Arabic, emoji, sequential delivery and errors.");
}
void run();
