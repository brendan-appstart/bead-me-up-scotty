import type { Bead, StatusInfo } from "./schema";
import { BLOCKING_DEP_TYPES } from "./schema";

/**
 * Pure view-model helpers, ported from the Claude Design export prototype.
 * Framework-agnostic so they can run on the server and the client.
 */

/**
 * A bead needs a human decision when it carries the `human` label (set by
 * `bd human`) and is still actionable (not closed or deferred). Drives the
 * "Needs You" inbox and its sidebar count badge.
 */
export function needsHuman(b: Bead): boolean {
  return (b.labels ?? []).includes("human") && b.status !== "closed" && b.status !== "deferred";
}

/**
 * A bead that exists only to get a person's answer opts in with this label.
 * Respond and Dismiss then do what `bd human respond` / `bd human dismiss` do:
 * close it, so it no longer blocks the beads that wait on it (#88). Without the label
 * both leave the bead open, for an agent that asked on its own work bead.
 */
export const HUMAN_QUESTION_LABEL = "human-question";

export function isHumanQuestion(b: Bead): boolean {
  return (b.labels ?? []).includes(HUMAN_QUESTION_LABEL);
}

/**
 * A human-approval gate: an `issue_type === "gate"` bead created by
 * `bd gate create --type human`. Unlike `bd human` (a label on a normal bead),
 * a gate is its own bead whose sub-type lives in `await_type`, so it never
 * carries the `human` label and `needsHuman()` misses it.
 */
export function isHumanGate(b: Bead): boolean {
  return b.issue_type === "gate" && b.await_type === "human";
}

/**
 * A human-approval gate that is unresolved and not itself blocked — its own
 * blockers (if any) are all closed, so a person can approve/resolve it now.
 * These belong on the "Needs You" inbox alongside `needsHuman()` beads
 * (bead 8qc / gh-6). Resolving = closing the gate, which unblocks its dependents.
 */
export function readyHumanGate(b: Bead, index: Map<string, Bead>): boolean {
  return isHumanGate(b) && b.status !== "closed" && !isBlocked(b, index);
}

/** Beads that this gate blocks (they depend on it via a blocking dep). */
export function gateBlocks(gateId: string, beads: Bead[]): Bead[] {
  return beads.filter((b) =>
    (b.dependencies ?? []).some((d) => d.depends_on_id === gateId && BLOCKING_DEP_TYPES.includes(d.type as never)),
  );
}

/** Statuses of beads that no answer moves on: done, or set aside on purpose. */
const NOT_WAITING_STATUSES = new Set(["closed", "deferred", "pinned"]);

/**
 * Active beads that wait on this bead's answer (a blocking dependency on it).
 * A hint on the Needs You card only: it never changes what Respond does.
 * `parent-child` is left out, as in blockingDeps(): a child does not wait on
 * its parent's answer. Closed, deferred and pinned beads are left out too.
 */
export function waitingOnAnswer(id: string, beads: Bead[]): Bead[] {
  return beads.filter(
    (b) =>
      !NOT_WAITING_STATUSES.has(b.status) &&
      (b.dependencies ?? []).some(
        (d) =>
          d.depends_on_id === id &&
          d.type !== "parent-child" &&
          BLOCKING_DEP_TYPES.includes(d.type as never),
      ),
  );
}

/**
 * GFM task-list ("- [ ]" / "- [x]") helpers. Checklists live in the bead
 * description text itself (zero new schema), so toggling rewrites the markdown.
 */
const TASK_RE = /^(\s*(?:[-*+]|\d+\.)\s+)\[([ xX])\]/gm;

export function checklistProgress(text?: string | null): { done: number; total: number } {
  if (!text) return { done: 0, total: 0 };
  const re = new RegExp(TASK_RE);
  let done = 0;
  let total = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    total++;
    if (m[2].toLowerCase() === "x") done++;
  }
  return { done, total };
}

/** Flip the Nth task checkbox (0-based, document order) and return the new text. */
export function toggleTask(text: string, index: number): string {
  let i = 0;
  return text.replace(TASK_RE, (full, prefix: string, mark: string) => {
    if (i++ !== index) return full;
    return `${prefix}[${mark.toLowerCase() === "x" ? " " : "x"}]`;
  });
}

/**
 * `bd close` with no `--reason` still records a reason: the literal "Closed".
 * That placeholder carries no information, so treat it as absent rather than
 * rendering a "Close reason" section that just says "Closed".
 */
export function closeReasonOf(b: Bead): string {
  const reason = b.close_reason?.trim() ?? "";
  return reason.toLowerCase() === "closed" ? "" : reason;
}

export type StatusCategory = "done" | "wip" | "blocked" | "frozen" | "active";

export function category(status: string, statuses?: readonly StatusInfo[]): StatusCategory {
  // Keep Scotty's special built-in visual semantics stable; `bd statuses`
  // reports `blocked` as WIP, but Scotty deliberately renders it as blocked.
  if (status === "closed") return "done";
  if (status === "in_progress" || status === "hooked") return "wip";
  if (status === "blocked") return "blocked";
  if (status === "deferred" || status === "pinned") return "frozen";
  const dynamic = statuses?.find((s) => s.name === status)?.category;
  if (dynamic) return dynamic;
  return "active";
}

const CAT_COLORS: Record<StatusCategory, string> = {
  done: "#16a34a",
  wip: "#d97706",
  blocked: "#ef4444",
  frozen: "#64748b",
  active: "#3b82f6",
};
export function catColor(status: string, statuses?: readonly StatusInfo[]): string {
  return CAT_COLORS[category(status, statuses)];
}

