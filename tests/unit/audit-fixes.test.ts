import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextDueDate, seriesDay } from "@/lib/recurrence";
import { config } from "@/proxy";
import { deleteAttachment, saveAttachment } from "@/server/attachments/service";
import { authorizeCredentials } from "@/server/auth/credentials";
import { ipKey, lockedFor, LOGIN_LIMITS, recordFailure } from "@/server/auth/throttle";
import { createComment, deleteComment } from "@/server/comments/service";
import { attachments, authTokens, comments, mailOutbox, notifications, statuses, taskAssignees, tasks, users } from "@/server/db/schema";
import { addFolderGroup, createFolder, moveProjectToFolder } from "@/server/folders/service";
import { addGroupMember, createGroup, deleteGroup, removeGroupMember } from "@/server/groups/service";
import { sendMail } from "@/server/mail/service";
import { removeMember } from "@/server/members/service";
import { completeTask, createMyTask, reopenTask } from "@/server/my-work/service";
import { sendPendingDigests, sendPendingOutbox } from "@/server/notifications/digest";
import { createDueReminders, listNotifications } from "@/server/notifications/service";
import { archiveProject } from "@/server/projects/lifecycle";
import { listStatuses } from "@/server/projects/service";
import { createStatus } from "@/server/statuses/service";
import { setTaskAssignees } from "@/server/tasks/relations";
import { updateTask } from "@/server/tasks/service";
import { changeOwnPassword } from "@/server/users/account";
import { requestPasswordReset, setUserActive } from "@/server/users/invitations";
import { createUser } from "@/server/users/service";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetDb, testDb as db } from "../helpers/db";
import { addMember, makeActor, makeProject } from "../helpers/fixtures";

vi.mock("@/server/mail/service", () => ({ sendMail: vi.fn() }));

