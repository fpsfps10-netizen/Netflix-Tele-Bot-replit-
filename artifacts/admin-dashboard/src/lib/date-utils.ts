import { differenceInDays, parseISO } from "date-fns";
import type { Subscriber } from "../types";

export function getExpiryStatus(expiryDate: string | null | undefined) {
  if (!expiryDate) {
    return { status: "inactive", daysRemaining: null, color: "text-muted-foreground" };
  }
  const date = parseISO(expiryDate);
  const daysRemaining = differenceInDays(date, new Date());

  if (daysRemaining < 0) {
    return { status: "expired", daysRemaining, color: "text-destructive" };
  }
  if (daysRemaining <= 3) {
    return { status: "warning", daysRemaining, color: "text-amber-500" };
  }
  return { status: "active", daysRemaining, color: "text-emerald-500" };
}

export function computeDashboardStats(subscribers: Subscriber[] | undefined) {
  if (!subscribers) return { total: 0, expiringToday: 0, expiringThisWeek: 0, expiringThisMonth: 0, recentlyAdded: [] };

  const today = new Date();

  let expiringToday = 0;
  let expiringThisWeek = 0;
  let expiringThisMonth = 0;

  subscribers.forEach(sub => {
    if (!sub.expiryDate) return;
    const date = parseISO(sub.expiryDate);
    const days = differenceInDays(date, today);

    if (days >= 0 && days <= 1) expiringToday++;
    if (days >= 0 && days <= 7) expiringThisWeek++;
    if (days >= 0 && days <= 30) expiringThisMonth++;
  });

  const recentlyAdded = [...subscribers]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 5);

  return { total: subscribers.length, expiringToday, expiringThisWeek, expiringThisMonth, recentlyAdded };
}
