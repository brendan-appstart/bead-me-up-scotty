import "server-only";
import type { Bead, CreateInput, UpdateInput, DepType, StatusInfo } from "./schema";
import { getProject, touchProject, DEMO_PROJECT, ConfigError } from "./config";
import { createBdStore, isBdAvailable } from "./bd";
import { demoStore } from "./demo-store";

/**
 * Storage abstraction. Two implementations:
 *  - BdStore  → shells out to the `bd` CLI (source of truth).
 *  - DemoStore → in-memory, seeded from the design export, so the app runs and
 *    is demoable even where bd isn't installed.
 */
export interface DoctorInfo {
  kind: "bd" | "demo";
  ok: boolean;
  version?: string;
  repoPath: string;
  message: string;
}

export interface BeadsStore {
  kind: "bd" | "demo";
  list(): Promise<Bead[]>;
  statuses(): Promise<StatusInfo[]>;
  get(id: string): Promise<Bead | null>;
  create(input: CreateInput, actor: string): Promise<Bead>;
  update(id: string, patch: UpdateInput, actor: string): Promise<Bead>;
  /**
   * `reason` is only meaningful when closing — bd records it via
   * `bd close --reason`, and there is no way to attach one after the fact.
   */
  setStatus(id: string, status: string, actor: string, reason?: string): Promise<Bead>;
  remove(id: string, actor: string): Promise<void>;
  addComment(id: string, text: string, actor: string): Promise<Bead>;
  addDep(id: string, dependsOnId: string, type: DepType, actor: string): Promise<Bead>;
  removeDep(id: string, dependsOnId: string, actor: string): Promise<Bead>;
  /** Create a human approval gate that blocks `blocks` (`bd gate create --type human`). */
  createGate(blocks: string, reason: string | undefined, actor: string): Promise<Bead>;
  /**
   * Set (or, with null, remove) bd metadata keys on one bead. Other keys are
   * left alone. Used to keep the manual board order in `scotty.rank`.
   */
  setMetadata(
    id: string,
    values: Record<string, string | number | null>,
    actor: string,
  ): Promise<Bead>;
  removeLabel(id: string, label: string, actor: string): Promise<Bead>;
  /**
   * For a `human-question` bead, `bd human respond`: a "Response: …" comment,
   * then close with reason "Responded"; the `human` label stays, as the CLI
   * leaves it. The label is read in the same serialized step as the write.
   * Returns null when the bead has no such label (the caller keeps today's
   * behaviour), and the bead unchanged when it is already closed (a retry).
   */
  respondHuman(id: string, text: string, actor: string): Promise<Bead | null>;
  /** The same for `bd human dismiss`: close with reason "Dismissed". */
  dismissHuman(id: string, actor: string): Promise<Bead | null>;
  archive(id: string, actor: string): Promise<Bead>;
  doctor(): Promise<DoctorInfo>;
}

// One store per project id. Demo always maps to the shared in-memory store.
const stores = new Map<string, BeadsStore>();
// A store being opened. The Board's first load reads a project's beads and its
// order at once; both share one open, so the project gets one store (with one
// status cache) instead of two, one of which would be thrown away.
const opening = new Map<string, Promise<BeadsStore>>();

export async function getStore(projectId: string): Promise<BeadsStore> {
  if (projectId === DEMO_PROJECT.id) return demoStore;

  const cached = stores.get(projectId);
  if (cached) return cached;

  let pending = opening.get(projectId);
  if (!pending) {
    pending = openStore(projectId).finally(() => opening.delete(projectId));
    opening.set(projectId, pending);
  }
  return pending;
}

async function openStore(projectId: string): Promise<BeadsStore> {
  const project = getProject(projectId);
  if (!project || project.path === null) {
    throw new ConfigError(`Unknown project: ${projectId}`, "unknown_project");
  }
  if (!(await isBdAvailable(project.path))) {
    throw new ConfigError(
      `bd is not available for "${project.name}" (${project.path}). ` +
        `Check that bd is installed and the folder still contains a .beads directory.`,
      "bd_unavailable",
    );
  }
  const store = createBdStore(project.path);
  stores.set(projectId, store);
  // First resolution this session — record that the project was opened.
  touchProject(projectId);
  return store;
}

/** Reset cached store(s) — one project, or all when no id is given. */
export function resetStore(projectId?: string) {
  if (projectId) stores.delete(projectId);
  else stores.clear();
}
