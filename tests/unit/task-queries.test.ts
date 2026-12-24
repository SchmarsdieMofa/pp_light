import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { saveAttachment } from "@/server/attachments/service";
import { addChecklistItem, setChecklistItemDone } from "@/server/checklists/service";
import { createComment } from "@/server/comments/service";
import { createLabel } from "@/server/labels/service";
import { createPhase } from "@/server/phases/service";
import { getTaskDetail, listProjectTasks } from "@/server/tasks/queries";
import { setTaskAssignees, setTaskLabels } from "@/server/tasks/relations";
import { createTask, updateTask } from "@/server/tasks/service";
import { resetDb, testDb } from "../helpers/db";
import { addMember, makeActor, makeProject } from "../helpers/fixtures";

async function setup() {
  const ada = await makeActor("ada@example.com");
  const mia = await makeActor("mia@example.com");
  const p = await makeProject(ada, "QRY");
  await addMember(p.project.id, mia, "member");
  const design = await createLabel(testDb, ada, { projectId: p.project.id, name: "Design", color: "#a855f7" });
  const logo = await createTask(testDb, ada, { projectId: p.project.id, title: "Logo 100% fertig" });
  const header = await createTask(testDb, ada, { projectId: p.project.id, title: "Header_bauen" });
  const footer = await createTask(testDb, ada, { projectId: p.project.id, title: "Footer" });
  const sub = await createTask(testDb, ada, { projectId: p.project.id, title: "Unter", parentId: logo.id });
  await updateTask(testDb, ada, sub.id, sub.updatedAt.toISOString(), { statusId: p.done.id });
  await createTask(testDb, ada, { projectId: p.project.id, title: "Unter 2", parentId: logo.id });
  await setTaskAssignees(testDb, ada, header.id, [mia.id]);
  await setTaskLabels(testDb, ada, logo.id, [design.id]);
  const item = await addChecklistItem(testDb, ada, logo.id, "A");
  await addChecklistItem(testDb, ada, logo.id, "B");
  await setChecklistItemDone(testDb, ada, item.id, true);
  const h = await updateTask(testDb, ada, header.id, header.updatedAt.toISOString(), { priority: "urgent", dueDate: "2026-10-01" });
  await updateTask(testDb, ada, footer.id, footer.updatedAt.toISOString(), { priority: "low", dueDate: "2026-09-01" });
  return { ada, mia, ...p, design, logo, header: h, footer, sub };
}

describe("listProjectTasks", () => {
  beforeEach(resetDb);

  it("lists tasks and subtasks with status, assignees, labels, parent and progress", async () => {
    const { project, mia, logo: logoTask } = await setup();
    const rows = await listProjectTasks(testDb, project.id);
    expect(rows.map((r) => r.title)).toEqual(["Logo 100% fertig", "Unter", "Unter 2", "Header_bauen", "Footer"]);
    const [logo, sub, , header] = rows;
    expect(logo.parent).toBeNull();
    expect(sub.parent).toEqual({ id: logoTask.id, path: logoTask.path, title: "Logo 100% fertig" });
    expect(logo.key).toBe("QRY");
    expect(logo.subtasks).toEqual({ done: 1, total: 2 });
    expect(logo.checklist).toEqual({ done: 1, total: 2 });
    expect(logo.labels.map((l) => l.name)).toEqual(["Design"]);
    expect(header.assignees).toEqual([{ id: mia.id, name: "mia" }]);
    expect(header.status.name).toBe("Offen");
  });

  it("filters by assignee, label, priority and status", async () => {
    const { project, mia, design, done } = await setup();
    const titles = async (f: Parameters<typeof listProjectTasks>[2]) =>
      (await listProjectTasks(testDb, project.id, f)).map((r) => r.title);
    expect(await titles({ assigneeId: mia.id })).toEqual(["Header_bauen"]);
    expect(await titles({ labelId: design.id })).toEqual(["Logo 100% fertig"]);
    expect(await titles({ priority: "low" })).toEqual(["Footer"]);
    expect(await titles({ statusId: done.id })).toEqual(["Unter"]);
  });

  it("searches literally and by number", async () => {
    const { project } = await setup();
    const titles = async (q: string) => (await listProjectTasks(testDb, project.id, { q })).map((r) => r.title);
    expect(await titles("100%")).toEqual(["Logo 100% fertig"]);
    expect(await titles("_")).toEqual(["Header_bauen"]);
    expect(await titles("\\")).toEqual([]);
    expect(await titles("QRY-2")).toEqual(["Header_bauen"]);
    expect(await titles("qry-1.1")).toEqual(["Unter"]);
    expect(await titles("OTHER-2")).toEqual([]);
    expect(await titles("3")).toEqual(["Footer"]);
  });

  it("returns a short description excerpt and supports board order", async () => {
    const { ada, project, logo } = await setup();
    await updateTask(testDb, ada, logo.id, (await getTaskDetail(testDb, ada, logo.id))!.updatedAt, {
      description: "x".repeat(300),
    });
    const rows = await listProjectTasks(testDb, project.id, {}, { field: "position", dir: "asc" });
    expect(rows.find((r) => r.id === logo.id)?.descriptionExcerpt).toHaveLength(140);
    expect(rows.map((r) => r.title)).toEqual(["Logo 100% fertig", "Header_bauen", "Footer", "Unter 2", "Unter"]);
  });

  it("sorts by priority and due date (empty dates last)", async () => {
    const { project } = await setup();
    const titles = async (field: "priority" | "dueDate", dir: "asc" | "desc") =>
      (await listProjectTasks(testDb, project.id, {}, { field, dir })).map((r) => r.title);
    expect(await titles("priority", "desc")).toEqual(["Header_bauen", "Footer", "Logo 100% fertig", "Unter", "Unter 2"]);
    expect(await titles("dueDate", "asc")).toEqual(["Footer", "Header_bauen", "Logo 100% fertig", "Unter", "Unter 2"]);
    expect(await titles("dueDate", "desc")).toEqual(["Header_bauen", "Footer", "Logo 100% fertig", "Unter", "Unter 2"]);
  });

  it("shows, filters and sorts by phase", async () => {
    const { ada, project, logo, header } = await setup();
    const planning = await createPhase(testDb, ada, project.id, { name: "Planung", startDate: null, endDate: null, isMilestone: false });
    const delivery = await createPhase(testDb, ada, project.id, { name: "Lieferung", startDate: null, endDate: null, isMilestone: false });
    await updateTask(testDb, ada, logo.id, logo.updatedAt.toISOString(), { phaseId: delivery.id });
    await updateTask(testDb, ada, header.id, header.updatedAt.toISOString(), { phaseId: planning.id });
    expect((await listProjectTasks(testDb, project.id, { phaseId: planning.id })).map((row) => row.title)).toEqual(["Header_bauen"]);
    const sorted = await listProjectTasks(testDb, project.id, {}, { field: "phase", dir: "asc" });
    expect(sorted.map((row) => [row.title, row.phase?.name])).toEqual([
      ["Logo 100% fertig", "Lieferung"], ["Header_bauen", "Planung"], ["Unter", undefined], ["Unter 2", undefined], ["Footer", undefined],
    ]);
    expect((await getTaskDetail(testDb, ada, logo.id))?.phases.map((phase) => phase.name)).toEqual(["Planung", "Lieferung"]);
  });
});

