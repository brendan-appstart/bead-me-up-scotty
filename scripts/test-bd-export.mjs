// lib/bd.ts reading bd's output: dependency ids lose the "<type>:" prefix that
// bd export glues on, and an oversized output is a clear error. Pure: a fake
// bd, no server, no browser, no Beads database.
//   node scripts/test-bd-export.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import util from "node:util";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(name, stubs, cache = new Map()) {
  if (cache.has(name)) return cache.get(name);
  const exports = {};
  cache.set(name, exports);
  const code = ts.transpileModule(fs.readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const resolve = (id) => (id in stubs ? stubs[id] : id.startsWith("./") ? load(id.slice(2), stubs, cache) : require(id));
  vm.runInNewContext(code, { exports, require: resolve, process, Error, Object, Date, Array, Map, Set, Promise, JSON, String, Number, RegExp }, { filename: name });
  return exports;
}

let reply = async () => ({ stdout: "", stderr: "" });
function fakeExecFile() { throw new Error("only the promisified form is used"); }
fakeExecFile[util.promisify.custom] = (bin, args, options) => reply(args, options);
const { createBdStore, BdError } = load("bd", { "server-only": {}, "node:child_process": { execFile: fakeExecFile } });
const { DEP_TYPES } = load("schema", {});
const store = createBdStore("/nonexistent-repo");

const issue = (id, deps) => JSON.stringify({
  id, title: id, status: "open", issue_type: "task", priority: 2, labels: [],
  created_at: "2026-09-01T00:00:00Z", updated_at: "2026-09-01T00:00:00Z",
  dependencies: deps.map((depends_on_id) => ({ issue_id: id, depends_on_id, type: "blocks" })),
});

// ---- the prefix: every dependency type, and the direction words ----
const prefixes = [...DEP_TYPES, "blocked-by", "related-to", "replies-to"];
const kept = ["bd-plain", "external:other-project:capability", "bd-with:colon", "unknown-type:bd-x1"];
reply = async (args) => {
  assert.deepEqual([...args], ["export", "--json"]);
  return { stdout: [issue("a", prefixes.map((p) => `${p}:bd-x1`)), issue("b", kept)].join("\n"), stderr: "" };
};
const beads = await store.list();
assert.deepEqual([...beads[0].dependencies.map((d) => d.depends_on_id)], prefixes.map(() => "bd-x1"), "every type prefix is stripped");
assert.deepEqual([...beads[1].dependencies.map((d) => d.depends_on_id)], kept, "anything else is kept as bd wrote it");
console.log(`PASS bd export: ${prefixes.length} dependency prefixes stripped, other ids untouched`);

// ---- the cap: finite, and a clear error when bd writes past it ----
let seen;
reply = async (args, options) => {
  seen = options.maxBuffer;
  throw Object.assign(new RangeError("stdout maxBuffer length exceeded"), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", stderr: "" });
};
await assert.rejects(store.list(), (e) => {
  assert.ok(e instanceof BdError);
  assert.equal(e.code, "output_too_large");
  assert.match(e.message, /MiB of output/);
  return true;
});
assert.ok(Number.isFinite(seen) && seen >= 256 * 1024 * 1024, "the cap is finite and well above a large board's export");
console.log("PASS bd output cap: finite, with a clear error");
