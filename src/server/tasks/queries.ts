import { alias } from "drizzle-orm/pg-core";
import { and, asc, desc, eq, exists, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import type { TaskPriority } from "@/lib/enums";
import { APP_TIME_ZONE, todayInZone } from "@/lib/dates";
import { describeActivity, type ActivityLookup } from "@/lib/activity-text";
import type { TaskListFilters, TaskSort } from "@/lib/task-list-params";
import { listActivity } from "@/server/activity/service";
import { listAppointments, type AppointmentRow } from "@/server/appointments/service";
import { listAttachments } from "@/server/attachments/service";
import { listChecklist } from "@/server/checklists/service";
import { listComments } from "@/server/comments/service";
import { listTaskLinks, type TaskLink } from "@/server/dependencies/queries";
import type { DB } from "@/server/db/client";
import { byPosition, byPath } from "@/server/db/order";
import {
  checklistItems,
  comments,
  labels,
  phases,
  projects,
  statuses,
  taskAssignees,
  taskLabels,
  tasks,
  users,
} from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import { listLabels } from "@/server/labels/service";
import { can, projectCtx, type Actor } from "@/server/permissions";
import { listPhases } from "@/server/phases/queries";
import { listMembers, listStatuses } from "@/server/projects/service";
import { loadTaskAccess } from "./access";

export type TaskListRow = {
  id: string;
  path: string;
  key: string;
  title: string;
  /** Set for subtasks: the task they belong to. */
  parent: { id: string; path: string; title: string } | null;
  descriptionExcerpt: string;
  priority: TaskPriority;
  startDate: string | null;
  dueDate: string | null;
  phase: { id: string; name: string } | null;
  status: { id: string; name: string; color: string; isDone: boolean };
  assignees: { id: string; name: string }[];
  labels: { id: string; name: string; color: string }[];
  subtasks: { done: number; total: number };
  checklist: { done: number; total: number };
  commentCount: number;
};

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** A bare path matches in any project. A reference such as WEB-1.2 must match its key, too. */
export function taskReferenceMatch(q: string): SQL | undefined {
  const match = /^(?:([a-z][a-z0-9]{0,9})-)?(\d{1,9}(?:\.\d{1,9}){0,5})$/i.exec(q);
  if (!match) return undefined;
  return and(eq(tasks.path, match[2]), match[1] ? eq(projects.key, match[1].toUpperCase()) : undefined);
}

function orderFor(sort: TaskSort): SQL[] {
  const dir = sort.dir === "desc" ? desc : asc;
  switch (sort.field) {
    case "title":
      return [dir(sql`lower(${tasks.title})`), asc(byPath(tasks.path))];
    case "status":
      return [dir(byPosition(statuses.position)), asc(byPath(tasks.path))];
    case "phase":
      return [sql`lower(${phases.name}) ${sql.raw(sort.dir === "desc" ? "desc" : "asc")} nulls last`, asc(byPath(tasks.path))];
    case "priority":
      return [dir(tasks.priority), asc(byPath(tasks.path))];
    case "dueDate":
      return [sql`${tasks.dueDate} ${sql.raw(sort.dir === "desc" ? "desc" : "asc")} nulls last`, asc(byPath(tasks.path))];
    case "position":
      return [byPosition(statuses.position), byPosition(tasks.position), asc(byPath(tasks.path))];
    default:
      return [dir(byPath(tasks.path))];
  }
}

export async function listProjectTasks(
  db: DB,
  projectId: string,
  filters: TaskListFilters = {},
  sort: TaskSort = { field: "number", dir: "asc" },
): Promise<TaskListRow[]> {
  const parent = alias(tasks, "parent_task");
  const conditions: (SQL | undefined)[] = [eq(tasks.projectId, projectId)];
  if (filters.completion === "open") conditions.push(eq(statuses.isDone, false));
  if (filters.completion === "done") conditions.push(eq(statuses.isDone, true));
  if (filters.completion === "board") {
    conditions.push(or(eq(statuses.isDone, false), sql`(${tasks.completedAt} at time zone ${APP_TIME_ZONE})::date = ${todayInZone()}::date`));
  }
  if (filters.statusId) conditions.push(eq(tasks.statusId, filters.statusId));
  if (filters.phaseId) conditions.push(eq(tasks.phaseId, filters.phaseId));
  if (filters.priority) conditions.push(eq(tasks.priority, filters.priority));
  if (filters.assigneeId) {
    conditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(taskAssignees)
          .where(and(eq(taskAssignees.taskId, tasks.id), eq(taskAssignees.userId, filters.assigneeId))),
      ),
    );
  }
  if (filters.labelId) {
    conditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(taskLabels)
          .where(and(eq(taskLabels.taskId, tasks.id), eq(taskLabels.labelId, filters.labelId))),
      ),
    );
  }
  if (filters.q) {
    conditions.push(or(ilike(tasks.title, `%${escapeLike(filters.q)}%`), taskReferenceMatch(filters.q)));
  }

  const base = await db
    .select({
      id: tasks.id,
      path: tasks.path,
      key: projects.key,
      title: tasks.title,
      parentId: parent.id,
      parentPath: parent.path,
      parentTitle: parent.title,
      descriptionExcerpt: sql<string>`left(${tasks.description}, 140)`,
      priority: tasks.priority,
      startDate: tasks.startDate,
      dueDate: tasks.dueDate,
      phaseId: phases.id,
      phaseName: phases.name,
      status: { id: statuses.id, name: statuses.name, color: statuses.color, isDone: statuses.isDone },
    })
    .from(tasks)
    .innerJoin(statuses, eq(statuses.id, tasks.statusId))
    .leftJoin(phases, eq(phases.id, tasks.phaseId))
    .leftJoin(parent, eq(parent.id, tasks.parentId))
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(...conditions))
    .orderBy(...orderFor(sort));
  if (base.length === 0) return [];

  const ids = base.map((t) => t.id);
  const [assigneeRows, labelRows, subtaskRows, checklistRows, commentRows] = await Promise.all([
    db
      .select({ taskId: taskAssignees.taskId, id: users.id, name: users.name })
      .from(taskAssignees)
      .innerJoin(users, eq(users.id, taskAssignees.userId))
      .where(inArray(taskAssignees.taskId, ids))
      .orderBy(asc(users.name)),
    db
      .select({ taskId: taskLabels.taskId, id: labels.id, name: labels.name, color: labels.color })
      .from(taskLabels)
      .innerJoin(labels, eq(labels.id, taskLabels.labelId))
      .where(inArray(taskLabels.taskId, ids))
      .orderBy(asc(sql`lower(${labels.name})`)),
    db
      .select({
        parentId: tasks.parentId,
        total: sql<number>`count(*)`.mapWith(Number),
        done: sql<number>`count(*) filter (where ${statuses.isDone})`.mapWith(Number),
      })
      .from(tasks)
      .innerJoin(statuses, eq(statuses.id, tasks.statusId))
      .where(inArray(tasks.parentId, ids))
      .groupBy(tasks.parentId),
    db
      .select({
        taskId: checklistItems.taskId,
        total: sql<number>`count(*)`.mapWith(Number),
        done: sql<number>`count(*) filter (where ${checklistItems.done})`.mapWith(Number),
      })
      .from(checklistItems)
      .where(inArray(checklistItems.taskId, ids))
      .groupBy(checklistItems.taskId),
    db.select({ taskId: comments.taskId, total: sql<number>`count(*)`.mapWith(Number) })
      .from(comments).where(inArray(comments.taskId, ids)).groupBy(comments.taskId),
  ]);

  const assigneesByTask = Map.groupBy(assigneeRows, (row) => row.taskId);
  const labelsByTask = Map.groupBy(labelRows, (row) => row.taskId);
  const subtasksByParent = new Map(subtaskRows.map((row) => [row.parentId, row]));
  const checklistByTask = new Map(checklistRows.map((row) => [row.taskId, row]));
  const commentsByTask = new Map(commentRows.map((row) => [row.taskId, row.total]));
  return base.map(({ phaseId, phaseName, parentId, parentPath, parentTitle, ...t }) => {
    const sub = subtasksByParent.get(t.id);
    const check = checklistByTask.get(t.id);
    return {
      ...t,
      parent: parentId && parentPath !== null && parentTitle !== null ? { id: parentId, path: parentPath, title: parentTitle } : null,
      phase: phaseId && phaseName ? { id: phaseId, name: phaseName } : null,
      assignees: (assigneesByTask.get(t.id) ?? []).map(({ id, name }) => ({ id, name })),
      labels: (labelsByTask.get(t.id) ?? []).map(({ id, name, color }) => ({ id, name, color })),
      subtasks: { done: sub?.done ?? 0, total: sub?.total ?? 0 },
      checklist: { done: check?.done ?? 0, total: check?.total ?? 0 },
      commentCount: commentsByTask.get(t.id) ?? 0,
    };
  });
}

