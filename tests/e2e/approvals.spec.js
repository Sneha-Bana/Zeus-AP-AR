import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test.describe("Approvals", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, "mreyes");
    await page.goto("/approvals");
    await expect(page.getByRole("heading", { name: /Pending \(\d+\)/ })).toBeVisible();
  });

  test("TC-12 approving an invoice shows an Approved message", async ({ page }) => {
    await page.getByRole("button", { name: "Approve", exact: true }).first().click();
    await expect(page.locator(".toast")).toHaveText("Approved");
  });

  test("TC-13 rejecting without a comment is blocked", async ({ page }) => {
    await page.getByRole("button", { name: "Reject", exact: true }).first().click();
    await expect(page.locator(".toast")).toHaveText("A rejection reason is required");
  });

  test("TC-14 rejecting with a comment shows a Rejected message", async ({ page }) => {
    await page.getByPlaceholder("Comment (required to reject)").first().fill("Wrong cost centre");
    await page.getByRole("button", { name: "Reject", exact: true }).first().click();
    await expect(page.locator(".toast")).toHaveText("Rejected");
  });
});
