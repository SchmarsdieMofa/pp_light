import { expect, test } from "@playwright/test";
import { login } from "./fixtures";

test("works on a phone: drawer navigation, board and full-screen task panel", async ({ page }) => {
  await login(page);
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" });
  await expect(nav).toBeHidden();
  await page.getByRole("button", { name: "Menü öffnen" }).click();
  await expect(nav).toBeVisible();

  await page.getByRole("button", { name: "Neues Projekt" }).click();
  await page.getByLabel("Name").fill("Mobil-Test");
  await page.getByLabel("Kürzel").fill("mob");
  await page.getByRole("button", { name: "Anlegen" }).click();
  await expect(page).toHaveURL(/\/board$/);
  const board = page.url();
  await expect(nav).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Projektansichten" }).locator('a[href$="/gantt"]')).toBeHidden();

  const input = page.getByLabel("Neue Aufgabe in Offen");
  await input.fill("Unterwegs prüfen");
  await input.press("Enter");
  await page.getByRole("region", { name: "Offen" }).getByRole("link", { name: /Unterwegs prüfen/ }).click();
  const panel = page.getByRole("dialog", { name: "Aufgabe" });
  await expect(panel.getByLabel("Titel")).toHaveValue("Unterwegs prüfen");
  const box = await panel.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box!.x).toBeLessThanOrEqual(1);
  expect(box!.width).toBeGreaterThanOrEqual(viewport.width - 2);

  const bodyWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(bodyWidth).toBeLessThanOrEqual(viewport.width + 1);
  await panel.getByRole("link", { name: "Schließen" }).click();
  await expect(panel).toBeHidden();
  await page.goto(board.replace(/\/board$/, "/gantt"));
  await expect(page.getByText("Der Gantt-Zeitplan ist ab Tablet-Breite verfügbar.")).toBeVisible();
});

test("the dashboard and trash fit a phone screen and the calendar subscription is reachable", async ({ page }) => {
  await login(page);
  const fits = async () => {
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  };
  await page.getByRole("button", { name: "Menü öffnen" }).click();
  await page.getByRole("link", { name: "Dashboard" }).click();
  const week = page.getByRole("region", { name: "Wochenplanung" });
  await expect(week).toBeVisible();
  await fits();
  await page.screenshot({ path: test.info().outputPath("mobile-dashboard.png"), fullPage: true });
  await week.getByRole("link").first().click();
  await page.getByRole("button", { name: "iCal-Abo" }).click();
  await expect(page.getByRole("dialog", { name: "Kalender abonnieren" })).toBeVisible();
  await fits();
  await page.goto("/trash");
  await expect(page.getByRole("heading", { name: "Papierkorb" })).toBeVisible();
  await fits();
});
