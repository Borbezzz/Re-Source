import { addSource, enterRequest, researchCapability } from "./studio-helpers.ts";
import { test, expect } from "@playwright/test";
import { fileURLToPath } from "node:url";

test.use({ channel: process.env.RESOURCE_BROWSER_CHANNEL || undefined, headless: !process.env.RESOURCE_HEADED });
// A tiny independent assembly keeps these provider checks separate from the large turbine render tests.
const archive = fileURLToPath(new URL("../../tests/fixtures/pump-seal.zip", import.meta.url));

test("manual research shows saved sources without claiming live provider calls", async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await researchCapability(page);
  await page.goto("/");
  await page.locator('input[type="file"]').first().setInputFiles(archive);
  await page.getByRole("button", { name: "Confirm and open assembly", exact: true }).click();
  await page.getByRole("button", { name: "Rotor seal", exact: true }).click();
  await page.getByRole("button", { name: /^Change supplier/ }).click();
  await enterRequest(page);
  await addSource(page);
  const output = page.getByRole("region", { name: "Stage output" });
  await page.locator('[data-step="discover"] > button').click();
  await expect(output).toContainText("Not configured");
  await expect(output).toContainText("Buyer sources");
  await expect(page.locator('[data-step="discover"] > button')).toHaveAttribute("data-status", "skipped");
  await page.screenshot({ path: info.outputPath("manual-workflow.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-step="extract"] > button').click();
  const inspector = page.getByRole("complementary", { name: "Source evidence details" });
  await expect(inspector).toContainText("supplier confirmation");
  await expect(inspector).toHaveCSS("opacity", "1");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const titleBox = await page.locator(".fl-bar-title").boundingBox();
  const controlsBox = await page.locator(".fl-bar .fl-modes").boundingBox();
  expect(titleBox!.x + titleBox!.width).toBeLessThanOrEqual(controlsBox!.x);
  await page.screenshot({ path: info.outputPath("manual-workflow-mobile.png") });
  expect(errors).toEqual([]);
});

test("a failed live request retains a manual path without inventing results", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await researchCapability(page, true);
  await page.goto("/");
  await page.locator('input[type="file"]').first().setInputFiles(archive);
  await page.getByRole("button", { name: "Confirm and open assembly", exact: true }).click();
  await page.getByRole("button", { name: "Rotor seal", exact: true }).click();
  await page.getByRole("button", { name: /^Change supplier/ }).click();
  await enterRequest(page);
  let mode = "";
  await page.route("**/investigations", async route => {
    mode = route.request().postDataJSON().mode;
    await route.fulfill({ status: 503, json: { detail: "Search service unavailable" } });
  });
  await page.getByRole("button", { name: "Find suppliers", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Search service unavailable");
  expect(mode).toBe("live");
  await expect(page.getByLabel("Source URL")).toBeVisible();
  await expect(page.getByRole("button", { name: "Select supplier" })).toHaveCount(0);
});
