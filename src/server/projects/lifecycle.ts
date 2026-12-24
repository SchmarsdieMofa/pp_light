import { rm } from "node:fs/promises";
import { storagePath } from "@/server/attachments/service";
import { archivedFiles } from "@/server/tasks/trash";
import { taskTrash } from "@/server/db/schema";
import { and, asc, count, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { ProjectRole } from "@/lib/enums";
import type { DB } from "@/server/db/client";
import { byPosition, byPath } from "@/server/db/order";
import { attachments, comments, phases, projectAccess, projects, statuses, taskAssignees, tasks, users } from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import { assertCan, can, projectCtx, type Actor } from "@/server/permissions";
import { assertNotPersonal, requireProjectAccess, type Project } from "./service";

export const projectDetailsSchema = z.object({
  name: z.string().trim().min(1, "Name fehlt").max(100, "Höchstens 100 Zeichen"),
  description: z.string().trim().max(2000, "Höchstens 2000 Zeichen"),
});
export type ProjectDetailsInput = z.input<typeof projectDetailsSchema>;

export const closeProjectSchema = z.object({
  note: z.string().trim().max(5000, "Höchstens 5000 Zeichen").default(""),
  closeOpenTasks: z.boolean().default(false),
});
export type CloseProjectInput = z.input<typeof closeProjectSchema>;

/** Owners steer the lifecycle, including restoring an archived project. */
async function requireSteering(db: DB, actor: Actor, projectId: string) {
  const access = await requireProjectAccess(db, actor, projectId);
  if (!can(actor, "project.update", projectCtx(access.memberRole))) {
    throw new DomainError("FORBIDDEN", "Nur Owner können das Projekt abschließen, archivieren oder löschen.");
  }
  assertNotPersonal(access.project);
  return access;
}

export async function updateProjectDetails(db: DB, actor: Actor, projectId: string, raw: ProjectDetailsInput): Promise<void> {
  const { project, role } = await requireProjectAccess(db, actor, projectId);
  assertCan(actor, "project.update", projectCtx(role));
  assertNotPersonal(project);
  const input = projectDetailsSchema.parse(raw);
  await db.update(projects).set(input).where(eq(projects.id, projectId));
}

/** Hides the project from lists and makes it read-only, without a review. */
export async function archiveProject(db: DB, actor: Actor, projectId: string): Promise<void> {
  const { project } = await requireSteering(db, actor, projectId);
  if (project.archivedAt) return;
  await db.update(projects).set({ archivedAt: new Date(), completedAt: null }).where(eq(projects.id, projectId));
}

/** Closes the project after the review: optionally marks open tasks done, keeps the closing note, archives it. */
export async function completeProject(db: DB, actor: Actor, projectId: string, raw: CloseProjectInput): Promise<void> {
  await requireSteering(db, actor, projectId);
  const input = closeProjectSchema.parse(raw);
  await db.transaction(async (tx) => {
    // Lock the project before updating tasks, just like individual task writes.
    const [project] = await tx.select({ archivedAt: projects.archivedAt }).from(projects)
      .where(eq(projects.id, projectId)).for("update");
    if (!project) throw new DomainError("NOT_FOUND", "Projekt nicht gefunden.");
    if (project.archivedAt) throw new DomainError("CONFLICT", "Das Projekt ist bereits archiviert.");
    const now = new Date();
    if (input.closeOpenTasks) {
      const projectStatuses = await tx.select().from(statuses).where(eq(statuses.projectId, projectId)).orderBy(byPosition(statuses.position));
      const done = projectStatuses.find((s) => s.isDone);
      if (!done) throw new DomainError("VALIDATION", "Dieses Projekt hat keine Erledigt-Spalte.");
      const open = projectStatuses.filter((s) => !s.isDone).map((s) => s.id);
      if (open.length > 0) {
        await tx
          .update(tasks)
          .set({ statusId: done.id, completedAt: now, updatedAt: sql`greatest(${now.toISOString()}::timestamptz, ${tasks.updatedAt} + interval '1 millisecond')` })
          .where(and(eq(tasks.projectId, projectId), inArray(tasks.statusId, open)));
      }
    }
    await tx.update(projects).set({ archivedAt: now, completedAt: now, closingNote: input.note }).where(eq(projects.id, projectId));
  });
}

/** Brings an archived or completed project back into normal, editable use. */
export async function restoreProject(db: DB, actor: Actor, projectId: string): Promise<void> {
  await requireSteering(db, actor, projectId);
  await db.update(projects).set({ archivedAt: null, completedAt: null }).where(eq(projects.id, projectId));
}

/** Deletes the project with everything in it (tasks, comments, files). `confirmKey` must repeat the project key. */
export async function deleteProject(db: DB, actor: Actor, projectId: string, confirmKey: string, uploadDir: string): Promise<void> {
  const { project } = await requireSteering(db, actor, projectId);
  if (confirmKey.trim().toUpperCase() !== project.key) {
    throw new DomainError("VALIDATION", `Zum Löschen bitte das Kürzel ${project.key} eingeben.`);
  }
  const keys = await db.transaction(async tx => {
    await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).for("update");
    const trash = await tx.select({ snapshot: taskTrash.snapshot }).from(taskTrash).where(eq(taskTrash.projectId, projectId));
    const files = await tx
      .select({ storageKey: attachments.storageKey })
      .from(attachments)
      .innerJoin(tasks, eq(tasks.id, attachments.taskId))
      .where(eq(tasks.projectId, projectId));
    await tx.delete(projects).where(eq(projects.id, projectId));
    return [...files.map(f => f.storageKey), ...trash.flatMap(row => archivedFiles(row.snapshot))];
  });
  await Promise.all(keys.map(key => rm(storagePath(uploadDir, key), { force: true })));
}

