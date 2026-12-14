// Mobile layout audit.
//
// For every view and for the widths 360, 390 and 768 px this checks:
//   - the page does not scroll sideways (the graph canvas is exempt)
//   - every visible control is at least 24x24 px (WCAG 2.5.8), and a control with the
//     tap-target class (navigation, primary actions) is at least 44x44 px
//   - the main element uses at least 14 px (a guard: the app shell is text-sm),
//     every input, textarea and select uses at least 16 px, and no text inside a
//     tap-target control is below 12 px
// Exempt: the graph canvas (react-flow pane and its nodes), which pans and zooms.
// A checkbox or radio is measured by its enclosing label, not by the 20 px box.
// The audit fails when that label wraps more than one control.
// A control is off screen when an overflow hidden or clip ancestor cuts it on any side, or
// when it lies outside the area that the page can scroll to (left, right, above the top or
// below the end of the document; a fixed control outside the viewport). A control below
// the fold of a scrolling pane or page is reachable and passes.
// Below 1280px the epics view is measured with one epic open, so its child rows are checked too
// (a child row title cut by an ellipsis to under 120px fails, as a list row title does).
// The first output line names the served build (Build N . SHA). The script exits 1
// when the sidebar footer shows no build line, or when the server does not serve the
// build of this checkout. The build must match on three points:
//   - the build line SHA is this checkout's commit (git rev-parse --short=7 HEAD, or
//     BUILD_SHA when set, as next.config.ts does);
//   - every /_next/static file that the page loads exists in this checkout's .next/static
//     (Next.js names them by content hash, so another or an older build fails);
//   - no source file (app, components, lib, hooks, root config) is newer than .next/BUILD_ID.
//     This is a heuristic on file times; a rebuild clears it.
// Rebuild (npm run build) and restart the server when one of them fails.
// So the server must run `next start` from this checkout's own local build. A remote server,
// a container (its .next is not this one) or an app under a basePath (asset URLs that do not
// start with /_next/static/) fails the asset check by design.
// At 1280 px it records or compares the size of every control, so a desktop
// regression shows up. Controls are counted per key and size, and a run prints
// how many controls in how many views it compared:
//   SCOTTY_LAYOUT_SNAPSHOT=FILE SCOTTY_LAYOUT_MODE=record   write the sizes
//   SCOTTY_LAYOUT_SNAPSHOT=FILE SCOTTY_LAYOUT_MODE=compare  fail when a size changes
// The baseline file records the browser (name, version and executable). Font metrics
// differ between browsers, so compare stops with one message when the browser differs
// or the record is missing. Use the same SCOTTY_BROWSER_EXECUTABLE for record and compare.
// Record the baseline on the base commit (main). The build checks compare the server with the
// checkout that holds the script, so the script must run from the main checkout. Main may have
// an older copy of this script, or none, so copy this one there:
//   1. in a separate main checkout (a git worktree or a jj workspace, not `jj new main` here,
//      which would replace this script): npm ci, npm run build;
//   2. cp THIS_CHECKOUT/scripts/test-mobile-layout.mjs MAIN/scripts/;
//   3. in MAIN: BEADS_DEMO=1 npm run start -- --port 3211;
//   4. in MAIN: SCOTTY_TEST_URL=http://localhost:3211 SCOTTY_LAYOUT_SNAPSHOT=/tmp/base.json
//      SCOTTY_LAYOUT_MODE=record node scripts/test-mobile-layout.mjs
//   5. back here, with this checkout's server: SCOTTY_LAYOUT_SNAPSHOT=/tmp/base.json (compare).
// Record mode keeps the build checks. They run before any page is measured, so a stale or
// foreign build exits 1 and writes no baseline; a baseline of the wrong build would make every
// later compare wrong. The file is written at the end of a run that passed the build checks.
// The compare is required: without SCOTTY_LAYOUT_SNAPSHOT the script exits 2 before it runs,
// unless SCOTTY_LAYOUT_SKIP_COMPARE=1 is set. Then the compare is skipped and the output says so.
// Also exit 2 before the run: SCOTTY_LAYOUT_MODE without SCOTTY_LAYOUT_SNAPSHOT, a mode other
// than record or compare, compare mode with a snapshot file that does not exist, and
// SCOTTY_LAYOUT_SNAPSHOT together with SCOTTY_LAYOUT_SKIP_COMPARE=1.
// Self-test, with no server (Chromium only):
//   SCOTTY_LAYOUT_SELFTEST=1 node scripts/test-mobile-layout.mjs
//
// Needs an isolated demo server, as the other scripts/test-*.mjs files do:
//   BEADS_DEMO=1 npm run start -- --port 3210
//   SCOTTY_TEST_URL=http://localhost:3210 node scripts/test-mobile-layout.mjs
// Optional: SCOTTY_BROWSER_EXECUTABLE, SCOTTY_LAYOUT_VIEWS=board,list,
// SCOTTY_SHOTS_DIR=DIR (a screenshot of every view and width).
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

// The checkout that holds this script. The served build must come from here.
const checkoutDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const base = process.env.SCOTTY_TEST_URL;
const selftest = process.env.SCOTTY_LAYOUT_SELFTEST === "1";
if (!base && !selftest) {
  console.error("SCOTTY_TEST_URL is required; use an isolated demo server");
  process.exit(2);
}

const ALL_VIEWS = [
  "board", "list", "epics", "focus", "graph", "insights",
  "activity", "needsyou", "achievements", "publish", "settings",
  "drawer", // the bead detail drawer, opened over the board
  "focus-grouped", // Focus with "Group by assignee", which has its own layout
];
const viewQuery = (v) => {
  if (v === "drawer") return "view=board&bead=bd-7e40.2";
  if (v === "focus-grouped") return "view=focus";
  return `view=${v}`;
};
const views = (process.env.SCOTTY_LAYOUT_VIEWS || ALL_VIEWS.join(",")).split(",").filter(Boolean);
const widths = [360, 390, 768];
// 1000 px sits between the sidebar breakpoint (768) and the desktop layout (1024). Tap target
// and font rules apply below 48rem only, so at 1000 px only the layout checks run.
// 820 px is an iPad in portrait, between the sidebar breakpoint and 1024.
// 1100 and 1200 px are between 1024 and the 1280 desktop width: the sidebar and the page header
// compete for room there, and a header that does not wrap loses its right-hand controls.
// 1016 px is the first width where list rows stop wrapping with the default sidebar (the pane
// content is 744 px, over the 740 px threshold). From 1024 px (lg) the row is the desktop row,
// with the label chips shown, so a long label can push a row sideways at 1024 and 1050 px.
const layoutOnlyWidths = [820, 1000, 1016, 1024, 1050, 1100, 1200];
// A tap-target control (navigation, primary actions) is 44x44. Every other control is 24x24
// (WCAG 2.5.8, level AA), so dense controls keep their size (review on #129).
const MIN_TARGET = 44;
const MIN_DENSE_TARGET = 24;
const MIN_INPUT_FONT = 16;
// The app shell is text-sm (14px). The floor guards against a regression of that size.
const MIN_BASE_FONT = 14;
const MIN_TEXT_FONT = 12;
const snapshotFile = process.env.SCOTTY_LAYOUT_SNAPSHOT;
const snapshotMode = process.env.SCOTTY_LAYOUT_MODE || "compare";
const skipCompare = process.env.SCOTTY_LAYOUT_SKIP_COMPARE === "1";
// Checked before the browser starts: an unset or missing baseline, an unknown mode, and a
// snapshot with the skip fail in a second, not after the run. A baseline file that exists but
// does not parse is still found only at the compare, after the run.
if (!selftest) {
  const problem = compareConfigProblem({ snapshot: snapshotFile, mode: process.env.SCOTTY_LAYOUT_MODE, skip: skipCompare });
  if (problem) {
    console.error(problem);
    process.exit(2);
  }
}
const shotsDir = process.env.SCOTTY_SHOTS_DIR;

