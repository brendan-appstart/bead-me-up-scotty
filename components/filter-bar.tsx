"use client";
import * as React from "react";
import { Icon } from "@/components/icons";
import { MultiSelectFilter, type FilterOption } from "@/components/multi-select-filter";
import { typeLabel, statusLabel, prioLabel } from "@/lib/beads-view";
import { BEAD_TYPES, BUILT_IN_STATUS_INFO, type StatusInfo } from "@/lib/schema";
import { type Filters, type FacetCounts, emptyFilters, toggleStr, toggleNum } from "@/lib/filters";

/** Attach each option's bead count from its facet's counts. */
function withCounts(options: FilterOption[], counts: Map<string, number>): FilterOption[] {
  return options.map((o) => ({ ...o, count: counts.get(o.value) ?? 0 }));
}

/**
 * Search + multi-select facet filters, shared by the Board and List views so
 * both expose the same controls (status, type, priority, labels, assignee,
 * origin) + archived. Purely presentational: `labelOptions` and
 * `assigneeOptions` are the data-derived facets (the rest come from static
 * enums) and are passed in rather than read from context here. `counts` is
 * shown beside each option: how many beads it matches.
 */
export function FilterBar({
  filters,
  onChange,
  labelOptions,
  assigneeOptions,
  statusOptions,
  showArchived,
  onShowArchived,
  onClearAllAction,
  counts,
}: {
  filters: Filters;
  onChange: (f: Filters) => void;
  labelOptions: FilterOption[];
  assigneeOptions: FilterOption[];
  statusOptions: readonly StatusInfo[];
  showArchived: boolean;
  onShowArchived: (v: boolean) => void;
  onClearAllAction?: () => void;
  counts: FacetCounts;
}) {
  const set = (patch: Partial<Filters>) => onChange({ ...filters, ...patch });
  const searchRef = React.useRef<HTMLInputElement>(null);

  // Count active filters (each non-empty facet + a non-empty search + archived)
  // so we can offer a one-click reset (bead 3it).
  const active =
    (filters.status.length ? 1 : 0) +
    (filters.type.length ? 1 : 0) +
    (filters.priority.length ? 1 : 0) +
    (filters.origin.length ? 1 : 0) +
    (filters.labels.length ? 1 : 0) +
    (filters.assignee.length ? 1 : 0) +
    (filters.search.trim() ? 1 : 0) +
    (showArchived ? 1 : 0);
  const clearAll = () => {
    if (onClearAllAction) {
      onClearAllAction();
      return;
    }
    onChange(emptyFilters);
    onShowArchived(false);
  };

  return (
    <>
      {/* An active search widens the collapsed chip so the clear button fits beside the magnifier. */}
      <div className={`relative h-9 max-w-[280px] flex-1 ${filters.search ? "min-w-[68px]" : "min-w-9"}`}>
        <div className="absolute inset-y-0 left-0 z-10 flex w-full items-center gap-[7px] overflow-hidden rounded-[9px] border border-border bg-[var(--surface-2)] px-[11px] transition-[width] duration-150 focus-within:z-30 focus-within:w-[280px] focus-within:shadow-lg">
          {/* The label shrinks first when collapsed, hiding the input so no text peeks out beside the clear button. */}
          <label className="flex h-full min-w-0 flex-1 cursor-text items-center gap-[7px] overflow-hidden">
            <Icon
              name="search"
              size={15}
              className={`flex-shrink-0 ${filters.search.trim() ? "text-[var(--brand)]" : "text-[var(--text-3)]"}`}
            />
            <input
              ref={searchRef}
              data-search
              value={filters.search}
              onChange={(e) => set({ search: e.target.value })}
              placeholder="Search beads…  (/)"
              className="w-full min-w-0 border-none bg-transparent text-[13px] text-[var(--text)] outline-none"
            />
          </label>
          {filters.search && (
            <button
              type="button"
              // Keep focus where it is, so clicking doesn't collapse the box mid-click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                const hadFocus = e.currentTarget.parentElement?.contains(document.activeElement);
                set({ search: "" });
                if (hadFocus) searchRef.current?.focus();
              }}
              title="Clear search"
              aria-label="Clear search"
              className="flex h-[18px] w-[18px] flex-shrink-0 items-center justify-center rounded-full bg-[var(--surface-3)] text-[var(--text-2)] hover:bg-[var(--brand-weak)] hover:text-[var(--brand)]"
            >
              <Icon name="x" size={11} />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-[7px]">
        <MultiSelectFilter
          label="Status"
          options={withCounts(
            (statusOptions.length ? statusOptions : BUILT_IN_STATUS_INFO).map((s) => ({ value: s.name, label: statusLabel(s.name) })),
            counts.status,
          )}
          selected={filters.status}
          onToggle={(v) => set({ status: toggleStr(filters.status, v) })}
          onClear={() => set({ status: [] })}
        />
        <MultiSelectFilter
          label="Type"
          options={withCounts(
            BEAD_TYPES.filter((t) => t !== "epic").map((t) => ({ value: t, label: typeLabel(t) })),
            counts.type,
          )}
          selected={filters.type}
          onToggle={(v) => set({ type: toggleStr(filters.type, v) })}
          onClear={() => set({ type: [] })}
        />
        <MultiSelectFilter
          label="Priority"
          options={withCounts(
            [0, 1, 2, 3, 4].map((p) => ({ value: String(p), label: prioLabel(p) })),
            counts.priority,
          )}
          selected={filters.priority.map(String)}
          onToggle={(v) => set({ priority: toggleNum(filters.priority, Number(v)) })}
          onClear={() => set({ priority: [] })}
        />
        {labelOptions.length > 0 && (
          <MultiSelectFilter
            label="Labels"
            options={withCounts(labelOptions, counts.labels)}
            selected={filters.labels}
            onToggle={(v) => set({ labels: toggleStr(filters.labels, v) })}
            onClear={() => set({ labels: [] })}
          />
        )}
        {assigneeOptions.length > 0 && (
          <MultiSelectFilter
            label="Assignee"
            options={withCounts(assigneeOptions, counts.assignee)}
            selected={filters.assignee}
            onToggle={(v) => set({ assignee: toggleStr(filters.assignee, v) })}
            onClear={() => set({ assignee: [] })}
          />
        )}
        <MultiSelectFilter
          label="Origin"
          options={withCounts(
            [
              { value: "human", label: "Human" },
              { value: "agent", label: "Agent" },
            ],
            counts.origin,
          )}
          selected={filters.origin}
          onToggle={(v) => set({ origin: toggleStr(filters.origin, v) })}
          onClear={() => set({ origin: [] })}
        />
        <button
          onClick={() => onShowArchived(!showArchived)}
          title="Toggle archived"
          className="flex h-9 items-center gap-[6px] rounded-[9px] px-[11px] text-[12.5px] font-medium"
          style={{
            border: `1px solid ${showArchived ? "var(--brand)" : "var(--border)"}`,
            background: showArchived ? "var(--brand-weak)" : "var(--surface-2)",
            color: showArchived ? "var(--brand)" : "var(--text-2)",
          }}
        >
          <Icon name="archive" size={14} />
          <span>Archived</span>
        </button>
        {active > 0 && (
          <button
            onClick={clearAll}
            title="Clear all filters"
            className="flex h-9 items-center gap-[6px] rounded-[9px] border border-border bg-[var(--surface-2)] px-[11px] text-[12.5px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-3)]"
          >
            <Icon name="x" size={14} />
            <span>Clear · {active}</span>
          </button>
        )}
      </div>
    </>
  );
}
