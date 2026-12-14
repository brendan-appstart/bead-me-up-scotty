"use client";
import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { toastError } from "@/components/error-toast";
import { api, type BeadsResponse } from "@/lib/api-client";
import type { Bead, CreateInput, UpdateInput, DepType } from "@/lib/schema";
import { useApp } from "@/components/app-context";
import { PendingUpdates } from "@/lib/pending-updates";

/** Query key is scoped per project so tabs on different projects never collide. */
export const beadsKey = (projectId: string) => ["beads", projectId] as const;
export const activityKey = (projectId: string) => ["activity", projectId] as const;

/** Queued bead updates, per query client and project. */
const pendingByClient = new WeakMap<QueryClient, Map<string, PendingUpdates>>();

function pendingUpdates(qc: QueryClient, projectId: string): PendingUpdates {
  let byProject = pendingByClient.get(qc);
  if (!byProject) pendingByClient.set(qc, (byProject = new Map()));
  let pending = byProject.get(projectId);
  if (!pending) byProject.set(projectId, (pending = new PendingUpdates()));
  return pending;
}

/** Thrown instead of sending an update that was built on a failed one. */
export class SkippedUpdateError extends Error {
  constructor() {
    super("Not saved, because an earlier change to the same field failed.");
    this.name = "SkippedUpdateError";
  }
}

export function useBeads(projectId: string) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: beadsKey(projectId),
    // A poll or a stream refetch during an edit must not show the older server state.
    queryFn: async () => {
      const res = await api.list(projectId);
      return { ...res, beads: pendingUpdates(qc, projectId).overlay(res.beads) };
    },
    refetchInterval: (q) => q.state.data?.meta.pollIntervalMs ?? 5000,
  });
}

/** Recent activity feed for a project. Invalidated by the SSE stream on change;
 *  the interval is just a fallback. */
export function useActivity(projectId: string) {
  return useQuery({
    queryKey: activityKey(projectId),
    queryFn: () => api.activity(projectId),
    refetchInterval: 20000,
  });
}

/** Flow-metrics for the Insights dashboard over a rolling window of `days`. */
export function useInsights(projectId: string, days: number) {
  return useQuery({
    queryKey: ["insights", projectId, days],
    queryFn: () => api.insights(projectId, days),
    refetchInterval: 30000,
  });
}

/** Gamification XP/level stats. Only enabled when the feature is opted in. */
export function useGamification(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["gamification", projectId],
    queryFn: () => api.gamification(projectId),
    enabled,
    refetchInterval: 30000,
  });
}

function patchCache(
  prev: BeadsResponse | undefined,
  id: string,
  patch: Partial<Bead>,
): BeadsResponse | undefined {
  if (!prev) return prev;
  return {
    ...prev,
    beads: prev.beads.map((b) => (b.id === id ? { ...b, ...patch } : b)),
  };
}

