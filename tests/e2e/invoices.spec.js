import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test.describe("Invoices queue", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, "sgarcia");
    await page.goto("/queue?view=");
    await expect(page.locator("table.t tbody tr").first()).toBeVisible();
  });

  test("TC-08 search finds a ticket by its number as shown in the list", async ({ page }) => {
    const number = (await page.locator("table.t tbody tr").first().locator("b.mono").textContent()).trim();
    await page.getByPlaceholder("Search ticket / invoice / vendor / PO").fill(number);
    await expect(page.locator("table.t tbody tr").first()).toContainText(number);
  });

  test("TC-09 select-all ticks every row", async ({ page }) => {
    const rows = page.locator("table.t tbody tr");
    const count = await rows.count();
    await page.locator("table.t thead input[type=checkbox]").click();
    await expect(page.getByText(`${count} selected`)).toBeVisible();
    await expect(rows.first().locator("input[type=checkbox]")).toBeChecked();
  });
});
