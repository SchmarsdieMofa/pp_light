import { byPath } from "@/server/db/order";
import { and, asc, desc, eq, exists, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import type { DB } from "@/server/db/client";
import { appointments, projectAccess, projects, questions, tasks } from "@/server/db/schema";
import type { Actor } from "@/server/permissions";
import { escapeLike, taskReferenceMatch } from "@/server/tasks/queries";

export type SearchResult = {
  tasks: { id: string; projectId: string; key: string; path: string; title: string; projectName: string }[];
  projects: { id: string; key: string; name: string }[];
  questions: { id: string; projectId: string; key: string; title: string; status: string }[];
  appointments: { id: string; projectId: string; key: string; title: string; startsAt: string; personal: boolean }[];
};

/** Must match the expression of the GIN index `tasks_search_idx`. */
const taskDocument = sql`to_tsvector('german', ${tasks.title} || ' ' || ${tasks.description})`;

function visibleProject(db: DB, actor: Actor): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(projectAccess)
      .where(and(eq(projectAccess.projectId, projects.id), eq(projectAccess.userId, actor.id))),
  );
}

export async function searchEverything(db: DB, actor: Actor, rawQuery: string): Promise<SearchResult> {
  const q = rawQuery.trim().slice(0, 100);
  if (!q) return { tasks: [], projects: [], questions: [], appointments: [] };
  const like = `%${escapeLike(q)}%`;
  // websearch_to_tsquery accepts any user text without syntax errors (quotes, &, |, :* …).
  const query = sql`websearch_to_tsquery('german', ${q})`;
  const exactTask = taskReferenceMatch(q);
  const visible = and(isNull(projects.archivedAt), visibleProject(db, actor));

  const [taskRows, projectRows, questionRows, appointmentRows] = await Promise.all([
    db
      .select({
        id: tasks.id,
        projectId: tasks.projectId,
        key: projects.key,
        path: tasks.path,
        title: tasks.title,
        projectName: projects.name,
      })
      .from(tasks)
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .where(
        and(
          visible,
          or(
            sql`${taskDocument} @@ ${query}`,
            ilike(tasks.title, like),
            exactTask,
          ),
        ),
      )
      .orderBy(
        ...(exactTask ? [desc(exactTask)] : []),
        desc(sql`ts_rank(${taskDocument}, ${query})`), asc(projects.key), asc(byPath(tasks.path)),
      )
      .limit(20),
    db
      .select({ id: projects.id, key: projects.key, name: projects.name })
      .from(projects)
      .where(and(visible, or(ilike(projects.name, like), ilike(projects.key, like))))
      .orderBy(desc(eq(projects.key, q.toUpperCase())), asc(projects.name))
      .limit(5),
    db
      .select({ id: questions.id, projectId: projects.id, key: projects.key, title: questions.title, status: questions.status })
      .from(questions)
      .innerJoin(projects, eq(projects.id, questions.projectId))
      .where(and(visible, or(ilike(questions.title, like), ilike(questions.summary, like))))
      .orderBy(desc(questions.lastActivityAt), asc(questions.id))
      .limit(5),
    db
      .select({
        id: appointments.id, projectId: projects.id, key: projects.key, title: appointments.title,
        startsAt: appointments.startsAt, personal: sql<boolean>`${appointments.ownerId} is not null`,
      })
      .from(appointments)
      .innerJoin(projects, eq(projects.id, appointments.projectId))
      .where(and(
        visible,
        or(isNull(appointments.ownerId), eq(appointments.ownerId, actor.id)),
        or(ilike(appointments.title, like), ilike(appointments.location, like)),
      ))
      .orderBy(asc(sql`abs(extract(epoch from ${appointments.startsAt} - now()))`), asc(appointments.id))
      .limit(5),
  ]);
  // A common task title must not crowd an entire category out of the palette.
  return {
    tasks: taskRows.slice(0, 20 - projectRows.length - questionRows.length - appointmentRows.length),
    projects: projectRows,
    questions: questionRows,
    appointments: appointmentRows.map((row) => ({ ...row, startsAt: row.startsAt.toISOString() })),
  };
}
