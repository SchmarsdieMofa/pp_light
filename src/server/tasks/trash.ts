import { rm } from "node:fs/promises";
import { and, asc, desc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { generateKeyBetween } from "fractional-indexing";
import { z } from "zod";
import { wouldCreateCycle } from "@/lib/dependency-graph";
import { storagePath } from "@/server/attachments/service";
import type { DB, Executor } from "@/server/db/client";
import { byPosition } from "@/server/db/order";
import {
  activityLog, appointments, attachments, checklistItems, commentMentions, comments, labels, phases,
  projectAccess, projects, statuses, taskAssignees, taskDependencies, taskLabels, tasks, taskTrash, users,
} from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import { assertCan, projectCtx, type Actor } from "@/server/permissions";
import { requireProjectAccess } from "@/server/projects/service";
import type { Task } from "./access";

// Keep the subtree outside the live tables. Queries, reminders and file downloads
// then see exactly the same state as after a hard delete.
async function capture(tx: Executor, ids: string[]) {
  const notes = await tx.select().from(comments).where(inArray(comments.taskId, ids));
  return {
    tasks: await tx.select().from(tasks).where(inArray(tasks.id, ids)).orderBy(byPosition(tasks.position)),
    assignees: await tx.select().from(taskAssignees).where(inArray(taskAssignees.taskId, ids)),
    labels: await tx.select().from(taskLabels).where(inArray(taskLabels.taskId, ids)),
    items: await tx.select().from(checklistItems).where(inArray(checklistItems.taskId, ids)),
    notes,
    mentions: await tx.select().from(commentMentions).where(inArray(commentMentions.commentId, notes.map(n => n.id))),
    files: await tx.select().from(attachments).where(inArray(attachments.taskId, ids)),
    events: await tx.select().from(appointments).where(inArray(appointments.taskId, ids)),
    history: await tx.select().from(activityLog).where(inArray(activityLog.taskId, ids)),
    edges: await tx.select().from(taskDependencies).where(or(inArray(taskDependencies.blockerId, ids), inArray(taskDependencies.blockedId, ids))),
  };
}

type Snapshot = Awaited<ReturnType<typeof capture>>;

export async function archiveTasks(tx: Executor, actor: Actor, root: Task, ids: string[]) {
  await tx.insert(taskTrash).values({
    projectId: root.projectId, path: root.path, title: root.title, deletedBy: actor.id, snapshot: await capture(tx, ids),
  });
}

export function listTrash(db: DB, actor: Actor) {
  return db.select({
    id: taskTrash.id, title: taskTrash.title, path: taskTrash.path, projectId: projects.id,
    project: projects.name, key: projects.key, by: users.name, expiresAt: taskTrash.expiresAt,
    count: sql<number>`jsonb_array_length(${taskTrash.snapshot}->'tasks')`,
  }).from(taskTrash)
    .innerJoin(users, eq(users.id, taskTrash.deletedBy))
    .innerJoin(projects, eq(projects.id, taskTrash.projectId))
    .innerJoin(projectAccess, and(eq(projectAccess.projectId, projects.id), eq(projectAccess.userId, actor.id)))
    .where(and(isNull(projects.archivedAt), inArray(projectAccess.role, ["owner", "member"]), gt(taskTrash.expiresAt, sql`now()`)))
    .orderBy(desc(taskTrash.createdAt));
}

export async function restoreTasks(db: DB, actor: Actor, projectId: string, id: string) {
  z.uuid().parse(id);
  z.uuid().parse(projectId);
  return db.transaction(async tx => {
    await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).for("update");
    const access = await requireProjectAccess(tx, actor, projectId);
    assertCan(actor, "task.create", projectCtx(access.role));
    const [entry] = await tx.delete(taskTrash).where(and(eq(taskTrash.id, id),
      eq(taskTrash.projectId, projectId), gt(taskTrash.expiresAt, sql`now()`))).returning();
    if (!entry) throw new DomainError("NOT_FOUND", "Eintrag nicht mehr verfügbar.");
    const saved = entry.snapshot as Snapshot;
    const root = saved.tasks.find(t => t.path === entry.path)!;
    const live = await tx.select({ id: tasks.id, statusId: tasks.statusId, position: tasks.position })
      .from(tasks).where(eq(tasks.projectId, projectId)).orderBy(asc(byPosition(tasks.position)));
    const taskIds = new Set(live.map(t => t.id));
    if (root.parentId && !taskIds.has(root.parentId)) {
      throw new DomainError("CONFLICT", "Stelle zuerst die übergeordnete Aufgabe wieder her.");
    }
    const columns = await tx.select().from(statuses).where(eq(statuses.projectId, projectId)).orderBy(byPosition(statuses.position));
    const phaseIds = new Set((await tx.select().from(phases).where(eq(phases.projectId, projectId))).map(p => p.id));
    const labelIds = new Set((await tx.select().from(labels).where(eq(labels.projectId, projectId))).map(l => l.id));
    const members = new Set((await tx.select().from(projectAccess).where(eq(projectAccess.projectId, projectId))).map(m => m.userId));
    const last = new Map(live.map(t => [t.statusId, t.position]));
    const now = new Date();
    const rows = saved.tasks.map(t => {
      const column = columns.find(c => c.id === t.statusId) ?? columns.find(c => c.isDone === !!t.completedAt) ?? columns[0];
      if (!column) throw new DomainError("CONFLICT", "Bitte zuerst eine Statusspalte anlegen.");
      const position = generateKeyBetween(last.get(column.id) ?? null, null);
      last.set(column.id, position);
      taskIds.add(t.id);
      return { ...t, position, statusId: column.id, phaseId: t.phaseId && phaseIds.has(t.phaseId) ? t.phaseId : null,
        createdAt: new Date(t.createdAt), updatedAt: now, completedAt: column.isDone ? new Date(t.completedAt ?? now) : null };
    });
    await tx.insert(tasks).values(rows);
    const assigned = saved.assignees.filter(a => members.has(a.userId));
    const tagged = saved.labels.filter(l => labelIds.has(l.labelId));
    if (assigned.length) await tx.insert(taskAssignees).values(assigned);
    if (tagged.length) await tx.insert(taskLabels).values(tagged);
    if (saved.items.length) await tx.insert(checklistItems).values(saved.items.map(i => ({ ...i, createdAt: new Date(i.createdAt) })));
    if (saved.notes.length) await tx.insert(comments).values(saved.notes.map(n => ({
      ...n, editedAt: n.editedAt && new Date(n.editedAt), createdAt: new Date(n.createdAt),
    })));
    if (saved.mentions.length) await tx.insert(commentMentions).values(saved.mentions);
    if (saved.files.length) await tx.insert(attachments).values(saved.files.map(f => ({ ...f, createdAt: new Date(f.createdAt) })));
    if (saved.events.length) await tx.insert(appointments).values(saved.events.map(e => ({
      ...e, startsAt: new Date(e.startsAt), endsAt: new Date(e.endsAt), createdAt: new Date(e.createdAt),
    })));
    if (saved.history.length) await tx.insert(activityLog).values(saved.history.map(h => ({ ...h, createdAt: new Date(h.createdAt) })));
    const edges = await tx.select().from(taskDependencies).where(inArray(taskDependencies.blockerId, [...taskIds]));
    const links = saved.edges.filter(e => {
      if (!taskIds.has(e.blockerId) || !taskIds.has(e.blockedId) || wouldCreateCycle(edges, e.blockerId, e.blockedId)) return false;
      edges.push(e);
      return true;
    });
    if (links.length) await tx.insert(taskDependencies).values(links);
    await tx.insert(activityLog).values({ projectId, taskId: root.id, actorId: actor.id, action: "task.restored" });
    return { taskId: root.id, skipped: saved.edges.length - links.length + saved.assignees.length - assigned.length + saved.labels.length - tagged.length };
  });
}

export function archivedFiles(snapshot: unknown) {
  return (snapshot as Snapshot).files.map(f => f.storageKey);
}

export async function purgeExpiredTasks(db: DB, uploadDir: string) {
  const expired = await db.select({ id: taskTrash.id }).from(taskTrash).where(lte(taskTrash.expiresAt, sql`now()`));
  const failures: unknown[] = [];
  for (const { id } of expired) {
    try {
      await db.transaction(async tx => {
        const [entry] = await tx.delete(taskTrash).where(and(eq(taskTrash.id, id), lte(taskTrash.expiresAt, sql`now()`))).returning();
        if (entry) for (const key of archivedFiles(entry.snapshot)) await rm(storagePath(uploadDir, key), { force: true });
      });
    } catch (error) {
      // Keep just the failed row for a retry, without blocking cleanup in other projects.
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, `${failures.length} Papierkorbeinträge konnten nicht entfernt werden.`);
}
