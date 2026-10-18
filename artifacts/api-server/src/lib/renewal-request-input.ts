export const RENEWAL_EMAIL_PROMPT = "طلب التجديد — أرسل إيميل Netflix";
export const RENEWAL_PROFILE_PROMPT = "طلب التجديد — أرسل اسم بروفايل Netflix";
export type RenewalInput = { email: string; profile: string };

export function renewalEmail(input: string): string | null {
  const value = input.trim().toLowerCase();
  return value.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(value) &&
    !value.includes("..") ? value : null;
}

export function renewalProfile(input: string): string | null {
  const value = input.trim();
  return value.length > 0 && value.length <= 100 && !/[\r\n\u0000-\u001f\u007f]/.test(value) ? value : null;
}

// Telegram's own bot-authored message carries the completed input across
// process restarts and replicas. Callers must verify message origin first.
export function readRenewalInput(text: string): RenewalInput | null {
  const match = text.match(/(?:^|\n)الإيميل المدخل: ([^\n]+)\nاسم البروفايل المدخل: ([^\n]+)(?:\n|$)/);
  if (!match) return null;
  const email = match[1] === "غير مذكور" ? "" : renewalEmail(match[1]);
  const profile = match[2] === "غير مذكور" ? "" : renewalProfile(match[2]);
  return email !== null && profile !== null ? { email, profile } : null;
}
