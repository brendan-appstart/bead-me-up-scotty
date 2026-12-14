// Publish "open" and "deploy" act only on a site this server built, never on a
// path the request picks. Pure: temporary folders, no server, no browser, and
// nothing is opened or deployed.
//   node scripts/test-publish-paths.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = fs.readFileSync(new URL("../lib/showcase/site-path.ts", import.meta.url), "utf8");
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const exports = {};
vm.runInNewContext(code, { exports, require });
const { builtSiteTarget } = exports;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scotty-publish-"));
try {
  const site = (name) => {
    const outDir = path.join(dir, name, "_site");
    return { outDir, indexPath: path.join(outDir, "index.html") };
  };
  const built = site("built");
  fs.mkdirSync(built.outDir, { recursive: true });
  fs.writeFileSync(built.indexPath, "<!doctype html>");
  const notBuilt = site("not-built");
  const sites = [built, notBuilt];

  // The site itself: the index page opens, the folder deploys.
  assert.equal(builtSiteTarget("open", built.indexPath, sites), built.indexPath);
  assert.equal(builtSiteTarget("deploy", built.outDir, sites), built.outDir);

  // Anything else is refused, whether or not it exists.
  const outside = path.join(dir, "outside.txt");
  fs.writeFileSync(outside, "not a site");
  const refused = [
    ["open", outside],
    ["open", "/etc/hosts"],
    ["open", os.homedir()],
    ["open", built.outDir], // the folder is not what "open" opens
    ["open", path.join(built.outDir, "other.html")],
    ["open", `${built.indexPath}/`],
    ["open", path.join(built.outDir, "..", "_site", "index.html").replace("_site", "./_site")],
    ["open", `${built.outDir}/../../outside.txt`],
    ["open", notBuilt.indexPath], // a known site that was never built
    ["deploy", dir],
    ["deploy", os.homedir()],
    ["deploy", path.dirname(built.outDir)],
    ["deploy", built.indexPath], // the page is not what "deploy" deploys
    ["deploy", `${built.outDir}/`],
    ["deploy", notBuilt.outDir],
    ["open", ""],
    ["deploy", "-x"],
  ];
  for (const [action, requested] of refused) {
    assert.equal(builtSiteTarget(action, requested, sites), null, `${action} ${JSON.stringify(requested)} is refused`);
  }

  // A link planted where the site should be does not lead anywhere else.
  const linkedPage = site("linked-page");
  fs.mkdirSync(linkedPage.outDir, { recursive: true });
  fs.symlinkSync(outside, linkedPage.indexPath);
  assert.equal(builtSiteTarget("open", linkedPage.indexPath, [linkedPage]), null, "an index page that is a link is refused");
  const linkedDir = site("linked-dir");
  fs.mkdirSync(path.dirname(linkedDir.outDir), { recursive: true });
  fs.symlinkSync(os.homedir(), linkedDir.outDir);
  assert.equal(builtSiteTarget("deploy", linkedDir.outDir, [linkedDir]), null, "a site folder that is a link is refused");

  // The parent folder may itself be reached through a link (macOS /var -> /private/var).
  const viaLink = path.join(dir, "via-link");
  fs.symlinkSync(path.join(dir, "built"), viaLink);
  const aliased = { outDir: path.join(viaLink, "_site"), indexPath: path.join(viaLink, "_site", "index.html") };
  assert.equal(builtSiteTarget("open", aliased.indexPath, [aliased]), aliased.indexPath, "a linked parent folder is fine");

  console.log("PASS publish paths: only a built site is opened or deployed");
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
