// Touch drag on phone-size screens (#128). Uses only intercepted demo fixtures; no project data is read or written.
// A swipe that starts on a card must scroll the board, and a long press must start a drag.
// Run against an isolated demo server: SCOTTY_TEST_URL=http://localhost:3197 node scripts/test-touch-dnd.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated demo server");

const bead = (id, status) => ({
  id,
  title: `Touch ${id}`,
  status,
  issue_type: "task",
  priority: 2,
  labels: [],
  dependencies: [],
  created_at: "2026-09-01T00:00:00Z",
  updated_at: "2026-09-02T00:00:00Z",
});

async function run(browser, deviceName) {
  const beads = [bead("mover", "open"), bead("swiper", "open"), bead("busy-a", "in_progress")];
  const writes = [];
  const { defaultBrowserType, ...device } = devices[deviceName];
  const context = await browser.newContext(device);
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
        if (request.method() !== "GET") writes.push({ kind: "order" });
        return route.fulfill({ json: { orders: {} } });
      }
      if (path.endsWith("/beads")) return route.fulfill({ json: { beads, meta: { kind: "demo", humanActor: "reviewer", humanAllowlist: ["reviewer"], pollIntervalMs: 300000 } } });
      if (path.endsWith("/status")) {
        const id = path.split("/").at(-2);
        const target = beads.find((candidate) => candidate.id === id);
        const body = request.postDataJSON();
        if (target) target.status = body.status;
        writes.push({ kind: "status", id, status: body.status });
        return route.fulfill({ json: target ?? {} });
      }
      return route.fulfill({ json: beads.find((candidate) => path.endsWith(`/beads/${candidate.id}`)) ?? {} });
    });

    // Playwright has no touch-move API, so the touch points go through the DevTools protocol.
    const cdp = await context.newCDPSession(page);
    const touch = (type, x, y) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    const card = (id) => page.locator(`[data-keyboard-bead-id="${id}"]`);
    const center = async (id) => {
      const box = await card(id).boundingBox();
      assert.ok(box, `${id} must be visible`);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const columnUnder = (x, y) =>
      page.evaluate(({ x, y }) => {
        for (const element of document.elementsFromPoint(x, y)) {
          const column = element.closest("section[data-board-column-id]");
          if (column) return column.dataset.boardColumnId;
        }
        return null;
      }, { x, y });

    await page.goto(`${base}/p/demo`);
    await page.getByRole("heading", { name: "Board", exact: true }).waitFor();
    const unlock = await context.request.put(`${base}/api/viewer-mode`, { data: { readOnly: false } });
    assert.equal(unlock.status(), 200, "isolated demo can be unlocked for mutation assertions");
    await page.reload();
    await card("mover").waitFor();
    const width = page.viewportSize().width;

    // With touch-action: none the browser never pans, so every swipe on a card becomes a drag.
    const touchAction = await card("mover").evaluate((element) => getComputedStyle(element).touchAction);
    assert.equal(touchAction, "manipulation", "board cards let the browser pan");

    // A quick swipe that starts on a card scrolls the board and writes nothing.
    const scroller = page.locator(".bd-scroll").first();
    await card("swiper").scrollIntoViewIfNeeded();
    const before = await scroller.evaluate((element) => element.scrollLeft);
    const start = await center("swiper");
    const end = Math.max(10, start.x - width * 0.6);
    await touch("touchStart", start.x, start.y);
    for (let i = 1; i <= 10; i++) {
      await touch("touchMove", start.x + ((end - start.x) * i) / 10, start.y);
      await page.waitForTimeout(16);
    }
    await touch("touchEnd");
    await page.waitForTimeout(600);
    const after = await scroller.evaluate((element) => element.scrollLeft);
    assert.ok(after > before, `a swipe scrolls the board (scrollLeft ${before} -> ${after})`);
    assert.equal(writes.length, 0, "a swipe does not drag or write");

    // A long press starts a drag. The board auto-scrolls while a card is dragged on a narrow
    // screen, so move the finger until In Progress is under it instead of aiming at a fixed point.
    await scroller.evaluate((element) => { element.scrollLeft = 0; });
    await card("mover").scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    const from = await center("mover");
    await touch("touchStart", from.x, from.y);
    await page.waitForTimeout(400);
    let x = from.x;
    let column = null;
    for (let i = 0; i < 120 && column !== "in_progress"; i++) {
      x = Math.min(width - 30, x + 8);
      await touch("touchMove", x, from.y);
      await page.waitForTimeout(30);
      column = await columnUnder(x, from.y);
    }
    assert.equal(column, "in_progress", `the dragged card reaches In Progress (last column under the finger: ${column})`);
    await page.waitForTimeout(100);
    const statusWrite = page.waitForResponse((response) => response.url().endsWith("/beads/mover/status") && response.request().method() === "POST");
    await touch("touchEnd");
    await statusWrite;
    assert.deepEqual(writes, [{ kind: "status", id: "mover", status: "in_progress" }], "a long-press drag writes the new status");

    assert.deepEqual(errors, []);
    console.log(`PASS ${deviceName} (${width}px): a swipe scrolls the board (${before} -> ${after}) and a long-press drag moves the card`);
  } catch (error) {
    console.error({ device: deviceName, writes, url: page.url() });
    throw error;
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch();
try {
  for (const deviceName of ["Pixel 7", "iPhone 13"]) await run(browser, deviceName);
} finally {
  await browser.close();
}