describe("audit fixes", () => {
  beforeEach(async () => {
    await resetDb();
    vi.mocked(sendMail).mockReset();
  });

  it("keeps uploads away from the proxy, which cuts bodies at 10 MB, but nothing else", () => {
    const matches = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);
    expect(matches("/api/tasks/7b1c/attachments")).toBe(false);
    for (const path of ["/", "/login", "/tasks/7b1c", "/api/attachments/7b1c", "/api/tasks"]) expect(matches(path)).toBe(true);
  });

  it("keeps comments and files of an archived project, even from their authors", async () => {
    const ada = await makeActor("ada@example.com");
    const { project } = await makeProject(ada, "ARC");
    const task = await createMyTask(db, ada, { projectId: project.id, title: "Alt", dueDate: "2026-01-01" });
    const comment = await createComment(db, ada, task.id, "Bleibt");
    const uploadDir = await mkdtemp(join(tmpdir(), "pp-audit-"));
    const file = await saveAttachment(db, ada, task.id, { name: "a.txt", type: "text/plain", data: new TextEncoder().encode("a") }, { uploadDir, maxBytes: 100 });
    await archiveProject(db, ada, project.id);
    await expect(deleteComment(db, ada, comment.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(deleteAttachment(db, ada, file.id, uploadDir)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await db.select().from(comments)).toHaveLength(1);
    expect(await db.select().from(attachments)).toHaveLength(1);
    expect(await readdir(uploadDir)).toHaveLength(1);
    // Nobody can finish that task any more, so nobody is reminded of it either.
    expect(await createDueReminders(db)).toBe(0);
  });

  it("drops assignments when access came through a group in a folder", async () => {
    const ada = await makeActor("ada@example.com", "admin");
    const mia = await makeActor("mia@example.com");
    const tom = await makeActor("tom@example.com");
    const { project } = await makeProject(ada, "FLD");
    const folder = await createFolder(db, ada, "Bereich");
    await moveProjectToFolder(db, ada, project.id, folder.id);
    const group = await createGroup(db, ada, "Team");
    for (const person of [mia, tom]) await addGroupMember(db, ada, group.id, person.id);
    await addFolderGroup(db, ada, folder.id, group.id, "member");
    const task = await createMyTask(db, ada, { projectId: project.id, title: "Gemeinsam", dueDate: null });
    await setTaskAssignees(db, ada, task.id, [ada.id, mia.id, tom.id]);
    await removeGroupMember(db, ada, group.id, mia.id);
    expect((await db.select().from(taskAssignees)).map((row) => row.userId).sort()).toEqual([ada.id, tom.id].sort());
    await deleteGroup(db, ada, group.id);
    expect((await db.select().from(taskAssignees)).map((row) => row.userId)).toEqual([ada.id]);
  });

  it("does not let simultaneous guesses slip past the account lock", async () => {
    await createUser(db, { email: "ada@example.com", name: "Ada", password: "richtig-richtig" });
    const guess = () => authorizeCredentials(db, { email: "ada@example.com", password: "falsch" }, "10.0.0.1");
    const results = await Promise.all(Array.from({ length: 20 }, guess));
    expect(results.filter((result) => result === null)).toHaveLength(LOGIN_LIMITS.email);
    expect(await guess()).toMatchObject({ locked: true });
  });

  it("limits simultaneous guesses per address too, without charging successful logins", async () => {
    await createUser(db, { email: "ok@example.com", name: "Ok", password: "richtig-geheim-1" });
    const login = (email: string, password: string) => authorizeCredentials(db, { email, password }, "10.0.0.9");
    // Correct logins never use up the limit, however many people share the address.
    for (let i = 0; i < LOGIN_LIMITS.ip + 2; i++) expect(await login("ok@example.com", "richtig-geheim-1")).toHaveProperty("user");
    const results = await Promise.all(Array.from({ length: LOGIN_LIMITS.ip * 2 }, (_, i) => login(`opfer${i}@example.com`, "falsch-geraten-1")));
    expect(results.filter((r) => r === null)).toHaveLength(LOGIN_LIMITS.ip);
    expect(await login("ok@example.com", "richtig-geheim-1")).toHaveProperty("locked", true);
  }, 30_000);

  it("limits simultaneous guesses of the current password", async () => {
    const user = await createUser(db, { email: "ada@example.com", name: "Ada", password: "richtig-geheim-1" });
    const results = await Promise.allSettled(Array.from({ length: 12 }, () =>
      changeOwnPassword(db, { id: user.id, name: user.name, role: user.role, email: user.email }, "falsch-geraten-1", "ganz-neues-geheimnis")));
    const codes = results.map((r) => (r.status === "rejected" ? r.reason.code : "ok"));
    expect(codes.filter((c) => c === "VALIDATION")).toHaveLength(LOGIN_LIMITS.email);
    expect(codes.filter((c) => c === "FORBIDDEN")).toHaveLength(12 - LOGIN_LIMITS.email);
  }, 30_000);

  it("replaces a waiting reset mail by a newer one and never sends an expired link", async () => {
    await createUser(db, { email: "ada@example.com", name: "Ada", password: "richtig-geheim-1" });
    await requestPasswordReset(db, "ada@example.com");
    const [first] = await db.select().from(mailOutbox);
    await db.update(authTokens).set({ createdAt: new Date(Date.now() - 6 * 60_000) });
    await requestPasswordReset(db, "ada@example.com");
    const waiting = await db.select().from(mailOutbox);
    expect(waiting).toHaveLength(1);
    expect(waiting[0].id).not.toBe(first.id);
    expect(await sendPendingOutbox(db, new Date(Date.now() + 61 * 60_000))).toBe(0);
    expect(sendMail).not.toHaveBeenCalled();
    expect((await db.select().from(mailOutbox))[0]).toMatchObject({ body: "", sentAt: null, failedAt: expect.any(Date) });
  });

  it("counts failures from the first one on, so rare typos never lock a shared address", async () => {
    const start = Date.parse("2026-10-01T08:00:00Z");
    const at = (minutes: number) => new Date(start + minutes * 60_000);
    for (let i = 0; i < 40; i++) await recordFailure(db, ipKey("10.0.0.1"), LOGIN_LIMITS.ip, at(i * 5));
    expect(await lockedFor(db, [ipKey("10.0.0.1")], at(200))).toBe(0);
    for (let i = 0; i < 20; i++) await recordFailure(db, ipKey("10.0.0.2"), LOGIN_LIMITS.ip, at(i / 10));
    expect(await lockedFor(db, [ipKey("10.0.0.2")], at(3))).toBeGreaterThan(0);
  });

  it("ends sessions on deactivation, reports projects without an owner and does not count inactive owners", async () => {
    const root = await makeActor("root@example.com", "admin");
    const ada = await makeActor("ada@example.com");
    const mia = await makeActor("mia@example.com");
    const { project } = await makeProject(ada, "OWN");
    await createMyTask(db, ada, { projectId: null, title: "Privat", dueDate: null });
    await addMember(project.id, mia, "owner");
    expect(await setUserActive(db, root, mia.id, false)).toEqual({ withoutOwner: 0 });
    expect((await db.select().from(users).where(eq(users.id, mia.id)))[0].sessionVersion).toBe(1);
    await expect(removeMember(db, ada, project.id, ada.id)).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await setUserActive(db, root, ada.id, false)).toEqual({ withoutOwner: 1 });
  });

  it("keeps the day of a monthly series through short months", async () => {
    expect(seriesDay("2027-01-30")).toBe(30);
    expect(seriesDay("2027-02-28", 30)).toBe(30);
    expect(seriesDay("2027-02-28")).toBe(31);
    expect(seriesDay("2027-03-05", 30)).toBe(5);
    expect(nextDueDate("2027-02-28", "monthly", "2027-02-01", 30)).toBe("2027-03-30");
    const ada = await makeActor("ada@example.com");
    const { project } = await makeProject(ada, "SER");
    const { id } = await createMyTask(db, ada, { projectId: project.id, title: "Miete", dueDate: "2035-01-30" });
    const [first] = await db.select().from(tasks).where(eq(tasks.id, id));
    await updateTask(db, ada, id, first.updatedAt.toISOString(), { recurrence: "monthly" });
    for (let i = 0; i < 3; i++) {
      const [open] = await db.select().from(tasks).where(eq(tasks.recurrence, "monthly"));
      await completeTask(db, ada, open.id);
    }
    expect((await db.select().from(tasks).orderBy(tasks.number)).map((task) => task.dueDate)).toEqual(["2035-01-30", "2035-02-28", "2035-03-30", "2035-04-30"]);
  });

  it("undoes into the column the task came from, if it is still open", async () => {
    const ada = await makeActor("ada@example.com");
    const { project, statuses: columns, open, done } = await makeProject(ada, "UND");
    const { id } = await createMyTask(db, ada, { projectId: project.id, title: "Prüfen", dueDate: null });
    const [task] = await db.select().from(tasks);
    const review = columns.find((column) => column.name === "Review")!;
    await updateTask(db, ada, id, task.updatedAt.toISOString(), { statusId: review.id });
    const { previousStatusId } = await completeTask(db, ada, id);
    await reopenTask(db, ada, id, previousStatusId);
    expect((await db.select().from(tasks))[0].statusId).toBe(review.id);
    await completeTask(db, ada, id);
    await reopenTask(db, ada, id, done.id);
    expect((await db.select().from(tasks))[0].statusId).toBe(open.id);
  });

  it("mails no notice that was already read and finds unread ones behind newer read ones", async () => {
    const ada = await makeActor("ada@example.com");
    const notice = (n: number, readAt: Date | null) => ({ userId: ada.id, type: "comment", message: `Nr. ${n}`, eventKey: `n${n}`, readAt, createdAt: new Date(Date.UTC(2026, 9, 1, 8, n)) });
    await db.insert(notifications).values([notice(0, null), ...Array.from({ length: 25 }, (_, i) => notice(i + 1, new Date()))]);
    expect((await listNotifications(db, ada, 5, { unreadOnly: true })).map((n) => n.message)).toEqual(["Nr. 0"]);
    expect(await sendPendingDigests(db)).toBe(1);
    expect(vi.mocked(sendMail).mock.calls[0][2]).toContain("Nr. 0");
    expect(vi.mocked(sendMail).mock.calls[0][2]).not.toContain("Nr. 1");
  });

  it("gives columns created at the same time different places and refuses the same name twice", async () => {
    const ada = await makeActor("ada@example.com");
    const { project } = await makeProject(ada, "COL");
    const add = (name: string) => createStatus(db, ada, project.id, { name, color: "#ef4444", isDone: false });
    await Promise.all(["A", "B", "C"].map(add));
    const all = await listStatuses(db, project.id);
    expect(new Set(all.map((column) => column.position)).size).toBe(all.length);
    const twice = await Promise.allSettled([add("D"), add("D")]);
    expect(twice.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(await db.select().from(statuses).where(eq(statuses.name, "D"))).toHaveLength(1);
  });
});
