import { test, expect } from "@playwright/test";
import { researchCapability } from "./studio-helpers.ts";

test("a buyer without a search key can build and reopen an RFQ for a new product", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await researchCapability(page);
  await page.goto("/#new/upload");
  await page.getByLabel("Product name").fill("Workshop lights");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Continue with your product").click();
  await button("Add part").click();
  await page.getByLabel("Part name").fill("Aluminium housing");
  await page.getByLabel("Quantity", { exact: true }).fill("8");
  await button("Add requirement").click();
  await page.getByLabel("Requirement 1", { exact: true }).fill("IP65");
  await page.getByLabel("I have reviewed these parts").check();
  await button("Confirm parts").click();
  await button("Select all").click();
  await page.getByLabel("Supplier name").fill("Example Workshop");
  await page.getByLabel("Source URL").fill("https://example.org/housings");
  await button("Add supplier").click();
  await button("Choose this candidate").click();
  await button("Prepare sourcing package").click();
  for (const text of ["IP65", "8 units", "Example Workshop", "Aluminium housing"]) {
    await expect(page.locator(".pf-rfq")).toContainText(text);
  }
  await page.getByLabel("I reviewed the package").check();
  await button("Approve reviewed package").click();
  await expect(page.getByText(/Review recorded.*No enquiry has been sent/)).toBeVisible();
  await page.reload();
  await page.getByText("Read the approved sourcing package").click();
  await expect(page.locator(".pf-rfq")).toContainText("IP65");
  await expect(page.locator(".pf-simulation")).toHaveCount(0);
});
