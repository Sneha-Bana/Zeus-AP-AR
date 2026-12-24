import { expect, test } from "@playwright/test";
import { DEMO_PASSWORD, fillLogin, login } from "./helpers";

test.describe("Authentication", () => {
  test("TC-01 user can sign in with username and password", async ({ page }) => {
    await login(page, "psharma");
    await expect(page).toHaveURL("/");
    await expect(page.locator(".user-card")).toContainText("Priya Sharma");
  });

  test("TC-02 user can sign in with email in mixed case", async ({ page }) => {
    await fillLogin(page, "PSharma@ZeusInc.com", DEMO_PASSWORD);
    await expect(page.getByRole("heading", { name: "AP operations dashboard" })).toBeVisible();
  });

  test("TC-03 wrong password shows an error and clears the password field", async ({ page }) => {
    await fillLogin(page, "psharma", "WrongPass1");
    await expect(page.getByRole("alert")).toContainText("Incorrect username/email or password");
    await expect(page.locator("#login-password")).toHaveValue("");
  });

  test("TC-04 account is locked after 5 failed attempts", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Username or email").fill("jsmith");
    for (let i = 1; i <= 5; i++) {
      await page.locator("#login-password").fill(`Wrong${i}pass`);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.getByRole("alert")).toBeVisible();
      await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
    }
    await expect(page.getByRole("alert")).toContainText("locked");
  });

  test("TC-05 empty form shows required-field messages", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Enter your username or email")).toBeVisible();
  });

  test("TC-06 user can log out", async ({ page }) => {
    await login(page, "psharma");
    await page.locator(".user-card").click();
    await page.locator(".logout-btn").click();
    await page.locator(".logout-confirm button.danger").click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);
  });

  test("TC-07 forgot password rejects a confirmation that differs only in case", async ({ page }) => {
    await page.goto("/forgot-password");
    await page.getByLabel("Username or email").fill("psharma");
    await page.getByRole("button", { name: "Send verification code" }).click();
    const code = await page.locator(".demo-code code").textContent();
    await page.getByLabel("Verification code").fill(code.trim());
    await page.locator("#fp-new").fill("Newpass123");
    await page.locator("#fp-confirm").fill("NEWPASS123");
    await page.getByRole("button", { name: "Reset password" }).click();
    await expect(page.getByText("Passwords do not match")).toBeVisible();
  });
});
