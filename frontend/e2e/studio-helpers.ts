import { expect, type Page } from "@playwright/test";

// These tests must work without spending provider quota, including on connected test hosts.
export async function researchCapability(page: Page, configured = false) {
  await page.route("**/api/v1/products/*/parts", async route => {
    const response = await route.fetch();
    const json = await response.json();
    if (response.ok()) json.capabilities.supplier_discovery = configured ? "linkup_configured" : "manual_sources";
    await route.fulfill({ response, json });
  });
}

export async function enterRequest(page: Page) {
  const date = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  await page.getByLabel("Quantity", { exact: true }).fill("3");
  await page.getByLabel("Required on site by").fill(date);
  await page.getByLabel("Delivery site").fill("Hangar 6, Birmingham");
  await page.getByLabel("Buyer company").fill("Example Engineering");
  await page.getByLabel("Buyer contact").fill("Alex Example");
  await expect(page.locator(".rs-context")).toBeVisible();
  expect(await page.locator(".rs-context").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  return date;
}

export async function addSource(page: Page) {
  await page.getByRole("button", { name: "Add a supplier", exact: true }).click();
  await expect(page.getByRole("button", { name: "Select supplier" })).toHaveCount(0);
  await page.getByLabel("Supplier name").fill("Example Components");
  await page.getByLabel("Source URL").fill("https://example.org/catalogue");
  await page.getByLabel("Notes (optional)").fill("Request traceability records.");
  await page.getByRole("button", { name: "Add supplier", exact: true }).click();
  await expect(page.getByRole("link", { name: "View source" })).toHaveAttribute("href", "https://example.org/catalogue");
  await expect(page.getByRole("article").filter({ hasText: "Example Components" })).toContainText("Unverified");
  // Narrow windows start in the scene view and expose the workflow through a dock.
  const dock = page.getByRole("button", { name: /^Open the agent workflow/ });
  if (await dock.isVisible()) await dock.click();
  await expect(page.getByRole("region", { name: "Sourcing agent workflow" })).toBeVisible();
}
