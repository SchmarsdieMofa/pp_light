import { addDays } from "./dates";

export function daysBetween(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000;
}

function monthLength(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Day of the month a series aims for. `stored` is only trusted while it explains the current date (30 → 28 February);
 * after the date was moved by hand the new date counts. A month end stays a month end (31).
 */
export function seriesDay(base: string, stored: number | null = null) {
  const [year, month, day] = base.split("-").map(Number);
  const last = monthLength(year, month);
  if (stored && Math.min(stored, last) === day) return stored;
  return day === last ? 31 : day;
}

/** Preserve the due-date rhythm, skipping missed occurrences. `day` is the series' day of the month (see seriesDay). */
export function nextDueDate(base: string, rhythm: "daily" | "weekly" | "monthly" | "yearly", today: string, day = seriesDay(base)) {
  if (rhythm === "daily" || rhythm === "weekly") {
    const days = rhythm === "daily" ? 1 : 7;
    return addDays(base, days * Math.max(1, Math.floor(daysBetween(base, today) / days) + 1));
  }
  const [year, month] = base.split("-").map(Number);
  const interval = rhythm === "monthly" ? 1 : 12;
  const [y, m] = today.split("-").map(Number);
  const elapsed = (y - year) * 12 + m - month;
  let offset = interval * Math.max(1, Math.floor(elapsed / interval));
  for (;;) {
    const end = new Date(Date.UTC(year, month + offset, 0));
    end.setUTCDate(Math.min(day, end.getUTCDate()));
    const next = end.toISOString().slice(0, 10);
    if (next > today) return next;
    offset += interval;
  }
}
