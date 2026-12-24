import { expect, test } from "@playwright/test";
import { choose, closeTask, createProjectViaUi, login } from "./fixtures";

test("finishes a repeating task, saves a project template and downloads the new list", async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  const board = await createProjectViaUi(page, "Vorlagenquelle", "VOR");
  await page.goto(board.replace(/\/board$/, "/list"));
  const input = page.getByLabel("Neue Aufgabe", { exact: true });
  await input.fill("Lager prüfen");
  await input.press("Enter");
  await page.getByRole("link", { name: "Lager prüfen" }).click();
  const panel = page.getByRole("dialog", { name: /Aufgabe VOR-1/ });
  await panel.getByLabel("Fällig").fill("2035-01-31");
  await panel.getByLabel("Fällig").press("Enter");
  await choose(panel.getByLabel("Wiederholt", { exact: true }), "Monatlich");
  await choose(panel.getByLabel("Status", { exact: true }), "Fertig");
  await panel.getByText(/Verlauf \(/).click();
  await expect(panel.getByText(/Folgeaufgabe 2 angelegt/)).toBeVisible();
  await closeTask(page);
  await expect(page.getByRole("table")).toContainText("VOR-2");
  await page.goto(board.replace(/\/board$/, "/settings"));
  await page.getByLabel("Vorlagenname").fill("Lagerstandard");
  await page.getByRole("button", { name: "Als Vorlage speichern" }).click();
  await expect(page.getByText("Lagerstandard · 2 Aufgaben")).toBeVisible();
  await page.getByRole("button", { name: "Neues Projekt" }).click();
  const create = page.getByRole("dialog", { name: "Neues Projekt" });
  await create.getByLabel("Name", { exact: true }).fill("Aus Vorlage");
  await create.getByLabel("Kürzel").fill("KOP");
  await choose(create.getByLabel("Projektvorlage"), "Lagerstandard");
  await create.getByLabel("Projektstart").fill("2036-04-01");
  await create.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("heading", { name: "Aus Vorlage" })).toBeVisible();
  await page.getByRole("link", { name: "Liste", exact: true }).click();
  await expect(page.getByRole("table")).toContainText("KOP-2");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  for (const [label, ext] of [["Excel", "xlsx"], ["CSV", "csv"]]) {
    const link = page.getByRole("link", { name: label, exact: true });
    const download = page.waitForEvent("download");
    await link.click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`KOP-Aufgaben.${ext}`);
    expect(await file.failure()).toBeNull();
  }
});

test("shows personal workload and issues and revokes an iCal link without cookies", async ({ page, request }) => {
  await login(page);
  await page.getByRole("link", { name: "Dashboard", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Mein Dashboard" })).toBeVisible();
  const week = page.getByRole("region", { name: "Wochenplanung" });
  await expect(week.getByRole("link")).toHaveCount(7);
  await page.screenshot({ path: test.info().outputPath("dashboard.png"), fullPage: true });
  await week.getByRole("link").first().click();
  await page.getByRole("button", { name: "iCal-Abo" }).click();
  await page.getByRole("button", { name: "Abo-Link erstellen" }).click();
  const url = await page.getByLabel("Abonnement-Link").inputValue();
  const response = await request.get(url);
  expect(response.headers()["content-type"]).toContain("text/calendar");
  expect(await response.text()).toContain("BEGIN:VCALENDAR");
  await page.getByRole("button", { name: "Link widerrufen" }).click();
  await expect(page.getByText("Abo-Link widerrufen")).toBeVisible();
  expect((await request.get(url)).status()).toBe(404);
});
