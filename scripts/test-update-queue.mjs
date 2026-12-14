// useUpdateBead: quick task-checkbox toggles are queued, sent in order, and rolled back correctly.
// Uses only intercepted demo fixtures; no project data is read or written.
// Run against an isolated demo server: SCOTTY_TEST_URL=http://localhost:3197 node scripts/test-update-queue.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated demo server");

const START = "- [ ] one\n- [ ] two\n- [ ] three";
const makeBead = () => ({
  id: "tasks",
  title: "Task list",
  description: START,
  status: "open",
  issue_type: "task",
  priority: 2,
  labels: [],
  dependencies: [],
  created_at: "2026-09-01T00:00:00Z",
  updated_at: "2026-09-02T00:00:00Z",
});

const browser = await chromium.launch();
let failed = false;

/**
 * One scenario. PATCH requests are held until the scenario releases them, in arrival
 * order, with success or failure. Until then the client queues the next toggles.
 */
async function scenario(name, run) {
  const server = { bead: makeBead() };
  const patches = [];
  const held = [];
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
      if (path.endsWith("/order")) return route.fulfill({ json: { orders: {} } });
      if (path.endsWith("/beads")) {
        return route.fulfill({ json: { beads: [server.bead], meta: { kind: "demo", humanActor: "reviewer", humanAllowlist: ["reviewer"], pollIntervalMs: 300000 } } });
      }
      if (path.endsWith("/beads/tasks") && request.method() === "PATCH") {
        const body = request.postDataJSON();
        patches.push(body);
        held.push({ route, body });
        return;
      }
      if (request.method() !== "GET") return route.fulfill({ status: 500, json: { error: `unexpected ${request.method()} ${path}` } });
      return route.fulfill({ json: path.endsWith("/beads/tasks") ? server.bead : {} });
    });

    await page.goto(`${base}/p/demo`);
    await page.getByRole("heading", { name: "Board", exact: true }).waitFor();
    const unlock = await context.request.put(`${base}/api/viewer-mode`, { data: { readOnly: false } });
    assert.equal(unlock.status(), 200, "isolated demo can be unlocked for mutation assertions");
    await page.goto(`${base}/p/demo?bead=tasks`);
    const boxes = page.locator('[role="dialog"] input[type="checkbox"], aside input[type="checkbox"]');
    await boxes.nth(2).waitFor();

    const checked = () => boxes.evaluateAll((els) => els.slice(0, 3).map((el) => el.checked));
    const waitForPatches = async (n) => {
      for (let i = 0; i < 100 && patches.length < n; i++) await page.waitForTimeout(30);
      assert.equal(patches.length, n, `${name}: ${n} PATCH requests reach the server`);
    };
    const release = async (ok) => {
      const next = held.shift();
      assert.ok(next, `${name}: a PATCH is waiting`);
      if (ok) {
        server.bead = { ...server.bead, ...next.body };
        await next.route.fulfill({ json: server.bead });
      } else {
        await next.route.fulfill({ status: 500, json: { error: "bd update failed" } });
      }
    };
    await run({ page, boxes, checked, patches, waitForPatches, release, server });
    assert.deepEqual(errors, [], `${name}: no page errors`);
    console.log(`PASS ${name}`);
  } catch (error) {
    failed = true;
    console.error(`FAIL ${name}`, { patches });
    console.error(error);
  } finally {
    await context.close();
  }
}

await scenario("two quick toggles are both saved, in order", async ({ page, boxes, checked, patches, waitForPatches, release, server }) => {
  await boxes.nth(0).click();
  await boxes.nth(1).click();
  // onMutate awaits cancelQueries before it patches the cache, so the second box can lag a moment.
  await page.waitForFunction(
    () => [...document.querySelectorAll('input[type="checkbox"]')].slice(0, 3).map((el) => el.checked).join() === "true,true,false",
    null,
    { timeout: 2000 },
  ).catch(() => {});
  assert.deepEqual(await checked(), [true, true, false], "both toggles show before the server answers");
  await waitForPatches(1);
  await page.waitForTimeout(200);
  assert.equal(patches.length, 1, "the second toggle waits for the first answer");
  await release(true);
  await waitForPatches(2);
  assert.equal(patches[1].description, "- [x] one\n- [x] two\n- [ ] three", "the second toggle builds on the first");
  await release(true);
  await page.waitForTimeout(400);
  assert.equal(server.bead.description, "- [x] one\n- [x] two\n- [ ] three");
  assert.deepEqual(await checked(), [true, true, false], "the refetch shows both toggles");
});

await scenario("the first toggle fails: the second is not sent and both roll back", async ({ page, boxes, checked, patches, waitForPatches, release, server }) => {
  await boxes.nth(0).click();
  await boxes.nth(1).click();
  await waitForPatches(1);
  await release(false);
  await page.waitForTimeout(500);
  assert.equal(patches.length, 1, "the second toggle contains the failed one, so it is not sent");
  assert.equal(server.bead.description, START, "the failed change does not reach the server");
  assert.deepEqual(await checked(), [false, false, false], "both toggles roll back");
});

await scenario("a toggle after a failure builds on the server text, not on the failed toggle", async ({ page, boxes, checked, patches, waitForPatches, release, server }) => {
  await boxes.nth(0).click();
  await waitForPatches(1);
  await release(false);
  await page.waitForTimeout(300);
  assert.deepEqual(await checked(), [false, false, false], "the failed toggle rolls back");
  await boxes.nth(1).click();
  await waitForPatches(2);
  assert.equal(patches[1].description, "- [ ] one\n- [x] two\n- [ ] three", "the new toggle does not carry the failed one");
  await release(true);
  await page.waitForTimeout(400);
  assert.equal(server.bead.description, "- [ ] one\n- [x] two\n- [ ] three");
  assert.deepEqual(await checked(), [false, true, false]);
});

await scenario("the first toggle succeeds and the second fails: only the first stays", async ({ page, boxes, checked, waitForPatches, release, server }) => {
  await boxes.nth(0).click();
  await boxes.nth(1).click();
  await waitForPatches(1);
  await release(true);
  await waitForPatches(2);
  await release(false);
  await page.waitForTimeout(500);
  assert.equal(server.bead.description, "- [x] one\n- [ ] two\n- [ ] three");
  assert.deepEqual(await checked(), [true, false, false], "the failed toggle rolls back to the saved one");
});

await browser.close();
if (failed) process.exit(1);
