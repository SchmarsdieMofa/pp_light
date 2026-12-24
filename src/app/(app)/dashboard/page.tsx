import { ArrowUpRight, CalendarDays, Clock3, FolderKanban, ListChecks } from "lucide-react";
import Link from "next/link";
import { WithTaskPanel } from "@/components/tasks/task-panel";
import { longDate, WEEKDAYS_SHORT, weekdayIndex } from "@/lib/calendar";
import { addDays, formatDate, todayInZone } from "@/lib/dates";
import { dueLabel, groupMyWork } from "@/lib/my-work";
import { workloadWeek } from "@/lib/workload";
import { listAppointments } from "@/server/appointments/service";
import { requireActor } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { listMyWork } from "@/server/my-work/service";

function duration(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h` + (minutes % 60 ? ` ${minutes % 60} min` : "");
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ task?: string }> }) {
  const actor = await requireActor();
  const today = todayInZone();
  const [tasks, events] = await Promise.all([
    listMyWork(db(), actor),
    listAppointments(db(), actor, { from: today, to: addDays(today, 6), mine: true }),
  ]);
  const days = workloadWeek(today, tasks, events);
  const peak = Math.max(1, ...days.map(day => day.minutes));
  const groups = groupMyWork(tasks, today);
  const projects = [...Map.groupBy(tasks, t => t.projectId).values()].sort((a, b) => b.length - a.length);
  const deadlines = [...groups.overdue, ...groups.today, ...groups.week, ...groups.later].slice(0, 8);
  const metrics = [
    { text: "Offen", count: tasks.length, href: "/" },
    { text: "Überfällig", count: groups.overdue.length, href: "/?workDue=overdue" },
    { text: "Heute fällig", count: groups.today.length, href: "/?workDue=today" },
    { text: "Ohne Termin", count: groups.none.length, href: "/?workDue=none" },
  ];
  return <WithTaskPanel taskId={(await searchParams).task}>
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <header>
        <p className="text-sm text-muted-foreground">{longDate(today)}</p>
        <h1 className="text-2xl font-semibold">Mein Dashboard</h1>
      </header>
      <section aria-label="Meine Aufgaben" className="grid grid-cols-2 overflow-hidden rounded-xl border bg-card sm:grid-cols-4">
        {metrics.map(m => <Link key={m.text} href={m.href}
          className="group border-b p-4 transition-colors odd:border-r hover:bg-muted sm:border-r sm:border-b-0 sm:last:border-r-0">
          <span className="flex items-center justify-between text-sm text-muted-foreground">{m.text}<ArrowUpRight className="size-4" /></span>
          <strong className={`mt-1 block text-3xl font-semibold tabular-nums ${m.text === "Überfällig" && m.count ? "text-destructive" : ""}`}>{m.count}</strong>
        </Link>)}
      </section>
      <section className="rounded-xl border bg-card p-3 sm:p-5" aria-label="Wochenplanung">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold"><CalendarDays className="size-4" /> Die nächsten 7 Tage</h2>
          <span className="flex items-center gap-1.5 text-sm text-muted-foreground"><Clock3 className="size-4" /> {duration(days.reduce((n, d) => n + d.minutes, 0))} verplant</span>
        </div>
        <div className="mt-4 grid grid-cols-7 gap-1 text-center text-xs tabular-nums">
          {days.map(day => <Link key={day.date} href={`/calendar?view=day&date=${day.date}&mine=1`}
            aria-label={`${longDate(day.date)}, ${day.minutes} Minuten verplant, ${day.due} fällig`}
            className="flex flex-col items-center gap-2 rounded-lg py-2 transition-colors hover:bg-muted">
            <span className="text-muted-foreground">{day.minutes ? <><span className="hidden sm:inline">{duration(day.minutes)}</span>
              <span className="sm:hidden">{Math.floor(day.minutes / 60)}:{String(day.minutes % 60).padStart(2, "0")}</span></> : "–"}</span>
            <div className="flex h-24 w-1/2 max-w-12 items-end overflow-hidden rounded-md bg-muted">
              <div className="w-full rounded-md bg-teal-600 dark:bg-teal-400" style={{ height: `${100 * day.minutes / peak}%` }} />
            </div>
            <span className="font-medium">{day.date === today ? "Heute" : WEEKDAYS_SHORT[weekdayIndex(day.date)]}
              <span className="hidden sm:inline"> {formatDate(day.date).slice(0, 5)}</span></span>
            <span className="text-muted-foreground">{day.due} fällig</span>
          </Link>)}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Eigene Termine und Zeitblöcke. Überschneidungen zählen nur einmal. Wähle einen Tag für die Detailplanung.</p>
      </section>
      <div className="grid items-start gap-5 md:grid-cols-2">
        <section className="min-w-0 rounded-xl border bg-card">
          <h2 className="flex items-center gap-2 p-4 font-semibold"><ListChecks className="size-4" /> Nächste Fristen</h2>
          {!deadlines.length && <p className="px-4 pb-4 text-sm text-muted-foreground">Keine offenen Aufgaben mit Fälligkeit.</p>}
          {deadlines.map(t => <Link key={t.id} href={`/dashboard?task=${t.id}`} scroll={false} className="flex items-center justify-between gap-2 border-t px-4 py-3 text-sm hover:bg-muted/50">
            <span className="truncate"><span className="mr-2 text-xs text-muted-foreground">{t.key}-{t.path}</span>{t.title}</span>
            <span className={`shrink-0 text-xs ${t.dueDate! < today ? "text-destructive" : "text-muted-foreground"}`}>{dueLabel(t.dueDate!, today)}</span>
          </Link>)}
        </section>
        <section className="min-w-0 rounded-xl border bg-card">
          <h2 className="flex items-center gap-2 p-4 font-semibold"><FolderKanban className="size-4" /> Offene Aufgaben je Projekt</h2>
          {!projects.length && <p className="px-4 pb-4 text-sm text-muted-foreground">Du hast keine offenen Aufgaben.</p>}
          {projects.map(group => <Link key={group[0].projectId} href={`/?workProject=${group[0].projectId}`} className="block space-y-2 border-t px-4 py-3 text-sm hover:bg-muted/50">
            <span className="flex items-center justify-between gap-3"><span className="truncate">{group[0].projectName}</span><strong>{group.length}</strong></span>
            <span className="block h-1.5 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${group.length * 100 / tasks.length}%` }} /></span>
          </Link>)}
        </section>
      </div>
    </div>
  </WithTaskPanel>;
}
