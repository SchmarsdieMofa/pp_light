import { addDays } from "./dates";
import { calendarDayBounds } from "./day-calendar";

/** Count each occupied minute once, even across midnight or overlapping blocks. */
export function workloadWeek(today: string, tasks: { dueDate: string | null }[], events: { startsAt: string; endsAt: string }[]) {
  const ranges = events.map(e => ({ start: Date.parse(e.startsAt), end: Date.parse(e.endsAt) })).sort((a, b) => a.start - b.start);
  const due = Map.groupBy(tasks, t => t.dueDate);
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i);
    const day = calendarDayBounds(date);
    let cursor = day.start;
    let occupied = 0;
    for (const range of ranges) {
      const start = Math.max(cursor, range.start);
      const end = Math.min(range.end, day.end);
      if (end <= start) continue;
      occupied += end - start;
      cursor = end;
    }
    return { date, due: due.get(date)?.length ?? 0, minutes: Math.round(occupied / 60_000) };
  });
}
