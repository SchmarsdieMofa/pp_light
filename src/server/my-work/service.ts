import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { mergeTaskOrder, orderMyWork } from "@/lib/my-work";
import type { TaskPriority } from "@/lib/enums";
import type { DB } from "@/server/db/client";
import { byPosition, byPath } from "@/server/db/order";
import { labels, projectAccess, projects, statuses, taskAssignees, taskLabels, tasks, userPreferences } from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import { assertCan, projectCtx, type Actor } from "@/server/permissions";
import { ensurePersonalProject } from "@/server/projects/service";
import { loadTaskAccess } from "@/server/tasks/access";
import { setTaskAssignees } from "@/server/tasks/relations";
import { createTask, moveTask, updateTask } from "@/server/tasks/service";

export type MyWorkTask = {
  id: string;
  projectId: string;
  projectName: string;
  /** Without a project, only visible to me. */
  personal: boolean;
  key: string;
  path: string;
  title: string;
  dueDate: string | null;
  priority: TaskPriority;
  statusName: string;
  canEdit: boolean;
  labels: { id: string; name: string; color: string }[];
  /** For optimistic-lock saves (reschedule from the list). */
  updatedAt: string;
};

/** Open tasks assigned to me in projects I can still see (membership is re-checked, admins get no special access). */
export async function listMyWork(db: DB, actor: Actor): Promise<MyWorkTask[]> {
  const rows = await db
    .select({
      id: tasks.id,
      projectId: tasks.projectId,
      projectName: projects.name,
      personal: sql<boolean>`${projects.personalOwnerId} is not null`,
      key: projects.key,
      path: tasks.path,
      title: tasks.title,
      dueDate: tasks.dueDate,
      priority: tasks.priority,
      statusName: statuses.name,
      canEdit: sql<boolean>`${projectAccess.role} in ('owner', 'member')`,
      updatedAt: tasks.updatedAt,
    })
    .from(tasks)
    .innerJoin(taskAssignees, and(eq(taskAssignees.taskId, tasks.id), eq(taskAssignees.userId, actor.id)))
    .innerJoin(statuses, eq(statuses.id, tasks.statusId))
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .innerJoin(projectAccess, and(eq(projectAccess.projectId, tasks.projectId), eq(projectAccess.userId, actor.id)))
    .where(and(eq(statuses.isDone, false), isNull(projects.archivedAt)))
    .orderBy(asc(projects.key), asc(byPath(tasks.path)));
  if (!rows.length) return [];
  const [labelRows, preferences] = await Promise.all([
    db.select({ taskId: taskLabels.taskId, id: labels.id, name: labels.name, color: labels.color })
      .from(taskLabels).innerJoin(labels, eq(labels.id, taskLabels.labelId))
      .where(inArray(taskLabels.taskId, rows.map((row) => row.id))).orderBy(asc(labels.name)),
    db.select({ taskOrder: userPreferences.taskOrder }).from(userPreferences).where(eq(userPreferences.userId, actor.id)),
  ]);
  const labelsByTask = Map.groupBy(labelRows, (row) => row.taskId);
  return orderMyWork(rows.map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString(),
    labels: (labelsByTask.get(row.id) ?? []).map(({ id, name, color }) => ({ id, name, color })),
  })), preferences[0]?.taskOrder ?? []);
}

/** Reorders only the selected, visible subset; hidden tasks keep their places. */
export async function setMyTaskOrder(db: DB, actor: Actor, rawIds: string[]): Promise<void> {
  const ids = z.array(z.uuid()).min(1).max(5000).parse(rawIds);
  const current = await listMyWork(db, actor);
  const allowed = new Set(current.map((t) => t.id));
  if (new Set(ids).size !== ids.length || ids.some((id) => !allowed.has(id))) {
    throw new DomainError("VALIDATION", "Bitte nur deine aktuellen offenen Aufgaben sortieren.");
  }
  const taskOrder = mergeTaskOrder(current.map((t) => t.id), ids);
  await db.insert(userPreferences).values({ userId: actor.id, taskOrder })
    .onConflictDoUpdate({ target: userPreferences.userId, set: { taskOrder } });
}

