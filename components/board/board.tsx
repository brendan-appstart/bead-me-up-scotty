"use client";
import * as React from "react";
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  closestCorners,
  pointerWithin,
  DragOverlay,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import { Icon } from "@/components/icons";
import { useApp } from "@/components/app-context";
import { useSetStatus } from "@/hooks/use-beads";
import { useOrder, useSetOrder } from "@/hooks/use-order";
import { useBoardPrefs } from "@/hooks/use-board-prefs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { useUrlState } from "@/hooks/use-url-state";
import { isBlocked, childrenCountMap } from "@/lib/beads-view";
import { FilterBar } from "@/components/filter-bar";
import { matchesFilters, facetCounts, labelOptionsFrom, assigneeOptionsFrom } from "@/lib/filters";
import {
  buildBoardColumns,
  sortBoardCards,
  type BoardColumn,
  type BoardSortMode,
} from "@/lib/board-columns";
import { BeadCardOverlay } from "./bead-card";
import { Column } from "./column";
import type { Bead } from "@/lib/schema";

// Whatever is under the pointer wins. pointerWithin sorts its hits by the average distance
// from the pointer to each rect's corners, so a card beats the much taller column that
// contains it, and empty space low in a short column stays a valid target. closestCorners
// alone can prefer a card in a long neighboring column whose corners sit nearer the
// dragged card's. It remains the fallback when the pointer is between columns.
const pointerFirstCollision: CollisionDetection = (args) => {
  const underPointer = pointerWithin(args);
  return underPointer.length > 0 ? underPointer : closestCorners(args);
};