// Runs in the page. Returns plain data only.
function measure({ minTarget, minDenseTarget = 24, minInputFont, minTextFont, listView = false, deskWidth = 1024, desktopListRow = false }) {
  const labelOf = (el) => el.getAttribute("aria-label") || el.getAttribute("title")
    || (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 30)
    || el.getAttribute("placeholder") || "";
  const describe = (el) => {
    const label = labelOf(el);
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
    return `${el.tagName.toLowerCase()}${cls ? "." + cls : ""}[${label}]`;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
  };
  const inCanvas = (el) => Boolean(el.closest(".react-flow__pane, .react-flow__viewport"));
  // The same wrappers as INLINE_WRAPPERS in components/description-content.tsx (solo links).
  const INLINE_WRAPPERS = new Set(["STRONG", "EM", "B", "I", "DEL", "S", "U", "MARK", "SPAN", "SUB", "SUP"]);
  // The ancestors that cut the control off. A sideways scroller is reported by the
  // sideways-scroller check below. A hidden or clip ancestor makes the control unreachable,
  // so it is reported as off screen.
  // Each axis is checked on its own: overflow-x for the left and right sides, overflow-y for
  // the top and bottom. The first ancestor that cuts an axis decides it. A scroller (auto or
  // scroll) makes that axis reachable, and the walk goes on for the other axis. A hidden or
  // clip ancestor ends the walk: the control is clipped. A control below the fold of a
  // vertical scroller is reachable by scrolling, so it is not reported.
  // Returns { node, scroller, scrolledX, scrolledY }, or null when nothing cuts the control.
  const scrolls = (o) => o === "auto" || o === "scroll";
  const clippedBy = (el, r) => {
    let scrolledX = null;
    let scrolledY = null;
    // A fixed box is not clipped by the ancestors above it, unless one of them has a transform
    // or filter (that ancestor becomes its containing block).
    let escaped = getComputedStyle(el).position === "fixed";
    for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n);
      const holdsFixed = s.transform !== "none" || s.filter !== "none";
      const skip = escaped && !holdsFixed;
      if (holdsFixed) escaped = false;
      if (s.position === "fixed") escaped = true;
      if (skip) continue;
      const ox = s.overflowX;
      const oy = s.overflowY;
      if (ox === "visible" && oy === "visible") continue;
      // overflow does not apply to an inline box or display contents, so it clips nothing
      // (a truncate span around a 44px inline-flex link is shorter than the link).
      if (s.display === "inline" || s.display === "contents") continue;
      const nr = n.getBoundingClientRect();
      const cutX = !scrolledX && ox !== "visible" && (r.right > nr.right + 1 || r.left < nr.left - 1);
      const cutY = !scrolledY && oy !== "visible" && (r.bottom > nr.bottom + 1 || r.top < nr.top - 1);
      if ((cutX && !scrolls(ox)) || (cutY && !scrolls(oy))) {
        return { node: n, scroller: false, scrolledX: Boolean(scrolledX), scrolledY: Boolean(scrolledY) };
      }
      if (cutX) scrolledX = n;
      if (cutY) scrolledY = n;
    }
    if (!scrolledX && !scrolledY) return null;
    return { node: scrolledX || scrolledY, scroller: true, scrolledX: Boolean(scrolledX), scrolledY: Boolean(scrolledY) };
  };
  // A fixed control does not move when the page scrolls, so only the viewport can show it.
  const inFixed = (el) => {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      if (getComputedStyle(n).position === "fixed") return true;
    }
    return false;
  };
  // The page can scroll down to scrollHeight unless the root hides its overflow. The viewport
  // takes its overflow from html, or from body when html is visible.
  const rootOverflowY = (() => {
    const html = getComputedStyle(document.documentElement).overflowY;
    return html !== "visible" ? html : getComputedStyle(document.body).overflowY;
  })();
  const pageScrollsY = rootOverflowY !== "hidden" && rootOverflowY !== "clip";
  // The vertical range (viewport coordinates) that the user can bring on screen.
  const reachY = (el) => {
    if (inFixed(el) || !pageScrollsY) return { top: 0, bottom: window.innerHeight };
    return { top: -window.scrollY, bottom: Math.max(root.scrollHeight, window.innerHeight) - window.scrollY };
  };

  const root = document.documentElement;
  const out = {
    client: root.clientWidth,
    scroll: root.scrollWidth,
    // The app shell sets its own size, so the body size (16px by default) cannot fail.
    // The size of the main element is the page base that the user reads.
    mainFont: document.querySelector("main") ? parseFloat(getComputedStyle(document.querySelector("main")).fontSize) : 0,
    sharedLabels: [],
    overlaps: [],
    graphNodes: 0,
    wideBlocks: [],
    overflowing: [],
    smallTargets: [],
    smallDense: [],
    squashed: [],
    slivers: [],
    idCut: [],
    idChecked: 0,
    chips: { total: 0, shown: 0 },
    drawerHeaderCopy: -1,
    offscreen: [],
    sideScrollers: [],
    smallInputs: [],
    smallText: [],
    controls: [],
  };

  for (const el of document.body.querySelectorAll("*")) {
    if (!visible(el) || inCanvas(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > root.clientWidth + 1 && out.overflowing.length < 8) {
      out.overflowing.push(`${describe(el)} right=${Math.round(r.right)}`);
    }
  }

  // Nothing may need sideways scrolling. A code block (pre) keeps its own scroll bar,
  // because a long line cannot wrap. The graph canvas pans by design.
  for (const el of document.body.querySelectorAll("*")) {
    if (!visible(el) || inCanvas(el) || el.closest("pre") || el.matches(".bd-md table, .bd-md .bd-md-table-scroll")) continue;
    // From 1024px the board and Focus columns scroll sideways inside their own pane by design.
    // Only those column panes (overflow-y hidden) are exempt; a vertical pane must not scroll sideways.
    // The grouped Focus matrix (overflow auto, a min-w-max child) scrolls both ways by design.
    if (window.innerWidth >= deskWidth && el.matches(".bd-scroll")
      && (getComputedStyle(el).overflowY === "hidden" || el.querySelector(":scope > .lg\\:min-w-max"))) continue;
    const ox = getComputedStyle(el).overflowX;
    if ((ox === "auto" || ox === "scroll") && el.scrollWidth > el.clientWidth + 1 && out.sideScrollers.length < 8) {
      out.sideScrollers.push(`${describe(el)} scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`);
    }
  }

  // A markdown table or code block wider than the box that holds it must have its own scroller.
  // Without one the shell clips it, and part of the content cannot be reached.
  for (const el of document.querySelectorAll(".bd-md table, .bd-md pre")) {
    if (!visible(el)) continue;
    const scroller = el.closest(".bd-md-table-scroll") || (el.tagName === "PRE" ? el : null);
    const ox = scroller ? getComputedStyle(scroller).overflowX : "visible";
    const host = el.closest(".bd-md");
    const room = host ? host.getBoundingClientRect().width : root.clientWidth;
    const wide = Math.max(el.scrollWidth, el.getBoundingClientRect().width) > room + 1;
    if (wide && ox !== "auto" && ox !== "scroll" && out.wideBlocks.length < 8) {
      out.wideBlocks.push(`${el.tagName.toLowerCase()} is ${Math.round(Math.max(el.scrollWidth, el.getBoundingClientRect().width))}px in a ${Math.round(room)}px box with no scroller`);
    }
  }

  // Graph nodes must not sit on top of each other (a bigger font could push them together).
  // The graph is fitted to the screen, often at a zoom near 0.2. Overlap is measured in
  // layout units (box size on screen divided by the zoom), so a few units still count.
  const nodeBoxes = [...document.querySelectorAll(".react-flow__node")].filter(visible)
    .map((n) => {
      const r = n.getBoundingClientRect();
      const zoom = n.offsetWidth ? r.width / n.offsetWidth : 1;
      return { el: n, r, zoom: zoom || 1 };
    });
  out.graphNodes = nodeBoxes.length;
  for (let i = 0; i < nodeBoxes.length; i++) {
    for (let j = i + 1; j < nodeBoxes.length; j++) {
      const a = nodeBoxes[i].r;
      const b = nodeBoxes[j].r;
      const zoom = nodeBoxes[i].zoom;
      const w = (Math.min(a.right, b.right) - Math.max(a.left, b.left)) / zoom;
      const h = (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) / zoom;
      if (w > 2 && h > 2 && out.overlaps.length < 8) {
        out.overlaps.push(`${describe(nodeBoxes[i].el)} and ${describe(nodeBoxes[j].el)} overlap by ${Math.round(w)}x${Math.round(h)} units`);
      }
    }
  }

  const controls = document.body.querySelectorAll(
    'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="checkbox"], [role="switch"], [role="option"]',
  );
  for (const el of controls) {
    if (!visible(el) || inCanvas(el)) continue;
    const isToggle = el.tagName === "INPUT" && /^(checkbox|radio)$/.test(el.type);
    // A checkbox or radio is tapped through its label, so the label box is the target.
    const box = isToggle ? (el.closest("label") || el) : el;
    // A label that wraps several controls would pass for all of them, so it is a failure.
    if (isToggle && box !== el && box.querySelectorAll('input:not([type="hidden"]), button, select, textarea, a[href]').length > 1) {
      out.sharedLabels.push(`${describe(el)} label wraps more than one control`);
    }
    const r = box.getBoundingClientRect();
    const w = Math.round(r.width);
    const h = Math.round(r.height);
    // The compare key is the tag plus the label: class text never enters it.
    out.controls.push({ name: describe(el), key: `${el.tagName.toLowerCase()}[${labelOf(el)}]`, w, h });
    const clip = clippedBy(el, r);
    if (out.offscreen.length < 12) {
      // An axis that a scroller ancestor already makes reachable is not checked against the page.
      const y = reachY(el);
      if (clip && !clip.scroller) {
        out.offscreen.push(`${describe(el)} clipped by ${describe(clip.node)}`);
      } else if (!clip?.scrolledX && (r.right > root.clientWidth + 1 || r.left < -1)) {
        out.offscreen.push(`${describe(el)} left ${Math.round(r.left)} right ${Math.round(r.right)} of ${root.clientWidth}`);
      } else if (!clip?.scrolledY && (r.top < y.top - 1 || r.bottom > y.bottom + 1)) {
        out.offscreen.push(`${describe(el)} top ${Math.round(r.top)} bottom ${Math.round(r.bottom)} outside the reachable ${Math.round(y.top)}..${Math.round(y.bottom)}`);
      }
    }
    // WCAG 2.5.8 exempts a link inside a line of text, so an inline anchor is not measured.
    // A link that is all the text of its parent stands alone on its line: it is measured.
    // The renderer gives the 44px target to a link that is all of its paragraph (P), also when
    // it sits inside inline wrappers such as bold or italic text (the P gets bd-md-solo-link).
    // The audit walks up through the same wrappers to the P and measures that case. The check
    // reads the structure, not the class, so a solo link that lost its class still fails.
    // A link alone in a list item, or one in a sentence inside bold text, is exempt.
    let para = el.tagName === "A" ? el.parentElement : null;
    while (para && INLINE_WRAPPERS.has(para.tagName)) para = para.parentElement;
    const aloneInParent = Boolean(para) && para.tagName === "P"
      && (para.textContent || "").trim() === (el.textContent || "").trim();
    const inlineLink = el.tagName === "A" && getComputedStyle(el).display === "inline" && !aloneInParent;
    // The class sits on the control or, for a checkbox or radio, on its label.
    // A link that is all of its paragraph gets the 44px target from .bd-md-solo-link, so it is one too.
    const tapTarget = el.classList.contains("tap-target") || box.classList.contains("tap-target") || aloneInParent;
    const need = tapTarget ? minTarget : minDenseTarget;
    if (!inlineLink && (w < need || h < need)) {
      (tapTarget ? out.smallTargets : out.smallDense).push(`${describe(el)} ${w}x${h}${box === el ? "" : " (label)"}`);
    }
    // Squashed control: its content spills out below the box (a flex item that shrank).
    if (!isToggle && !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && el.children.length) {
      let lowest = r.bottom;
      for (const c of el.querySelectorAll("*")) {
        if (!visible(c)) continue;
        lowest = Math.max(lowest, c.getBoundingClientRect().bottom);
      }
      if (lowest > r.bottom + 2) out.squashed.push(`${describe(el)} box ${h}px, content ${Math.round(lowest - r.top)}px`);
    }
    if (!isToggle && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < minInputFont) out.smallInputs.push(`${describe(el)} ${fs}px`);
    }
  }

  // Text cut by an ellipsis into a sliver: a title that shows one letter is not readable.
  for (const el of document.body.querySelectorAll("*")) {
    if (!visible(el) || inCanvas(el)) continue;
    if (getComputedStyle(el).textOverflow !== "ellipsis") continue;
    const text = (el.textContent || "").trim();
    const w = Math.round(el.getBoundingClientRect().width);
    // Only text that is really cut off counts; a short chip that fits is fine.
    // A row title in the list view needs 120px; other cut text (label chips, theme names) keeps 60px.
    // A child row in an open epic (any nesting depth) gets the same 120px as a list row title.
    const isEpicChildTitle = el.matches("span.flex-1") && el.closest('[data-epic-id] > div:not([aria-expanded]) > div[role="button"]');
    const isRowTitle = isEpicChildTitle || (listView && el.matches(".truncate") && el.tagName !== "BUTTON" && !el.hasAttribute("data-label-chip") && el.closest("[data-keyboard-bead-id]"));
    // From lg the list row is main's desktop row (review on #129), which does not wrap. With a wide
    // sidebar its title can be cut short, as on main, so desktopListRow skips list row titles.
    if (desktopListRow && isRowTitle && !isEpicChildTitle) continue;
    if (text.length > 8 && w < (isRowTitle ? 120 : 60) && el.scrollWidth > el.clientWidth + 1 && out.slivers.length < 8) out.slivers.push(`${describe(el)} ${w}px wide`);
  }

  // A bead id is the one text the user copies whole, so an ellipsis on it hides part of the id.
  // Only the list rows below 640px have an 88px ID column that may cut a long id. Every other
  // view (the drawer, for example) is checked at every width.
  for (const el of document.body.querySelectorAll('button[title^="Copy "]')) {
    if (listView && window.innerWidth < 640) break;
    if (!visible(el) || inCanvas(el)) continue;
    out.idChecked += 1;
    if (el.scrollWidth > el.clientWidth + 1 && out.idCut.length < 8) {
      out.idCut.push(`${describe(el)} scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`);
    }
  }

  // List label chips (data-label-chip): how many exist and how many show.
  for (const el of document.querySelectorAll("[data-label-chip]")) {
    out.chips.total += 1;
    if (visible(el)) out.chips.shown += 1;
  }
  // The drawer header holds the id button and Copy link. Counting there proves the drawer's own
  // id button was checked, which the page-wide count cannot (the board cards also have Copy buttons).
  const copyLink = document.querySelector('button[title="Copy link"]');
  if (copyLink && copyLink.parentElement) {
    out.drawerHeaderCopy = [...copyLink.parentElement.querySelectorAll('button[title^="Copy "]')].filter((b) => visible(b)).length;
  }

  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue.trim()) continue;
    const el = n.parentElement;
    if (!el || !visible(el) || inCanvas(el) || el.closest("script, style, noscript")) continue;
    // Only text in a tap-target control has the 12px floor. Captions and badges elsewhere keep
    // their desktop size (review on #129).
    if (!el.closest(".tap-target")) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < minTextFont) {
      const key = describe(el);
      if (!seen.has(key)) {
        seen.add(key);
        out.smallText.push(`${key} ${fs}px`);
      }
    }
  }
  return out;
}