export type ProjectReport = {
  project: Project;
  tasks: { total: number; done: number; open: number; overdue: number; subtasks: number; openSubtasks: number };
  byStatus: { name: string; color: string; isDone: boolean; count: number }[];
  /** Including open subtasks, which would otherwise be archived unnoticed. */
  openTasks: { id: string; path: string; title: string; dueDate: string | null; statusName: string }[];
  milestones: { name: string; date: string | null; reached: boolean }[];
  members: { id: string; name: string; role: ProjectRole; assigned: number; done: number }[];
  comments: number;
  attachments: number;
  lastDueDate: string | null;
};

/** Figures for the closing review: progress, what is still open, milestones and who did what. */
export async function getProjectReport(db: DB, actor: Actor, projectId: string, today: string): Promise<ProjectReport> {
  const { project } = await requireProjectAccess(db, actor, projectId);
  const [statusRows, openRows, milestoneRows, memberRows, [commentRow], [attachmentRow], [subtaskRow], [dueRow]] = await Promise.all([
    db
      .select({
        name: statuses.name,
        color: statuses.color,
        isDone: statuses.isDone,
        count: sql<number>`count(${tasks.id}) filter (where ${tasks.parentId} is null)::int`,
        overdue: sql<number>`count(${tasks.id}) filter (where ${tasks.parentId} is null and ${tasks.dueDate} < ${today})::int`,
      })
      .from(statuses)
      .leftJoin(tasks, eq(tasks.statusId, statuses.id))
      .where(eq(statuses.projectId, projectId))
      .groupBy(statuses.id)
      .orderBy(byPosition(statuses.position)),
    db
      .select({ id: tasks.id, path: tasks.path, title: tasks.title, dueDate: tasks.dueDate, statusName: statuses.name })
      .from(tasks)
      .innerJoin(statuses, eq(statuses.id, tasks.statusId))
      .where(and(eq(tasks.projectId, projectId), eq(statuses.isDone, false)))
      .orderBy(sql`${tasks.dueDate} asc nulls last`, asc(byPath(tasks.path)))
      .limit(50),
    db
      .select({ name: phases.name, startDate: phases.startDate, endDate: phases.endDate })
      .from(phases)
      .where(and(eq(phases.projectId, projectId), eq(phases.isMilestone, true)))
      .orderBy(byPosition(phases.position)),
    db
      .select({
        id: users.id,
        name: users.name,
        role: projectAccess.role,
        // Count joined tasks, not assignments: assignments in other projects join no task (NULL).
        assigned: sql<number>`count(distinct ${tasks.id})::int`,
        done: sql<number>`count(distinct ${tasks.id}) filter (where ${statuses.isDone})::int`,
      })
      .from(projectAccess)
      .innerJoin(users, eq(users.id, projectAccess.userId))
      .leftJoin(taskAssignees, eq(taskAssignees.userId, projectAccess.userId))
      .leftJoin(tasks, and(eq(tasks.id, taskAssignees.taskId), eq(tasks.projectId, projectId)))
      .leftJoin(statuses, eq(statuses.id, tasks.statusId))
      .where(eq(projectAccess.projectId, projectId))
      .groupBy(users.id, users.name, projectAccess.role)
      .orderBy(desc(sql`count(distinct ${tasks.id}) filter (where ${statuses.isDone})`), asc(users.name)),
    db.select({ n: count() }).from(comments).innerJoin(tasks, eq(tasks.id, comments.taskId)).where(eq(tasks.projectId, projectId)),
    db.select({ n: count() }).from(attachments).innerJoin(tasks, eq(tasks.id, attachments.taskId)).where(eq(tasks.projectId, projectId)),
    db.select({ n: count(), open: sql<number>`count(*) filter (where not ${statuses.isDone})::int` }).from(tasks)
      .innerJoin(statuses, eq(statuses.id, tasks.statusId)).where(and(eq(tasks.projectId, projectId), isNotNull(tasks.parentId))),
    db.select({ last: sql<string | null>`max(${tasks.dueDate})` }).from(tasks).where(eq(tasks.projectId, projectId)),
  ]);

  const done = statusRows.filter((s) => s.isDone).reduce((sum, s) => sum + s.count, 0);
  const total = statusRows.reduce((sum, s) => sum + s.count, 0);
  const overdue = statusRows.filter((s) => !s.isDone).reduce((sum, s) => sum + s.overdue, 0);
  return {
    project,
    tasks: { total, done, open: total - done, overdue, subtasks: subtaskRow?.n ?? 0, openSubtasks: subtaskRow?.open ?? 0 },
    byStatus: statusRows.map(({ name, color, isDone, count }) => ({ name, color, isDone, count })),
    openTasks: openRows,
    milestones: milestoneRows.map((m) => {
      const date = m.endDate ?? m.startDate;
      return { name: m.name, date, reached: !!date && date <= today };
    }),
    members: memberRows,
    comments: commentRow?.n ?? 0,
    attachments: attachmentRow?.n ?? 0,
    lastDueDate: dueRow?.last ?? null,
  };
}

