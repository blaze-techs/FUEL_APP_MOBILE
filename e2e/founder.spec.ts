/** The door of the Founder Console. What is behind it needs a real founder. */
import { test, expect } from "@playwright/test";

test.describe("Founder Page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/#/founder");
  });

  test("asks who you are", async ({ page }) => {
    await expect(
      page.getByRole("heading", { name: /Founder Access/i }),
    ).toBeVisible();
    await expect(page.getByPlaceholder("Email or sign-in name")).toBeVisible();
    await expect(page.getByPlaceholder("Password")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Sign in", exact: true }),
    ).toBeVisible();
  });

  test("goes back to the app", async ({ page }) => {
    await page.getByRole("button", { name: /Back to FuelPro/i }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test("does not take empty fields", async ({ page }) => {
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText(/your password/i);
  });

  test("an invented session opens nothing", async ({ page }) => {
    await page.evaluate(() =>
      localStorage.setItem(
        "fuelpro_founder_session",
        JSON.stringify({ active: true, loginTime: Date.now() }),
      ),
    );
    await page.reload();
    await expect(page.getByPlaceholder("Password")).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Founder Console" }),
    ).toHaveCount(0);
  });
});
