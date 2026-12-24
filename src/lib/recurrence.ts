import { addDays } from "./dates";

export function daysBetween(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000;
}

/** Preserve the due-date rhythm, skipping missed occurrences. A month end stays a month end. */
export function nextDueDate(base: string, rhythm: "daily" | "weekly" | "monthly" | "yearly", today: string) {
  if (rhythm === "daily" || rhythm === "weekly") {
    const days = rhythm === "daily" ? 1 : 7;
    return addDays(base, days * Math.max(1, Math.floor(daysBetween(base, today) / days) + 1));
  }
  const [year, month, day] = base.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const interval = rhythm === "monthly" ? 1 : 12;
  const [y, m] = today.split("-").map(Number);
  const elapsed = (y - year) * 12 + m - month;
  let offset = interval * Math.max(1, Math.floor(elapsed / interval));
  for (;;) {
    const end = new Date(Date.UTC(year, month + offset, 0));
    if (day !== last) end.setUTCDate(Math.min(day, end.getUTCDate()));
    const next = end.toISOString().slice(0, 10);
    if (next > today) return next;
    offset += interval;
  }
}
