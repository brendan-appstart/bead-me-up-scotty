// A reorder while a filter hides some cards must keep the ranks of the hidden cards.
// Uses only intercepted demo fixtures; no project data is read or written.
// Run against an isolated demo server: SCOTTY_TEST_URL=http://localhost:3197 node scripts/test-filtered-reorder.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated demo server");

const bead = (id, title) => ({
  id,
  title,
  status: "open",
  issue_type: "task",
  priority: 2,
  labels: [],
  dependencies: [],
  created_at: "2026-09-01T00:00:00Z",
  updated_at: "2026-09-02T00:00:00Z",
});
const beads = [
  bead("ka", "keep alpha"),
  bead("h1", "hidden one"),
  bead("kb", "keep bravo"),
  bead("h2", "hidden two"),
  bead("kc", "keep charlie"),
];
const savedOrder = ["ka", "h1", "kb", "h2", "kc"];
// kc is dragged onto ka. The visible order becomes kc, ka, kb, and h1 and h2 keep their slots.
const wantOrder = ["kc", "h1", "ka", "h2", "kb"];

let orders = {};
const writes = [];

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await context.newPage();
page.setDefaultTimeout(9000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));

try {
  await page.route("**/api/p/demo/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/beads/stream")) return route.abort();
    if (path.endsWith("/order")) {
      if (request.method() === "GET") return route.fulfill({ json: { orders } });
      const body = request.postDataJSON();
      writes.push({ kind: "order", body });
      orders = { ...orders, [body.columnId]: body.ids };
      return route.fulfill({ json: { orders } });
    }
    if (path.endsWith("/beads")) return route.fulfill({ json: { beads, meta: { kind: "demo", humanActor: "reviewer", humanAllowlist: ["reviewer"], pollIntervalMs: 300000 } } });
    if (request.method() !== "GET") writes.push({ kind: "other", path });
    return route.fulfill({ json: beads.find((candidate) => path.endsWith(`/beads/${candidate.id}`)) ?? {} });
  });

  const item = (id) => page.locator(`[data-keyboard-bead-id="${id}"]`);
  const drag = async (sourceId, targetId) => {
    const from = await item(sourceId).boundingBox();
    const to = await item(targetId).boundingBox();
    assert.ok(from && to, `drag targets must be visible: ${sourceId} → ${targetId}`);
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 8, from.y + from.height / 2 + 8, { steps: 2 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2 - 4, { steps: 12 });
    await page.mouse.up();
  };

  await page.goto(`${base}/p/demo`);
  await page.getByRole("heading", { name: "Board", exact: true }).waitFor();
  const unlock = await context.request.put(`${base}/api/viewer-mode`, { data: { readOnly: false } });
  assert.equal(unlock.status(), 200, "isolated demo can be unlocked for mutation assertions");

  for (const [view, query] of [["Board", "q=keep"], ["List", "view=list&q=keep"]]) {
    orders = { ready: [...savedOrder] };
    const start = writes.length;
    await page.goto(`${base}/p/demo?${query}`);
    await page.getByRole("heading", { name: view, exact: true }).waitFor();
    await item("kc").waitFor();
    assert.equal(await item("h1").count(), 0, `${view}: the filter hides h1`);
    assert.equal(await item("h2").count(), 0, `${view}: the filter hides h2`);

    const orderWrite = page.waitForResponse((response) => response.url().endsWith("/order") && response.request().method() !== "GET");
    await drag("kc", "ka");
    await orderWrite;
    const made = writes.slice(start);
    assert.equal(made.length, 1, `${view}: one write (${JSON.stringify(made)})`);
    assert.deepEqual(made[0].body, { columnId: "ready", ids: wantOrder }, `${view}: the hidden cards keep their ranks`);
    console.log(`PASS ${view}: a filtered reorder writes ${wantOrder.join(", ")}`);
  }

  assert.deepEqual(errors, []);
} catch (error) {
  console.error({ writes, url: page.url() });
  throw error;
} finally {
  await browser.close();
}
