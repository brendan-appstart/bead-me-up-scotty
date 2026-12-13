// Manual order stored in beads metadata (the opt-in "beads" order store).
//
// 1. The rank planner (lib/order-ranks.ts), in plain Node.
// 2. The order API and the Board against an isolated, writable demo server
//    started with the beads store. The demo store keeps ranks in memory, so
//    start a fresh server, with a fresh config directory, for each run:
//      BEADS_DEMO=1 SCOTTY_ORDER_STORE=beads POSTHOG_KEY='' XDG_CONFIG_HOME=/tmp/scotty-order-test npm run start -- --port 3198
//      SCOTTY_TEST_URL=http://127.0.0.1:3198 node scripts/test-order-store.mjs
// 3. Real bd repos across a server restart, when `bd` is on PATH: the test
//    makes two throwaway repos and a config directory, starts its own server
//    from this build on them twice, and removes them afterwards.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { RANK_STEP, planRanks } from "../lib/order-ranks.ts";

const RANK = "scotty.rank";

// How the Board shows a column: ranked beads by rank, then unranked ones by the fallback.
const shown = (ids, ranks, fallback) => [...ids].sort((x, y) => {
  const rx = ranks.get(x) ?? null;
  const ry = ranks.get(y) ?? null;
  if (rx !== null && ry !== null && rx !== ry) return rx - ry;
  if (rx !== null && ry === null) return -1;
  if (rx === null && ry !== null) return 1;
  return fallback(x) - fallback(y);
});
const plan = (ids, ranks, fallback, taken) => planRanks(ids, (id) => ranks.get(id) ?? null, fallback, taken);
const apply = (ranks, writes) => new Map([...ranks, ...writes]);