export function useSetStatus() {
  const { projectId } = useApp();
  const qc = useQueryClient();
  const KEY = beadsKey(projectId);
  return useMutation({
    mutationFn: ({ id, status, reason }: { id: string; status: string; reason?: string }) =>
      api.setStatus(projectId, id, status, reason),
    onMutate: async ({ id, status }) => {
      await qc.cancelQueries({ queryKey: KEY });
      const prev = qc.getQueryData<BeadsResponse>(KEY);
      qc.setQueryData<BeadsResponse>(KEY, (p) => patchCache(p, id, { status }));
      return { prev };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(KEY, ctx.prev);
      toastError(err);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

function mutationToast<TArgs, TRes>(
  fn: (args: TArgs) => Promise<TRes>,
  message: (args: TArgs, res: TRes) => string,
  qc: ReturnType<typeof useQueryClient>,
  key: readonly unknown[],
) {
  return {
    mutationFn: fn,
    onSuccess: (res: TRes, args: TArgs) => {
      toast.success(message(args, res));
      qc.invalidateQueries({ queryKey: key });
    },
    onError: (err: unknown) => toastError(err),
  };
}

export function useCreateBead() {
  const { projectId } = useApp();
  const qc = useQueryClient();
  return useMutation(
    mutationToast<CreateInput, Bead>(
      (input) => api.create(projectId, input),
      (_a, res) => `Created ${res.id} · bd create`,
      qc,
      beadsKey(projectId),
    ),
  );
}

/**
 * Patch a bead. The cache shows the change at once, so a second edit made before
 * the first one returns (two quick task-checkbox toggles, for example) builds on
 * the first instead of on the stale server copy. Updates in a project share one
 * mutation scope, so they reach the server one at a time, in the order they were
 * made. The refetch waits until the last queued update settles.
 *
 * If an update fails, its fields go back to the value the server last accepted.
 * A later queued update of the same field was built on the failed one, so it is
 * not sent (see lib/pending-updates.ts).
 */
export function useUpdateBead() {
  const { projectId } = useApp();
  const qc = useQueryClient();
  const KEY = beadsKey(projectId);
  return useMutation({
    scope: { id: `update-bead:${projectId}` },
    onMutate: async (vars: UpdateVars) => {
      await qc.cancelQueries({ queryKey: KEY });
      const current = qc.getQueryData<BeadsResponse>(KEY)?.beads.find((b) => b.id === vars.id);
      const seq = pendingUpdates(qc, projectId).begin(vars.id, vars.patch, current);
      // The same variables object reaches mutationFn, which has no other way to get seq.
      seqByVars.set(vars, seq);
      qc.setQueryData<BeadsResponse>(KEY, (p) => patchCache(p, vars.id, vars.patch as Partial<Bead>));
      return { seq };
    },
    // Runs only when the earlier updates in the scope have settled.
    mutationFn: async (vars: UpdateVars) => {
      const seq = seqByVars.get(vars);
      if (seq !== undefined && pendingUpdates(qc, projectId).isBlocked(seq)) {
        throw new SkippedUpdateError();
      }
      return api.update(projectId, vars.id, vars.patch);
    },
    onSuccess: (_bead, _vars, ctx) => {
      pendingUpdates(qc, projectId).confirm(ctx.seq);
      toast.success("Updated · bd update");
    },
    onError: (err, { id }, ctx) => {
      if (!ctx) return toastError(err);
      const restore = pendingUpdates(qc, projectId).fail(ctx.seq);
      if (restore) qc.setQueryData<BeadsResponse>(KEY, (p) => patchCache(p, id, restore as Partial<Bead>));
      // The first failure already told the user; a skipped update adds nothing.
      if (!(err instanceof SkippedUpdateError)) toastError(err);
    },
    onSettled: () => {
      if (pendingUpdates(qc, projectId).size === 0) qc.invalidateQueries({ queryKey: KEY });
    },
  });
}

type UpdateVars = { id: string; patch: UpdateInput };
const seqByVars = new WeakMap<UpdateVars, number>();

export function useDeleteBead() {
  const { projectId } = useApp();
  const qc = useQueryClient();
  return useMutation(
    mutationToast<string, { deleted: string }>(
      (id) => api.remove(projectId, id),
      (id) => `Deleted ${id} · bd delete`,
      qc,
      beadsKey(projectId),
    ),
  );
}

export function useAddComment() {
  const { projectId } = useApp();
  const qc = useQueryClient();
  return useMutation(
    mutationToast<{ id: string; text: string }, Bead>(
      ({ id, text }) => api.addComment(projectId, id, text),
      () => "Comment added",
      qc,
      beadsKey(projectId),
    ),
  );
}

export function useAddDep() {
  const { projectId } = useApp();
  const qc = useQueryClient();
  return useMutation(
    mutationToast<{ id: string; dependsOnId: string; type: DepType }, Bead>(
      ({ id, dependsOnId, type }) => api.addDep(projectId, id, dependsOnId, type),
      () => "Dependency added · bd dep add",
      qc,
      beadsKey(projectId),
    ),
  );
}

export function useRemoveDep() {
  const { projectId } = useApp();
  const qc = useQueryClient();
  return useMutation(
    mutationToast<{ id: string; dependsOnId: string }, Bead>(
      ({ id, dependsOnId }) => api.removeDep(projectId, id, dependsOnId),
      () => "Dependency removed · bd dep remove",
      qc,
      beadsKey(projectId),
    ),
  );
}

/** Create a human approval gate blocking `id` (bd gate create --type human). */
export function useCreateGate() {
  const { projectId } = useApp();
  const qc = useQueryClient();
  return useMutation(
    mutationToast<{ id: string; reason?: string }, Bead>(
      ({ id, reason }) => api.createGate(projectId, id, reason),
      (_a, res) => `Created approval gate ${res.id} · bd gate create`,
      qc,
      beadsKey(projectId),
    ),
  );
}

/** "Needs You" inbox: respond (comment + close) or dismiss (drop the human label). */
export function useRespondHuman() {
  const { projectId } = useApp();
  const qc = useQueryClient();
  return useMutation(
    mutationToast<{ id: string; text: string }, Bead>(
      ({ id, text }) => api.human.respond(projectId, id, text),
      (a) => `Responded to ${a.id}`,
      qc,
      beadsKey(projectId),
    ),
  );
}

export function useDismissHuman() {
  const { projectId } = useApp();
  const qc = useQueryClient();
  return useMutation(
    mutationToast<{ id: string }, Bead>(
      ({ id }) => api.human.dismiss(projectId, id),
      (a) => `Dismissed ${a.id}`,
      qc,
      beadsKey(projectId),
    ),
  );
}

export function useArchiveBead() {
  const { projectId } = useApp();
  const qc = useQueryClient();
  return useMutation(
    mutationToast<string, Bead>(
      (id) => api.archive(projectId, id),
      (id) => `Archived ${id} · bd close + label`,
      qc,
      beadsKey(projectId),
    ),
  );
}