const errors = [];
const failures = [];
const desktop = {};
const compared = { controls: 0, views: 0 };
const idChecks = [];
// Whether the long-label chips must show, by sidebar pass and viewport width. The chips use
// main's rule: hidden below lg (1024px) and shown from lg, whatever the sidebar width. Review on
// #129 asked desktop to keep that rule, so a 1024-1130px window with the sidebar open keeps them.
const CHIPS_SHOWN = {
  default: { 1000: false, 1016: false, 1024: true, 1050: true, 1100: true, 1200: true },
  "sidebar-400": { 1024: true, 1100: true, 1280: true, 1440: true },
};
function chipProblem(pass, width, shown) {
  const want = (CHIPS_SHOWN[pass] || {})[width];
  if (want === undefined || want === shown) return "";
  return `label chips are ${shown ? "visible" : "hidden"} at ${width}px (${pass} sidebar); expected ${want ? "visible" : "hidden"}`;
}
// A page with no chip element would pass on nothing, so that is a problem where chips are expected.
function chipVerdict(pass, width, chips) {
  if ((CHIPS_SHOWN[pass] || {})[width] === undefined) return "";
  if (!chips.total) return `no label chip element on the page at ${width}px (${pass} sidebar)`;
  return chipProblem(pass, width, chips.shown > 0);
}
let measuredPages = 0;
let measuredStates = 0;
let nativeDialogs = 0;

// Write guard. The audit only reads. Any request to /api/ that is not GET or HEAD is
// aborted before it reaches the server and recorded, and the run fails. This protects a server
// with real beads if the app ever drops window.confirm before a delete. Install it on a context
// before any page route; a page route must call route.fallback() (not continue()) for writes,
// or the request skips the guard.
const blockedWrites = [];
const ignoredPings = [];
// Turns the recorded writes into one failure. A usage ping is not recorded here.
function reportBlockedWrites() {
  if (blockedWrites.length) fail(0, "audit", "a write request was sent (aborted before it reached the server)", [...new Set(blockedWrites)]);
}
async function installWriteGuard(context) {
  await context.route("**/api/**", async (route) => {
    const method = route.request().method();
    if (method === "GET" || method === "HEAD") return route.fallback();
    const where = `${method} ${new URL(route.request().url()).pathname}`;
    // Every page load sends one usage ping. It is aborted too (the audit must not count as app
    // usage), but it is not a failure. The entry is exact: no other method or path is exempt.
    if (where === "POST /api/telemetry") {
      ignoredPings.push(where);
      return route.abort("blockedbyclient");
    }
    blockedWrites.push(where);
    return route.abort("blockedbyclient");
  });
}

function fail(width, view, kind, items) {
  if (!items.length) return;
  failures.push({ width, view, kind, items });
}

function report(width, label, m, layoutOnly = false) {
  if (m.scroll > m.client) {
    fail(width, label, "page scrolls sideways", [
      `scrollWidth ${m.scroll} > clientWidth ${m.client}`, ...m.overflowing,
    ]);
  }
  fail(width, label, "an element scrolls sideways", m.sideScrollers);
  if (!layoutOnly) {
    if (m.mainFont < MIN_BASE_FONT) fail(width, label, `page base font (main under ${MIN_BASE_FONT}px)`, [`${m.mainFont}px`]);
    fail(width, label, `tap-target controls under ${MIN_TARGET}x${MIN_TARGET}`, m.smallTargets);
    fail(width, label, `controls under ${MIN_DENSE_TARGET}x${MIN_DENSE_TARGET}`, m.smallDense);
    fail(width, label, "a label wraps more than one control", m.sharedLabels);
  }
  fail(width, label, "control content spills out of its box", m.squashed);
  fail(width, label, "text cut to a sliver by an ellipsis (list row titles under 120px, other text under 60px)", m.slivers);
  fail(width, label, "bead id cut off by an ellipsis", m.idCut);
  fail(width, label, "graph nodes overlap", m.overlaps);
  // Without nodes the overlap check passes on nothing, so a graph view with none is a failure.
  if (label === "graph" && !m.graphNodes) fail(width, label, "no graph nodes were measured", ["the graph view showed no node"]);
  fail(width, label, "markdown block wider than its box with no scroller", m.wideBlocks);
  fail(width, label, "control outside the screen or clipped", m.offscreen);
  if (!layoutOnly) {
    fail(width, label, `inputs under ${MIN_INPUT_FONT}px`, m.smallInputs);
    fail(width, label, `text under ${MIN_TEXT_FONT}px in a tap-target control`, m.smallText);
  }
}

// Menus, dialogs and sheets are portals that exist only when open. Each state opens one over
// the board and measures it with the same rules. A state that cannot be opened is a failure.
const STATES = [
  {
    name: "filter-menu",
    open: async (p) => {
      await p.getByRole("button", { name: /^Status/ }).first().click();
      await p.getByRole("menu").first().waitFor({ timeout: 5000 });
    },
  },
  {
    name: "create-modal",
    open: async (p) => {
      await p.getByRole("button", { name: /New/ }).first().click();
      await p.getByRole("dialog").first().waitFor({ timeout: 5000 });
    },
  },
  {
    name: "command-palette",
    open: async (p) => {
      await p.keyboard.press("Control+k");
      await p.locator("[cmdk-root]").first().waitFor({ timeout: 5000 });
    },
  },
  {
    name: "navigation-sheet",
    maxWidth: 767, // from 768px the sidebar is always shown
    open: async (p) => {
      await p.locator('button[aria-label="Open navigation and project menu"]').click();
      await p.locator('[data-slot="sheet-content"]').waitFor({ timeout: 5000 });
    },
  },
  {
    name: "project-switcher",
    open: async (p) => {
      const menu = p.locator('button[aria-label="Open navigation and project menu"]');
      if (await menu.isVisible()) await menu.click();
      await p.getByRole("button", { name: /^Select project/ }).first().click();
      await p.getByRole("menuitem").first().waitFor({ timeout: 5000 });
    },
  },
  {
    name: "report-menu",
    open: async (p) => {
      const menu = p.locator('button[aria-label="Open navigation and project menu"]');
      if (await menu.isVisible()) await menu.click();
      await p.getByRole("button", { name: /Report \/ request/ }).first().click();
      await p.getByRole("menuitem", { name: /Report a bug/ }).waitFor({ timeout: 5000 });
    },
  },
  {
    name: "drawer-assignee",
    view: "drawer",
    open: async (p) => {
      await p.getByRole("button", { name: "Change assignee" }).click();
      await p.locator('input[aria-label="Assignee"]').waitFor({ timeout: 5000 });
    },
  },
  {
    name: "drawer-add-dependency",
    view: "drawer",
    open: async (p) => {
      await p.getByRole("button", { name: /Add dependency/ }).click();
      const search = p.locator('input[aria-label="Search dependency beads"]');
      await search.waitFor({ timeout: 5000 });
      await search.fill("bd-");
      await p.waitForTimeout(300);
    },
  },
  {
    name: "new-epic-modal",
    view: "epics",
    open: async (p) => {
      await p.getByRole("button", { name: /New epic/ }).click();
      await p.getByRole("dialog").first().waitFor({ timeout: 5000 });
    },
  },
  // Not opened, and the reason:
  //  - drawer epic picker: the drawer Epic field is a link to the parent, not a picker.
  // The delete confirm is a native window.confirm. It is browser UI, not page content, so
  // the audit cannot measure it. The step below opens it and dismisses it (nativeDialogs).
];

// A description with the markdown that the demo data lacks: a standalone link, an inline
// link, a task list, a table wider than the screen and a code block with a long line.
const FIXTURE_BEAD = "bd-7e40.2";
const FIXTURE_MARK = "Fixture standalone link";
const FIXTURE_DESCRIPTION = [
  "Intro text with an [inline link](https://example.com/inline) inside a sentence.",
  "",
  `[${FIXTURE_MARK}](https://example.com/alone)`,
  "",
  "- [ ] first task item",
  "- [x] second task item",
  "",
  "| unbreakable_column_heading_one | unbreakable_column_heading_two | unbreakable_column_heading_three |",
  "| --- | --- | --- |",
  "| unbreakable_cell_text_number_one | unbreakable_cell_text_number_two | unbreakable_cell_text_number_three |",
  "",
  "```sh",
  "echo this_is_a_very_long_line_of_code_that_cannot_wrap_and_must_scroll_inside_its_own_box_without_moving_the_page_sideways",
  "```",
].join("\n");

async function routeFixture(page) {
  await page.route("**/api/p/demo/beads", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const json = await res.json();
    for (const b of json.beads || []) if (b.id === FIXTURE_BEAD) b.description = FIXTURE_DESCRIPTION;
    return route.fulfill({ response: res, json });
  });
}

// The demo ids are at most 9 characters, so they fit even in a narrow ID column. The list view
// gets one bead with a 14 character id, which is cut off by the old 88px column at 640-1023px.
const LONG_ID_BEAD = "bd-c552.3";
const LONG_ID = "bd-abcdef12345";
// Two long label chips, on an open bead that shows in the list and the board. Only below lg
// (1024px): from lg the list row is main's desktop row, which the 1280px compare covers.
const LONG_LABEL_BEAD = "bd-9f2a.4";
const LONG_LABELS = ["a-very-long-label-name-for-testing-one", "a-very-long-label-name-for-testing-two"];

async function routeLongId(page, { longLabels = true } = {}) {
  await page.route("**/api/p/demo/beads", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const json = await res.json();
    for (const b of json.beads || []) {
      if (b.id === LONG_ID_BEAD) b.id = LONG_ID;
      if (longLabels && b.id === LONG_LABEL_BEAD) b.labels = LONG_LABELS;
    }
    return route.fulfill({ response: res, json });
  });
}

async function openView(page, view, opts = {}) {
  // The 1280px baseline uses demo data, so the fixtures stay off there unless the caller asks for them.
  const fixtures = Boolean(opts.fixtures) || page.viewportSize().width < 1280;
  if (view === "drawer" || view === "drawer-markdown") await routeFixture(page);
  // The 1280px baseline was recorded with the demo ids, so desktop keeps them.
  const longLabels = page.viewportSize().width < 1024;
  if ((view === "list" || view === "board") && fixtures) await routeLongId(page, { longLabels });
  await page.goto(`${base}/p/demo?${viewQuery(view)}`, { waitUntil: "domcontentloaded" });
  await page.locator("main, [role='main'], h1, h2").first().waitFor({ timeout: 15000 });
  // The beads stream keeps the network busy, so wait a fixed time for the first render.
  await page.waitForTimeout(1500);
  if (view === "drawer") {
    // Without the fixture text on the page the markdown checks would pass on nothing.
    await page.getByText(FIXTURE_MARK).first().waitFor({ timeout: 10000 });
  }
  if (view === "list" && fixtures) {
    // Without the long id on the page the id check would pass on nothing.
    await page.locator(`button[title="Copy ${LONG_ID}"]`).first().waitFor({ timeout: 10000 });
  }
  if ((view === "list" || view === "board") && fixtures && longLabels) {
    // The list hides the chips below 1024px, so wait for the element and not for its display.
    await page.getByText(LONG_LABELS[0], { exact: true }).first().waitFor({ state: "attached", timeout: 10000 });
  }
  if (view === "epics" && page.viewportSize().width < 1280) {
    // Child rows only exist in an open epic, so open the first epic with children. Expanding is
    // client state and sends no request. 1280px stays collapsed, as the baseline was recorded.
    // A closed child is hidden, so an epic can count children and still show none: try each.
    const ids = await page.locator('[data-epic-id] > div[aria-expanded="false"]').evaluateAll((rows) => rows.map((r) => r.parentElement.dataset.epicId));
    let opened = null;
    for (const id of ids) {
      await page.locator(`[data-epic-id="${id}"] > div[aria-expanded]`).first().click();
      const child = page.locator(`[data-epic-id="${id}"] > div:not([aria-expanded]) > div[role="button"]`).first();
      if (await child.waitFor({ timeout: 1500 }).then(() => true, () => false)) { opened = id; break; }
    }
    if (!opened) throw new Error("epics: no epic with a visible child row to open");
    await page.waitForTimeout(300);
  }
  if (view === "focus-grouped") {
    await page.locator('label:has-text("Group by") select').selectOption("assignee");
    await page.locator('section[aria-label^="Assignee:"]').first().waitFor({ timeout: 5000 });
    await page.waitForTimeout(300);
  }
}

