import type { Bead, CreateInput, UpdateInput, DepType, StatusInfo } from "./schema";
import type { UpdateStatus, UpdateResult, UpdateChannel, UpdateTarget } from "./update-types";
import type { ColumnLayout } from "./board-columns";

export interface Meta {
  kind: "bd" | "demo";
  humanActor: string;
  humanAllowlist: string[];
  pollIntervalMs: number;
  gamification?: boolean;
  /** Viewer mode (SCOTTY_READ_ONLY): the server refuses writes; the UI hides them. */
  readOnly?: boolean;
  /** Label prefix (SCOTTY_LANE_PREFIX) that partitions work into Focus-view lane chips. */
  lanePrefix?: string | null;
  /** Valid built-in and custom statuses reported by the active bd project. */
  statuses?: StatusInfo[];
  /** The board's column layout where a browser has not chosen one (SCOTTY_WAITING_COLUMN). */
  columnLayout?: ColumnLayout;
}
export interface BeadsResponse {
  beads: Bead[];
  meta: Meta;
}

export interface ActivityItem {
  id: string;
  issueId: string;
  title: string;
  actor: string;
  origin: "human" | "agent";
  action: string;
  detail?: string;
  at: string;
}
export interface ActivityResponse {
  items: ActivityItem[];
}

export interface InsightsData {
  days: number;
  throughput: { date: string; human: number; agent: number; total: number }[];
  createdClosed: { date: string; created: number; closed: number }[];
  cycle: {
    overall: { p50: number; p90: number; count: number };
    human: { p50: number; p90: number; count: number };
    agent: { p50: number; p90: number; count: number };
  };
  aging: { id: string; title: string; days: number; origin: "human" | "agent" }[];
  columns: { id: string; name: string; color: string; count: number }[];
  hasEvents: boolean;
}

export interface AssistResult {
  description: string;
  acceptance: string;
  labels: string[];
  duplicates: { id: string; title: string; reason: string }[];
}

export interface ActorStat {
  actor: string;
  origin: "human" | "agent";
  xp: number;
  closed: number;
  currentStreak: number;
  longestStreak: number;
}
export interface Badge {
  key: string;
  label: string;
  description: string;
  earned: boolean;
}
export interface GamificationData {
  actors: ActorStat[];
  totalXp: number;
  totalClosed: number;
  you: ActorStat & { level: number; intoLevel: number; span: number; progress: number; badges: Badge[] };
}

export interface ProjectInfo {
  id: string;
  name: string;
  path: string | null;
  addedAt?: string;
  lastOpened?: string;
  hasBeads: boolean;
}
export interface ProjectsResponse {
  projects: ProjectInfo[];
}

export interface DoctorResponse {
  kind: "bd" | "demo";
  ok: boolean;
  version?: string;
  repoPath: string;
  message: string;
  project: { id: string; name: string; path: string | null } | null;
  config: {
    humanActor: string;
    humanAllowlist: string[];
    pollIntervalMs: number;
  };
}

export interface FsEntry {
  name: string;
  path: string;
  hasBeads: boolean;
}
export interface FsResponse {
  path: string;
  parent: string | null;
  home: string;
  hasBeads: boolean;
  entries: FsEntry[];
}
// Self-update wire types live in a shared, non-server-only module so the client
// and lib/self-update.ts can't drift apart. Re-exported here for existing callers.
export type { UpdateStatus, UpdateStep, UpdateResult } from "./update-types";

/**
 * An error from the scotty API that preserves the server's machine-stable
 * `code` and any raw `detail`. The plain `Error` thrown before this dropped
 * both, so the UI had nothing to key off but the message string.
 */
export class ApiError extends Error {
  code?: string;
  detail?: string;
  status: number;
  constructor(message: string, status: number, code?: string, detail?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const b = body as { error?: string; code?: string; detail?: string };
    throw new ApiError(
      b.error || `Request failed (${res.status})`,
      res.status,
      b.code,
      b.detail,
    );
  }
  return body as T;
}