export type TaskDetail = {
  recurrence: typeof tasks.$inferSelect.recurrence;
  appointments: AppointmentRow[];
  id: string;
  viewerId: string;
  projectId: string;
  projectName: string;
  /** A task in the personal space: always mine, nobody else to assign. */
  personal: boolean;
  key: string;
  path: string;
  title: string;
  description: string;
  priority: TaskPriority;
  startDate: string | null;
  dueDate: string | null;
  statusId: string;
  phaseId: string | null;
  updatedAt: string;
  canEdit: boolean;
  canDelete: boolean;
  parent: { id: string; path: string; title: string } | null;
  statuses: { id: string; name: string; color: string; isDone: boolean }[];
  members: { id: string; name: string }[];
  labels: { id: string; name: string; color: string }[];
  phases: { id: string; name: string; isMilestone: boolean }[];
  taskOptions: { id: string; path: string; title: string }[];
  blockers: TaskLink[];
  successors: TaskLink[];
  assigneeIds: string[];
  labelIds: string[];
  subtasks: { id: string; path: string; title: string; isDone: boolean }[];
  checklist: { id: string; text: string; done: boolean }[];
  hintAllSubtasksDone: boolean;
  canComment: boolean;
  canUpload: boolean;
  canManageProject: boolean;
  comments: { id: string; authorId: string; authorName: string; body: string; createdAt: string; editedAt: string | null; mentionIds: string[] }[];
  attachments: { id: string; filename: string; mime: string; size: number; uploadedBy: string; uploaderName: string; createdAt: string }[];
  activity: { id: string; actorName: string; text: string; createdAt: string }[];
};