// The sidebar footer shows "Build N . SHA". Returns that text, or "" when it is missing.
function parseBuildLine(text) {
  const found = String(text).match(/Build\s+(\S+)\s*·\s*([0-9a-f]{6,40})/);
  return found ? `Build ${found[1]} · ${found[2]}` : "";
}

// The verdict on the build probe: ok, or a message that says why the run must stop.
function buildVerdict(line, probeError) {
  if (line) return { ok: true, message: line };
  return {
    ok: false,
    message: probeError
      ? `could not read the build line: ${probeError}`
      : "no build line in the sidebar footer; build the app from a git checkout",
  };
}

// The desktop compare is required. Returns "" when the settings are usable, or why they are not.
// exists is injectable so the self-test needs no real file.
function compareConfigProblem({ snapshot, mode, skip, exists = fs.existsSync }) {
  if (mode && mode !== "record" && mode !== "compare") {
    return `SCOTTY_LAYOUT_MODE=${mode} is not a mode; use record or compare`;
  }
  if (mode && !snapshot) return "SCOTTY_LAYOUT_MODE is set but SCOTTY_LAYOUT_SNAPSHOT is not; name the baseline file";
  if (snapshot && skip) return "SCOTTY_LAYOUT_SNAPSHOT and SCOTTY_LAYOUT_SKIP_COMPARE=1 are both set; choose one";
  if (!snapshot && !skip) {
    return "the 1280px desktop compare needs a baseline: set SCOTTY_LAYOUT_SNAPSHOT=FILE " +
      "(record it on main with SCOTTY_LAYOUT_MODE=record), or set SCOTTY_LAYOUT_SKIP_COMPARE=1 to skip the compare";
  }
  if (snapshot && (mode || "compare") === "compare" && !exists(snapshot)) {
    return `SCOTTY_LAYOUT_SNAPSHOT=${snapshot} does not exist; record it on main first with SCOTTY_LAYOUT_MODE=record`;
  }
  return "";
}

// The commit that next.config.ts bakes into a build of this checkout (BUILD_SHA wins, as there).
function checkoutSha(dir) {
  if (process.env.BUILD_SHA) return process.env.BUILD_SHA;
  try {
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { cwd: dir, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}

// The source that a build reads. A file here that is newer than .next/BUILD_ID is not in the build.
// public is left out: next start serves it as it is, so a change there needs no build.
const SOURCE_DIRS = ["app", "components", "lib", "hooks"];
const SOURCE_FILES = ["next.config.ts", "package.json", "package-lock.json", "postcss.config.mjs", "proxy.ts", "instrumentation.ts", "instrumentation-node.ts", "tsconfig.json"];
function newestSource(dir) {
  let newest = { file: "", mtime: 0 };
  const visit = (p) => {
    let st;
    try { st = fs.statSync(p); } catch { return; }
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(p)) if (name !== "node_modules" && !name.startsWith(".")) visit(path.join(p, name));
    } else if (st.mtimeMs > newest.mtime) {
      newest = { file: path.relative(dir, p), mtime: st.mtimeMs };
    }
  };
  for (const d of SOURCE_DIRS) visit(path.join(dir, d));
  for (const f of SOURCE_FILES) visit(path.join(dir, f));
  return newest;
}

// Whether the server serves the build of this checkout. The build line alone cannot tell: it
// names the last commit, so a stale build of the same commit prints the same line. Three checks:
//   1. the SHA in the build line is the checkout's SHA (another commit was built);
//   2. every /_next/static file that the page loaded exists in this checkout's .next/static.
//      Next.js names these files by content hash, so a file from another or an older build is
//      missing here. This ties the served assets to this checkout's build output;
//   3. no source file is newer than .next/BUILD_ID (the build is older than the working tree).
// Check 2 covers client code and CSS, the part the layout audit measures; check 3 also covers
// text that only the server renders. Returns a list of problems; empty means the build matches.
function buildIdentityProblems({ line, files, sha, dir }) {
  const problems = [];
  const served = (line.match(/·\s*([0-9a-f]{6,40})$/) || [])[1] || "";
  if (!sha) problems.push("cannot read this checkout's commit (git rev-parse failed and BUILD_SHA is not set)");
  else if (served && !(served.startsWith(sha) || sha.startsWith(served))) {
    problems.push(`the server was built from commit ${served}, this checkout is at ${sha}`);
  }
  const buildIdFile = path.join(dir, ".next", "BUILD_ID");
  let buildTime = 0;
  try { buildTime = fs.statSync(buildIdFile).mtimeMs; } catch { /* no build */ }
  if (!buildTime) {
    problems.push(`no production build in this checkout (${path.relative(dir, buildIdFile)} is missing); run npm run build`);
    return problems;
  }
  const statics = [...new Set(files.map((f) => {
    try { return decodeURIComponent(new URL(String(f), "http://x").pathname); } catch { return ""; }
  }).filter((p) => p.startsWith("/_next/static/")))].sort();
  if (!statics.length) problems.push("the page loaded no /_next/static file, so the served build cannot be matched");
  const missing = statics.filter((p) => !fs.existsSync(path.join(dir, ".next", "static", p.slice("/_next/static/".length))));
  if (missing.length) {
    problems.push(`${missing.length} of ${statics.length} served /_next/static files are not in this checkout's .next/static (first: ${missing[0]}); the server runs another build`);
  }
  const newest = newestSource(dir);
  if (newest.mtime > buildTime + 1000) {
    problems.push(`${newest.file} is newer than the build (.next/BUILD_ID), so the build may be stale; this is a heuristic on file times, and npm run build plus a server restart clears it`);
  }
  return problems;
}

// Font metrics depend on the browser, so a baseline only fits the browser that took it.
// Returns null when they match, or a one-line reason when they do not.
function compareBrowser(recorded, current) {
  if (!recorded || !recorded.name) {
    return "the baseline has no browser record; record it again with this script";
  }
  if (recorded.name !== current.name || recorded.executable !== current.executable) {
    return `the baseline was taken with ${recorded.name} (${recorded.executable}) ` +
      `but this run uses ${current.name} (${current.executable}); use the same browser, or record the baseline again`;
  }
  return null;
}

// Compare the recorded and the measured control sizes of one view.
// Controls are counted per key and size, so a duplicate that appears or disappears is reported.
// Desktop changes at 1280px that were agreed in a bead. Each line must match exactly.
// An entry names the view and how often the compare must report it; a change seen in another
// view, or a different number of times, fails the run.
// The width depends on the browser's font metrics, so it is the width that the browser of the
// baseline measures (chromium 149.0.7827.55, playwright build 1228). A new browser build can move
// it; record a fresh baseline on main with that build and update the width here.
const SEARCH_BOX = "now input[Search beads…  (/)] 132x19";
const SEARCH_BOX_WHY = "the board header always wraps, so the search box is no longer collapsed to an icon";
const ACCEPTED_DESKTOP = [
  { view: "board", line: SEARCH_BOX, hits: 1, why: SEARCH_BOX_WHY },
  { view: "drawer", line: SEARCH_BOX, hits: 1, why: SEARCH_BOX_WHY },
];
let acceptedDesktop = 0;
const acceptedHits = new Map();
function resetAccepted() {
  acceptedDesktop = 0;
  acceptedHits.clear();
}
function dropAccepted(lines, view) {
  return lines.filter((l) => {
    const entry = ACCEPTED_DESKTOP.find((e) => e.view === view && e.line === l);
    if (!entry) return true;
    acceptedDesktop += 1;
    acceptedHits.set(entry, (acceptedHits.get(entry) || 0) + 1);
    return false;
  });
}
// One line per agreed change that was not seen the expected number of times. ranViews limits
// the check to the views that this run measured.
function checkAcceptedHits(ranViews = null) {
  const out = [];
  for (const e of ACCEPTED_DESKTOP) {
    if (ranViews && !ranViews.includes(e.view)) continue;
    const n = acceptedHits.get(e) || 0;
    if (n !== e.hits) out.push(`${e.view}: "${e.line}" seen ${n} time(s), expected ${e.hits}`);
  }
  return out;
}

// The content probe. The build line comes from git and lags the working tree, so two different
// trees can print the same line. Next.js names its script and stylesheet files by content hash,
// so a digest of those names changes when client code or CSS changes. It does not see text that
// only the server renders.
function contentProbe(files) {
  const names = [...new Set(files.map((f) => String(f).split("?")[0]))].sort();
  const digest = createHash("sha256").update(names.join("\n")).digest("hex").slice(0, 8);
  return `served content: ${names.length} files, digest ${digest}`;
}

function compareControls(before, after) {
  const count = (list) => {
    const m = new Map();
    for (const c of list) {
      const k = `${c.key} ${c.w}x${c.h}`;
      m.set(k, (m.get(k) || 0) + 1);
    }
    return m;
  };
  const a = count(before);
  const b = count(after);
  const out = [];
  for (const [k, n] of b) if (n > (a.get(k) || 0)) out.push(`now ${k}${n - (a.get(k) || 0) > 1 || a.has(k) ? ` (+${n - (a.get(k) || 0)})` : ""}`);
  for (const [k, n] of a) if (n > (b.get(k) || 0)) out.push(`was ${k}${n - (b.get(k) || 0) > 1 || b.has(k) ? ` (-${n - (b.get(k) || 0)})` : ""}`);
  return out;
}

