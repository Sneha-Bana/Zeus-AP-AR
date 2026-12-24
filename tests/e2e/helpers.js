import { expect } from "@playwright/test";

export const DEMO_PASSWORD = "Demo@123";

/** Fill the sign-in form and submit it. */
export async function fillLogin(page, identifier, password) {
  await page.goto("/login");
  await page.getByLabel("Username or email").fill(identifier);
  await page.locator("#login-password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Sign in and wait until the app shell (dashboard) is shown. */
export async function login(page, username = "psharma", password = DEMO_PASSWORD) {
  await fillLogin(page, username, password);
  await expect(page.getByRole("heading", { name: "AP operations dashboard" })).toBeVisible();
}
