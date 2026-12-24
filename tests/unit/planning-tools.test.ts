import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { nextDueDate } from "@/lib/recurrence";
import { workloadWeek } from "@/lib/workload";
import { saveAppointment } from "@/server/appointments/service";
import { createFeed, feedSettings, readFeed, revokeFeed } from "@/server/calendar/feed";
import { addChecklistItem, setChecklistItemDone } from "@/server/checklists/service";
import { checklistItems, phases, projects, taskAssignees, tasks, users } from "@/server/db/schema";
import { removeMember } from "@/server/members/service";
import { completeTask, createMyTask, reopenTask } from "@/server/my-work/service";
import { createPhase } from "@/server/phases/service";
import { createProject } from "@/server/projects/service";
import { listTemplates, removeTemplate, saveTemplate } from "@/server/projects/templates";
import { asCsv, asExcel, exportTasks } from "@/server/tasks/export";
import { createTask, deleteTask, updateTask } from "@/server/tasks/service";
import { listTrash, restoreTasks } from "@/server/tasks/trash";
import { resetDb, testDb as db } from "../helpers/db";
import { addMember, makeActor, makeProject } from "../helpers/fixtures";

describe("planning tools", () => {
  beforeEach(resetDb);

  it("counts occupied time once across overlaps, midnight and the spring time change", () => {
    const days = workloadWeek("2026-03-28", [{ dueDate: "2026-03-29" }], [
      { startsAt: "2026-03-28T22:00Z", endsAt: "2026-03-29T02:00Z" },
      { startsAt: "2026-03-29T01:00Z", endsAt: "2026-03-29T03:00Z" },
    ]);
    expect(days).toHaveLength(7);
    expect(days[0]).toMatchObject({ minutes: 60, due: 0 });
    expect(days[1]).toMatchObject({ minutes: 240, due: 1 });
  });

  it("skips overdue occurrences and handles short months and leap years", () => {
    expect(nextDueDate("2028-01-31", "monthly", "2028-01-31")).toBe("2028-02-29");
    expect(nextDueDate("2028-02-29", "yearly", "2029-01-15")).toBe("2029-02-28");
    expect(nextDueDate("2026-09-01", "weekly", "2026-09-22")).toBe("2026-09-29");
    expect(nextDueDate("2026-09-01", "daily", "2026-09-22")).toBe("2026-09-23");
  });

  it("continues a series just once with assignees, duration and an unchecked list", async () => {
    const who = await makeActor("ada@example.com");
    const { project } = await makeProject(who, "REC");
    const original = await createMyTask(db, who, { projectId: project.id, title: "Lager", dueDate: "2035-01-31" });
    const [task] = await db.select().from(tasks);
    await updateTask(db, who, task.id, task.updatedAt.toISOString(), { recurrence: "monthly", startDate: "2035-01-30" });
    const item = await addChecklistItem(db, who, original.id, "Prüfen");
    await setChecklistItemDone(db, who, item.id, true);
    await Promise.all([completeTask(db, who, original.id), completeTask(db, who, original.id)]);
    await reopenTask(db, who, original.id);
    await completeTask(db, who, original.id);
    const all = await db.select().from(tasks).orderBy(tasks.number);
    expect(all).toHaveLength(2);
    expect(all[0].recurrence).toBeNull();
    expect(all[1]).toMatchObject({ startDate: "2035-02-27", dueDate: "2035-02-28", recurrence: "monthly", completedAt: null });
    expect(await db.select().from(taskAssignees).where(eq(taskAssignees.taskId, all[1].id))).toMatchObject([{ userId: who.id }]);
    expect(await db.select().from(checklistItems).where(eq(checklistItems.taskId, all[1].id))).toMatchObject([{ done: false, text: "Prüfen" }]);
  });

  it("restricts templates, remaps hierarchies, shifts dates and keeps snapshots independent", async () => {
    const who = await makeActor("ada@example.com");
    const other = await makeActor("mia@example.com");
    const { project, done } = await makeProject(who, "TPL");
    const phase = await createPhase(db, who, project.id, { name: "Vorbereitung", startDate: "2030-01-01", endDate: "2030-01-10", isMilestone: false });
    const root = await createTask(db, who, { projectId: project.id, title: "Start" });
    await updateTask(db, who, root.id, root.updatedAt.toISOString(), { phaseId: phase.id, dueDate: "2030-01-05", statusId: done.id });
    await createTask(db, who, { projectId: project.id, title: "Kind", parentId: root.id });
    await saveTemplate(db, who, project.id, "Standard");
    const [template] = await listTemplates(db, who);
    expect(await listTemplates(db, other)).toHaveLength(0);
    const input = { name: "Test", key: "NEW", templateId: template.id, templateStart: "2032-03-01" };
    await expect(createProject(db, other, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await db.select().from(projects)).toHaveLength(1);
    await deleteTask(db, who, root.id);
    const copy = await createProject(db, who, input);
    const [p] = await db.select().from(phases).where(eq(phases.projectId, copy.id));
    expect(p.startDate).toBe("2032-03-01");
    const [a, b] = await db.select().from(tasks).where(eq(tasks.projectId, copy.id)).orderBy(tasks.path);
    expect(a).toMatchObject({ title: "Start", dueDate: "2032-03-05", completedAt: null, phaseId: p.id });
    expect(b).toMatchObject({ parentId: a.id, path: "1.1" });
    expect((await createTask(db, who, { projectId: copy.id, title: "Weiter" })).path).toBe("2");
    await removeTemplate(db, who, template.id);
    expect(await listTemplates(db, who)).toHaveLength(0);
  });

  it("honors current access, private opt-in, rotation, revocation and password resets in iCal", async () => {
    const ada = await makeActor("ada@example.com");
    const mia = await makeActor("mia@example.com");
    const { project } = await makeProject(ada, "ICS");
    await addMember(project.id, mia, "member");
    const event = { projectId: project.id, startsAt: "2035-02-01T10:00", endsAt: "2035-02-01T11:00" };
    await saveAppointment(db, ada, { ...event, title: "Gemeinsam" });
    for (const actor of [ada, mia]) {
      const t = await createMyTask(db, actor, { projectId: project.id, title: `Todo ${actor.name}`, dueDate: "2035-02-03" });
      await saveAppointment(db, actor, { ...event, personal: true, taskId: t.id, title: `Privat ${actor.name}` });
    }
    const first = await createFeed(db, mia, false);
    const data = await readFeed(db, first);
    expect(data).toContain("Gemeinsam");
    expect(data).toContain("DTSTART:20350201T090000Z");
    expect(data).toContain("DTSTART;VALUE=DATE:20350203");
    expect(data).not.toContain("Privat ");
    expect(data).not.toContain("Todo ada");
    const link = await createFeed(db, mia, true);
    expect(await readFeed(db, first)).toBeNull();
    expect(await readFeed(db, link)).toContain("Privat mia");
    expect(await readFeed(db, link)).not.toContain("Privat ada");
    await removeMember(db, ada, project.id, mia.id);
    expect(await readFeed(db, link)).not.toContain("Gemeinsam");
    await revokeFeed(db, mia);
    expect(await readFeed(db, link)).toBeNull();
    const reset = await createFeed(db, ada, false);
    await db.update(users).set({ sessionVersion: 5 }).where(eq(users.id, ada.id));
    expect(await feedSettings(db, ada)).toBeNull();
    expect(await readFeed(db, reset)).toBeNull();
  });

  it("keeps CSV literal and exports only visible filtered tasks to a real XLSX archive", async () => {
    const ada = await makeActor("ada@example.com");
    const other = await makeActor("mia@example.com");
    const { project, done } = await makeProject(ada, "CSV");
    await createTask(db, ada, { projectId: project.id, title: '=1+2;"ä"' });
    await createTask(db, ada, { projectId: project.id, title: "Archiv", statusId: done.id });
    await expect(exportTasks(db, other, project.id, {})).rejects.toMatchObject({ code: "NOT_FOUND" });
    const { data } = await exportTasks(db, ada, project.id, { q: "ä" });
    expect(data).toHaveLength(1);
    expect(asCsv(data)).toContain("\"'=1+2;\"\"ä\"\"\"");
    expect((await exportTasks(db, ada, project.id, { scope: "all" })).data).toHaveLength(2);
    expect(Buffer.from(await asExcel(data)).subarray(0, 2).toString()).toBe("PK");
    expect(Buffer.from(await asExcel([])).subarray(0, 2).toString()).toBe("PK");
  });

  it("restores dependent subtrees in parent order and never grants removed memberships", async () => {
    const ada = await makeActor("ada@example.com");
    const mia = await makeActor("mia@example.com");
    const { project } = await makeProject(ada, "BIN");
    await addMember(project.id, mia, "member");
    const a = await createMyTask(db, mia, { projectId: project.id, title: "Wurzel", dueDate: null });
    const b = await createTask(db, ada, { projectId: project.id, parentId: a.id, title: "Kind" });
    await deleteTask(db, ada, b.id);
    await deleteTask(db, ada, a.id);
    const [root, child] = await listTrash(db, ada);
    await removeMember(db, ada, project.id, mia.id);
    await expect(restoreTasks(db, ada, project.id, child.id)).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await restoreTasks(db, ada, project.id, root.id)).skipped).toBe(1);
    await restoreTasks(db, ada, project.id, child.id);
    expect(await db.select().from(taskAssignees)).toHaveLength(0);
    expect(await db.select().from(tasks)).toHaveLength(2);
  });
});