// Self-test: runs measure, report and compareControls on synthetic pages, with no server.
async function runSelftest() {
  const args = { minTarget: MIN_TARGET, minInputFont: MIN_INPUT_FONT, minTextFont: MIN_TEXT_FONT };
  const sized = "min-height:44px;min-width:44px";
  const cases = [
    {
      name: "checkbox label: one checkbox in its own label passes",
      html: `<main style="font:16px sans-serif"><label style="display:flex;align-items:center;${sized}"><input type="checkbox"> One</label></main>`,
      kinds: (k) => k.length === 0,
    },
    {
      name: "checkbox label: a label that wraps two checkboxes fails",
      html: `<main style="font:16px sans-serif"><label style="display:flex;align-items:center;${sized}"><input type="checkbox"><input type="checkbox"> Both</label></main>`,
      kinds: (k) => k.some((x) => x.includes("label wraps more than one control")),
    },
    {
      name: "base font: main at 12px fails the base font check",
      html: `<main style="font:12px sans-serif"><p>Twelve pixel text</p></main>`,
      kinds: (k) => k.some((x) => x.includes("page base font")),
    },
    {
      name: "base font: main at 14px passes the base font check",
      html: `<main style="font:14px sans-serif"><p>Fourteen pixel text</p></main>`,
      kinds: (k) => !k.some((x) => x.includes("page base font")),
    },
    {
      name: "compare key: the compare key holds no class text, even with a bracket class",
      html: `<main style="font:16px sans-serif"><button class="w-[6px] flex w-full" style="${sized}">Go</button></main>`,
      controls: (c) => c.length === 1 && c[0].key === "button[Go]",
    },
    {
      name: "build line: a page with a build footer gives the build line",
      html: `<main style="font:16px sans-serif"><p>v0.4.0 <span>Build 209 <span>·</span></span> <a href="#">f99d76d</a></p></main>`,
      build: (text) => {
        const line = parseBuildLine(text);
        return { ok: line === "Build 209 · f99d76d" && buildVerdict(line, "").ok === true, detail: line || "empty" };
      },
    },
    {
      name: "build line: a page without a build footer gives no line and an exit 1 verdict",
      html: `<main style="font:16px sans-serif"><p>v0.4.0</p></main>`,
      build: (text) => {
        const line = parseBuildLine(text);
        const v = buildVerdict(line, "");
        return { ok: line === "" && v.ok === false && /no build line/.test(v.message), detail: v.message };
      },
    },
    {
      name: "build line: a probe error is named in the verdict",
      html: `<main>x</main>`,
      build: () => {
        const v = buildVerdict("", "page.goto: net::ERR_CONNECTION_REFUSED");
        return { ok: v.ok === false && v.message.includes("ERR_CONNECTION_REFUSED"), detail: v.message };
      },
    },
    {
      name: "row title: a list row title cut to 100px is a sliver",
      listView: true,
      html: `<main style="font:16px sans-serif"><div data-keyboard-bead-id="x" role="button"><span class="truncate" style="display:block;width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">A long list title that is cut off</span></div></main>`,
      kinds: (k) => k.some((x) => x.includes("sliver")),
    },
    {
      name: "row title: a list row title with 200px of room is not a sliver",
      listView: true,
      html: `<main style="font:16px sans-serif"><div data-keyboard-bead-id="x" role="button"><span class="truncate" style="display:block;width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">A long list title that is cut off</span></div></main>`,
      kinds: (k) => !k.some((x) => x.includes("sliver")),
    },
    {
      name: "row title: a label chip cut to 100px in a list row is not held to the row title rule",
      listView: true,
      html: `<main style="font:16px sans-serif"><div data-keyboard-bead-id="x" role="button"><span class="truncate" data-label-chip style="display:inline-block;width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">a-very-long-label-name-for-testing</span></div></main>`,
      kinds: (k) => !k.some((x) => x.includes("sliver")),
    },
    {
      name: "row title: a label chip cut to 40px in a list row is still a sliver",
      listView: true,
      html: `<main style="font:16px sans-serif"><div data-keyboard-bead-id="x" role="button"><span class="truncate" data-label-chip style="display:inline-block;width:40px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">a-very-long-label-name-for-testing</span></div></main>`,
      kinds: (k) => k.some((x) => x.includes("sliver")),
    },
    {
      name: "id check: a visible Copy button in a non-list view at 360px is counted by the id check",
      html: `<main style="font:16px sans-serif"><button title="Copy bd-1" style="min-height:44px;min-width:44px">bd-1</button></main>`,
      measured: (m) => m.idChecked === 1,
    },
    {
      name: "id check: a Copy button in a list row at 360px is not counted (the id check is skipped there)",
      listView: true,
      html: `<main style="font:16px sans-serif"><button title="Copy bd-1" style="min-height:44px;min-width:44px">bd-1</button></main>`,
      measured: (m) => m.idChecked === 0,
    },
    {
      name: "id check: the drawer header count holds the id button and Copy link, not the cards behind it",
      html: `<main style="font:16px sans-serif"><div id="card"><button title="Copy bd-9" style="min-height:44px">bd-9</button><button title="Copy bd-8" style="min-height:44px">bd-8</button></div><div id="hdr"><button title="Copy bd-1" style="min-height:44px">bd-1</button><button title="Copy link" style="min-height:44px">l</button></div></main>`,
      measured: (m) => m.drawerHeaderCopy === 2,
    },
    {
      name: "id check: a page with no Copy link button reports no drawer header",
      html: `<main style="font:16px sans-serif"><button title="Copy bd-1" style="min-height:44px">bd-1</button></main>`,
      measured: (m) => m.drawerHeaderCopy === -1,
    },
    {
      name: "row title: a bead id button in a list row is not a row title",
      listView: true,
      html: `<main style="font:16px sans-serif"><div data-keyboard-bead-id="x" role="button"><button title="Copy bd-abcdef12345" class="truncate" style="display:block;width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:12px monospace;min-height:44px">bd-abcdef12345</button></div></main>`,
      kinds: (k) => !k.some((x) => x.includes("sliver")),
    },
    {
      name: "epic child row: a title cut to 60px in an open epic is a sliver",
      html: `<main style="font:16px sans-serif"><section data-epic-id="e"><div role="button" aria-expanded="true" style="min-height:44px">Epic</div><div><div role="button" style="display:flex;width:300px;min-height:44px"><span style="width:200px;flex-shrink:0">bd-1</span><span class="flex-1" style="width:60px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">A long child title that is cut off</span></div></div></section></main>`,
      kinds: (k) => k.some((x) => x.includes("sliver")),
    },
    {
      name: "epic child row: a title with 200px of room in an open epic is not a sliver",
      html: `<main style="font:16px sans-serif"><section data-epic-id="e"><div role="button" aria-expanded="true" style="min-height:44px">Epic</div><div><div role="button" style="display:flex;width:300px;min-height:44px"><span class="flex-1" style="width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">A long child title that is cut off</span></div></div></section></main>`,
      kinds: (k) => !k.some((x) => x.includes("sliver")),
    },
    {
      name: "row title: a chip cut to 100px outside the list is not a sliver",
      html: `<main style="font:16px sans-serif"><span style="display:block;width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">A long chip label that is cut</span></main>`,
      kinds: (k) => !k.some((x) => x.includes("sliver")),
    },
    {
      name: "tap target: an inline link in a sentence of a description is exempt",
      html: `<main style="font:16px sans-serif"><div class="bd-md"><p>See <a href="#x">this link</a> in the text.</p></div></main>`,
      kinds: (k) => !k.some((x) => /^(tap-target )?controls under/.test(x)),
    },
    {
      name: "tap target: a standalone link in a description is measured",
      html: `<main style="font:16px sans-serif"><div class="bd-md"><p><a href="#x">alone on its line</a></p></div></main>`,
      kinds: (k) => k.some((x) => /^(tap-target )?controls under/.test(x)),
    },
    {
      name: "tap target: a link alone in a list item is exempt (the renderer adds no tap target there)",
      html: `<main style="font:16px sans-serif"><div class="bd-md"><ul><li><a href="#x">alone in an item</a></li></ul></div></main>`,
      kinds: (k) => !k.some((x) => /^(tap-target )?controls under/.test(x)),
    },
    {
      name: "solo link: a bold link that is all of its paragraph is measured (the renderer gives it a tap target)",
      html: `<main style="font:16px sans-serif"><div class="bd-md"><p class="bd-md-solo-link"><strong><a href="#x">bold link</a></strong></p></div></main>`,
      kinds: (k) => k.some((x) => /^(tap-target )?controls under/.test(x)),
    },
    {
      name: "solo link: a link in bold and italic that is all of its paragraph is measured",
      html: `<main style="font:16px sans-serif"><div class="bd-md"><p class="bd-md-solo-link"><em><strong><a href="#x">nested link</a></strong></em></p></div></main>`,
      kinds: (k) => k.some((x) => /^(tap-target )?controls under/.test(x)),
    },
    {
      name: "solo link: a nested solo link with the 44px target passes",
      html: `<main style="font:16px sans-serif"><div class="bd-md"><p class="bd-md-solo-link"><strong><a href="#x" style="display:inline-flex;align-items:center;min-height:44px;min-width:44px">bold link</a></strong></p></div></main>`,
      kinds: (k) => !k.some((x) => /^(tap-target )?controls under/.test(x)),
    },
    {
      name: "solo link: a link inside bold text in a sentence is exempt",
      html: `<main style="font:16px sans-serif"><div class="bd-md"><p>See <strong><a href="#x">this link</a></strong> in the text.</p></div></main>`,
      kinds: (k) => !k.some((x) => /^(tap-target )?controls under/.test(x)),
    },
    {
      name: "dense control: a 28px icon button passes the 24px floor",
      html: `<main style="font:16px sans-serif"><button style="width:28px;height:28px;padding:0">x</button></main>`,
      kinds: (k) => !k.some((x) => /^(tap-target )?controls under/.test(x)),
    },
    {
      name: "dense control: a 20px icon button fails the 24px floor",
      html: `<main style="font:16px sans-serif"><button style="width:20px;height:20px;padding:0">x</button></main>`,
      kinds: (k) => k.some((x) => x.startsWith("controls under 24x24")),
    },
    {
      name: "tap target: a 36px button with the tap-target class fails the 44px rule",
      html: `<main style="font:16px sans-serif"><button class="tap-target" style="width:80px;height:36px;padding:0">New</button></main>`,
      kinds: (k) => k.some((x) => x.startsWith("tap-target controls under 44x44")),
    },
    {
      name: "tap target: a 44px button with the tap-target class passes",
      html: `<main style="font:16px sans-serif"><button class="tap-target" style="width:80px;height:44px;padding:0">New</button></main>`,
      kinds: (k) => !k.some((x) => /^(tap-target )?controls under/.test(x)),
    },
    {
      name: "small text: an 11px badge outside a tap-target control passes",
      html: `<main style="font:16px sans-serif"><span style="font-size:11px">P2</span></main>`,
      kinds: (k) => !k.some((x) => x.startsWith("text under")),
    },
    {
      name: "small text: 11px text inside a tap-target control fails",
      html: `<main style="font:16px sans-serif"><button class="tap-target" style="width:80px;height:44px"><span style="font-size:11px">sample data</span></button></main>`,
      kinds: (k) => k.some((x) => x.startsWith("text under 12px in a tap-target control")),
    },
    {
      name: "vertical clip: a control below the bottom of an overflow hidden box is clipped",
      html: `<main style="font:16px sans-serif"><div style="height:60px;overflow:hidden"><div style="height:100px"></div><button style="${sized}">Hidden</button></div></main>`,
      kinds: (k) => k.some((x) => x.includes("outside the screen or clipped")),
    },
    {
      name: "vertical clip: a control above the top of an overflow hidden box is clipped",
      html: `<main style="font:16px sans-serif"><div style="height:60px;overflow:hidden;position:relative;margin-top:100px"><button style="${sized};position:absolute;top:-80px">Above</button></div></main>`,
      kinds: (k) => k.some((x) => x.includes("outside the screen or clipped")),
    },
    {
      name: "vertical clip: a control below the fold of a vertical scroller is reachable",
      html: `<main style="font:16px sans-serif"><div style="height:60px;overflow-y:auto;overflow-x:hidden"><div style="height:300px"></div><button style="${sized}">Below</button></div></main>`,
      kinds: (k) => !k.some((x) => x.includes("outside the screen or clipped")),
    },
    {
      name: "vertical clip: a scroller pane inside an overflow hidden shell (the app layout) is reachable",
      html: `<main style="font:16px sans-serif;height:640px;overflow:hidden;display:flex;flex-direction:column"><div style="flex:1;min-height:0;overflow-y:auto"><div style="height:2000px"></div><button style="${sized}">Deep</button></div></main>`,
      kinds: (k) => !k.some((x) => x.includes("outside the screen or clipped")),
    },
    {
      name: "vertical clip: a control below the fold of a scrolling page is reachable",
      html: `<main style="font:16px sans-serif"><div style="height:2000px"></div><button style="${sized}">Far down</button></main>`,
      kinds: (k) => !k.some((x) => x.includes("outside the screen or clipped")),
    },
    {
      name: "vertical clip: a control above the top of the document is off screen",
      html: `<main style="font:16px sans-serif"><button style="${sized};position:absolute;top:-200px">Above page</button></main>`,
      kinds: (k) => k.some((x) => x.includes("outside the screen or clipped")),
    },
    {
      name: "vertical clip: a fixed control below the viewport is off screen (the page cannot scroll it into view)",
      html: `<main style="font:16px sans-serif"><div style="height:2000px"></div><button style="${sized};position:fixed;bottom:-100px">Fixed</button></main>`,
      kinds: (k) => k.some((x) => x.includes("outside the screen or clipped")),
    },
    {
      name: "vertical clip: a control below the viewport of a page that hides its overflow is off screen",
      html: `<style>html,body{overflow:hidden;margin:0}</style><main style="font:16px sans-serif"><div style="height:2000px"></div><button style="${sized}">Lost</button></main>`,
      kinds: (k) => k.some((x) => x.includes("outside the screen or clipped")),
    },
    {
      name: "vertical clip: a control past the right edge of an overflow hidden box is still clipped",
      html: `<main style="font:16px sans-serif"><div style="width:100px;overflow:hidden;white-space:nowrap"><span style="display:inline-block;width:150px"></span><button style="${sized}">Right</button></div></main>`,
      kinds: (k) => k.some((x) => x.includes("outside the screen or clipped")),
    },
    {
      name: "sideways scroll: a wide pane (bd-scroll) is a sideways scroller below the desktop width",
      html: `<main style="font:16px sans-serif"><div class="bd-scroll" style="width:200px;overflow-x:auto"><div style="width:600px">wide content</div></div></main>`,
      kinds: (k) => k.some((x) => x.includes("an element scrolls sideways")),
    },
    {
      name: "sideways scroll: a column pane (bd-scroll, overflow-y hidden) is exempt from the desktop width up",
      deskWidth: 0,
      html: `<main style="font:16px sans-serif"><div class="bd-scroll" style="width:200px;overflow-x:auto;overflow-y:hidden"><div style="width:600px">wide content</div></div></main>`,
      kinds: (k) => !k.some((x) => x.includes("an element scrolls sideways")),
    },
    {
      name: "sideways scroll: a matrix pane (bd-scroll with a min-w-max child) is exempt from the desktop width up",
      deskWidth: 0,
      html: `<main style="font:16px sans-serif"><div class="bd-scroll" style="width:200px;overflow:auto"><div class="lg:min-w-max" style="width:600px">wide matrix</div></div></main>`,
      kinds: (k) => !k.some((x) => x.includes("an element scrolls sideways")),
    },
    {
      name: "sideways scroll: a vertical pane (bd-scroll, overflow-y auto) with wide content still fails at the desktop width",
      deskWidth: 0,
      html: `<main style="font:16px sans-serif"><div class="bd-scroll" style="width:200px;overflow-x:auto;overflow-y:auto"><div style="width:600px">wide content</div></div></main>`,
      kinds: (k) => k.some((x) => x.includes("an element scrolls sideways")),
    },
    {
      name: "markdown table: a table that scrolls in its own box is not a page scroller",
      html: `<main style="font:16px sans-serif"><div class="bd-md" style="width:300px"><table style="display:block;overflow-x:auto"><tbody><tr><td style="white-space:nowrap">${"x".repeat(80)}</td></tr></tbody></table></div></main>`,
      kinds: (k) => !k.some((x) => x.includes("an element scrolls sideways")),
    },
    {
      name: "markdown table: a markdown table wider than its box with no scroller fails",
      html: `<main style="font:16px sans-serif;overflow:hidden"><div class="bd-md" style="width:300px"><table><tbody><tr><td style="white-space:nowrap">${"x".repeat(80)}</td></tr></tbody></table></div></main>`,
      kinds: (k) => k.some((x) => x.includes("wider than its box")),
    },
    {
      name: "markdown table: a markdown table inside a scroller passes",
      html: `<main style="font:16px sans-serif;overflow:hidden"><div class="bd-md" style="width:300px"><div class="bd-md-table-scroll" style="overflow-x:auto"><table><tbody><tr><td style="white-space:nowrap">${"x".repeat(80)}</td></tr></tbody></table></div></div></main>`,
      kinds: (k) => !k.some((x) => x.includes("wider than its box")) && !k.some((x) => x.includes("an element scrolls sideways")),
    },
    {
      name: "bead id: a 14 character bead id in an 88px column is cut off",
      html: `<main style="font:16px sans-serif"><button title="Copy bd-abcdef12345" class="truncate" style="display:block;width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:12px monospace;min-height:44px">bd-abcdef12345</button></main>`,
      kinds: (k) => k.some((x) => x.includes("bead id cut off")),
    },
    {
      name: "bead id: a cut id in a list row at 360px is allowed (the 88px column is intended there)",
      listView: true,
      html: `<main style="font:16px sans-serif"><button title="Copy bd-abcdef12345" class="truncate" style="display:block;width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:12px monospace;min-height:44px">bd-abcdef12345</button></main>`,
      kinds: (k) => !k.some((x) => x.includes("bead id cut off")),
    },
    {
      name: "bead id: a 14 character bead id in a 150px column fits",
      html: `<main style="font:16px sans-serif"><button title="Copy bd-abcdef12345" class="truncate" style="display:block;width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:12px monospace;min-height:44px">bd-abcdef12345</button></main>`,
      kinds: (k) => !k.some((x) => x.includes("bead id cut off")),
    },
    {
      name: "graph: two graph nodes that overlap fail",
      html: `<main style="font:16px sans-serif"><div class="react-flow__node" style="position:absolute;left:0;top:60px;width:100px;height:50px">A node</div><div class="react-flow__node" style="position:absolute;left:50px;top:80px;width:100px;height:50px">B node</div></main>`,
      kinds: (k) => k.some((x) => x.includes("graph nodes overlap")),
    },
    {
      name: "graph: a small overlap is found even when the graph is zoomed out to 0.2",
      html: `<main style="font:16px sans-serif"><div style="position:absolute;left:0;top:0;transform:scale(0.2);transform-origin:0 0"><div class="react-flow__node" style="position:absolute;left:0;top:0;width:100px;height:50px">A node</div><div class="react-flow__node" style="position:absolute;left:92px;top:0;width:100px;height:50px">B node</div></div></main>`,
      kinds: (k) => k.some((x) => x.includes("graph nodes overlap")),
    },
    {
      name: "graph: the graph view fails when no node was measured",
      html: `<main style="font:16px sans-serif"><p>An empty graph page</p></main>`,
      label: "graph",
      kinds: (k) => k.some((x) => x.includes("no graph nodes")),
    },
    {
      name: "graph: graph nodes that do not overlap pass",
      html: `<main style="font:16px sans-serif"><div class="react-flow__node" style="position:absolute;left:0;top:60px;width:100px;height:50px">A node</div><div class="react-flow__node" style="position:absolute;left:150px;top:60px;width:100px;height:50px">B node</div></main>`,
      kinds: (k) => !k.some((x) => x.includes("graph nodes overlap")),
    },
  ];
  const browser = await chromium.launch({ executablePath: process.env.SCOTTY_BROWSER_EXECUTABLE || undefined });
  const results = [];
  try {
    const context = await browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true });
    for (const c of cases) {
      const page = await context.newPage();
      await page.setContent(c.html);
      if (c.build) {
        const text = await page.evaluate(() => document.body.innerText);
        try {
          const r = c.build(text);
          results.push({ name: c.name, ok: r.ok, detail: r.detail });
        } catch (e) {
          results.push({ name: c.name, ok: false, detail: `threw: ${String(e.message || e)}` });
        }
        await page.close();
        continue;
      }
      const m = await page.evaluate(measure, { ...args, listView: Boolean(c.listView), deskWidth: c.deskWidth ?? 1024 });
      failures.length = 0;
      report(360, c.label || c.name, m);
      const kinds = failures.map((f) => f.kind);
      const ok = c.measured ? c.measured(m) : c.kinds ? c.kinds(kinds) : c.controls(m.controls);
      results.push({ name: c.name, ok, detail: c.measured ? `idChecked ${m.idChecked}, drawerHeaderCopy ${m.drawerHeaderCopy}` : c.kinds ? kinds.join(" | ") || "no failures" : JSON.stringify(m.controls.map((x) => x.key)) });
      await page.close();
    }
    // Write guard. A stub answers http://guard.test, so a request that gets through
    // shows up in stubHits; a request that the guard aborts shows up in blockedWrites.
    const guardCase = async (name, run) => {
      const context = await browser.newContext();
      const stubHits = [];
      blockedWrites.length = 0;
      ignoredPings.length = 0;
      try {
        await context.route("http://guard.test/**", async (route) => {
          const u = new URL(route.request().url());
          stubHits.push(`${route.request().method()} ${u.pathname}`);
          await route.fulfill({ status: 200, contentType: u.pathname === "/" ? "text/html" : "application/json", body: u.pathname === "/" ? "<html><body></body></html>" : "{}" });
        });
        await installWriteGuard(context);
        const page = await context.newPage();
        await page.goto("http://guard.test/");
        const r = await run(page, stubHits);
        results.push({ name, ok: r.ok, detail: r.detail });
      } catch (e) {
        results.push({ name, ok: false, detail: `threw: ${String(e.message || e)}` });
      } finally {
        await context.close();
      }
    };
    const send = (page, method, path) => page.evaluate(([m, u]) => fetch(u, { method: m }).then(() => "sent", () => "failed"), [method, path]);
    await guardCase("write guard: a POST to /api/ is aborted and recorded", async (page, hits) => {
      const r = await send(page, "POST", "/api/p/demo/beads");
      return { ok: r === "failed" && blockedWrites.length === 1 && blockedWrites[0].startsWith("POST /api/p/demo/beads") && !hits.some((h) => h.startsWith("POST")), detail: `${r}; blocked ${blockedWrites.join(",") || "none"}; reached ${hits.join(",")}` };
    });
    await guardCase("write guard: a GET to /api/ passes through", async (page, hits) => {
      const r = await send(page, "GET", "/api/p/demo/beads");
      return { ok: r === "sent" && blockedWrites.length === 0 && hits.includes("GET /api/p/demo/beads"), detail: `${r}; blocked ${blockedWrites.join(",") || "none"}; reached ${hits.join(",")}` };
    });
    await guardCase("write guard: a DELETE sent by a click with no confirm is aborted", async (page, hits) => {
      await page.evaluate(() => {
        document.body.innerHTML = '<button id="d">Delete</button>';
        document.getElementById("d").onclick = () => fetch("/api/p/demo/beads/bd-1", { method: "DELETE" }).catch(() => {});
      });
      await page.click("#d");
      await page.waitForTimeout(300);
      return { ok: blockedWrites.length === 1 && blockedWrites[0].startsWith("DELETE /api/p/demo/beads/bd-1") && !hits.some((h) => h.startsWith("DELETE")), detail: `blocked ${blockedWrites.join(",") || "none"}; reached ${hits.join(",")}` };
    });
    await guardCase("write guard: the telemetry ping is aborted but is not a failure", async (page, hits) => {
      const r = await send(page, "POST", "/api/telemetry");
      return { ok: r === "failed" && blockedWrites.length === 0 && ignoredPings.length === 1 && !hits.some((h) => h.startsWith("POST")), detail: `${r}; blocked ${blockedWrites.join(",") || "none"}; pings ${ignoredPings.length}; reached ${hits.join(",")}` };
    });
    await guardCase("write guard: a PUT to /api/telemetry is still a failure", async (page, hits) => {
      const r = await send(page, "PUT", "/api/telemetry");
      return { ok: r === "failed" && blockedWrites.length === 1 && ignoredPings.length === 0 && !hits.some((h) => h.startsWith("PUT")), detail: `${r}; blocked ${blockedWrites.join(",") || "none"}; pings ${ignoredPings.length}; reached ${hits.join(",")}` };
    });
    await guardCase("write guard: a POST to another path under /api/telemetry is still a failure", async (page, hits) => {
      const r = await send(page, "POST", "/api/telemetry/reset");
      return { ok: r === "failed" && blockedWrites.length === 1 && ignoredPings.length === 0 && !hits.some((h) => h.startsWith("POST")), detail: `${r}; blocked ${blockedWrites.join(",") || "none"}; pings ${ignoredPings.length}; reached ${hits.join(",")}` };
    });
    await guardCase("write guard: a recorded write becomes a failure of the run", async (page) => {
      await send(page, "POST", "/api/p/demo/beads");
      failures.length = 0;
      reportBlockedWrites();
      const kinds = failures.map((f) => f.kind);
      failures.length = 0;
      return { ok: kinds.length === 1 && kinds[0].startsWith("a write request was sent"), detail: kinds.join(" | ") || "no failure reported" };
    });
    await guardCase("write guard: a usage ping alone is not a failure of the run", async (page) => {
      await send(page, "POST", "/api/telemetry");
      failures.length = 0;
      reportBlockedWrites();
      const n = failures.length;
      failures.length = 0;
      return { ok: n === 0, detail: `${n} failure(s)` };
    });
    await guardCase("write guard: a fixture route still lets the guard see a write", async (page, hits) => {
      await routeFixture(page);
      const r = await send(page, "POST", "/api/p/demo/beads");
      return { ok: r === "failed" && blockedWrites.length === 1 && !hits.some((h) => h.startsWith("POST")), detail: `${r}; blocked ${blockedWrites.join(",") || "none"}; reached ${hits.join(",")}` };
    });
  } finally {
    await browser.close();
  }
  const dup = { key: "button[Go]", w: 44, h: 44 };
  const lost = compareControls([dup, dup], [dup]);
  results.push({ name: "duplicate controls: a lost duplicate control is reported", ok: lost.length === 1, detail: lost.join(" | ") || "nothing reported" });
  const gained = compareControls([dup], [dup, dup]);
  results.push({ name: "duplicate controls: an extra duplicate control is reported", ok: gained.length === 1, detail: gained.join(" | ") || "nothing reported" });
  const accepted = SEARCH_BOX;
  const keptOther = dropAccepted([accepted, "now button[Other] 10x10"], "board");
  results.push({ name: "desktop compare: only the agreed desktop change is dropped from the compare", ok: keptOther.length === 1 && keptOther[0].includes("Other"), detail: keptOther.join(" | ") });
  const keptSize = dropAccepted(["now input[Search beads…  (/)] 150x19"], "board");
  results.push({ name: "desktop compare: the same control at another size is still reported", ok: keptSize.length === 1, detail: keptSize.join(" | ") || "nothing reported" });
  resetAccepted();
  const wrongView = dropAccepted([accepted], "list");
  results.push({ name: "desktop compare: the agreed change is not accepted in another view", ok: wrongView.length === 1, detail: wrongView.join(" | ") || "dropped" });
  resetAccepted();
  const missing = checkAcceptedHits();
  results.push({ name: "desktop compare: an agreed change with no hit fails the run", ok: missing.length === 2, detail: missing.join(" | ") || "no problem reported" });
  dropAccepted([accepted], "board");
  dropAccepted([accepted], "drawer");
  const complete = checkAcceptedHits();
  results.push({ name: "desktop compare: one hit in the board and one in the drawer passes", ok: complete.length === 0, detail: complete.join(" | ") || "no problem" });
  dropAccepted([accepted], "board");
  const extra = checkAcceptedHits();
  results.push({ name: "desktop compare: a second hit in the board fails the run", ok: extra.length === 1, detail: extra.join(" | ") || "no problem reported" });
  const pA = contentProbe(["/_next/static/chunks/a1.js", "/_next/static/chunks/b2.css"]);
  const pB = contentProbe(["/_next/static/chunks/a1.js", "/_next/static/chunks/c3.css"]);
  const pAr = contentProbe(["/_next/static/chunks/b2.css", "/_next/static/chunks/a1.js"]);
  results.push({ name: "content probe: a changed file name changes the content probe", ok: pA !== "" && pA !== pB, detail: `${pA} | ${pB}` });
  results.push({ name: "content probe: the probe does not depend on the file order", ok: pA !== "" && pA === pAr, detail: `${pA} | ${pAr}` });
  results.push({ name: "content probe: an empty file list still prints a probe line", ok: contentProbe([]).startsWith("served content: 0 files"), detail: contentProbe([]) || "empty" });
  resetAccepted();
  dropAccepted([accepted], "board");
  const boardOnly = checkAcceptedHits(["board"]);
  results.push({ name: "desktop compare: a run limited to the board checks only the board entry", ok: boardOnly.length === 0, detail: boardOnly.join(" | ") || "no problem" });
  const boardAndDrawer = checkAcceptedHits(["board", "drawer"]);
  results.push({ name: "desktop compare: a run with the board and the drawer reports the missing drawer hit", ok: boardAndDrawer.length === 1 && boardAndDrawer[0].startsWith("drawer"), detail: boardAndDrawer.join(" | ") || "no problem reported" });
  const listOnly = checkAcceptedHits(["list"]);
  results.push({ name: "desktop compare: a run limited to the list checks no entry", ok: listOnly.length === 0, detail: listOnly.join(" | ") || "no problem" });
  resetAccepted();
  const chipCases = [
    ["default", 1000, true, 1], ["default", 1000, false, 0], ["default", 1016, true, 1],
    ["default", 1024, false, 1], ["default", 1024, true, 0], ["default", 1100, false, 1], ["default", 1200, true, 0],
    ["sidebar-400", 1024, false, 1], ["sidebar-400", 1024, true, 0], ["sidebar-400", 1100, true, 0],
    ["sidebar-400", 1440, false, 1], ["sidebar-400", 1440, true, 0],
  ];
  for (const [pass, width, shown, problems] of chipCases) {
    const r = chipProblem(pass, width, shown);
    results.push({ name: `label chips: chips ${shown ? "visible" : "hidden"} at ${width}px (${pass}) ${problems ? "is a problem" : "is expected"}`, ok: (r ? 1 : 0) === problems, detail: r || "no problem" });
  }
  results.push({ name: "label chips: a width with no expectation reports no problem", ok: chipProblem("default", 820, true) === "", detail: chipProblem("default", 820, true) || "no problem" });
  resetAccepted();
  const unit = (name, fn) => {
    try {
      const r = fn();
      results.push({ name, ok: r.ok, detail: r.detail });
    } catch (e) {
      results.push({ name, ok: false, detail: `threw: ${String(e.message || e)}` });
    }
  };
  unit("compare config: no snapshot and no skip is refused with both ways out named", () => {
    const p = compareConfigProblem({ snapshot: undefined, mode: undefined, skip: false });
    return { ok: p.includes("SCOTTY_LAYOUT_SNAPSHOT") && p.includes("SCOTTY_LAYOUT_SKIP_COMPARE=1"), detail: p.slice(0, 90) || "accepted" };
  });
  unit("compare config: SCOTTY_LAYOUT_SKIP_COMPARE=1 alone is accepted", () => {
    const p = compareConfigProblem({ snapshot: undefined, mode: undefined, skip: true });
    return { ok: p === "", detail: p || "accepted" };
  });
  const yes = () => true;
  const no = () => false;
  unit("compare config: record mode with a snapshot that does not exist yet is accepted", () => {
    const p = compareConfigProblem({ snapshot: "/tmp/b.json", mode: "record", skip: false, exists: no });
    return { ok: p === "", detail: p || "accepted" };
  });
  unit("compare config: an existing snapshot with the default compare mode is accepted", () => {
    const p = compareConfigProblem({ snapshot: "/tmp/b.json", mode: undefined, skip: false, exists: yes });
    return { ok: p === "", detail: p || "accepted" };
  });
  unit("compare config: an existing snapshot with SCOTTY_LAYOUT_MODE=compare is accepted", () => {
    const p = compareConfigProblem({ snapshot: "/tmp/b.json", mode: "compare", skip: false, exists: yes });
    return { ok: p === "", detail: p || "accepted" };
  });
  unit("compare config: compare mode with a missing snapshot file is refused before the run", () => {
    const p = compareConfigProblem({ snapshot: "/tmp/b.json", mode: undefined, skip: false, exists: no });
    return { ok: p.includes("/tmp/b.json") && p.includes("does not exist"), detail: p.slice(0, 90) || "accepted" };
  });
  unit("compare config: explicit compare mode with a missing snapshot file is refused", () => {
    const p = compareConfigProblem({ snapshot: "/tmp/b.json", mode: "compare", skip: false, exists: no });
    return { ok: p.includes("does not exist"), detail: p.slice(0, 90) || "accepted" };
  });
  unit("compare config: a mode typo (recrod) is refused, not run as compare", () => {
    const p = compareConfigProblem({ snapshot: "/tmp/b.json", mode: "recrod", skip: false, exists: yes });
    return { ok: p.includes("recrod") && p.includes("record or compare"), detail: p.slice(0, 90) || "accepted" };
  });
  unit("compare config: a mode typo is refused even without a snapshot", () => {
    const p = compareConfigProblem({ snapshot: undefined, mode: "Record", skip: false, exists: yes });
    return { ok: p.includes("Record") && p.includes("record or compare"), detail: p.slice(0, 90) || "accepted" };
  });
  unit("compare config: the real file check sees a file that exists", () => {
    const p = compareConfigProblem({ snapshot: fileURLToPath(import.meta.url), mode: "compare", skip: false });
    return { ok: p === "", detail: p || "accepted" };
  });
  unit("compare config: SCOTTY_LAYOUT_MODE without a snapshot is refused, even with the skip", () => {
    const p = compareConfigProblem({ snapshot: undefined, mode: "record", skip: true });
    return { ok: p.includes("SCOTTY_LAYOUT_MODE is set"), detail: p.slice(0, 90) || "accepted" };
  });
  unit("compare config: a snapshot together with the skip is refused", () => {
    const p = compareConfigProblem({ snapshot: "/tmp/b.json", mode: undefined, skip: true });
    return { ok: p.includes("both set"), detail: p.slice(0, 90) || "accepted" };
  });

  // Build identity: a fake checkout with a .next build, in a temp directory.
  const tmpRoot = fs.existsSync("/tmp/opencode") ? "/tmp/opencode" : (process.env.TMPDIR || "/tmp");
  const fake = fs.mkdtempSync(path.join(tmpRoot, "layout-build-"));
  try {
    const put = (rel, when) => {
      const p = path.join(fake, rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, "x");
      fs.utimesSync(p, when / 1000, when / 1000);
    };
    const t0 = Date.now() - 3600_000;
    put("app/page.tsx", t0);
    put(".next/static/chunks/a1.js", t0 + 60_000);
    put(".next/static/css/b2.css", t0 + 60_000);
    put(".next/BUILD_ID", t0 + 60_000);
    const line = "Build 209 · f99d76d";
    const files = ["/_next/static/chunks/a1.js", "/_next/static/css/b2.css?dpl=1", "https://cdn.example/x.js"];
    unit("build identity: the build of this checkout at its commit matches", () => {
      const p = buildIdentityProblems({ line, files, sha: "f99d76d", dir: fake });
      return { ok: p.length === 0, detail: p.join(" | ") || "matches" };
    });
    unit("build identity: a build of another commit fails", () => {
      const p = buildIdentityProblems({ line, files, sha: "0123abc", dir: fake });
      return { ok: p.length === 1 && p[0].includes("f99d76d") && p[0].includes("0123abc"), detail: p.join(" | ") || "matches" };
    });
    unit("build identity: a served asset that is not in .next/static (another build) fails", () => {
      const p = buildIdentityProblems({ line, files: [...files, "/_next/static/chunks/old9.js"], sha: "f99d76d", dir: fake });
      return { ok: p.length === 1 && p[0].includes("old9.js"), detail: p.join(" | ") || "matches" };
    });
    unit("build identity: a page with no /_next/static file fails", () => {
      const p = buildIdentityProblems({ line, files: [], sha: "f99d76d", dir: fake });
      return { ok: p.some((x) => x.includes("no /_next/static file")), detail: p.join(" | ") || "matches" };
    });
    unit("build identity: a source file newer than the build fails", () => {
      put("components/new.tsx", t0 + 120_000);
      const p = buildIdentityProblems({ line, files, sha: "f99d76d", dir: fake });
      fs.rmSync(path.join(fake, "components"), { recursive: true });
      return { ok: p.length === 1 && p[0].includes("components/new.tsx") && p[0].includes("heuristic") && p[0].includes("npm run build"), detail: p.join(" | ") || "matches" };
    });
    unit("build identity: a checkout with no .next build fails", () => {
      fs.rmSync(path.join(fake, ".next", "BUILD_ID"));
      const p = buildIdentityProblems({ line, files, sha: "f99d76d", dir: fake });
      return { ok: p.some((x) => x.includes("no production build")), detail: p.join(" | ") || "matches" };
    });
  } finally {
    fs.rmSync(fake, { recursive: true, force: true });
  }

  const here = { name: "chromium 131.0.1", executable: "/usr/bin/google-chrome" };
  unit("browser record: the same browser matches", () => {
    const p = compareBrowser({ ...here }, here);
    return { ok: p === null, detail: String(p) };
  });
  unit("browser record: a different executable is reported with both names", () => {
    const p = compareBrowser({ ...here, executable: "playwright-bundled" }, here);
    return { ok: typeof p === "string" && p.includes("playwright-bundled") && p.includes("/usr/bin/google-chrome"), detail: String(p).slice(0, 90) };
  });
  unit("browser record: a different version is reported", () => {
    const p = compareBrowser({ ...here, name: "chromium 130.0.9" }, here);
    return { ok: typeof p === "string" && p.includes("chromium 130.0.9"), detail: String(p).slice(0, 90) };
  });
  unit("browser record: a missing browser record is reported", () => {
    const p = compareBrowser(undefined, here);
    return { ok: typeof p === "string" && p.includes("no browser record"), detail: String(p).slice(0, 90) };
  });
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"} ${r.name}  (${r.detail})`);
  const bad = results.filter((r) => !r.ok).length;
  console.log(`mobile-layout selftest: ${bad} failing of ${results.length} cases`);
  process.exit(bad ? 1 : 0);
}

