/**
 * Book-keeping for bead updates that the server has not answered yet.
 *
 * `useUpdateBead` patches the cache before the server answers, so a second edit
 * made in the meantime (two quick task-checkbox toggles, for example) builds on
 * the first. That needs three things this class provides:
 *
 * - A failed update must put back the value the server last accepted, not the
 *   value of an earlier queued edit. For each field that a queued update
 *   touches, the class keeps that accepted value (`base`) and rebuilds the
 *   field from it plus the queued patches that are still valid.
 * - A later edit of the same field was built on the failed one (a description
 *   toggle contains the earlier toggle), so sending it would save the failed
 *   change after all. `fail()` marks those later updates as blocked, and the
 *   mutation stops a blocked update before it reaches the server.
 * - A refetch while updates are queued must not show the older server state.
 *   `overlay()` applies the queued patches to a fresh response.
 *
 * Updates run one at a time per project (one mutation scope), in `begin` order.
 */
type Fields = Record<string, unknown>;

interface Entry {
  seq: number;
  id: string;
  patch: Fields;
  blocked: boolean;
}

export class PendingUpdates {
  #seq = 0;
  #entries: Entry[] = [];
  /** Per bead, the last accepted value of each field that a queued entry touches. */
  #base = new Map<string, Fields>();

  /** Queue an update. `current` is the bead as the cache shows it now. */
  begin(id: string, patch: Fields, current: Fields | undefined): number {
    const base = this.#base.get(id) ?? {};
    for (const field of Object.keys(patch)) {
      if (!this.#touched(id, field)) base[field] = current?.[field];
    }
    this.#base.set(id, base);
    const seq = ++this.#seq;
    this.#entries.push({ seq, id, patch, blocked: false });
    return seq;
  }

  /** True if an earlier update of the same bead and field failed after this one was queued. */
  isBlocked(seq: number): boolean {
    return this.#entries.find((e) => e.seq === seq)?.blocked ?? false;
  }

  /** The server accepted the update: its values become the accepted values. */
  confirm(seq: number): void {
    const entry = this.#take(seq);
    if (!entry) return;
    const base = this.#base.get(entry.id) ?? {};
    for (const [field, value] of Object.entries(entry.patch)) base[field] = value;
    this.#prune(entry.id);
  }

  /**
   * The update failed. Later updates of the same bead that touch one of its
   * fields are blocked. Returns the values to write back for every field the
   * failed or blocked updates touch, or undefined if the update is unknown.
   */
  fail(seq: number): Fields | undefined {
    const entry = this.#take(seq);
    if (!entry) return undefined;
    const fields = new Set(Object.keys(entry.patch));
    for (const later of this.#entries) {
      if (later.id !== entry.id || later.seq < entry.seq || later.blocked) continue;
      if (Object.keys(later.patch).some((f) => fields.has(f))) {
        later.blocked = true;
        for (const f of Object.keys(later.patch)) fields.add(f);
      }
    }
    const restore: Fields = {};
    for (const field of fields) restore[field] = this.#value(entry.id, field);
    this.#prune(entry.id);
    return restore;
  }

  /** Apply the valid queued patches to beads from a fresh server response. */
  overlay<T extends { id: string }>(beads: readonly T[]): T[] {
    if (!this.#entries.some((e) => !e.blocked)) return [...beads];
    return beads.map((bead) => {
      let next = bead;
      for (const e of this.#entries) {
        if (e.id === bead.id && !e.blocked) next = { ...next, ...e.patch };
      }
      return next;
    });
  }

  /** Number of updates that are not settled. */
  get size(): number {
    return this.#entries.length;
  }

  #touched(id: string, field: string): boolean {
    return this.#entries.some((e) => e.id === id && field in e.patch);
  }

  #value(id: string, field: string): unknown {
    let value = this.#base.get(id)?.[field];
    for (const e of this.#entries) {
      if (e.id === id && !e.blocked && field in e.patch) value = e.patch[field];
    }
    return value;
  }

  #take(seq: number): Entry | undefined {
    const i = this.#entries.findIndex((e) => e.seq === seq);
    return i === -1 ? undefined : this.#entries.splice(i, 1)[0];
  }

  /** Forget accepted values that no queued entry needs any more. */
  #prune(id: string): void {
    const base = this.#base.get(id);
    if (!base) return;
    for (const field of Object.keys(base)) {
      if (!this.#touched(id, field)) delete base[field];
    }
    if (Object.keys(base).length === 0) this.#base.delete(id);
  }
}
