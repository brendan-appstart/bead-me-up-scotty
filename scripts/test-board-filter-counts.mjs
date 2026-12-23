// Isolated demo server only; project data is intercepted and never written.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, 'Set SCOTTY_TEST_URL to an isolated app server');
const old = '2020-01-01T00:00:00Z';
const bead = (id, extra = {}) => ({ id, title: id, status: 'open', issue_type: 'task', priority: 1, labels: [], dependencies: [], created_at: old, updated_at: old, ...extra });
const beads = [
  ...Array.from({ length: 10 }, (_, i) => bead(`open-${i}`)),
  bead('review', { status: 'ready_for_review', issue_type: 'bug' }),
  bead('closed-now', { status: 'closed', closed_at: new Date().toISOString() }),
  bead('closed-old-1', { status: 'closed', closed_at: old }),
  bead('closed-old-2', { status: 'closed', closed_at: old }),
  bead('pinned', { status: 'pinned' }), // no built-in Board column takes it
  bead('archived', { labels: ['archived'] }),
  bead('epic', { issue_type: 'epic' }),
];
const statuses = [
  ...['open', 'in_progress', 'closed', 'pinned'].map((name) => ({ name, category: 'active' })),
  { name: 'ready_for_review', category: 'wip', custom: true },
];
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/p/demo/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/beads/stream')) return route.abort();
    if (path.endsWith('/beads')) return route.fulfill({ json: { beads, meta: { kind: 'demo', humanActor: 'reviewer', humanAllowlist: ['reviewer'], pollIntervalMs: 300000, statuses } } });
    return route.fulfill({ json: {} });
  });
  const cards = page.locator('main [data-keyboard-bead-id]');
  const menu = async (name, query) => {
    await page.goto(`${base}/p/demo?${query}`);
    await cards.first().waitFor();
    await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await page.getByRole('menuitemcheckbox').first().waitFor();
  };
  const option = (name) => page.getByRole('menuitemcheckbox', { name: new RegExp(`^${name} \\d+$`) });
  const count = async (name) => Number((await option(name).innerText()).match(/\d+$/)[0]);

  await menu('Status', 'view=board');
  assert.equal(await count('Open'), 10, 'archived beads and epics are left out');
  assert.equal(await count('Closed'), 3);
  assert.equal(await count('Ready for review'), 1, 'custom statuses are counted');
  assert.equal(await count('Pinned'), 0, 'the Board leaves out beads no column takes');
  const edges = await page.getByRole('menuitemcheckbox').evaluateAll((items) => items.map((item) => item.lastElementChild.getBoundingClientRect().right));
  assert.equal(new Set(edges).size, 1, 'counts share one right edge');

  await menu('Status', 'view=board&done=7');
  assert.equal(await count('Closed'), 1, 'the Done window applies');
  await option('Closed').click();
  await page.waitForFunction(() => document.querySelectorAll('main [data-keyboard-bead-id]').length === 1);
  assert.equal(await count('Closed'), 1, 'checking an option leaves its count alone');
  assert.equal(await count('Open'), 10, "checking an option leaves its menu's other counts alone");

  await menu('Type', 'view=board&done=7');
  assert.equal(await count('Task'), 11, 'the Done window applies to every menu');

  await menu('Status', 'view=board&columns=custom');
  assert.equal(await count('Open'), 0, 'custom statuses only: built-in statuses are not shown');
  assert.equal(await count('Ready for review'), 1);

  await menu('Status', 'view=list&done=7');
  assert.equal(await count('Pinned'), 1, 'the List shows beads no Board column takes');
  assert.equal(await count('Closed'), 3, 'the Done window is the Board\'s alone');
  assert.deepEqual(errors, []);
  console.log('PASS: Board counts follow its columns, Done window and custom-only layout; List counts, own selection, and alignment');
} finally {
  await browser.close();
}