const enc = encodeURIComponent;
// The URL prefix every API call is made under. "" (the default) is the origin
// root, as before. Scotty's own UI sets it to the app's base path at startup
// (components/providers.tsx). A client that reaches the API through another
// prefix, such as its own server at "/api/tracker", calls setApiRoot() once.
// This file has no runtime imports and reads no process.env, so it still works
// when copied verbatim into another front end.
let apiRoot = "";

/** Set the URL prefix every API call is made under, e.g. "/api/tracker". */
export function setApiRoot(root: string): void {
  apiRoot = root.replace(/\/+$/, "");
}

/** A root-absolute API path ("/api/...") under the current API root. */
export function apiUrl(path: string): string {
  return `${apiRoot}${path}`;
}

const base = (projectId: string) => apiUrl(`/api/p/${enc(projectId)}`);

export const api = {
  viewerMode: () => request<{ readOnly: boolean }>(apiUrl("/api/viewer-mode"), { cache: "no-store" }),
  setViewerMode: (readOnly: boolean) => request<{ readOnly: boolean }>(apiUrl("/api/viewer-mode"), {
    method: "PUT", body: JSON.stringify({ readOnly }),
  }),
  list: (projectId: string) => request<BeadsResponse>(`${base(projectId)}/beads`),
  get: (projectId: string, id: string) => request<Bead>(`${base(projectId)}/beads/${enc(id)}`),
  create: (projectId: string, input: CreateInput) =>
    request<Bead>(`${base(projectId)}/beads`, { method: "POST", body: JSON.stringify(input) }),
  update: (projectId: string, id: string, patch: UpdateInput) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  setStatus: (projectId: string, id: string, status: string, reason?: string) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}/status`, {
      method: "POST",
      body: JSON.stringify({ status, reason }),
    }),
  remove: (projectId: string, id: string) =>
    request<{ deleted: string }>(`${base(projectId)}/beads/${enc(id)}`, { method: "DELETE" }),
  addComment: (projectId: string, id: string, text: string) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}/comments`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  addDep: (projectId: string, id: string, depends_on_id: string, type: DepType) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}/deps`, {
      method: "POST",
      body: JSON.stringify({ depends_on_id, type }),
    }),
  removeDep: (projectId: string, id: string, depends_on_id: string) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}/deps`, {
      method: "DELETE",
      body: JSON.stringify({ depends_on_id }),
    }),
  createGate: (projectId: string, id: string, reason?: string) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}/gate`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  archive: (projectId: string, id: string) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}/archive`, { method: "POST" }),
  doctor: (projectId: string) => request<DoctorResponse>(`${base(projectId)}/doctor`),

  activity: (projectId: string, layout: ColumnLayout) =>
    request<ActivityResponse>(`${base(projectId)}/activity?layout=${layout}`),

  insights: (projectId: string, days: number, layout: ColumnLayout) =>
    request<InsightsData>(`${base(projectId)}/insights?days=${days}&layout=${layout}`),

  gamification: (projectId: string) =>
    request<GamificationData>(`${base(projectId)}/gamification`),

  assist: (projectId: string, id: string) =>
    request<AssistResult>(`${base(projectId)}/beads/${enc(id)}/assist`, { method: "POST" }),

  // Act on a "Needs You" (human-labelled) bead, mirroring `bd human`.
  human: {
    respond: (projectId: string, id: string, text: string) =>
      request<Bead>(`${base(projectId)}/beads/${enc(id)}/human`, {
        method: "POST",
        body: JSON.stringify({ action: "respond", text }),
      }),
    dismiss: (projectId: string, id: string) =>
      request<Bead>(`${base(projectId)}/beads/${enc(id)}/human`, {
        method: "POST",
        body: JSON.stringify({ action: "dismiss" }),
      }),
  },

  // Manual per-column board ordering (stored in app config, not in beads).
  order: {
    get: (projectId: string) =>
      request<{ orders: Record<string, string[]> }>(`${base(projectId)}/order`),
    set: (projectId: string, columnId: string, ids: string[]) =>
      request<{ orders: Record<string, string[]> }>(`${base(projectId)}/order`, {
        method: "PUT",
        body: JSON.stringify({ columnId, ids }),
      }),
  },

  // Image attachments stored under <repo>/.beads/attachments/<beadId>/.
  attachments: {
    upload: async (projectId: string, beadId: string, file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("beadId", beadId);
      // No JSON Content-Type — let the browser set the multipart boundary.
      const res = await fetch(`${base(projectId)}/attachments`, { method: "POST", body: fd });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((body as { error?: string }).error || `Upload failed (${res.status})`);
      }
      // `ref` (attachment://...) is the form to store in bead text; `url` is
      // where to fetch the file now, so it goes under the API root like urlFor().
      const result = body as { ref: string; url: string; name: string };
      return { ...result, url: result.url.startsWith("/") ? apiUrl(result.url) : result.url };
    },
    finalize: (projectId: string, draftId: string, beadId: string) =>
      request<{ moved: boolean }>(`${base(projectId)}/attachments`, {
        method: "PUT",
        body: JSON.stringify({ draftId, beadId }),
      }),
    /** Map an `attachment://<beadId>/<file>` ref to its serve URL. */
    urlFor: (projectId: string, ref: string) => {
      const rel = ref.replace(/^attachment:\/\//, "");
      // encodeURIComponent leaves "." and ".." alone, and the browser would
      // resolve them, steering a ref from bead text to another same-origin URL.
      const encoded = rel
        .split("/")
        .filter((segment) => segment && segment !== "." && segment !== "..")
        .map(encodeURIComponent)
        .join("/");
      return `${base(projectId)}/attachments/${encoded}`;
    },
  },

  // Publish/showcase: build a static Eleventy site from a project's beads.
  showcase: {
    build: (
      projectId: string,
      opts: {
        template: string;
        title: string;
        scope: "project" | "all";
        stats: boolean;
        search: boolean;
        gamification?: boolean;
      },
    ) =>
      request<{ outDir: string; indexPath: string; count: number }>(`${base(projectId)}/publish`, {
        method: "POST",
        body: JSON.stringify({ action: "build", ...opts }),
      }),
    open: (projectId: string, path: string) =>
      request<{ opened: boolean }>(`${base(projectId)}/publish`, {
        method: "POST",
        body: JSON.stringify({ action: "open", path }),
      }),
    deploy: (projectId: string, path: string) =>
      request<{ deployed: boolean; url?: string; error?: string; hint?: string }>(`${base(projectId)}/publish`, {
        method: "POST",
        body: JSON.stringify({ action: "deploy", path }),
      }),
  },

  // Self-update (bead bgb) — app-level, not project-scoped. Named `selfUpdate`
  // to avoid colliding with `update` (the per-bead PATCH method above).
  selfUpdate: {
    check: (channel: UpdateChannel = "stable") => request<UpdateStatus>(apiUrl(`/api/update/check?channel=${channel}`)),
    run: (target: UpdateTarget) => request<UpdateResult>(apiUrl("/api/update/run"), { method: "POST", body: JSON.stringify(target) }),
  },

  saveConfig: (patch: Record<string, unknown>) =>
    request<DoctorResponse["config"]>(apiUrl("/api/config"), {
      method: "PUT",
      body: JSON.stringify(patch),
    }),

  projects: {
    list: () => request<ProjectsResponse>(apiUrl("/api/projects")),
    add: (path: string) =>
      request<ProjectInfo>(apiUrl("/api/projects"), { method: "POST", body: JSON.stringify({ path }) }),
    remove: (id: string) =>
      request<{ removed: string }>(apiUrl(`/api/projects/${enc(id)}`), { method: "DELETE" }),
    rename: (id: string, name: string) =>
      request<ProjectInfo>(apiUrl(`/api/projects/${enc(id)}`), {
        method: "PATCH",
        body: JSON.stringify({ name }),
      }),
  },

  fs: {
    browse: (path?: string) =>
      request<FsResponse>(apiUrl(`/api/fs${path ? `?path=${enc(path)}` : ""}`)),
  },
};
