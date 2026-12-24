import { and, desc, eq, ne, sql } from "drizzle-orm";
import { continueSeries } from "@/server/tasks/service";
import { generateKeyBetween } from "fractional-indexing";
import { z } from "zod";
import { statusSchema, type StatusInput } from "@/lib/schemas/task";
import type { DB, Executor } from "@/server/db/client";
import { byPosition } from "@/server/db/order";
import { projects, statuses, tasks } from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import { assertCan, projectCtx, type Actor } from "@/server/permissions";
import { requireProjectAccess, type Status } from "@/server/projects/service";

async function requireManage(db: DB, actor: Actor, projectId: string) {
  const access = await requireProjectAccess(db, actor, projectId);
  assertCan(actor, "project.update", projectCtx(access.role));
}

/** Changes to a project's columns happen one after another; read positions and names only after this. */
async function lockColumns(tx: Executor, projectId: string) {
  await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).for("update");
}

async function loadStatus(db: Executor, statusId: string): Promise<Status> {
  const notFound = new DomainError("NOT_FOUND", "Spalte nicht gefunden.");
  if (!z.uuid().safeParse(statusId).success) throw notFound;
  const [status] = await db.select().from(statuses).where(eq(statuses.id, statusId)).limit(1);
  if (!status) throw notFound;
  return status;
}

async function assertUniqueName(ex: Executor, projectId: string, name: string, exceptId?: string) {
  const [clash] = await ex
    .select({ id: statuses.id })
    .from(statuses)
    .where(
      and(
        eq(statuses.projectId, projectId),
        sql`lower(${statuses.name}) = lower(${name})`,
        exceptId ? ne(statuses.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (clash) throw new DomainError("VALIDATION", "Diese Spalte gibt es schon.");
}

export async function createStatus(db: DB, actor: Actor, projectId: string, raw: StatusInput): Promise<Status> {
  const input = statusSchema.parse(raw);
  await requireManage(db, actor, projectId);
  return db.transaction(async (tx) => {
    await lockColumns(tx, projectId);
    await assertUniqueName(tx, projectId, input.name);
    const [last] = await tx
      .select({ position: statuses.position })
      .from(statuses)
      .where(eq(statuses.projectId, projectId))
      .orderBy(desc(byPosition(statuses.position)))
      .limit(1);
    const [status] = await tx
      .insert(statuses)
      .values({ projectId, ...input, position: generateKeyBetween(last?.position ?? null, null) })
      .returning();
    return status;
  });
}

export async function updateStatus(db: DB, actor: Actor, statusId: string, raw: StatusInput): Promise<void> {
  const input = statusSchema.parse(raw);
  const status = await loadStatus(db, statusId);
  await requireManage(db, actor, status.projectId);
  await db.transaction(async (tx) => {
    await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, status.projectId)).for("update");
    const current = await loadStatus(tx, statusId);
    await assertUniqueName(tx, current.projectId, input.name, current.id);
    await tx.update(statuses).set(input).where(eq(statuses.id, current.id));
    if (current.isDone !== input.isDone) {
      const changed = await tx
        .update(tasks)
        .set({
          completedAt: input.isDone ? sql`coalesce(${tasks.completedAt}, now())` : null,
          updatedAt: sql`now()`,
        })
        .where(eq(tasks.statusId, current.id)).returning();
      if (input.isDone) for (const row of changed) await continueSeries(tx, actor, row);
    }
  });
}

export async function moveStatus(db: DB, actor: Actor, statusId: string, direction: "left" | "right"): Promise<void> {
  const status = await loadStatus(db, statusId);
  await requireManage(db, actor, status.projectId);
  await db.transaction(async (tx) => {
    await lockColumns(tx, status.projectId);
    const all = await tx.select().from(statuses).where(eq(statuses.projectId, status.projectId)).orderBy(byPosition(statuses.position));
    const index = all.findIndex((s) => s.id === status.id);
    const neighbour = all[direction === "left" ? index - 1 : index + 1];
    if (index < 0 || !neighbour) return;
    await tx.update(statuses).set({ position: neighbour.position }).where(eq(statuses.id, status.id));
    await tx.update(statuses).set({ position: all[index].position }).where(eq(statuses.id, neighbour.id));
  });
}

export async function deleteStatus(db: DB, actor: Actor, statusId: string, targetStatusId: string): Promise<void> {
  const status = await loadStatus(db, statusId);
  await requireManage(db, actor, status.projectId);
  if (targetStatusId === statusId) throw new DomainError("VALIDATION", "Bitte eine andere Zielspalte wählen.");
  await db.transaction(async (tx) => {
    await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, status.projectId)).for("update");
    const all = await tx.select().from(statuses).where(eq(statuses.projectId, status.projectId));
    const current = all.find((s) => s.id === statusId);
    const target = all.find((s) => s.id === targetStatusId);
    if (!current || !target) throw new DomainError("VALIDATION", "Bitte eine andere Zielspalte wählen.");
    const moving = await tx
      .select({ id: tasks.id, completedAt: tasks.completedAt })
      .from(tasks)
      .where(eq(tasks.statusId, current.id))
      .orderBy(byPosition(tasks.position));
    const [last] = await tx
      .select({ position: tasks.position })
      .from(tasks)
      .where(eq(tasks.statusId, target.id))
      .orderBy(desc(byPosition(tasks.position)))
      .limit(1);
    let previous = last?.position ?? null;
    const changed = [];
    for (const task of moving) {
      const position = generateKeyBetween(previous, null);
      previous = position;
      const [row] = await tx
        .update(tasks)
        .set({
          statusId: target.id,
          position,
          completedAt: target.isDone ? (task.completedAt ?? new Date()) : null,
          updatedAt: sql`now()`,
        })
        .where(eq(tasks.id, task.id)).returning();
      if (target.isDone && row.recurrence) changed.push(row);
    }
    await tx.delete(statuses).where(eq(statuses.id, current.id));
    for (const row of changed) await continueSeries(tx, actor, row);
  });
}
