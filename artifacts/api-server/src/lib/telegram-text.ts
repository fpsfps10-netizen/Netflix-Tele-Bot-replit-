// Plain text only. Stay below Telegram's 4096-character limit, counting UTF-16
// conservatively and preserving every character (including surrogate pairs).
export function splitTelegramText(text: string): string[] {
  const chunks: string[] = [];
  const limit = 3500;
  let remaining = text;
  while (remaining.length > limit) {
    let end = remaining.lastIndexOf("\n\n", limit - 2);
    if (end > 0) end += 2;
    else {
      end = remaining.lastIndexOf("\n", limit - 1);
      if (end > 0) end++;
      else end = limit;
    }
    const last = remaining.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end--;
    chunks.push(remaining.slice(0, end));
    remaining = remaining.slice(end);
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export async function replyWithLongText(
  reply: (text: string) => Promise<unknown>, text: string,
): Promise<void> {
  for (const chunk of splitTelegramText(text)) await reply(chunk);
}