export type ArchivedProject = Project & { taskTotal: number; taskDone: number; canRestore: boolean };

/** Archived and completed projects the actor can see, newest first, with their final progress. */
export async function listArchivedProjects(db: DB, actor: Actor): Promise<ArchivedProject[]> {
  const member = and(eq(projectAccess.projectId, projects.id), eq(projectAccess.userId, actor.id));
  const base = db.select({ project: projects, role: projectAccess.role }).from(projects);
  const rows = await base.innerJoin(projectAccess, member)
    .where(isNotNull(projects.archivedAt))
    .orderBy(desc(projects.archivedAt));
  if (rows.length === 0) return [];

  const counts = await db
    .select({
      projectId: tasks.projectId,
      total: sql<number>`count(*)::int`,
      done: sql<number>`count(*) filter (where ${statuses.isDone})::int`,
    })
    .from(tasks)
    .innerJoin(statuses, eq(statuses.id, tasks.statusId))
    .where(and(inArray(tasks.projectId, rows.map((r) => r.project.id)), sql`${tasks.parentId} is null`))
    .groupBy(tasks.projectId);
  const byId = new Map(counts.map((c) => [c.projectId, c]));
  return rows.map(({ project, role }) => ({
    ...project,
    taskTotal: byId.get(project.id)?.total ?? 0,
    taskDone: byId.get(project.id)?.done ?? 0,
    canRestore: can(actor, "project.update", projectCtx(role)),
  }));
}
