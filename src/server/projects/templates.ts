import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { generateNKeysBetween } from "fractional-indexing";
import { z } from "zod";
import { addDays, isPlausibleDate } from "@/lib/dates";
import { daysBetween } from "@/lib/recurrence";
import type { DB, Executor } from "@/server/db/client";
import { byPosition } from "@/server/db/order";
import { checklistItems, labels, phases, projectAccess, projects, projectTemplates, statuses, taskDependencies, taskLabels, tasks } from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import type { Actor } from "@/server/permissions";

const owner = (actor: Actor) => and(eq(projectAccess.userId, actor.id), eq(projectAccess.role, "owner"));
const accessible = (actor: Actor) => and(owner(actor), eq(projectTemplates.ownerId, actor.id));

export function listTemplates(db: DB, actor: Actor, projectId?: string) {
  return db.select({
    id: projectTemplates.id, name: projectTemplates.name, key: projects.key,
    count: sql<number>`jsonb_array_length(${projectTemplates.snapshot}->'items')`,
  }).from(projectTemplates)
    .innerJoin(projects, eq(projects.id, projectTemplates.projectId))
    .innerJoin(projectAccess, eq(projectAccess.projectId, projects.id))
    .where(and(accessible(actor), projectId ? eq(projects.id, projectId) : undefined))
    .orderBy(projectTemplates.name, projects.key);
}

// Whitelist structural fields. No comments, assignments, appointments, files or activity history.
async function capture(tx: Executor, projectId: string) {
  const columns = await tx.select().from(statuses).where(eq(statuses.projectId, projectId)).orderBy(byPosition(statuses.position));
  if (!columns.some(c => !c.isDone)) throw new DomainError("VALIDATION", "Die Vorlage braucht mindestens eine offene Spalte.");
  const items = await tx.select({
    id: tasks.id, parentId: tasks.parentId, path: tasks.path, number: tasks.number, subtaskCounter: tasks.subtaskCounter,
    title: tasks.title, description: tasks.description, priority: tasks.priority, recurrence: tasks.recurrence,
    startDate: tasks.startDate, dueDate: tasks.dueDate, phaseId: tasks.phaseId,
  }).from(tasks).where(eq(tasks.projectId, projectId)).orderBy(byPosition(tasks.position), tasks.path);
  const ids = items.map(t => t.id);
  return {
    items, columns,
    phases: await tx.select().from(phases).where(eq(phases.projectId, projectId)),
    labels: await tx.select().from(labels).where(eq(labels.projectId, projectId)),
    tags: await tx.select().from(taskLabels).where(inArray(taskLabels.taskId, ids)),
    checks: await tx.select({ taskId: checklistItems.taskId, position: checklistItems.position, text: checklistItems.text })
      .from(checklistItems).where(inArray(checklistItems.taskId, ids)),
    edges: await tx.select().from(taskDependencies).where(inArray(taskDependencies.blockerId, ids)),
  };
}

export async function saveTemplate(db: DB, actor: Actor, projectId: string, rawName: string) {
  const name = z.string().trim().min(1, "Bitte einen Vorlagennamen eingeben.").max(100).parse(rawName);
  z.uuid().parse(projectId);
  return db.transaction(async tx => {
    const [access] = await tx.select({ id: projectAccess.projectId }).from(projectAccess)
      .where(and(eq(projectAccess.projectId, projectId), owner(actor)));
    if (!access) throw new DomainError("FORBIDDEN", "Nur Owner können Vorlagen speichern.");
    await tx.insert(projectTemplates).values({ ownerId: actor.id, projectId, name, snapshot: await capture(tx, projectId) });
  }, { isolationLevel: "repeatable read" });
}

export async function removeTemplate(db: DB, actor: Actor, id: string) {
  await db.delete(projectTemplates).where(and(eq(projectTemplates.ownerId, actor.id), eq(projectTemplates.id, z.uuid().parse(id))));
}

export async function applyTemplate(tx: Executor, actor: Actor, projectId: string, templateId: string, start: string) {
  const [template] = await tx.select({ snapshot: projectTemplates.snapshot }).from(projectTemplates)
    .innerJoin(projectAccess, eq(projectAccess.projectId, projectTemplates.projectId))
    .where(and(accessible(actor), eq(projectTemplates.id, templateId)));
  if (!template) throw new DomainError("NOT_FOUND", "Vorlage nicht mehr verfügbar.");
  const data = template.snapshot as Awaited<ReturnType<typeof capture>>;
  const dates = [...data.items.flatMap(t => [t.startDate, t.dueDate]), ...data.phases.flatMap(p => [p.startDate, p.endDate])]
    .filter((d): d is string => !!d).sort();
  const shift = dates.length ? daysBetween(dates[0], start) : 0;
  const shifted = (date: string | null) => {
    if (!date) return null;
    const value = addDays(date, shift);
    if (!isPlausibleDate(value)) throw new DomainError("VALIDATION", "Bitte wähle ein früheres Startdatum.");
    return value;
  };
  const ids = new Map([...data.items, ...data.phases, ...data.labels, ...data.columns].map(r => [r.id, randomUUID()]));
  const remap = (id: string) => ids.get(id)!;
  await tx.insert(statuses).values(data.columns.map(c => ({ ...c, projectId, id: remap(c.id) })));
  if (data.phases.length) await tx.insert(phases).values(data.phases.map(p => ({
    ...p, projectId, id: remap(p.id), startDate: shifted(p.startDate), endDate: shifted(p.endDate),
  })));
  if (data.labels.length) await tx.insert(labels).values(data.labels.map(l => ({ ...l, projectId, id: remap(l.id) })));
  if (!data.items.length) return;
  const statusId = remap(data.columns.find(c => !c.isDone)!.id);
  const positions = generateNKeysBetween(null, null, data.items.length);
  const rows = data.items.map((t, i) => ({
    ...t, id: remap(t.id), projectId, createdBy: actor.id, statusId, position: positions[i],
    phaseId: t.phaseId && remap(t.phaseId), parentId: t.parentId && remap(t.parentId),
    startDate: shifted(t.startDate), dueDate: shifted(t.dueDate),
  }));
  // Insert parents first and keep well below the PostgreSQL parameter limit.
  rows.sort((a, b) => a.path.length - b.path.length);
  for (let i = 0; i < rows.length; i += 500) await tx.insert(tasks).values(rows.slice(i, i + 500));
  const taskCounter = rows.reduce((n, t) => t.parentId ? n : Math.max(n, t.number), 0);
  await tx.update(projects).set({ taskCounter }).where(eq(projects.id, projectId));
  if (data.tags.length) await tx.insert(taskLabels).values(data.tags.map(t => ({ taskId: remap(t.taskId), labelId: remap(t.labelId) })));
  if (data.checks.length) await tx.insert(checklistItems).values(data.checks.map(c => ({ ...c, taskId: remap(c.taskId) })));
  if (data.edges.length) await tx.insert(taskDependencies).values(data.edges.map(e => ({
    ...e, blockerId: remap(e.blockerId), blockedId: remap(e.blockedId),
  })));
}
