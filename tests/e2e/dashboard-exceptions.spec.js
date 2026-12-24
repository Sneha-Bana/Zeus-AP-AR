import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test.describe("Dashboard and exception hub", () => {
  test.beforeEach(async ({ page }) => { await login(page, "sgarcia"); });

  test("TC-10 Open exceptions KPI equals the exception hub total", async ({ page }) => {
    const kpi = page.locator(".card.kpi", { hasText: "Open exceptions" }).locator(".value");
    const dashboardTotal = Number(await kpi.textContent());

    await page.goto("/exceptions");
    const values = await page.locator(".catcard .value").allTextContents();
    const hubTotal = values.reduce((s, v) => s + Number(v), 0);
    expect(dashboardTotal).toBe(hubTotal);
  });

  test("TC-11 clicking a selected category card again clears the filter", async ({ page }) => {
    await page.goto("/exceptions");
    const rows = page.locator("table.t tbody tr");
    await expect(rows.first()).toBeVisible();
    const all = await rows.count();
    const card = page.locator(".catcard").filter({ has: page.locator(".value:not(:text-is('0'))") }).first();
    await card.click();
    await expect(card).toHaveClass(/sel/);
    await card.click();
    await expect(card).not.toHaveClass(/sel/);
    await expect(rows).toHaveCount(all);
  });
});
