import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { saveAppointment } from "../../src/server/appointments/service";
import { createDb } from "../../src/server/db/client";
import { users } from "../../src/server/db/schema";
import { createMyTask } from "../../src/server/my-work/service";
import { createProject } from "../../src/server/projects/service";
import { askQuestion, resolveQuestion } from "../../src/server/questions/service";
import { createTask } from "../../src/server/tasks/service";
import { E2E_DATABASE_URL } from "../helpers/test-env";
import { E2E_ADMIN, login } from "./fixtures";

test("search follows the keyboard, resets after navigation and opens decisions and appointments", async ({ page }) => {
  const db = createDb(E2E_DATABASE_URL);
  try {
    const [actor] = await db.select().from(users).where(eq(users.email, E2E_ADMIN.email));
    const project = await createProject(db, actor, { key: "SUCH", name: "Suchtest" });
    const question = await askQuestion(db, actor, project.id, { title: "Wo treffen?", body: "Welcher Raum?" });
    await resolveQuestion(db, actor, question.id, "Im Wintergarten");
    const meeting = await saveAppointment(db, actor, {
      title: "Teambesprechung", projectId: project.id, location: "Wintergarten",
      startsAt: "2030-01-15T12:15", endsAt: "2030-01-15T13:00",
    });
    const preparation = await createMyTask(db, actor, { projectId: project.id, title: "Material sammeln", dueDate: null });
    const block = await saveAppointment(db, actor, {
      title: "Besprechung vorbereiten", projectId: project.id, personal: true, taskId: preparation.id,
      startsAt: "2030-01-15T11:00", endsAt: "2030-01-15T12:00",
    });
    for (let i = 1; i <= 14; i++) {
      await createTask(db, actor, { projectId: project.id, title: `Suchaufgabe ${i}` });
    }

    await login(page);
    await page.getByRole("button", { name: /Suchen Strg/ }).click();
    const search = page.getByRole("combobox", { name: "Suche" });
    await search.fill("Suchaufgabe");
    await expect(page.getByRole("option")).toHaveCount(14);
    for (let i = 0; i < 13; i++) await search.press("ArrowDown");
    const last = page.getByRole("option", { name: /Suchaufgabe 14/, selected: true });
    await expect(last).toBeInViewport({ ratio: 0.9 });
    await search.press("Enter");
    await expect(page.getByLabel("Titel", { exact: true })).toHaveValue("Suchaufgabe 14");

    await page.keyboard.press("Control+k");
    await expect(search).toHaveValue("");
    await expect(page.getByRole("option", { selected: true })).toContainText("Meine Arbeit");
    await search.fill("Wintergarten");
    await search.press("ArrowDown"); // No results yet. A negative selection would block Enter.
    await expect(page.getByRole("option", { selected: true })).toContainText("Wo treffen?");
    await search.press("Enter");
    await expect(page.getByRole("region", { name: "Zusammenfassung" })).toContainText("Im Wintergarten");
    await page.goto("/");
    await page.getByRole("button", { name: /Suchen Strg/ }).click();
    await search.fill("Wintergarten ");
    await page.getByRole("option", { name: /Teambesprechung/ }).click();
    await expect(page).toHaveURL(new RegExp(`/appointments#${meeting.id}$`));
    const target = page.getByRole("listitem").filter({ hasText: "Teambesprechung" });
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport();

    await page.keyboard.press("Control+k");
    await search.fill("Besprechung vorbereiten");
    await page.getByRole("option", { name: /Privat/ }).click();
    await expect(page).toHaveURL(new RegExp(`/appointments#${block.id}$`));
    await expect(page.getByRole("listitem").filter({ hasText: "Besprechung vorbereiten" })).toBeFocused();
  } finally {
    await db.$client.end();
  }
});
