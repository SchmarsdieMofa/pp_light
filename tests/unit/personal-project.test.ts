import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { listAppointments, saveAppointment } from "@/server/appointments/service";
import { createFeed, readFeed } from "@/server/calendar/feed";
import { projects, taskAssignees, tasks } from "@/server/db/schema";
import { createFolder, moveProjectToFolder } from "@/server/folders/service";
import { addGroupToProject } from "@/server/groups/project-groups";
import { addMemberByEmail } from "@/server/members/service";
import { completeTask, createMyTask, listCapturableProjects, listMyWork } from "@/server/my-work/service";
import { archiveProject, completeProject, deleteProject, updateProjectDetails } from "@/server/projects/lifecycle";
import { createProject, ensurePersonalProject, getProjectForUser, listProjectOverview, listProjectsForUser } from "@/server/projects/service";
import { searchEverything } from "@/server/search/service";
import { getTaskDetail } from "@/server/tasks/queries";
import { setTaskAssignees } from "@/server/tasks/relations";
import { createTask, deleteTask, updateTask } from "@/server/tasks/service";
import { listTrash, restoreTasks } from "@/server/tasks/trash";
import { resetDb, testDb as db } from "../helpers/db";
import { makeActor, makeProject } from "../helpers/fixtures";

const note = (title: string, dueDate: string | null = null) => ({ projectId: null, title, dueDate });

describe("personal space", () => {
  beforeEach(resetDb);

  it("captures a task without a project and works without any project at all", async () => {
    const ada = await makeActor("ada@example.com");
    expect(await listCapturableProjects(db, ada)).toEqual([]);
    expect(await createMyTask(db, ada, note("Zahnarzt", "2035-01-10"))).toMatchObject({ key: "P", path: "1" });
    expect(await listMyWork(db, ada)).toMatchObject([{ title: "Zahnarzt", projectName: "Persönlich", personal: true, dueDate: "2035-01-10", canEdit: true }]);
  });

  it("creates one space per person, also for simultaneous first captures", async () => {
    const ada = await makeActor("ada@example.com");
    const mia = await makeActor("mia@example.com");
    const made = await Promise.all([1, 2, 3, 4].map((n) => createMyTask(db, ada, note(`Nr. ${n}`))));
    expect(made.map((task) => task.path).sort()).toEqual(["1", "2", "3", "4"]);
    await createMyTask(db, mia, note("Mias Notiz"));
    expect(await db.select().from(projects)).toHaveLength(2);
    expect((await ensurePersonalProject(db, ada)).id).toBe((await ensurePersonalProject(db, ada)).id);
  });

  it("is invisible to everyone else, including admins", async () => {
    const ada = await makeActor("ada@example.com");
    const root = await makeActor("root@example.com", "admin");
    const task = await createMyTask(db, ada, note("Geheim", "2035-01-10"));
    const space = await ensurePersonalProject(db, ada);
    expect(await getProjectForUser(db, root, space.id)).toBeNull();
    expect(await listProjectsForUser(db, root)).toEqual([]);
    expect(await getTaskDetail(db, root, task.id)).toBeNull();
    expect((await searchEverything(db, root, "Geheim")).tasks).toEqual([]);
    await expect(createTask(db, root, { projectId: space.id, title: "Fremd" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("can neither be shared, moved, renamed, archived nor deleted", async () => {
    const ada = await makeActor("ada@example.com");
    await makeActor("mia@example.com");
    const { id } = await ensurePersonalProject(db, ada);
    const folder = await createFolder(db, ada, "Team");
    const refused = { code: "VALIDATION", message: "Das geht im persönlichen Bereich nicht." };
    await expect(addMemberByEmail(db, ada, id, "mia@example.com", "member")).rejects.toMatchObject(refused);
    await expect(addGroupToProject(db, ada, id, crypto.randomUUID(), "member")).rejects.toMatchObject(refused);
    await expect(moveProjectToFolder(db, ada, id, folder.id)).rejects.toMatchObject(refused);
    await expect(updateProjectDetails(db, ada, id, { name: "Anders", description: "" })).rejects.toMatchObject(refused);
    await expect(archiveProject(db, ada, id)).rejects.toMatchObject(refused);
    await expect(completeProject(db, ada, id, {})).rejects.toMatchObject(refused);
    await expect(deleteProject(db, ada, id, "P", ".")).rejects.toMatchObject(refused);
    // The database holds the line even if a future write path forgets the check.
    await expect(db.update(projects).set({ folderId: folder.id }).where(eq(projects.id, id))).rejects.toThrow();
  });

  it("is not listed as a project and leaves project keys unique", async () => {
    const ada = await makeActor("ada@example.com");
    await ensurePersonalProject(db, ada);
    await makeProject(ada, "WEB");
    expect((await listProjectOverview(db, ada, "2035-01-01")).map((p) => p.key)).toEqual(["WEB"]);
    expect((await listCapturableProjects(db, ada)).map((p) => p.key)).toEqual(["WEB"]);
    expect((await listProjectsForUser(db, ada)).map((p) => p.key)).toEqual(["P", "WEB"]);
    await expect(createProject(db, ada, { name: "Doppelt", key: "WEB" })).rejects.toMatchObject({ code: "KEY_TAKEN" });
  });

  it("keeps every personal task mine: subtasks, repetitions and restored ones", async () => {
    const ada = await makeActor("ada@example.com");
    const { id: projectId } = await ensurePersonalProject(db, ada);
    const root = await createTask(db, ada, { projectId, title: "Miete" });
    await createTask(db, ada, { projectId, parentId: root.id, title: "Beleg ablegen" });
    await updateTask(db, ada, root.id, root.updatedAt.toISOString(), { dueDate: "2035-01-31", recurrence: "monthly" });
    await expect(setTaskAssignees(db, ada, root.id, [])).rejects.toMatchObject({ code: "VALIDATION" });
    await completeTask(db, ada, root.id);
    expect((await listMyWork(db, ada)).map((t) => [t.title, t.dueDate])).toEqual([["Beleg ablegen", null], ["Miete", "2035-02-28"]]);
    await deleteTask(db, ada, root.id);
    const [entry] = await listTrash(db, ada);
    await restoreTasks(db, ada, projectId, entry.id);
    expect(await db.select().from(taskAssignees)).toHaveLength(3);
    expect(await db.select().from(tasks)).toHaveLength(3);
  });

  it("plans time blocks and only enters the calendar feed when private entries are included", async () => {
    const ada = await makeActor("ada@example.com");
    const task = await createMyTask(db, ada, note("Steuer", "2035-02-03"));
    const { id: projectId } = await ensurePersonalProject(db, ada);
    const slot = { projectId, startsAt: "2035-02-01T10:00", endsAt: "2035-02-01T11:00" };
    await saveAppointment(db, ada, { ...slot, personal: true, taskId: task.id, title: "Block" });
    await saveAppointment(db, ada, { ...slot, title: "Arzttermin" });
    expect(await listAppointments(db, ada, { mine: true })).toHaveLength(2);
    const shared = await readFeed(db, await createFeed(db, ada, false));
    for (const text of ["Steuer", "Block", "Arzttermin"]) expect(shared).not.toContain(text);
    const complete = await readFeed(db, await createFeed(db, ada, true));
    for (const text of ["Steuer", "Block", "Arzttermin"]) expect(complete).toContain(text);
  });
});