export async function getTaskDetail(db: DB, actor: Actor, taskId: string): Promise<TaskDetail | null> {
  let access;
  try {
    access = await loadTaskAccess(db, actor, taskId);
  } catch (err) {
    if (err instanceof DomainError && err.code === "NOT_FOUND") return null;
    throw err;
  }
  const { task, role } = access;

  const [[project], statusList, members, projectLabels, phaseList, taskOptions, links, assignees, taskLabelRows, subtasks, checklist, parentRows, taskComments, taskAttachments, activityRows] =
    await Promise.all([
      db.select({ name: projects.name, key: projects.key, personalOwnerId: projects.personalOwnerId }).from(projects).where(eq(projects.id, task.projectId)),
      listStatuses(db, task.projectId),
      listMembers(db, task.projectId),
      listLabels(db, task.projectId),
      listPhases(db, task.projectId),
      db.select({ id: tasks.id, path: tasks.path, title: tasks.title }).from(tasks)
        .where(eq(tasks.projectId, task.projectId)).orderBy(asc(byPath(tasks.path))),
      listTaskLinks(db, task.projectId, task.id),
      db.select({ userId: taskAssignees.userId }).from(taskAssignees).where(eq(taskAssignees.taskId, task.id)),
      db.select({ labelId: taskLabels.labelId }).from(taskLabels).where(eq(taskLabels.taskId, task.id)),
      db
        .select({ id: tasks.id, path: tasks.path, title: tasks.title, isDone: statuses.isDone })
        .from(tasks)
        .innerJoin(statuses, eq(statuses.id, tasks.statusId))
        .where(eq(tasks.parentId, task.id))
        .orderBy(asc(byPath(tasks.path))),
      listChecklist(db, task.id),
      task.parentId
        ? db.select({ id: tasks.id, path: tasks.path, title: tasks.title }).from(tasks).where(eq(tasks.id, task.parentId))
        : Promise.resolve([]),
      listComments(db, task.id),
      listAttachments(db, task.id),
      listActivity(db, task.id),
    ]);

  const currentStatus = statusList.find((s) => s.id === task.statusId);
  const actorIds = [...new Set(activityRows.map((entry) => entry.actorId))];
  const actors = actorIds.length
    ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, actorIds))
    : [];
  const lookup: ActivityLookup = {
    users: new Map([...members.map((member) => [member.id, member.name] as const), ...actors.map((user) => [user.id, user.name] as const)]),
    statuses: new Map(statusList.map((status) => [status.id, status.name])),
    phases: new Map(phaseList.map((phase) => [phase.id, phase.name])),
    labels: new Map(projectLabels.map((label) => [label.id, label.name])),
    tasks: new Map(taskOptions.map((option) => [option.id, `${project.key}-${option.path} ${option.title}`])),
  };
  return {
    appointments: await listAppointments(db, actor, { projectId: task.projectId, taskId: task.id }),
    id: task.id,
    viewerId: actor.id,
    projectId: task.projectId,
    projectName: project.name,
    personal: !!project.personalOwnerId,
    key: project.key,
    path: task.path,
    title: task.title,
    description: task.description,
    priority: task.priority,
    startDate: task.startDate,
    dueDate: task.dueDate,
    recurrence: task.recurrence,
    statusId: task.statusId,
    phaseId: task.phaseId,
    updatedAt: task.updatedAt.toISOString(),
    canEdit: can(actor, "task.update", projectCtx(role)),
    canDelete: can(actor, "task.delete", projectCtx(role)),
    parent: parentRows[0] ?? null,
    statuses: statusList.map(({ id, name, color, isDone }) => ({ id, name, color, isDone })),
    members: members.map(({ id, name }) => ({ id, name })),
    labels: projectLabels.map(({ id, name, color }) => ({ id, name, color })),
    phases: phaseList.map(({ id, name, isMilestone }) => ({ id, name, isMilestone })),
    taskOptions: taskOptions.filter((option) => option.id !== task.id),
    blockers: links.blockers,
    successors: links.successors,
    assigneeIds: assignees.map((a) => a.userId),
    labelIds: taskLabelRows.map((l) => l.labelId),
    subtasks,
    checklist: checklist.map(({ id, text, done }) => ({ id, text, done })),
    hintAllSubtasksDone: subtasks.length > 0 && subtasks.every((s) => s.isDone) && !currentStatus?.isDone,
    canComment: can(actor, "comment.create", projectCtx(role)),
    canUpload: can(actor, "attachment.upload", projectCtx(role)),
    canManageProject: can(actor, "project.update", projectCtx(role)),
    comments: taskComments.map((comment) => ({
      id: comment.id, authorId: comment.authorId, authorName: comment.authorName, body: comment.body,
      createdAt: comment.createdAt.toISOString(), editedAt: comment.editedAt?.toISOString() ?? null,
      mentionIds: comment.mentionIds,
    })),
    attachments: taskAttachments.map((attachment) => ({
      id: attachment.id, filename: attachment.filename, mime: attachment.mime, size: attachment.size,
      uploadedBy: attachment.uploadedBy, uploaderName: attachment.uploaderName,
      createdAt: attachment.createdAt.toISOString(),
    })),
    activity: activityRows.flatMap((entry) => {
      const text = describeActivity(entry.action, entry.diff ?? {}, lookup);
      return text ? [{ id: entry.id, actorName: lookup.users.get(entry.actorId) ?? "Unbekannt", text, createdAt: entry.createdAt.toISOString() }] : [];
    }).reverse(),
  };
}