if (selftest) await runSelftest();

const browser = await chromium.launch({
  executablePath: process.env.SCOTTY_BROWSER_EXECUTABLE || undefined,
});
const currentBrowser = {
  name: `chromium ${browser.version()}`,
  executable: process.env.SCOTTY_BROWSER_EXECUTABLE || "playwright-bundled",
};

// The first output line names the build that the server serves, so a log ties to a commit.
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 844 } });
  await installWriteGuard(context);
  const page = await context.newPage();
  let line = "";
  let probeError = "";
  let files = [];
  try {
    await openView(page, "board");
    line = parseBuildLine(await page.evaluate(() => document.body.innerText));
    files = await page.evaluate(() =>
      [...document.querySelectorAll("script[src], link[rel=stylesheet]")].map((e) => e.getAttribute("src") || e.getAttribute("href")));
  } catch (e) {
    probeError = String(e.message || e).split("\n")[0];
  }
  console.log(`served build: ${line || "unknown"}`);
  console.log(contentProbe(files));
  await context.close();
  const verdict = buildVerdict(line, probeError);
  if (!verdict.ok) {
    console.error(verdict.message);
    await browser.close();
    process.exit(1);
  }
  // A stale or foreign build would make the audit measure UI that is not in this checkout.
  const identity = buildIdentityProblems({ line, files, sha: checkoutSha(checkoutDir), dir: checkoutDir });
  if (identity.length) {
    console.error(`the server does not serve the build of this checkout (${checkoutDir}):`);
    for (const p of identity) console.error(`    ${p}`);
    await browser.close();
    process.exit(1);
  }
  console.log(`build check: the served build matches this checkout's .next build and commit`);
  console.log(`browser: ${currentBrowser.name} (${currentBrowser.executable})`);
} catch (e) {
  await browser.close();
  throw e;
}