const STATUS_LABELS: Record<string, string> = {
  open: "Open",
  in_progress: "In progress",
  blocked: "Blocked",
  deferred: "Deferred",
  closed: "Closed",
  pinned: "Pinned",
  hooked: "Hooked",
};
export function statusLabel(status: string): string {
  const known = STATUS_LABELS[status];
  if (known) return known;
  const label = status.replace(/[_-]+/g, " ");
  return label ? label.charAt(0).toUpperCase() + label.slice(1) : label;
}

const PRIO_COLORS = ["#ef4444", "#f97316", "#eab308", "#0ea5e9", "#64748b"];
const PRIO_LABELS = ["Critical", "High", "Medium", "Low", "Backlog"];
export function prioColor(p: number): string {
  return PRIO_COLORS[p] ?? "#64748b";
}
export function prioLabel(p: number): string {
  return PRIO_LABELS[p] ?? String(p);
}

export function typeColor(t: string): string {
  if (t === "epic") return "var(--brand)";
  if (t === "bug") return "#ef4444";
  return "var(--text-3)";
}
export function typeLabel(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const AVATARS = [
  "#6d5ef0",
  "#0ea5e9",
  "#16a34a",
  "#d97706",
  "#db2777",
  "#0891b2",
  "#7c3aed",
];
export function avatarColor(name: string): string {
  if (!name) return "#9aa0aa";
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATARS[h % AVATARS.length];
}
export function initials(name: string): string {
  if (!name) return "?";
  const parts = name.split(/[-_ .]/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

// ---- relationship helpers (need the full bead set for lookups) ----

export function makeIndex(beads: Bead[]): Map<string, Bead> {
  const m = new Map<string, Bead>();
  for (const b of beads) m.set(b.id, b);
  return m;
}

export function isBlocked(b: Bead, index: Map<string, Bead>): boolean {
  if (b.status === "blocked") return true;
  if (b.status !== "open") return false;
  return blockingDeps(b, index).length > 0;
}

/**
 * The unresolved things actually holding this bead up — for naming blockers on a
 * card, so it must not name something the user doesn't experience as a blocker.
 *
 * `parent-child` is excluded even though bd counts it in BLOCKING_DEP_TYPES for
 * ready-queue purposes: the edge points from a child to its epic, so including
 * it makes every blocked child report its own parent epic alongside the real
 * blocker ("blocked by <the epic it lives in>"), which is noise at best and
 * misdirection at worst. Hierarchy is shown as hierarchy elsewhere.
 *
 * Shared by isBlocked so the badge, Focus column, and blocker names agree.
 */
export function blockingDeps(b: Bead, index: Map<string, Bead>): string[] {
  return (b.dependencies ?? [])
    .filter(
      (d) =>
        d.type !== "parent-child" &&
        BLOCKING_DEP_TYPES.includes(d.type as never) &&
        (index.get(d.depends_on_id)?.status ?? "open") !== "closed",
    )
    .map((d) => d.depends_on_id);
}

/**
 * The bead's parent, whatever its type. Resolved from the parent-child
 * dependency EDGE — never `bead.parent`, which `bd export --json` omits, so an
 * edge lookup is the only one correct on board/list data as well as in the
 * drawer.
 *
 * Replaces the former `epicOf`, which returned the same thing but was named as
 * though the parent were always an epic — so a task-parented bead rendered a
 * chip labelled "epic" and clicked through to the Epics screen, which renders
 * epics only. Callers now branch on `parent.issue_type` themselves.
 */
export function parentOf(b: Bead, index: Map<string, Bead>): Bead | null {
  const d = (b.dependencies ?? []).find((x) => x.type === "parent-child");
  return d ? index.get(d.depends_on_id) ?? null : null;
}

/**
 * Children per parent id, built in ONE pass over all beads. Callers render
 * per-card counts from this rather than calling childrenOf() per card, which
 * would be an O(n²) scan on a large board.
 */
export function childrenCountMap(beads: Bead[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const b of beads) {
    for (const d of b.dependencies ?? []) {
      if (d.type === "parent-child") m.set(d.depends_on_id, (m.get(d.depends_on_id) ?? 0) + 1);
    }
  }
  return m;
}

export function childrenOf(epicId: string, beads: Bead[]): Bead[] {
  return beads.filter((b) =>
    (b.dependencies ?? []).some(
      (d) => d.type === "parent-child" && d.depends_on_id === epicId,
    ),
  );
}

export function epicProgress(
  epicId: string,
  beads: Bead[],
): { closed: number; total: number; pct: number } {
  const kids = childrenOf(epicId, beads);
  const total = kids.length;
  const closed = kids.filter((k) => k.status === "closed").length;
  return { closed, total, pct: total ? Math.round((closed / total) * 100) : 0 };
}

// ---- relative time ----

export function relTime(iso?: string | null, now: Date = new Date()): string {
  if (!iso) return "";
  const d = (now.getTime() - new Date(iso).getTime()) / 1000;
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  if (d < 2592000) return `${Math.floor(d / 86400)}d ago`;
  return `${Math.floor(d / 2592000)}mo ago`;
}

export function fmtDate(iso?: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

/** Full absolute timestamp, e.g. "Jun 24, 2026, 2:15 PM" — used as the hover
 *  title behind relative times like "3d ago" (bead hl2). */
export function fmtDateTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
