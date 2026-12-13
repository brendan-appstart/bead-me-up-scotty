import "server-only";
import type { Bead, StatusInfo } from "./schema";
import type { BeadsStore } from "./store";
import { colOf } from "./board-columns";
import {
  getConfig,
  getColumnOrders as getLocalOrders,
  orderStoreOf,
  setColumnOrder as setLocalOrder,
} from "./config";
import { RANK_STEP, planRanks } from "./order-ranks";

/**
 * Where the manual board order lives. The "local" backend is the app-local
 * config.json (lib/config.ts). The "beads" backend keeps each bead's position
 * in its `scotty.rank` metadata (sparse ranks, see lib/order-ranks.ts), so
 * agents reading `bd list --json` see the order a person set. Chosen by the
 * `orderStore` setting.
 *
 * Beads are written by an order write (PUT /order), and by a project's first
 * order read after the setting is on, which copies the order saved in this
 * app (copyLocalOrder). The order route lets a read copy only when the same
 * request could write, so the request guard and read-only mode cover every
 * write. Switching the setting writes no bead: a project is copied when it is
 * opened, so boards nobody opens are never touched.
 */
export const RANK_KEY = "scotty.rank";

function rankOf(bead: Bead | undefined): number | null {
  const v = bead?.metadata?.[RANK_KEY];
  // Accept a numeric string too, in case bd ever returns metadata values as text.
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

// A reorder reads the beads, plans the ranks, then writes the changes. Two of
// those overlapping would interleave their writes, so each project's whole
// read -> plan -> write sequence (and the migration) runs one at a time.
const chains = new Map<string, Promise<unknown>>();
function withProjectLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(projectId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.catch(() => undefined);
  chains.set(projectId, tail);
  void tail.then(() => {
    if (chains.get(projectId) === tail) chains.delete(projectId);
  });
  return next;
}

/** How the Board orders unranked cards: by priority, then in list order. */
function fallbackOf(beads: Bead[]): (id: string) => number {
  const at = new Map(beads.map((b, i) => [b.id, b.priority * beads.length + i]));
  return (id) => at.get(id) ?? Number.POSITIVE_INFINITY;
}

/** Each bead's board column, with the project's statuses (custom ones get their own columns). */
function columnsOf(beads: Bead[], statuses: readonly StatusInfo[]): Map<string, string | null> {
  const index = new Map(beads.map((b) => [b.id, b]));
  return new Map(beads.map((b) => [b.id, colOf(b, index, statuses)]));
}

/**
 * The order of each column that holds a rank: its ranked beads, lowest rank
 * first, then its unranked beads in the Board's fallback order. The list is
 * complete, so the Board and the List view, which break ties differently,
 * show the same order. A column with no rank is left out.
 */
function deriveOrders(beads: Bead[], statuses: readonly StatusInfo[]): Record<string, string[]> {
  const columns = columnsOf(beads, statuses);
  const fallback = fallbackOf(beads);
  const byColumn = new Map<string, { id: string; rank: number | null }[]>();
  for (const bead of beads) {
    const col = columns.get(bead.id);
    if (!col) continue;
    byColumn.set(col, [...(byColumn.get(col) ?? []), { id: bead.id, rank: rankOf(bead) }]);
  }
  const orders: Record<string, string[]> = {};
  for (const [col, items] of byColumn) {
    if (!items.some((i) => i.rank !== null)) continue;
    items.sort((a, b) => {
      if (a.rank !== null && b.rank !== null) return a.rank - b.rank || a.id.localeCompare(b.id);
      if (a.rank !== null) return -1;
      if (b.rank !== null) return 1;
      return fallback(a.id) - fallback(b.id);
    });
    orders[col] = items.map((i) => i.id);
  }
  return orders;
}

/**
 * The board's order: a column that holds a rank shows the ranks; one that holds
 * none yet shows the order saved in this app, until the copy below runs.
 */
function boardOrders(projectId: string, beads: Bead[], statuses: readonly StatusInfo[]): Record<string, string[]> {
  return { ...getLocalOrders(projectId), ...deriveOrders(beads, statuses) };
}

async function writeRanks(store: BeadsStore, ranks: Map<string, number>, actor: string) {
  for (const [id, rank] of ranks) await store.setMetadata(id, { [RANK_KEY]: rank }, actor);
}

/**
 * Copy the order saved in this app into beads, for each column that holds no
 * rank yet. Each bead takes the rank of its saved position. A column that holds
 * any other rank keeps it, so the copy never overwrites a rank. A copy cut short
 * by a failed write leaves only ranks of its own, so the next copy finishes it;
 * after that it writes nothing. config.json is left as it is, so switching back
 * to local returns to that order. Runs on a project's order reads and writes
 * (see getColumnOrders), so a project is copied when it is first opened, not
 * when the setting is switched. Call with the project lock held; returns the
 * beads as they are afterwards.
 */
async function copyLocalOrder(
  projectId: string,
  store: BeadsStore,
  statuses: readonly StatusInfo[],
  actor: string,
): Promise<Bead[]> {
  const beads = await store.list();
  const local = getLocalOrders(projectId);
  if (!Object.keys(local).length) return beads;
  const index = new Map(beads.map((b) => [b.id, b]));
  const columnOf = columnsOf(beads, statuses);
  const ranks = new Map<string, number>();
  for (const [col, ids] of Object.entries(local)) {
    // Only the beads that are still in that column; a moved bead takes no rank from it.
    const planned = new Map<string, number>();
    ids.forEach((id, i) => {
      if (columnOf.get(id) === col) planned.set(id, i * RANK_STEP);
    });
    const ownRanksOnly = beads.every((b) => {
      const r = rankOf(b);
      return columnOf.get(b.id) !== col || r === null || r === planned.get(b.id);
    });
    if (!ownRanksOnly) continue;
    for (const [id, rank] of planned) if (rankOf(index.get(id)) === null) ranks.set(id, rank);
  }
  if (!ranks.size) return beads;
  await writeRanks(store, ranks, actor);
  return store.list();
}

/**
 * Column orders for a project. With `copyAs` (the actor to write as), a read
 * also copies the order saved in this app into beads, for each column that
 * holds no rank yet; without it, a read never writes, and a column that is not
 * copied yet shows the saved order.
 */
export async function getColumnOrders(
  projectId: string,
  openStore: () => Promise<BeadsStore>,
  copyAs?: string,
): Promise<Record<string, string[]>> {
  // The local backend never reads beads, so it needs no store (or bd) at all.
  if (orderStoreOf(getConfig()) !== "beads") return getLocalOrders(projectId);
  const store = await openStore();
  return withProjectLock(projectId, async () => {
    const statuses = await store.statuses();
    // The setting may have been switched to local while this read waited for the lock.
    const copy = copyAs !== undefined && orderStoreOf(getConfig()) === "beads";
    const beads = copy ? await copyLocalOrder(projectId, store, statuses, copyAs) : await store.list();
    return boardOrders(projectId, beads, statuses);
  });
}

/**
 * Put one column in the order `ids` (the column's cards as the board shows
 * them, top to bottom), then return all of the project's column orders. Writes
 * only the beads whose rank must change, usually just the moved one.
 */
export async function setColumnOrder(
  projectId: string,
  columnId: string,
  ids: string[],
  openStore: () => Promise<BeadsStore>,
  actor: string,
): Promise<Record<string, string[]>> {
  if (orderStoreOf(getConfig()) !== "beads") return setLocalOrder(projectId, columnId, ids);
  const store = await openStore();
  return withProjectLock(projectId, async () => {
    // The setting may have been switched to local while this request waited for
    // the store or the lock; the order then goes where the setting says now.
    if (orderStoreOf(getConfig()) !== "beads") return setLocalOrder(projectId, columnId, ids);
    // Read the beads only now that the lock is held, so the plan is current.
    const statuses = await store.statuses();
    const beads = await copyLocalOrder(projectId, store, statuses, actor);
    const index = new Map(beads.map((b) => [b.id, b]));
    const columns = columnsOf(beads, statuses);
    // Only the beads that are in this column now: one that moved to another
    // column since the Board drew it must not take a rank from this one.
    const inColumn = ids.filter((id) => columns.get(id) === columnId);
    // The column's other beads: hidden by a filter (or the Done column's window),
    // epics, which the Board leaves out, or new since the Board drew the column.
    // They keep their ranks and get no write, and no new rank may equal one of
    // theirs: a drop between two shown cards would otherwise take the middle of
    // their gap, where a hidden card can sit.
    const shown = new Set(inColumn);
    const taken = beads
      .filter((b) => columns.get(b.id) === columnId && !shown.has(b.id))
      .map(rankOf)
      .filter((r): r is number => r !== null);
    const ranks = planRanks(inColumn, (id) => rankOf(index.get(id)), fallbackOf(beads), taken);
    if (!ranks.size) return boardOrders(projectId, beads, statuses);
    await writeRanks(store, ranks, actor);
    return boardOrders(projectId, await store.list(), statuses);
  });
}