try {
  for (const width of [...widths, ...layoutOnlyWidths, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 1280 });
    await installWriteGuard(context);
    for (const view of views) {
      const page = await context.newPage();
      page.on("pageerror", (e) => errors.push(`${width}px ${view}: ${e.message}`));
      try {
        await openView(page, view);
        const m = await page.evaluate(measure, {
          minTarget: MIN_TARGET, minInputFont: MIN_INPUT_FONT, minTextFont: MIN_TEXT_FONT,
          listView: view === "list",
        });
        if (shotsDir) {
          fs.mkdirSync(shotsDir, { recursive: true });
          await page.screenshot({ path: path.join(shotsDir, `${view}-${width}.png`) });
        }
        if (width === 1280) {
          desktop[view] = m.controls;
          continue;
        }
        report(width, view, m, layoutOnlyWidths.includes(width));
        measuredPages += 1;
        if (view === "drawer") {
          idChecks.push(`drawer ${width}px: ${m.idChecked} (header ${m.drawerHeaderCopy})`);
          if (m.drawerHeaderCopy < 2) fail(width, view, "drawer header Copy buttons not found", [`found ${m.drawerHeaderCopy}, expected the id button and Copy link`]);
        } else if (view === "list") {
          idChecks.push(`list ${width}px: ${m.idChecked}`);
          const chip = chipVerdict("default", width, m.chips);
          if (chip) fail(width, view, "label chips show at the wrong widths", [chip]);
        }
      } catch (e) {
        fail(width, view, "audit error", [String(e.message || e).split("\n")[0]]);
      } finally {
        await page.close();
      }
    }
    if (width <= 768) {
      for (const st of STATES) {
        if (st.maxWidth && width > st.maxWidth) continue;
        const label = `${st.view || "board"}+${st.name}`;
        const page = await context.newPage();
        page.on("pageerror", (e) => errors.push(`${width}px ${label}: ${e.message}`));
        try {
          await openView(page, st.view || "board");
          await st.open(page);
          await page.waitForTimeout(500);
          const m = await page.evaluate(measure, {
            minTarget: MIN_TARGET, minInputFont: MIN_INPUT_FONT, minTextFont: MIN_TEXT_FONT,
          });
          if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `${st.name}-${width}.png`) });
          report(width, label, m);
          measuredPages += 1;
          measuredStates += 1;
        } catch (e) {
          fail(width, label, "audit error: could not open the state", [String(e.message || e).split("\n")[0]]);
        } finally {
          await page.close();
        }
      }
    }
    if (width <= 768) {
      // The delete confirm is a native dialog. Open it, check its text, dismiss it (no delete).
      const label = "drawer+delete-confirm";
      const page = await context.newPage();
      page.on("pageerror", (e) => errors.push(`${width}px ${label}: ${e.message}`));
      try {
        await openView(page, "drawer");
        let seen = "";
        page.once("dialog", async (d) => { seen = d.message(); await d.dismiss(); });
        await page.locator('button[title="Delete"]').click({ timeout: 5000 });
        await page.waitForTimeout(500);
        if (/^Delete \S+\?/.test(seen)) nativeDialogs += 1;
        else fail(width, label, "audit error: the delete confirm did not open", [seen ? `unexpected text: ${seen.slice(0, 40)}` : "no dialog appeared"]);
      } catch (e) {
        fail(width, label, "audit error: could not open the state", [String(e.message || e).split("\n")[0]]);
      } finally {
        await page.close();
      }
    }
    await context.close();
  }
  // A resized sidebar (up to 400px) leaves less room for the page header. Layout-only checks.
  for (const width of [1024, 1100, 1280, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    await installWriteGuard(context);
    await context.addInitScript(() => window.localStorage.setItem("bmus.width.sidebar", "400"));
    for (const view of ["board", "list", "epics", "focus"]) {
      if (!views.includes(view)) continue;
      const label = `${view}+sidebar-400`;
      const page = await context.newPage();
      page.on("pageerror", (e) => errors.push(`${width}px ${label}: ${e.message}`));
      try {
        await openView(page, view, { fixtures: true });
        const m = await page.evaluate(measure, {
          minTarget: MIN_TARGET, minInputFont: MIN_INPUT_FONT, minTextFont: MIN_TEXT_FONT,
          listView: view === "list", desktopListRow: view === "list" && width >= 1024,
        });
        report(width, label, m, true);
        if (view === "list") {
          const chip = chipVerdict("sidebar-400", width, m.chips);
          if (chip) fail(width, label, "label chips show at the wrong widths", [chip]);
        }
        measuredPages += 1;
      } catch (e) {
        fail(width, label, "audit error", [String(e.message || e).split("\n")[0]]);
      } finally {
        await page.close();
      }
    }
    await context.close();
  }
} finally {
  await browser.close();
}