/** Quick capture from the home page: a task assigned to the actor, optionally with a due date. Without a project it is personal. */
export async function createMyTask(
  db: DB,
  actor: Actor,
  input: { projectId: string | null; title: string; dueDate: string | null },
): Promise<{ id: string; path: string; key: string }> {
  const projectId = input.projectId === null ? (await ensurePersonalProject(db, actor)).id : z.uuid().parse(input.projectId);
  const [membership] = await db
    .select({ role: projectAccess.role, key: projects.key })
    .from(projectAccess)
    .innerJoin(projects, eq(projects.id, projectAccess.projectId))
    .where(and(eq(projectAccess.projectId, projectId), eq(projectAccess.userId, actor.id)))
    .limit(1);
  if (!membership || membership.role === "guest") {
    throw new DomainError("VALIDATION", "Hier kannst du dir keine Aufgaben zuweisen – du bist kein Mitglied dieses Projekts.");
  }
  // Capture is a single operation, including the project counter and activity log.
  return db.transaction(async (tx) => {
    const task = await createTask(tx, actor, { projectId, title: input.title });
    await setTaskAssignees(tx, actor, task.id, [actor.id]);
    if (input.dueDate !== null) await updateTask(tx, actor, task.id, task.updatedAt.toISOString(), { dueDate: input.dueDate });
    return { id: task.id, path: task.path, key: membership.key };
  });
}

/** Moves a task to the end of its project's first "done" column. Returns the column it came from, for undoing. */
export async function completeTask(db: DB, actor: Actor, taskId: string): Promise<{ previousStatusId: string }> {
  const { task, role } = await loadTaskAccess(db, actor, taskId);
  assertCan(actor, "task.update", projectCtx(role));
  const [done] = await db
    .select()
    .from(statuses)
    .where(and(eq(statuses.projectId, task.projectId), eq(statuses.isDone, true)))
    .orderBy(byPosition(statuses.position))
    .limit(1);
  if (!done) throw new DomainError("VALIDATION", "Dieses Projekt hat keine Erledigt-Spalte.");
  const previous = { previousStatusId: task.statusId };
  if (task.statusId === done.id) return previous;
  const [last] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.statusId, done.id), ne(tasks.id, task.id)))
    .orderBy(desc(byPosition(tasks.position)), desc(tasks.number))
    .limit(1);
  await moveTask(db, actor, task.id, { statusId: done.id, afterId: last?.id ?? null, beforeId: null });
  return previous;
}

/** Moves a done task back to the end of `statusId` (undo) if that is still an open column, otherwise of the first open one. */
export async function reopenTask(db: DB, actor: Actor, taskId: string, statusId?: string): Promise<void> {
  const { task, role } = await loadTaskAccess(db, actor, taskId);
  assertCan(actor, "task.update", projectCtx(role));
  const columns = await db
    .select()
    .from(statuses)
    .where(and(eq(statuses.projectId, task.projectId), eq(statuses.isDone, false)))
    .orderBy(byPosition(statuses.position));
  const open = columns.find((column) => column.id === statusId) ?? columns[0];
  if (!open) throw new DomainError("VALIDATION", "Dieses Projekt hat keine offene Spalte.");
  if (task.statusId === open.id) return;
  const [last] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.statusId, open.id), ne(tasks.id, task.id)))
    .orderBy(desc(byPosition(tasks.position)), desc(tasks.number))
    .limit(1);
  await moveTask(db, actor, task.id, { statusId: open.id, afterId: last?.id ?? null, beforeId: null });
}

/**
 * Active projects where the actor can capture a task for themselves: they must be an owner or member,
 * because only members can be assignees – admins without membership included. The personal space is not listed:
 * it is offered as "no project" and may not exist yet.
 */
export async function listCapturableProjects(db: DB, actor: Actor): Promise<{ id: string; name: string; key: string }[]> {
  return db
    .select({ id: projects.id, name: projects.name, key: projects.key })
    .from(projects)
    .innerJoin(projectAccess, and(eq(projectAccess.projectId, projects.id), eq(projectAccess.userId, actor.id)))
    .where(and(isNull(projects.archivedAt), isNull(projects.personalOwnerId), ne(projectAccess.role, "guest")))
    .orderBy(asc(projects.name));
}
