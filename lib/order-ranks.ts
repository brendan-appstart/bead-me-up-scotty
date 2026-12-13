/**
 * Sparse ranks for the manual board order kept in beads (lib/order-store.ts).
 *
 * Ranks are numbers in each bead's `scotty.rank` metadata, lowest first. New
 * ranks are integers RANK_STEP apart, so a card dropped between two others
 * takes a rank from the gap between theirs and is the only bead written. A
 * column is renumbered only when a gap has no integer left.
 *
 * No runtime imports, so the planner can be tested in plain Node.
 */

/** Gap between neighbouring new ranks. */
export const RANK_STEP = 1024;

/**
 * The rank writes that put `ids` (one column, top to bottom) in that order.
 *
 * `rank(id)` is a bead's current rank, or null when it has none. Unranked
 * beads sort after ranked ones, in `fallback` order (the board's: priority,
 * then list order). A trailing run of unranked beads that is already in
 * fallback order therefore stays unranked. Before it, the beads that are
 * already in rank order keep their ranks (the longest increasing run), and
 * only the others are written. Returns the new rank of each bead that changes.
 *
 * `taken` are the ranks of the column's other beads, which `ids` leaves out
 * (a filter hides them). They keep their ranks, and no new rank equals one of
 * them: a gap is split at them, and a renumber moves past them.
 */
export function planRanks(
  ids: string[],
  rank: (id: string) => number | null,
  fallback: (id: string) => number,
  taken: readonly number[] = [],
): Map<string, number> {
  let end = ids.length;
  while (end > 0 && rank(ids[end - 1]) === null &&
    (end === ids.length || fallback(ids[end - 1]) < fallback(ids[end]))) end--;
  const head = ids.slice(0, end);

  const keep = longestIncreasing(head.map(rank));
  const next = new Map<string, number>();
  let i = 0;
  while (i < head.length) {
    if (keep.has(i)) { i++; continue; }
    let j = i;
    while (j < head.length && !keep.has(j)) j++;
    const lo = i > 0 ? rank(head[i - 1]) : null;
    const hi = j < head.length ? rank(head[j]) : null;
    const slots = betweenFree(lo, hi, j - i, taken);
    if (!slots) return renumber(head, rank, taken);
    for (let k = i; k < j; k++) next.set(head[k], slots[k - i]);
    i = j;
  }
  return next;
}

/** Indexes of one longest strictly increasing run of the non-null ranks. */
function longestIncreasing(ranks: (number | null)[]): Set<number> {
  const tails: number[] = [];
  const prev: number[] = new Array(ranks.length).fill(-1);
  ranks.forEach((r, i) => {
    if (r === null) return;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((ranks[tails[mid]] as number) < r) lo = mid + 1;
      else hi = mid;
    }
    prev[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  });
  const keep = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i !== -1; i = prev[i]) keep.add(i);
  return keep;
}

/**
 * `count` increasing ranks between lo and hi (null: open end) that are not
 * `taken`, or null if they don't fit. The taken ranks in the gap split it; the
 * ranks go into the widest part (the last one when two are open-ended, so cards
 * that had no rank stay after the hidden cards that have one).
 */
function betweenFree(lo: number | null, hi: number | null, count: number, taken: readonly number[]): number[] | null {
  const cuts = [...new Set(taken)]
    .filter((t) => (lo === null || t > lo) && (hi === null || t < hi))
    .sort((a, b) => a - b);
  if (!cuts.length) return between(lo, hi, count);
  const parts: [number | null, number | null][] = [];
  let from = lo;
  for (const t of cuts) {
    parts.push([from, t]);
    from = t;
  }
  parts.push([from, hi]);
  const room = ([a, b]: [number | null, number | null]) =>
    a === null || b === null ? Number.POSITIVE_INFINITY : Math.ceil(b) - Math.floor(a) - 1;
  let best: number[] | null = null;
  let bestRoom = -1;
  for (const part of parts) {
    const slots = between(part[0], part[1], count);
    if (slots && room(part) >= bestRoom) {
      best = slots;
      bestRoom = room(part);
    }
  }
  return best;
}

/** `count` increasing integers strictly between lo and hi (null: open end), or null if they don't fit. */
function between(lo: number | null, hi: number | null, count: number): number[] | null {
  const slots = spread(lo, hi, count);
  // Far from zero (past 2^53) a step can round back onto a neighbour, so a slot
  // is usable only if it is strictly inside the gap and above the one before it.
  let prev = lo ?? Number.NEGATIVE_INFINITY;
  for (const s of slots ?? []) {
    if (!(s > prev)) return null;
    prev = s;
  }
  return slots && prev < (hi ?? Number.POSITIVE_INFINITY) ? slots : null;
}

function spread(lo: number | null, hi: number | null, count: number): number[] | null {
  if (lo === null && hi === null) return Array.from({ length: count }, (_, k) => k * RANK_STEP);
  if (lo === null) return Array.from({ length: count }, (_, k) => Math.floor(hi as number) - (count - k) * RANK_STEP);
  if (hi === null) return Array.from({ length: count }, (_, k) => Math.ceil(lo) + (k + 1) * RANK_STEP);
  const first = Math.floor(lo) + 1;
  const room = Math.ceil(hi) - 1 - first + 1;
  if (room < count) return null;
  return Array.from({ length: count }, (_, k) => first + Math.floor(((k + 1) * (room + 1)) / (count + 1)) - 1);
}

/**
 * Every bead in `ids` at position × RANK_STEP, moved up by the smallest offset
 * that keeps every new rank off the `taken` ones; returns only the ranks that
 * change.
 */
function renumber(ids: string[], rank: (id: string) => number | null, taken: readonly number[]): Map<string, number> {
  const used = new Set(taken);
  const fits = (offset: number) => ids.every((_, i) => !used.has(i * RANK_STEP + offset));
  // Below RANK_STEP each taken rank blocks at most one offset, so with fewer taken
  // ranks than that the offset stays below RANK_STEP; the loop ends in any case,
  // because only finitely many offsets meet a taken rank.
  let offset = 0;
  while (!fits(offset)) offset++;
  const next = new Map<string, number>();
  ids.forEach((id, i) => {
    const r = i * RANK_STEP + offset;
    if (rank(id) !== r) next.set(id, r);
  });
  return next;
}
