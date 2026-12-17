import assert from "node:assert/strict";
import { chromium } from "playwright";

const { SCOTTY_CUSTOM_BOARD_URL: url, SCOTTY_PLAIN_BOARD_URL: plain,
  SCOTTY_BROWSER_EXECUTABLE: executablePath } = process.env;
assert.ok(url && plain, "Set two disposable project URLs");
const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
const boardApi = (target) => new URL("/api" + new URL(target).pathname + "/order", target).href;
const getOrder = async (target) => {
  const res = await fetch(boardApi(target));
  assert.equal(res.status, 200);
  return res.json();
};
const saveOrder = async (layout) => {
  const res = await fetch(new URL(new URL(url).pathname.replace(/^\/p\//, "/api/projects/") + "/layout", url), {
    method: "PUT",
    headers: { "content-type": "application/json", origin: new URL(url).origin },
    body: JSON.stringify({ layout }),
  });
  assert.equal(res.status, 200);
};
const original = await getOrder(url);
try {
  const other = await getOrder(plain);
  const page = await browser.newPage({ viewport: { width: 1650, height: 900 } });
  await page.goto(url + "?view=board&columns=custom");
  const columns = page.locator("[data-board-column-id]");
  await columns.first().waitFor();
  const ids = () => columns.evaluateAll((els) => els.map((el) => el.getAttribute("data-board-column-id")));
  const initial = await ids();
  assert.ok(initial.length >= 2 && initial.every((id) => id.startsWith("status:")));
  await page.getByText("Column order", { exact: true }).click();
  await page.getByRole("button", { name: /Move .* right/ }).first().click();
  await page.waitForFunction((id) => document.querySelector("[data-board-column-id]")?.getAttribute("data-board-column-id") === id, initial[1]);
  const moved = [initial[1], initial[0], ...initial.slice(2)];
  assert.deepEqual(await ids(), moved);
  await page.reload();
  await page.waitForFunction((id) => document.querySelector("[data-board-column-id]")?.getAttribute("data-board-column-id") === id, moved[0]);
  assert.deepEqual(await ids(), moved);
  assert.deepEqual((await getOrder(url)).orders, original.orders, "card order untouched");
  assert.deepEqual(await getOrder(plain), other, "other project untouched");

  await saveOrder(["status:unknown", initial.at(-1), initial.at(-1)]);
  await page.reload();
  await page.waitForFunction((id) => document.querySelector("[data-board-column-id]")?.getAttribute("data-board-column-id") === id, initial.at(-1));
  assert.deepEqual((await ids()).sort(), initial.sort(), "unknown or duplicate IDs cannot hide or duplicate columns");
  await page.getByText("Column order", { exact: true }).click();
  await page.getByRole("button", { name: "Reset to default order" }).click();
  await page.getByRole("button", { name: "Reset to default order" }).waitFor();
  await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).some((b) => b.textContent === "Reset to default order" && b.disabled));
  assert.deepEqual((await getOrder(url)).layout, []);
  console.log("PASS: reorder in UI, persist on reload, preserve card order and other project, ignore unknown/duplicate layout IDs, reset");
} finally {
  await saveOrder(original.layout);
  await browser.close();
}
