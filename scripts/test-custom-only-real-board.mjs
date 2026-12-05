// Run against two isolated, real bd projects: one with custom statuses and one without.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const { SCOTTY_CUSTOM_BOARD_URL: customUrl, SCOTTY_PLAIN_BOARD_URL: plainUrl,
  SCOTTY_BROWSER_EXECUTABLE: executablePath } = process.env;
assert.ok(customUrl && plainUrl, "Set both fixture-board URLs (without query parameters)");
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 1650, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const columns = page.locator("[data-board-column-id]");
  const ids = () => columns.evaluateAll((els) => els.map((el) => el.getAttribute("data-board-column-id")));

  await page.goto(customUrl + "?view=board&columns=custom");
  await columns.first().waitFor();
  await page.getByRole("checkbox", { name: "Custom statuses only" }).waitFor();
  const only = await ids();
  assert.ok(only.length > 0 && only.every((id) => id.startsWith("status:")), "only custom columns");
  assert.ok(await page.locator("[data-keyboard-bead-id]").count() > 0, "real cards are visible");

  await page.getByRole("checkbox", { name: "Custom statuses only" }).uncheck();
  await page.locator('[data-board-column-id="ready"]').waitFor();
  assert.ok((await ids()).includes("ready"), "built-in columns return with the option off");
  await page.goBack();
  await page.waitForFunction(() => window.location.search.includes("columns=custom") &&
    !document.querySelector('[data-board-column-id="ready"]'));
  assert.deepEqual(await ids(), only, "browser Back restores the custom layout");

  await page.goto(plainUrl + "?view=board&columns=custom");
  await page.locator('[data-board-column-id="ready"]').waitFor();
  await page.getByText("Built-in status fixture", { exact: true }).waitFor();
  assert.ok(!(await ids()).some((id) => id.startsWith("status:")), "ordinary projects keep the usual columns");
  assert.equal(await page.getByRole("checkbox", { name: "Custom statuses only" }).count(), 0);
  assert.deepEqual(errors, []);
  console.log(`PASS: ${only.length} custom columns, toggle and browser Back, real cards, and classic fallback`);
} finally {
  await browser.close();
}
