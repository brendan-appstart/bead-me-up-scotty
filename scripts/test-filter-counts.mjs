// Test the actual filter module without a browser or a Beads database.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
const require = createRequire(import.meta.url);
function load(name) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, require: (id) => id.startsWith('./') ? load(id.slice(2)) : require(id) });
  return exports;
}
const { facetCounts, matchesFilters, emptyFilters } = load('filters');
const humans = ['ana'];
const bead = (id, extra = {}) => ({ id, title: id, status: 'open', issue_type: 'task', priority: 2, labels: [], ...extra });
const beads = [
  bead('t1', { labels: ['ui', 'api'], created_by: 'ana', assignee: 'ana' }),
  bead('t2', { labels: ['ui', 'ui'], status: 'qa_review', assignee: '  ' }),
  bead('b1', { issue_type: 'bug', priority: 0, labels: ['api'] }),
  bead('b2', { issue_type: 'bug', status: 'closed', created_by: 'ana' }),
  bead('c1', { issue_type: 'chore', status: 'qa_review', labels: undefined }),
];
const counts = (patch = {}) => facetCounts(beads, { ...emptyFilters, ...patch }, humans);
const same = (map, expected, message) => assert.deepEqual(Object.fromEntries(map), expected, message);

const all = counts();
same(all.status, { open: 2, qa_review: 2, closed: 1 }, 'custom statuses are counted');
same(all.type, { task: 2, bug: 2, chore: 1 });
same(all.priority, { 0: 1, 2: 4 }, 'priority keys are the option strings');
same(all.origin, { human: 2, agent: 3 });
same(all.labels, { ui: 2, api: 2 }, 'a bead counts once under each of its labels');
same(all.assignee, { ana: 1, '': 4 }, 'blank and missing assignees are Unassigned');

const bug = counts({ type: ['bug'] });
same(bug.type, { task: 2, bug: 2, chore: 1 }, "a facet's own selection does not change its counts");
same(bug.status, { open: 1, closed: 1 }, 'other facets are narrowed; a missing value means zero');
same(counts({ type: ['bug', 'chore'] }).status, { open: 1, closed: 1, qa_review: 1 }, 'selections within a facet are ORed');
same(counts({ search: 'B' }).type, { bug: 2 }, 'search applies');
same(counts({ type: ['bug'], search: 't' }).type, { task: 2 }, 'search applies to the selected facet too');

// Each count is what the views show when that option is the facet's only selection.
const base = { ...emptyFilters, status: ['open', 'qa_review'], labels: ['ui', 'api'], priority: [2] };
for (const [facet, map] of Object.entries(facetCounts(beads, base, humans))) {
  for (const [value, count] of map) {
    const only = { ...base, [facet]: [facet === 'priority' ? Number(value) : value] };
    assert.equal(beads.filter((b) => matchesFilters(b, only, humans)).length, count, `${facet}=${value}`);
  }
}
console.log('PASS: per-option counts for every facet, custom statuses, own selection ignored, other facets and search applied');