if (snapshotFile) {
  if (snapshotMode === "record") {
    fs.writeFileSync(snapshotFile, JSON.stringify({ __browser: currentBrowser, ...desktop }, null, 1));
    console.log(`recorded 1280px control sizes to ${snapshotFile} with ${currentBrowser.name}`);
  } else {
    const before = JSON.parse(fs.readFileSync(snapshotFile, "utf8"));
    const browserProblem = compareBrowser(before.__browser, currentBrowser);
    if (browserProblem) fail(1280, "baseline", "baseline browser differs", [browserProblem]);
    for (const view of browserProblem ? [] : views) {
      if (!(before[view] || []).length) {
        fail(1280, view, "no recorded baseline for this view", ["record it on the base commit with SCOTTY_LAYOUT_MODE=record"]);
        continue;
      }
      if (!(desktop[view] || []).length) {
        fail(1280, view, "no controls measured at 1280px", ["the page did not render"]);
        continue;
      }
      if (!before[view][0].key) {
        fail(1280, view, "baseline has no compare keys", ["record it again with this script"]);
        continue;
      }
      compared.controls += desktop[view].length;
      compared.views += 1;
      fail(1280, view, "desktop control size changed", dropAccepted(compareControls(before[view], desktop[view]), view).slice(0, 12));
    }
    const hitProblems = browserProblem ? [] : checkAcceptedHits(views);
    if (hitProblems.length) fail(1280, "compare", "an agreed desktop change was not seen as often as agreed", hitProblems);
    console.log(browserProblem
      ? "compare not run: the baseline browser differs"
      : `compare: ${compared.controls} controls in ${compared.views} views at 1280px` +
        (acceptedDesktop ? `; ${acceptedDesktop} accepted change(s): ${[...new Set(ACCEPTED_DESKTOP.map((e) => e.why))].join("; ")}` : ""));
  }
} else {
  // Only reached with SCOTTY_LAYOUT_SKIP_COMPARE=1; without it the script exited 2 at the start.
  console.log("compare skipped: SCOTTY_LAYOUT_SKIP_COMPARE=1 is set, so the 1280px desktop control sizes were NOT compared");
}

reportBlockedWrites();
console.log(`id check: Copy buttons checked per page: ${idChecks.join("; ")}`);
console.log(`write guard: ${blockedWrites.length} write request(s) aborted as failures, ${ignoredPings.length} usage ping(s) aborted (POST /api/telemetry, not a failure)`);

for (const f of failures) {
  console.log(`FAIL ${f.width}px ${f.view}: ${f.kind} (${f.items.length})`);
  for (const item of f.items.slice(0, 6)) console.log(`    ${item}`);
  if (f.items.length > 6) console.log(`    ... ${f.items.length - 6} more`);
}
for (const e of errors) console.log(`PAGE ERROR ${e}`);

const brokenViews = new Set(failures.map((f) => f.view));
console.log(
  `mobile-layout: measured ${measuredPages} pages (${views.length} views, ${measuredStates} open states) ` +
  `at ${widths.join(", ")} px plus ${layoutOnlyWidths.join(", ")} px layout-only, plus 1024, 1100, 1280, 1440 px with a 400px sidebar; ` +
  `${nativeDialogs} native delete confirms opened (not measurable)`,
);
console.log(
  `mobile-layout: ${failures.length} failing checks in ${brokenViews.size} views or states ` +
  `[${[...brokenViews].join(", ") || "none"}]`,
);
process.exit(failures.length || errors.length ? 1 : 0);
