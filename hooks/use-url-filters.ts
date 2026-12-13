"use client";

import * as React from "react";
import {
  emptyFilters,
  filtersFromSearchParams,
  writeFiltersToSearchParams,
  type Filters,
} from "@/lib/filters";
import { useUrlState } from "@/hooks/use-url-state";
import type { StatusInfo } from "@/lib/schema";

function sameFacets(a: Filters, b: Filters): boolean {
  return (
    a.status.join("\0") === b.status.join("\0") &&
    a.type.join("\0") === b.type.join("\0") &&
    a.priority.join("\0") === b.priority.join("\0") &&
    a.origin.join("\0") === b.origin.join("\0") &&
    a.labels.join("\0") === b.labels.join("\0") &&
    a.assignee.join("\0") === b.assignee.join("\0")
  );
}

/** Shared, URL-backed Board/List filter state. */
export function useUrlFilters(statuses?: readonly StatusInfo[]) {
  const { searchParams, updateUrl } = useUrlState();
  const urlFilters = React.useMemo(
    () => filtersFromSearchParams(searchParams, statuses),
    [searchParams, statuses],
  );
  // The search box is a controlled input, but useSearchParams can reflect a
  // history update a render later (Next 16.4). Rendering the stale URL value
  // in between resets the input and drops keystrokes, so hold what was typed
  // until the URL catches up. Back/forward drops it, since only the URL knows
  // where the browser went.
  const [pendingSearch, setPendingSearch] = React.useState<string | null>(null);
  if (pendingSearch !== null && pendingSearch === urlFilters.search) setPendingSearch(null);
  const filters = React.useMemo(
    () => (pendingSearch === null ? urlFilters : { ...urlFilters, search: pendingSearch }),
    [urlFilters, pendingSearch],
  );
  const showArchived = searchParams.get("archived") === "1";

  const searchEntry = React.useRef<string | null>(null);
  React.useEffect(() => {
    const reset = () => {
      searchEntry.current = null;
      setPendingSearch(null);
    };
    window.addEventListener("popstate", reset);
    return () => window.removeEventListener("popstate", reset);
  }, []);

  const setFilters = React.useCallback(
    (next: Filters) => {
      const searchOnly = sameFacets(filters, next) && filters.search !== next.search;
      const mode = searchOnly && searchEntry.current === window.location.href ? "replace" : "push";
      setPendingSearch(next.search);
      updateUrl((params) => writeFiltersToSearchParams(params, next), mode);
      searchEntry.current = searchOnly ? window.location.href : null;
    },
    [filters, updateUrl],
  );

  const setShowArchived = React.useCallback(
    (show: boolean) => {
      updateUrl((params) => {
        if (show) params.set("archived", "1");
        else params.delete("archived");
      });
    },
    [updateUrl],
  );

  const clearFilters = React.useCallback(() => {
    setPendingSearch("");
    updateUrl((params) => {
      writeFiltersToSearchParams(params, emptyFilters);
      params.delete("archived");
    });
  }, [updateUrl]);

  return { filters, setFilters, showArchived, setShowArchived, clearFilters };
}