export function Board() {
  const { beads, index, humanAllowlist, meta, openCreate, loading, projectId, readOnly } = useApp();
  const setStatus = useSetStatus();
  const { data: orderData } = useOrder(projectId);
  const setOrder = useSetOrder(projectId);
  const { prefs: boardPrefs, setPrefs: setBoardPrefs } = useBoardPrefs();
  const orders = React.useMemo(() => orderData?.orders ?? {}, [orderData]);
  const { filters, setFilters, showArchived, setShowArchived, clearFilters } =
    useUrlFilters(meta?.statuses);
  const { searchParams, updateUrl } = useUrlState();
  const hasCustomStatuses = meta?.statuses?.some((status) => status.custom) ?? false;
  const customOnly = hasCustomStatuses && searchParams.get("columns") === "custom";
  const boardColumns = React.useMemo(
    () => buildBoardColumns(meta?.statuses, customOnly),
    [meta?.statuses, customOnly],
  );
  const setCustomOnly = (enabled: boolean) => {
    updateUrl((params) => {
      if (enabled) params.set("columns", "custom");
      else params.delete("columns");
    });
  };
  // Derived from ALL beads (not the filtered set) so selecting one label
  // doesn't make the remaining options vanish from the dropdown.
  const labelOptions = React.useMemo(() => labelOptionsFrom(beads), [beads]);
  const assigneeOptions = React.useMemo(() => assigneeOptionsFrom(beads), [beads]);
  // One pass over all beads, not childrenOf() per card — that would be O(n^2)
  // on a large board.
  const childCounts = React.useMemo(() => childrenCountMap(beads), [beads]);
  // Time-window filter for the Done column: null = all, else "closed within N days".
  const doneParam = Number(searchParams.get("done"));
  const doneWindow = [7, 28, 90, 365].includes(doneParam) ? doneParam : null;
  const setDoneWindow = React.useCallback(
    (days: number | null) => {
      updateUrl((params) => {
        if (days === null) params.delete("done");
        else params.set("done", String(days));
      });
    },
    [updateUrl],
  );
  // Mount-time "now" for the window cutoff — captured once (day-granular, so it
  // needn't tick) and kept out of render to satisfy the no-impure-call rule.
  const [now] = React.useState(() => Date.now());

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  // The card being dragged and the column under the pointer. The card renders in a
  // DragOverlay so it can travel across columns; in place it is confined to (and
  // clipped by) its own column's list.
  const [draggingId, setDraggingId] = React.useState<string | null>(null);
  const [overColumnId, setOverColumnId] = React.useState<string | null>(null);

  // The beads the board can show at all, before search and the facet filters.
  const inScope = React.useMemo(
    () =>
      beads.filter(
        (b) => b.issue_type !== "epic" && (showArchived || !(b.labels ?? []).includes("archived")),
      ),
    [beads, showArchived],
  );
  const visible = React.useMemo(
    () => inScope.filter((b) => matchesFilters(b, filters, humanAllowlist)),
    [inScope, filters, humanAllowlist],
  );
  const statusesInBoard = React.useMemo(
    () => new Set(boardColumns.map((column) => column.status)),
    [boardColumns],
  );
  const hiddenByLayout = customOnly
    ? visible.filter((bead) => !statusesInBoard.has(bead.status)).length
    : 0;
  const columnShows = React.useCallback(
    (c: BoardColumn, b: Bead) => {
      if (!c.test(b, isBlocked(b, index))) return false;
      // Done column: optionally keep only beads closed within the chosen window.
      if (c.id !== "done" || doneWindow === null) return true;
      const t = Date.parse(b.closed_at || b.updated_at || "");
      return Number.isFinite(t) && t >= now - doneWindow * 86_400_000;
    },
    [index, doneWindow, now],
  );
  // Only beads some column shows, so a count matches the cards its option leaves.
  const counts = React.useMemo(
    () =>
      facetCounts(
        inScope.filter((b) => boardColumns.some((c) => columnShows(c, b))),
        filters,
        humanAllowlist,
      ),
    [inScope, boardColumns, columnShows, filters, humanAllowlist],
  );
  const columns = React.useMemo(
    () =>
      boardColumns.map((c) => {
        const cards = visible.filter((b) => columnShows(c, b));
        return {
          col: c,
          cards: sortBoardCards(cards, boardPrefs.sortMode, orders[c.id]),
        };
      }),
    [visible, columnShows, orders, boardPrefs.sortMode, boardColumns],
  );

  // Hide the Blocked column when it's empty, unless the user pinned it to always
  // show (bead mo3). Drag logic below still uses the full `columns` set; a hidden
  // Blocked column has zero cards, so nothing is ever dropped into or out of it.
  const shownColumns = React.useMemo(
    () =>
      columns.filter(
        ({ col, cards }) =>
          col.id !== "blocked" || cards.length > 0 || boardPrefs.blockedColumn === "always",
      ),
    [columns, boardPrefs.blockedColumn],
  );

  // Which column each visible bead currently sits in (drag targets resolve here).
  const colOfBead = React.useMemo(() => {
    const m = new Map<string, string>();
    for (const { col, cards } of columns) for (const b of cards) m.set(b.id, col.id);
    return m;
  }, [columns]);

  // `over` is a column id (pointer over empty column space) or a bead id (over a card).
  function columnUnder(overId: string | null): string | undefined {
    if (!overId) return undefined;
    return boardColumns.some((c) => c.id === overId) ? overId : colOfBead.get(overId);
  }

  function endDrag() {
    setDraggingId(null);
    setOverColumnId(null);
  }

  function onDragStart(e: DragStartEvent) {
    setDraggingId(String(e.active.id));
  }

  function onDragOver(e: DragOverEvent) {
    setOverColumnId(columnUnder(e.over?.id ? String(e.over.id) : null) ?? null);
  }

  function onDragEnd(e: DragEndEvent) {
    endDrag();
    if (readOnly) return;
    const activeId = String(e.active.id);
    const overRaw = e.over?.id ? String(e.over.id) : null;
    if (!overRaw) return;

    const activeCol = colOfBead.get(activeId);
    if (!activeCol) return;

    const overCol = columnUnder(overRaw);
    if (!overCol) return;

    if (overCol !== activeCol) {
      // Cross-column → status change (existing behavior).
      const target = boardColumns.find((c) => c.id === overCol);
      if (!target || !target.droppable || !target.status) return;
      const bead = index.get(activeId);
      if (!bead || bead.status === target.status) return;
      setStatus.mutate({ id: activeId, status: target.status });
      return;
    }

    if (boardPrefs.sortMode !== "manual") return;

    // Within-column → reorder + persist the manual order.
    const ids = (columns.find((c) => c.col.id === activeCol)?.cards ?? []).map((b) => b.id);
    const oldIndex = ids.indexOf(activeId);
    const newIndex = overRaw === activeCol ? ids.length - 1 : ids.indexOf(overRaw);
    if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return;
    setOrder.mutate({ columnId: activeCol, ids: arrayMove(ids, oldIndex, newIndex) });
  }

  const draggingBead = draggingId ? index.get(draggingId) : undefined;
  // Advertise only a column that a drop would actually move the card into.
  const sourceColumnId = draggingId ? colOfBead.get(draggingId) : undefined;
  const dropColumn = boardColumns.find(
    (c) => c.id === overColumnId && c.id !== sourceColumnId && c.droppable && c.status &&
      draggingBead?.status !== c.status,
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-shrink-0 items-center gap-3 border-b border-border bg-[var(--surface)] p-[14px_22px]">
        <div className="mr-1 flex flex-col gap-px">
          <h1 className="m-0 text-base font-[650] tracking-[-.01em]">Board</h1>
          <span className="text-[11.5px] text-[var(--text-3)]">
            {visible.length - hiddenByLayout} beads · live from <span className="font-mono">bd list</span>
          </span>
        </div>

        <FilterBar
          filters={filters}
          onChange={setFilters}
          labelOptions={labelOptions}
          assigneeOptions={assigneeOptions}
          statusOptions={meta?.statuses ?? []}
          showArchived={showArchived}
          onShowArchived={setShowArchived}
          onClearAllAction={clearFilters}
          counts={counts}
        />

        <label
          className="flex h-9 flex-shrink-0 items-center gap-[7px] rounded-[9px] border border-border bg-[var(--surface-2)] px-[10px] text-[12.5px] text-[var(--text-2)]"
          title={
            boardPrefs.sortMode === "manual"
              ? "Drag to reorder cards or move them between status columns"
              : "Drag between status columns; choose Manual to reorder within a column"
          }
        >
          <span className="font-medium">Sort</span>
          <select
            aria-label="Sort board cards"
            value={boardPrefs.sortMode}
            onChange={(e) =>
              setBoardPrefs({
                ...boardPrefs,
                sortMode: e.target.value as BoardSortMode,
              })
            }
            className="cursor-pointer border-none bg-transparent text-[12.5px] font-semibold text-[var(--text)] outline-none"
          >
            <option value="priority">Priority</option>
            <option value="updated">Recently updated</option>
            <option value="manual">Manual</option>
          </select>
        </label>

        {hasCustomStatuses && (
          <label className="flex h-9 flex-shrink-0 items-center gap-2 rounded-[9px] border border-border bg-[var(--surface-2)] px-[10px] text-[12.5px] text-[var(--text-2)]">
            <input type="checkbox" checked={customOnly} onChange={(event) => setCustomOnly(event.target.checked)} />
            Custom statuses only
          </label>
        )}

        {!readOnly && (
          <button
            onClick={() => openCreate()}
            className="flex h-9 flex-shrink-0 items-center gap-[6px] rounded-[9px] px-[14px] text-[13px] font-[550] text-white"
            style={{ background: "var(--brand)", boxShadow: "0 2px 8px -2px var(--brand)" }}
          >
            <Icon name="plus" size={15} />
            <span>New</span>
          </button>
        )}
      </header>

      {hiddenByLayout > 0 && (
        <p className="px-[22px] pt-2 text-[12px] text-[var(--text-2)]">
          {hiddenByLayout} {hiddenByLayout === 1 ? "bead with a built-in status is" : "beads with built-in statuses are"} hidden here. They are still available in the List.
        </p>
      )}

      <div className="bd-scroll min-h-0 flex-1 overflow-x-auto overflow-y-hidden p-[18px_22px]">
        {loading && beads.length === 0 ? (
          <div className="text-[13px] text-[var(--text-3)]">Loading beads…</div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={pointerFirstCollision}
            onDragStart={onDragStart}
            onDragOver={onDragOver}
            onDragEnd={onDragEnd}
            onDragCancel={endDrag}
          >
            <div className="flex h-full min-h-0 gap-4">
              {shownColumns.map(({ col, cards }) => (
                <Column
                  key={col.id}
                  col={col}
                  cards={cards}
                  childCounts={childCounts}
                  manualSort={boardPrefs.sortMode === "manual"}
                  dropTarget={dropColumn?.id === col.id}
                  control={
                    col.id === "done" ? (
                      <select
                        value={doneWindow ?? ""}
                        onChange={(e) =>
                          setDoneWindow(e.target.value === "" ? null : Number(e.target.value))
                        }
                        title="Show only beads closed within this window"
                        className="cursor-pointer rounded-[7px] border border-border bg-[var(--surface-2)] px-[7px] py-[3px] text-[11px] text-[var(--text-2)] outline-none"
                      >
                        <option value="">All time</option>
                        <option value="7">Last 7 days</option>
                        <option value="28">Last 4 weeks</option>
                        <option value="90">Last 3 months</option>
                        <option value="365">Last 12 months</option>
                      </select>
                    ) : undefined
                  }
                />
              ))}
            </div>
            {/* No drop animation: a cross-column drop has already moved the card, so
                animating the preview toward its old slot would read as a failed move. */}
            <DragOverlay dropAnimation={null}>
              {draggingBead ? (
                <BeadCardOverlay bead={draggingBead} childCount={childCounts.get(draggingBead.id) ?? 0} />
              ) : null}
            </DragOverlay>
          </DndContext>
        )}
      </div>
    </div>
  );
}