// ---- 1. The rank planner ----------------------------------------------------
{
  const fb = (order) => (id) => order.indexOf(id);
  const none = new Map();

  // An unranked column in its fallback order needs no rank at all.
  assert.equal(plan(["a", "b", "c"], none, fb(["a", "b", "c"])).size, 0);
  // Moving one unranked card to the top ranks only that card.
  {
    const w = plan(["c", "a", "b"], none, fb(["a", "b", "c"]));
    assert.deepEqual([...w.keys()], ["c"]);
    assert.deepEqual(shown(["a", "b", "c"], apply(none, w), fb(["a", "b", "c"])), ["c", "a", "b"]);
  }
  // A ranked column: one drag writes one bead, with a rank from the gap. (A swap
  // of two neighbours could write either one, so these moves go further.)
  const ranked = new Map([["a", 0], ["b", RANK_STEP], ["c", 2 * RANK_STEP], ["d", 3 * RANK_STEP]]);
  for (const [target, moved, check] of [
    [["d", "a", "b", "c"], "d", (r) => r < 0],
    [["b", "c", "a", "d"], "a", (r) => r > 2 * RANK_STEP && r < 3 * RANK_STEP],
    [["b", "c", "d", "a"], "a", (r) => r > 3 * RANK_STEP],
  ]) {
    const w = plan(target, ranked, fb([]));
    assert.deepEqual([...w.keys()], [moved], `moving ${moved} writes only ${moved}`);
    assert.ok(check(w.get(moved)) && Number.isInteger(w.get(moved)), `rank ${w.get(moved)} for ${moved}`);
  }
  assert.equal(plan(["a", "b", "c", "d"], ranked, fb([])).size, 0, "an unchanged order writes nothing");
  assert.equal(plan(["b", "a", "c", "d"], ranked, fb([])).size, 1, "a swap of neighbours writes one of them");

  // Repeated drops into one gap: one write each until the gap runs out, then one renumber.
  {
    let ranks = new Map([["top", 0], ["bottom", RANK_STEP]]);
    let order = ["top", "bottom"];
    const sizes = [];
    for (let n = 0; n < 12; n++) {
      const id = `new-${n}`;
      order = [order[0], id, ...order.slice(1)];
      const w = plan(order, ranks, fb([]));
      sizes.push(w.size);
      ranks = apply(ranks, w);
      assert.deepEqual(shown(order, ranks, fb([])), order, `drop ${n} keeps the order`);
      assert.ok([...w.values()].every(Number.isInteger));
    }
    assert.deepEqual(sizes.slice(0, 10), Array(10).fill(1), "ten drops into a 1024 gap write one bead each");
    assert.ok(sizes.slice(10).some((s) => s > 1), "the gap runs out and the column is renumbered");
  }

  // Ranks an agent set by hand need not be integers or far apart.
  assert.deepEqual([...plan(["a", "c", "b"], new Map([["a", 0.5], ["b", 1.5]]), fb(["c"]))], [["c", 1]]);
  {
    const ranks = new Map([["a", 0.25], ["b", 0.75]]);
    const w = plan(["a", "c", "b"], ranks, fb(["c"]));
    assert.deepEqual(shown(["a", "b", "c"], apply(ranks, w), fb(["c"])), ["a", "c", "b"], "no integer fits: renumber");
  }

  // Ranks so far from zero that a step rounds back onto a neighbour: the column
  // is renumbered instead of getting a duplicate rank.
  for (const [target, ranks] of [
    [["b", "a"], new Map([["a", 2 ** 70]])],
    [["a", "c", "b"], new Map([["a", 2 ** 70], ["c", 2 ** 71], ["b", 0]])],
    [["a", "c", "b"], new Map([["a", 2 ** 60], ["b", 2 ** 60 + 256]])],
  ]) {
    const after = apply(ranks, plan(target, ranks, fb([])));
    const r = target.map((id) => after.get(id));
    assert.ok(r.every((x, k) => k === 0 || x > r[k - 1]), `${target}: strictly increasing ranks ${r}`);
  }

  // Random columns and moves: the planned writes always give the requested order,
  // and an unchanged order with distinct ranks writes nothing. The generator
  // (mulberry32) is exact in 32-bit integer arithmetic, so it stays random.
  let seed = 7;
  const rnd = (n) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
  let spliced = 0;
  for (let trial = 0; trial < 2000; trial++) {
    const n = 1 + rnd(12);
    const ids = Array.from({ length: n }, (_, i) => `b${i}`);
    const fallbackOrder = [...ids].sort(() => rnd(3) - 1);
    const fallback = fb(fallbackOrder);
    const ranks = new Map();
    for (const id of ids) if (rnd(3)) ranks.set(id, rnd(4) ? rnd(50) * 16 : rnd(5) + rnd(2) / 2);
    const current = shown(ids, ranks, fallback);
    const target = [...current];
    if (rnd(2)) { spliced++; const [x] = target.splice(rnd(n), 1); target.splice(rnd(n), 0, x); }
    else target.sort(() => rnd(3) - 1);
    const w = plan(target, ranks, fallback);
    assert.deepEqual(shown(ids, apply(ranks, w), fallback), target, `trial ${trial}`);
    assert.ok([...w.values()].every(Number.isInteger), `trial ${trial}: integer ranks`);
    if (new Set(ranks.values()).size === ranks.size) {
      assert.equal(plan(current, ranks, fallback).size, 0, `trial ${trial}: unchanged order`);
    }
  }
  assert.ok(spliced > 800 && spliced < 1200, `both kinds of move are tried (${spliced} of 2000 single moves)`);

  // A filter hides some cards of the column; their ranks are `taken`. Planning
  // only the shown cards would put f2 at 1024, in the middle of the gap between
  // f0 and f1, which is the rank of the hidden card. Taken ranks are skipped.
  {
    const ranks = new Map([["f0", 0], ["f1", 2 * RANK_STEP], ["f2", 3 * RANK_STEP], ["f3", 4 * RANK_STEP]]);
    const target = ["f0", "f2", "f1", "f3"];
    assert.deepEqual([...plan(target, ranks, fb([]))], [["f2", RANK_STEP]], "without taken ranks, f2 lands on 1024");
    const w = plan(target, ranks, fb([]), [RANK_STEP]);
    assert.deepEqual([...w.keys()], ["f2"], "still one write");
    assert.ok(w.get("f2") > 0 && w.get("f2") < 2 * RANK_STEP && w.get("f2") !== RANK_STEP, `f2 takes a free rank: ${w.get("f2")}`);
    // A renumber moves past the taken ranks too.
    const tight = new Map([["a", 0.25], ["b", 0.75]]);
    const r = plan(["a", "c", "b"], tight, fb(["c"]), [0, RANK_STEP, 2 * RANK_STEP + 1]);
    assert.deepEqual(["a", "c", "b"].map((id) => r.get(id)), [2, RANK_STEP + 2, 2 * RANK_STEP + 2], "the renumber skips the taken ranks");
  }
  // Random columns with hidden cards: the planned writes give the requested order of
  // the shown cards, and no new rank equals a hidden card's.
  for (let trial = 0; trial < 2000; trial++) {
    const n = 2 + rnd(12);
    const ids = Array.from({ length: n }, (_, i) => `b${i}`);
    const fallback = fb([...ids].sort(() => rnd(3) - 1));
    const ranks = new Map();
    for (const id of ids) if (rnd(4)) ranks.set(id, rnd(4) ? rnd(12) * 256 : rnd(3) * RANK_STEP);
    const hidden = ids.filter(() => rnd(3) === 0);
    const shownIds = ids.filter((id) => !hidden.includes(id));
    if (!shownIds.length) continue;
    const taken = hidden.map((id) => ranks.get(id)).filter((r) => r !== undefined);
    const target = shown(shownIds, ranks, fallback);
    if (rnd(2)) { const [x] = target.splice(rnd(target.length), 1); target.splice(rnd(target.length + 1), 0, x); }
    else target.sort(() => rnd(3) - 1);
    const w = plan(target, ranks, fallback, taken);
    assert.ok([...w.keys()].every((id) => shownIds.includes(id)), `trial ${trial}: only shown cards are written`);
    assert.ok([...w.values()].every((r) => !taken.includes(r)), `trial ${trial}: no new rank is taken (${[...w.values()]} vs ${taken})`);
    assert.deepEqual(shown(shownIds, apply(ranks, w), fallback), target, `trial ${trial}: the shown cards take the order`);
  }
  console.log("PASS: rank planner (sparse ranks, one write per drag, renumber only when a gap runs out, no rank of a hidden card reused)");
}

