"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { toastError } from "@/components/error-toast";

/** Manual board ordering, scoped per project (stored in app config). */
export const orderKey = (projectId: string) => ["order", projectId] as const;

type Orders = { orders: Record<string, string[]>; layout: string[] };

export function useOrder(projectId: string) {
  return useQuery({
    queryKey: orderKey(projectId),
    queryFn: () => api.order.get(projectId),
    // Order rarely changes out from under us; the SSE stream covers bead data.
    staleTime: 60_000,
  });
}

export function useSetOrder(projectId: string) {
  const qc = useQueryClient();
  const KEY = orderKey(projectId);
  return useMutation({
    mutationFn: ({ columnId, ids }: { columnId: string; ids: string[] }) =>
      api.order.set(projectId, columnId, ids),
    onMutate: async ({ columnId, ids }) => {
      await qc.cancelQueries({ queryKey: KEY });
      const prev = qc.getQueryData<Orders>(KEY);
      qc.setQueryData<Orders>(KEY, (p) => ({
        orders: { ...(p?.orders ?? {}), [columnId]: ids },
        layout: p?.layout ?? [],
      }));
      return { prev };
    },
    onError: (err, _v, ctx) => {
      // Reorder previously failed SILENTLY — the row snapped back with no
      // explanation, which is exactly the schema-migration symptom a user hits
      // first. Surface it like every other mutation.
      if (ctx?.prev) qc.setQueryData(KEY, ctx.prev);
      toastError(err);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useSetBoardLayout(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (layout: string[]) => api.order.setLayout(projectId, layout),
    onSuccess: ({ layout }) => qc.setQueryData<Orders>(orderKey(projectId), (prev) => ({
      orders: prev?.orders ?? {}, layout,
    })),
    onError: toastError,
  });
}
