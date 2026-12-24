import { createHash, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import ical, { ICalEventClass, ICalEventTransparency } from "ical-generator";
import { z } from "zod";
import { addDays } from "@/lib/dates";
import { listAppointments } from "@/server/appointments/service";
import { resolveActor } from "@/server/auth/actor";
import type { DB } from "@/server/db/client";
import { calendarFeeds, users } from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import { listMyWork } from "@/server/my-work/service";
import type { Actor } from "@/server/permissions";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");

export async function feedSettings(db: DB, actor: Actor) {
  const [settings] = await db.select({ includePrivate: calendarFeeds.includePrivate })
    .from(calendarFeeds).innerJoin(users, and(eq(calendarFeeds.userId, users.id), eq(calendarFeeds.sessionVersion, users.sessionVersion)))
    .where(eq(users.id, actor.id));
  return settings ?? null;
}

export async function createFeed(db: DB, actor: Actor, includePrivate: boolean) {
  z.boolean().parse(includePrivate);
  const [user] = await db.select({ sessionVersion: users.sessionVersion }).from(users)
    .where(and(eq(users.id, actor.id), eq(users.active, true)));
  if (!user) throw new DomainError("FORBIDDEN", "Konto nicht verfügbar.");
  const token = randomBytes(32).toString("hex");
  const values = { tokenHash: digest(token), sessionVersion: user.sessionVersion, includePrivate, createdAt: new Date() };
  await db.insert(calendarFeeds).values({ userId: actor.id, ...values })
    .onConflictDoUpdate({ target: calendarFeeds.userId, set: values });
  return token;
}

export async function revokeFeed(db: DB, actor: Actor) {
  await db.delete(calendarFeeds).where(eq(calendarFeeds.userId, actor.id));
}

export async function readFeed(db: DB, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const [feed] = await db.select().from(calendarFeeds).where(eq(calendarFeeds.tokenHash, digest(token)));
  if (!feed) return null;
  const actor = await resolveActor(db, feed.userId, feed.sessionVersion);
  if (!actor) return null;
  const [events, work] = await Promise.all([listAppointments(db, actor), listMyWork(db, actor)]);
  const calendar = ical({ name: "pp_light · Meine Planung" });
  for (const event of events) {
    if ((event.isPersonal || event.inPersonalSpace) && !feed.includePrivate) continue;
    calendar.createEvent({
      id: `appointment-${event.id}@pp-light`, start: new Date(event.startsAt), end: new Date(event.endsAt),
      summary: `${event.key} · ${event.title}`, location: event.location, class: ICalEventClass.PRIVATE,
    });
  }
  for (const task of work) {
    if (!task.dueDate || (task.personal && !feed.includePrivate)) continue;
    calendar.createEvent({
      id: `task-${task.id}@pp-light`, allDay: true,
      start: new Date(task.dueDate), end: new Date(addDays(task.dueDate, 1)),
      summary: `Fällig · ${task.key}-${task.path} ${task.title}`, class: ICalEventClass.PRIVATE,
      transparency: ICalEventTransparency.TRANSPARENT,
    });
  }
  return calendar.toString();
}
