"use client";
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiUrl } from "@/lib/api-client";
import { beadsKey, activityKey } from "@/hooks/use-beads";
import { orderKey } from "@/hooks/use-order";

/**
 * Subscribe to the server's SSE change stream for a project and refetch the
 * beads query whenever the project's `.beads/` directory mutates. This is the
 * fast path; `useBeads`'s interval is just a fallback.
 *
 * Returns whether the stream is currently connected (for an optional "Live"
 * indicator). The demo project has no filesystem to watch, so it never connects.
 */
export function useBeadsStream(projectId: string): { live: boolean } {
  const qc = useQueryClient();
  const [live, setLive] = React.useState(false);

  React.useEffect(() => {
    if (projectId === "demo") return; // demo has no .beads to watch

    const es = new EventSource(
      apiUrl(`/api/p/${encodeURIComponent(projectId)}/beads/stream`),
    );
    es.addEventListener("open", () => setLive(true));
    es.addEventListener("error", () => setLive(false)); // EventSource auto-reconnects
    es.addEventListener("change", () => {
      qc.invalidateQueries({ queryKey: beadsKey(projectId) });
      qc.invalidateQueries({ queryKey: activityKey(projectId) });
      // With the order stored in beads, a write by an agent or another bd client
      // can change a card's rank, so the manual order is refetched too.
      qc.invalidateQueries({ queryKey: orderKey(projectId) });
    });

    return () => {
      setLive(false);
      es.close();
    };
  }, [projectId, qc]);

  return { live };
}
