export function todayInAlgiers(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Algiers", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
}

export function validDate(value: string | null | undefined): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

export function isDateExpired(
  value: string | null | undefined,
  today = todayInAlgiers(),
): boolean {
  return validDate(value) && value < today;
}

export function renewalAllowed(
  subscriberExpiry: string, accountExpiry: string | null,
  today = todayInAlgiers(),
): boolean {
  return validDate(subscriberExpiry) && validDate(accountExpiry) &&
    subscriberExpiry <= today && accountExpiry > today &&
    accountExpiry > subscriberExpiry;
}