// ---- 2. Order API and Board, demo server ------------------------------------
const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "Set SCOTTY_TEST_URL to an isolated, writable demo server started with SCOTTY_ORDER_STORE=beads");

function api(root) {
  // A header set to null is left out, like the Origin of a request a browser makes without one.
  const call = async (method, p, body, headers = {}) => {
    const all = { "content-type": "application/json", origin: root, cookie: "scotty-viewer-mode=editing", ...headers };
    const res = await fetch(`${root}${p}`, {
      method,
      headers: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null)),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json();
    return { status: res.status, data: json.data ?? json };
  };
  const ok = async (...args) => {
    const r = await call(...args);
    assert.ok(r.status >= 200 && r.status < 300, `${args[0]} ${args[1]} -> ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  };
  const beadsOf = async (pid) => (await ok("GET", `/api/p/${pid}/beads`)).beads;
  const orderOf = async (pid, headers) => (await ok("GET", `/api/p/${pid}/order`, undefined, headers)).orders;
  const putOrder = (pid, columnId, ids) => ok("PUT", `/api/p/${pid}/order`, { columnId, ids });
  const setStore = (orderStore, headers) => ok("PUT", "/api/config", { orderStore }, headers);
  // A column's cards as the Board shows them: the order API's list, then the rest by priority and list order.
  const shownOf = async (pid, columnId, ids, headers) => {
    const [beads, orders] = [await beadsOf(pid), await orderOf(pid, headers)];
    const at = new Map((orders[columnId] ?? []).map((id, i) => [id, i]));
    const index = new Map(beads.map((b, i) => [b.id, { b, i }]));
    return shown(ids, at, (id) => index.get(id).b.priority * beads.length + index.get(id).i);
  };
  // updated_at of every bead, to count which beads a request wrote.
  const stamp = async (pid) => Object.fromEntries((await beadsOf(pid)).map((b) => [b.id, b.updated_at]));
  const written = async (pid, before) => {
    const after = await stamp(pid);
    return Object.keys(after).filter((id) => after[id] !== before[id]);
  };
  const tick = () => new Promise((r) => setTimeout(r, 15));
  return { call, ok, beadsOf, orderOf, putOrder, setStore, shownOf, stamp, written, tick };
}

{
  const { call, ok, beadsOf, orderOf, putOrder, setStore, shownOf, stamp, written, tick } = api(base);
  const pid = "demo";
  assert.equal((await ok("GET", `/api/p/${pid}/beads`)).meta.orderStore, "beads", "start the server with SCOTTY_ORDER_STORE=beads");
  await setStore("beads");

  const all = await beadsOf(pid);
  const ready = all.filter((b) => b.status === "open" && !(b.dependencies ?? []).length).map((b) => b.id);
  assert.ok(ready.length >= 4, "demo data needs four unblocked open beads");
  const started = all.filter((b) => b.status === "in_progress" || b.status === "hooked").map((b) => b.id);
  assert.ok(started.length >= 2, "demo data needs two started beads");

  // Rank the column: the first card to the bottom leaves only that card unranked.
  // Then move one card: one bead written, with a rank from the gap.
  const initial = await shownOf(pid, "ready", ready);
  const rotated = [...initial.slice(1), initial[0]];
  await putOrder(pid, "ready", rotated);
  assert.deepEqual(await shownOf(pid, "ready", ready), rotated);
  const [x0, x1, x2, x3] = rotated;
  const moved = [x1, x2, x0, ...rotated.slice(3)];
  let before = await stamp(pid);
  await tick();
  await putOrder(pid, "ready", moved);
  assert.deepEqual(await written(pid, before), [x0], "one drag writes only the moved bead");
  assert.deepEqual(await shownOf(pid, "ready", ready), moved);
  const rankOf = async (id) => (await beadsOf(pid)).find((b) => b.id === id).metadata?.[RANK];
  const [r0, r2, r3] = [await rankOf(x0), await rankOf(x2), await rankOf(x3)];
  assert.ok(r2 < r0 && (r3 === undefined || r0 < r3), `the moved bead's rank ${r0} sits between ${r2} and ${r3}`);

  // An unchanged order writes nothing, and so does a read with no saved order left to copy.
  before = await stamp(pid);
  await tick();
  await putOrder(pid, "ready", moved);
  await orderOf(pid);
  assert.deepEqual(await written(pid, before), [], "an unchanged order and a GET write nothing");

  // The order of a ranked column lists all of its cards, the unranked last, so the
  // Board and the List view (which break ties differently) agree.
  const listed = (await orderOf(pid)).ready;
  assert.ok(ready.every((id) => listed.includes(id)), "a ranked column's order lists its unranked cards too");
  assert.deepEqual(listed.filter((id) => ready.includes(id)), moved);

  // A card that is in another column takes no rank from this one.
  before = await stamp(pid);
  await tick();
  await putOrder(pid, "ready", [started[0], ...moved]);
  assert.deepEqual(await written(pid, before), [], "a card from another column is not written");
  assert.ok(!(await orderOf(pid)).ready.includes(started[0]));

  // The request guard and read-only mode refuse order writes.
  const other = [x2, ...moved.filter((id) => id !== x2)];
  for (const [what, headers] of [
    ["read-only mode", { cookie: "scotty-viewer-mode=read-only" }],
    ["a cross-site request", { origin: "http://evil.example" }],
  ]) {
    before = await stamp(pid);
    await tick();
    const r = await call("PUT", `/api/p/${pid}/order`, { columnId: "ready", ids: other }, headers);
    assert.equal(r.status, 403, `${what}: order write refused`);
    assert.deepEqual(await written(pid, before), [], `${what}: nothing written`);
  }

  // Overlapping reorders: the result is exactly one of the requested orders. Each
  // round starts from an order that is none of them, so a dropped write shows.
  const orders = [moved, other, [...moved].reverse(), [x0, x2, x1, ...moved.slice(3)]];
  const startOrder = [...moved.slice(1), moved[0]];
  assert.ok(!orders.some((ids) => JSON.stringify(ids) === JSON.stringify(startOrder)));
  for (let round = 0; round < 3; round++) {
    await putOrder(pid, "ready", startOrder);
    assert.deepEqual(await shownOf(pid, "ready", ready), startOrder);
    await Promise.all(orders.map((ids) => putOrder(pid, "ready", ids)));
    const final = await shownOf(pid, "ready", ready);
    assert.ok(orders.some((ids) => JSON.stringify(ids) === JSON.stringify(final)), `overlapping PUTs left a mixed order: ${final}`);
  }
  const beadsOrder = await shownOf(pid, "ready", ready);

  // Local mode keeps the order in config.json and never touches metadata.
  await setStore("local");
  assert.equal((await ok("GET", `/api/p/${pid}/beads`)).meta.orderStore, "local");
  before = await stamp(pid);
  await tick();
  await putOrder(pid, "ready", ready);
  assert.deepEqual((await orderOf(pid)).ready, ready);
  assert.deepEqual(await written(pid, before), [], "local mode writes no metadata");

  // Switching back copies nothing into a column that already holds ranks.
  await setStore("beads");
  assert.deepEqual(await written(pid, before), [], "a ranked column is never overwritten by the copy");
  assert.deepEqual(await shownOf(pid, "ready", ready), beadsOrder);

  // The saved order of an unranked column is copied lazily: switching the setting
  // on writes no bead, and the project's first order read (or write) copies it,
  // once. A read that could not write (read-only mode, or sent from another
  // site) shows the saved order and copies nothing.
  const saved = [...started].reverse();
  await setStore("local");
  await putOrder(pid, "in_progress", saved);
  before = await stamp(pid);
  await tick();
  await setStore("beads");
  assert.deepEqual(await written(pid, before), [], "switching the setting on writes no bead");
  for (const [what, headers] of [
    ["read-only mode", { cookie: "scotty-viewer-mode=read-only" }],
    ["a cross-site request", { origin: "http://evil.example" }],
    ["a cross-site request without Origin", { origin: null, "sec-fetch-site": "cross-site" }],
  ]) {
    assert.deepEqual(await shownOf(pid, "in_progress", started, headers), saved, `${what}: the saved order shows`);
    assert.deepEqual(await written(pid, before), [], `${what}: a read copies nothing`);
  }
  assert.deepEqual(await shownOf(pid, "in_progress", started), saved);
  assert.deepEqual((await written(pid, before)).sort(), [...started].sort(), "the first order read copies the saved order");
  before = await stamp(pid);
  await tick();
  await orderOf(pid);
  await setStore("local");
  await setStore("beads");
  await orderOf(pid);
  assert.deepEqual(await written(pid, before), [], "the copy runs once per column");

  // A filtered Board sends only the cards it shows. The cards it hides keep
  // their ranks and are not written, and no new rank equals one of theirs.
  // Planning only the shown cards without them would put f2 below at 1024,
  // between f0 (0) and f1 (2048), which is the rank of the hidden card.
  {
    const made = [];
    for (const title of ["f0", "hidden", "f1", "f2", "f3"]) {
      made.push((await ok("POST", `/api/p/${pid}/beads`, { title, issue_type: "task", priority: 2, backlog: true })).id);
    }
    const [f0, hidden, f1, f2, f3] = made;
    const parked = async () => (await beadsOf(pid)).filter((b) => b.status === "deferred");
    const others = (await parked()).map((b) => b.id).filter((id) => !made.includes(id));
    const hiddenIds = [hidden, ...others];
    // Exact ranks to start from: the copy gives each card its saved position × RANK_STEP.
    await setStore("local");
    await putOrder(pid, "backlog", [...made, ...others]);
    await setStore("beads");
    const rankMap = async () => new Map((await parked()).map((b) => [b.id, b.metadata?.[RANK] ?? null]));
    await orderOf(pid);
    const copied = await rankMap();
    assert.deepEqual(made.map((id) => copied.get(id)), made.map((_, i) => i * RANK_STEP), "the copy ranks the saved order");
    const check = async (shownIds, w, what) => {
      const r = await rankMap();
      const ranked = [...r.values()].filter((v) => v !== null);
      assert.equal(new Set(ranked).size, ranked.length, `${what}: every rank in the column is distinct (${ranked})`);
      assert.deepEqual(hiddenIds.map((id) => r.get(id)), hiddenIds.map((id) => copied.get(id)), `${what}: the hidden cards keep their ranks`);
      assert.ok(w.every((id) => shownIds.includes(id)), `${what}: only shown cards are written (${w})`);
      const order = await shownOf(pid, "backlog", [...made, ...others]);
      assert.deepEqual(order.filter((id) => shownIds.includes(id)), shownIds, `${what}: the shown cards take the requested order`);
      return r;
    };
    let shownIds = [f0, f2, f1, f3];
    before = await stamp(pid);
    await tick();
    await putOrder(pid, "backlog", shownIds);
    let w = await written(pid, before);
    assert.deepEqual(w, [f2], "a drop between two shown cards writes only the moved card");
    const r = await check(shownIds, w, "a drop between two shown cards");
    assert.notEqual(r.get(f2), r.get(hidden), "the moved card does not take the hidden card's rank");
    // Drops into one gap until it runs out and the column is renumbered, with a hidden card in it.
    let renumbered = false;
    for (let n = 0; n < 14; n++) {
      shownIds = [shownIds[0], shownIds.at(-1), ...shownIds.slice(1, -1)];
      before = await stamp(pid);
      await tick();
      await putOrder(pid, "backlog", shownIds);
      w = await written(pid, before);
      if (w.length > 1) renumbered = true;
      await check(shownIds, w, `drop ${n}`);
    }
    assert.ok(renumbered, "the gap ran out and the column was renumbered");
  }

  // The Board: a drag writes one bead and survives a reload; a failed write puts
  // the card back, says so, and reloads the order from the server.
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
    await context.addCookies([{ name: "scotty-viewer-mode", value: "editing", url: base }]);
    await context.addInitScript(() => localStorage.setItem("bmus.board", JSON.stringify({ sortMode: "manual" })));
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const card = (id) => page.locator(`main [data-keyboard-bead-id="${id}"]`);
    const readyCards = () => page.getByText("Ready", { exact: true }).locator("xpath=ancestor::section[1]").locator("article");
    const readyIds = () => readyCards().evaluateAll((cards) => cards.map((c) => c.dataset.keyboardBeadId));
    const drag = async (sourceId, targetId) => {
      const from = await card(sourceId).boundingBox();
      const to = await card(targetId).boundingBox();
      assert.ok(from && to, `drag targets must be visible: ${sourceId} -> ${targetId}`);
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + from.width / 2 + 8, from.y + from.height / 2 + 8, { steps: 2 });
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
      await page.mouse.up();
    };
    await page.goto(`${base}/p/${pid}`);
    await readyCards().first().waitFor();
    // Rank every card the column shows but the last, so the drag below has ranked neighbours.
    const shownFirst = await readyIds();
    assert.ok(shownFirst.length >= 4, "the Ready column shows four cards");
    await putOrder(pid, "ready", [...shownFirst.slice(1), shownFirst[0]]);
    await page.reload();
    await readyCards().first().waitFor();
    const start = await readyIds();
    assert.deepEqual(start, [...shownFirst.slice(1), shownFirst[0]]);

    let fail = true;
    const orderReads = [];
    await page.route("**/api/p/demo/order", (route) => {
      if (route.request().method() === "GET") { orderReads.push(Date.now()); return route.continue(); }
      if (!fail) return route.continue();
      fail = false;
      return route.fulfill({ status: 500, json: { error: "bd update failed (test)", code: "bd_error" } });
    });
    const readsBefore = orderReads.length;
    const failed = page.waitForResponse((r) => r.url().endsWith("/order") && r.request().method() === "PUT");
    await drag(start[0], start[2]);
    await failed;
    await page.getByText("bd update failed (test)").first().waitFor();
    for (const end = Date.now() + 5000; JSON.stringify(await readyIds()) !== JSON.stringify(start);) {
      assert.ok(Date.now() < end, `a failed write puts the card back: ${await readyIds()}`);
      await page.waitForTimeout(100);
    }
    for (const end = Date.now() + 5000; orderReads.length === readsBefore;) {
      assert.ok(Date.now() < end, "a failed write reloads the order from the server");
      await page.waitForTimeout(100);
    }

    before = await stamp(pid);
    await tick();
    const saved = page.waitForResponse((r) => r.url().endsWith("/order") && r.request().method() === "PUT" && r.ok());
    await drag(start[0], start[2]);
    await saved;
    const after = await readyIds();
    assert.deepEqual(after, [start[1], start[2], start[0], ...start.slice(3)], "the drag moved the card");
    const w = await written(pid, before);
    assert.equal(w.length, 1, "a Board drag writes one bead");
    await page.reload();
    await readyCards().first().waitFor();
    assert.deepEqual(await readyIds(), after, "the order survives a reload");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
  console.log("PASS: order API and Board on the beads store (one write per drag, guards, a lazy copy once, a filtered drag keeps hidden cards and distinct ranks, rollback on a failed write)");
}

// ---- 3. A real bd repo across a server restart ------------------------------
let hasBd = true;
try { execFileSync("bd", ["version"], { stdio: "ignore" }); } catch { hasBd = false; }
if (!hasBd) {
  console.log("SKIP: no bd on PATH, so the real-repo check did not run");
} else {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "scotty-order-")));
  const repo = path.join(tmp, "repo");
  const other = path.join(tmp, "other");
  const config = path.join(tmp, "config");
  for (const [dir, prefix] of [[repo, "ord"], [other, "oth"]]) {
    fs.mkdirSync(dir);
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("bd", ["init", "--quiet", "--non-interactive", "--prefix", prefix], { cwd: dir, stdio: "ignore" });
  }
  // A custom status, so the order of a custom-status column is checked too.
  execFileSync("bd", ["config", "set", "status.custom", "review:wip"], { cwd: repo, stdio: "ignore" });
  const freePort = () => new Promise((resolve) => {
    const srv = net.createServer().listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
  const serve = async () => {
    const port = await freePort();
    const env = { ...process.env, SCOTTY_ORDER_STORE: "beads", XDG_CONFIG_HOME: config, POSTHOG_KEY: "" };
    delete env.SCOTTY_READ_ONLY;
    delete env.BEADS_DEMO;
    const child = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "start", "-p", String(port), "-H", "127.0.0.1"], { cwd: root, env, stdio: "ignore" });
    child.exited = new Promise((resolve) => child.on("exit", resolve));
    const url = `http://127.0.0.1:${port}`;
    for (const deadline = Date.now() + 30000; ;) {
      try { if ((await fetch(`${url}/api/projects`)).ok) break; } catch { /* not up yet */ }
      assert.ok(Date.now() < deadline, "the test server did not start");
      await new Promise((r) => setTimeout(r, 250));
    }
    return { url, stop: async () => { child.kill("SIGTERM"); await child.exited; } };
  };

  let server = null;
  try {
    server = await serve();
    let s = api(server.url);
    const pid = (await s.ok("POST", "/api/projects", { path: repo })).id;
    const otherPid = (await s.ok("POST", "/api/projects", { path: other })).id;
    const saved = JSON.parse(fs.readFileSync(path.join(config, "bead-me-up-scotty", "config.json"), "utf8"));
    assert.ok(!("orderStore" in saved), "the SCOTTY_ORDER_STORE default is not written to config.json");
    const create = async (project, title) => (await s.ok("POST", `/api/p/${project}/beads`, { title, issue_type: "task", priority: 2 })).id;
    const ids = [];
    for (const title of ["order-a", "order-b", "order-c"]) ids.push(await create(pid, title));
    const otherIds = [];
    for (const title of ["other-a", "other-b", "other-c"]) otherIds.push(await create(otherPid, title));
    const target = (await s.shownOf(pid, "ready", ids)).reverse();
    await s.putOrder(pid, "ready", target);
    assert.deepEqual(await s.shownOf(pid, "ready", ids), target);

    // bd itself now sees the ranks; the planner left the last card unranked, and unranked sorts last.
    const listed = JSON.parse(execFileSync("bd", ["list", "--json"], { cwd: repo, encoding: "utf8" }));
    const rank = (id) => listed.find((b) => b.id === id)?.metadata?.[RANK] ?? Infinity;
    assert.deepEqual([...ids].sort((x, y) => rank(x) - rank(y)), target, "bd list --json carries the order");

    await server.stop();
    server = await serve();
    s = api(server.url);
    assert.deepEqual(await s.shownOf(pid, "ready", ids), target, "a fresh server returns the same order");

    // A copy cut short by a failed write (here: only the first saved card got its
    // rank) is finished by the next copy, instead of leaving the column half ranked.
    const bd = (...args) => execFileSync("bd", args, { cwd: repo, stdio: "ignore" });
    for (const id of ids) bd("update", id, "--unset-metadata", RANK);
    await s.setStore("local");
    const unranked = await s.shownOf(pid, "ready", ids);
    const savedOrder = [...unranked].reverse();
    await s.putOrder(pid, "ready", savedOrder);
    const otherSaved = [...(await s.shownOf(otherPid, "ready", otherIds))].reverse();
    await s.putOrder(otherPid, "ready", otherSaved);
    bd("update", savedOrder[0], "--set-metadata", `${RANK}=0`);
    await s.setStore("beads");
    assert.deepEqual(await s.shownOf(pid, "ready", ids), savedOrder, "the next copy finishes a partial one");
    const ranksIn = (dir, list) => {
      const listed = JSON.parse(execFileSync("bd", ["list", "--json"], { cwd: dir, encoding: "utf8" }));
      return list.map((id) => listed.find((b) => b.id === id)?.metadata?.[RANK]);
    };
    assert.deepEqual(ranksIn(repo, savedOrder), [0, RANK_STEP, 2 * RANK_STEP]);

    // Switching the setting on, and opening another project, writes nothing to a
    // project nobody opened. Its first order write copies its saved order first.
    assert.deepEqual(ranksIn(other, otherSaved), [undefined, undefined, undefined], "a project nobody opened is not written");
    await s.putOrder(otherPid, "ready", otherSaved);
    assert.deepEqual(ranksIn(other, otherSaved), [0, RANK_STEP, 2 * RANK_STEP], "the first order write copies the saved order");

    // A rank changed by another bd client reaches an open Board without a reload.
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
      await context.addInitScript(() => localStorage.setItem("bmus.board", JSON.stringify({ sortMode: "manual" })));
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const readyIds = () => page.getByText("Ready", { exact: true }).locator("xpath=ancestor::section[1]")
        .locator("article").evaluateAll((cards) => cards.map((c) => c.dataset.keyboardBeadId));
      const streamOpen = page.waitForResponse((r) => r.url().endsWith("/beads/stream"));
      await page.goto(`${server.url}/p/${pid}`);
      await streamOpen;
      for (const end = Date.now() + 10000; JSON.stringify(await readyIds()) !== JSON.stringify(savedOrder);) {
        assert.ok(Date.now() < end, `the Board shows the order: ${await readyIds()}`);
        await page.waitForTimeout(100);
      }
      bd("update", savedOrder[2], "--set-metadata", `${RANK}=-${RANK_STEP}`);
      const expected = [savedOrder[2], savedOrder[0], savedOrder[1]];
      for (const end = Date.now() + 10000; JSON.stringify(await readyIds()) !== JSON.stringify(expected);) {
        assert.ok(Date.now() < end, `the Board follows a rank set by bd: ${await readyIds()}`);
        await page.waitForTimeout(100);
      }
    } finally {
      await browser.close();
    }

    // A custom-status column keeps its order in beads too.
    const reviews = [];
    for (const title of ["review-a", "review-b", "review-c"]) {
      const id = await create(pid, title);
      await s.ok("POST", `/api/p/${pid}/beads/${id}/status`, { status: "review" });
      reviews.push(id);
    }
    const reviewOrder = [...(await s.shownOf(pid, "status:review", reviews))].reverse();
    await s.putOrder(pid, "status:review", reviewOrder);
    assert.deepEqual(await s.shownOf(pid, "status:review", reviews), reviewOrder, "a custom-status column keeps its order");
    const reviewRanks = ranksIn(repo, reviewOrder);
    assert.ok(reviewRanks.slice(0, -1).every((r, k) => typeof r === "number" && (k === 0 || r > reviewRanks[k - 1])), `bd list --json carries it: ${reviewRanks}`);
  } finally {
    if (server) await server.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log("PASS: real bd repos (bd list --json sees the order, it survives a restart, a partial copy is finished, a project nobody opened is not written until its first order write, the Board follows bd, a custom-status column keeps its order)");
}
