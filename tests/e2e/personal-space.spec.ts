import { expect, test } from "@playwright/test";
import { choose, closeTask, createProjectViaUi, E2E_MEMBER, login } from "./fixtures";

test("personal tasks need no project, stay private and keep the project choice in quick capture", async ({ page }) => {
  await login(page, E2E_MEMBER.email, E2E_MEMBER.password);
  const capture = page.getByRole("form", { name: "Aufgabe für mich anlegen" });
  const title = capture.getByLabel("Neue Aufgabe für mich");

  // Without a project: "Persönlich" is preselected.
  await expect(capture.getByLabel("Projekt")).toHaveText("Persönlich");
  await expect(capture.getByText("nur für dich sichtbar")).toBeVisible();
  await title.fill("Zahnarzt anrufen");
  await title.press("Enter");
  await expect(page.getByText("P-1 angelegt")).toBeVisible();
  await expect(page.getByRole("link", { name: /Zahnarzt anrufen/ })).toContainText("Persönlich");

  // The same form still captures into a project and remembers the choice.
  await createProjectViaUi(page, "Teamprojekt", "tmp");
  await page.goto("/");
  await choose(capture.getByLabel("Projekt"), "Teamprojekt");
  await expect(capture.getByText("wird dir zugewiesen")).toBeVisible();
  await title.fill("Angebot schreiben");
  await title.press("Enter");
  await expect(page.getByText("TMP-1 angelegt")).toBeVisible();
  await page.reload();
  await expect(capture.getByLabel("Projekt")).toHaveText("Teamprojekt");

  // The space itself: board, list and Gantt, but nothing that needs other people.
  const sidebar = page.getByRole("navigation", { name: "Hauptnavigation" });
  await sidebar.getByRole("link", { name: "Persönlich", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Persönlich" })).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Persönliche Ansichten" });
  await expect(tabs.getByRole("link", { name: "Liste" })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Fragen" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /anpinnen/i })).toHaveCount(await sidebar.getByRole("button", { name: /anpinnen/i }).count());
  const url = page.url();
  await page.keyboard.press("4");
  await expect(page).toHaveURL(url);

  await page.getByLabel("Neue Aufgabe in Offen").fill("Keller aufräumen");
  await page.getByLabel("Neue Aufgabe in Offen").press("Enter");
  await page.getByRole("region", { name: "Offen" }).getByRole("link", { name: /Keller aufräumen/ }).click();
  const task = page.getByRole("dialog", { name: "Aufgabe P-2" });
  await expect(task.getByLabel("Priorität", { exact: true })).toBeVisible();
  await expect(task.getByText("Zuständige", { exact: true })).toHaveCount(0);
  await closeTask(page);

  await tabs.getByRole("link", { name: "Einstellungen" }).click();
  await expect(page.getByRole("region", { name: "Board-Spalten" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Mitglieder" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Gefahrenzone" })).toHaveCount(0);

  // Not a project in the overview; both tasks are in "Meine Arbeit".
  await page.goto("/projects");
  await expect(page.getByRole("region", { name: "Projektliste" }).getByText("Persönlich", { exact: true })).toHaveCount(0);
  await page.goto("/");
  await expect(page.getByRole("link", { name: /Keller aufräumen/ })).toBeVisible();

  // Nobody else gets in.
  await page.context().clearCookies();
  await login(page);
  await page.goto(url);
  await expect(page.getByRole("heading", { name: "Seite nicht gefunden" })).toBeVisible();
});