describe("getTaskDetail", () => {
  beforeEach(resetDb);

  it("returns everything the editor needs", async () => {
    const { ada, logo, design, project } = await setup();
    const detail = await getTaskDetail(testDb, ada, logo.id);
    expect(detail).toMatchObject({
      id: logo.id,
      key: "QRY",
      path: "1",
      projectName: project.name,
      canEdit: true,
      parent: null,
      labelIds: [design.id],
      hintAllSubtasksDone: false,
    });
    expect(detail?.subtasks.map((s) => [s.title, s.isDone])).toEqual([
      ["Unter", true],
      ["Unter 2", false],
    ]);
    expect(detail?.checklist.map((c) => c.text)).toEqual(["A", "B"]);
    expect(detail?.statuses).toHaveLength(4);
    expect(detail?.members.map((m) => m.name)).toEqual(["ada", "mia"]);
    expect(typeof detail?.updatedAt).toBe("string");
  });

  it("shows the parent for subtasks and the done hint once all subtasks are done", async () => {
    const { ada, logo, sub, done } = await setup();
    const subDetail = await getTaskDetail(testDb, ada, sub.id);
    expect(subDetail?.parent).toMatchObject({ id: logo.id, path: "1" });
    const second = (await getTaskDetail(testDb, ada, logo.id))!.subtasks[1];
    const secondTask = await getTaskDetail(testDb, ada, second.id);
    await updateTask(testDb, ada, second.id, secondTask!.updatedAt, { statusId: done.id });
    expect((await getTaskDetail(testDb, ada, logo.id))?.hintAllSubtasksDone).toBe(true);
  });

  it("is read-only for guests and null for outsiders or bad ids", async () => {
    const { project, logo } = await setup();
    const gast = await makeActor("gast@example.com");
    const fremd = await makeActor("fremd@example.com");
    await addMember(project.id, gast, "guest");
    expect((await getTaskDetail(testDb, gast, logo.id))?.canEdit).toBe(false);
    expect((await getTaskDetail(testDb, gast, logo.id))?.canComment).toBe(true);
    expect((await getTaskDetail(testDb, gast, logo.id))?.canUpload).toBe(false);
    expect(await getTaskDetail(testDb, fremd, logo.id)).toBeNull();
    expect(await getTaskDetail(testDb, gast, "kaputt")).toBeNull();
  });

  it("includes comments, attachments, counts and newest-first readable activity", async () => {
    const { ada, project, logo } = await setup();
    const uploadDir = mkdtempSync(join(tmpdir(), "pp-query-"));
    try {
      await createComment(testDb, ada, logo.id, "Bitte prüfen");
      await saveAttachment(testDb, ada, logo.id, {
        name: "plan.pdf", type: "application/pdf", data: new TextEncoder().encode("PDF"),
      }, { uploadDir, maxBytes: 100 });
      const detail = (await getTaskDetail(testDb, ada, logo.id))!;
      expect(detail.comments).toMatchObject([{ body: "Bitte prüfen", authorName: "ada" }]);
      expect(detail.attachments).toMatchObject([{ filename: "plan.pdf", uploaderName: "ada" }]);
      expect(detail.activity[0]).toMatchObject({ actorName: "ada", text: "hat „plan.pdf“ angehängt" });
      expect(detail.activity[1]).toMatchObject({ actorName: "ada", text: "hat kommentiert" });
      expect((await listProjectTasks(testDb, project.id)).find((row) => row.id === logo.id)?.commentCount).toBe(1);
    } finally {
      rmSync(uploadDir, { recursive: true, force: true });
    }
  });
});
