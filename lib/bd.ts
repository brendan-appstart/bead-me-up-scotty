import "server-only";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { promisify } from "node:util";
import {
  beadSchema,
  unwrapEnvelope,
  DEP_TYPES,
  type Bead,
  type CreateInput,
  type UpdateInput,
  type DepType,
  type StatusInfo,
  BUILT_IN_STATUS_INFO,
  statusInfoSchema,
} from "./schema";
import type { BeadsStore, DoctorInfo } from "./store";
import { isHumanQuestion } from "./beads-view";

const pExecFile = promisify(execFile);
const BD_BIN = process.env.BD_BIN || "bd";

// The export of a large board is tens of MB (#127), so this sits far above any
// real board. It only bounds a bd process that never stops writing, and it is
// below the longest string V8 can hold.
const MAX_BD_OUTPUT_MIB = 256;

// bd export glues a "<type>:" prefix into depends_on_id when a dependency was
// added as `bd dep add <id> <type>:<other>`, for every dependency type and for
// the direction words people type instead (checked on bd 1.3.4).
const DEP_ID_PREFIX = new RegExp(
  `^(?:${[...DEP_TYPES, "blocked-by", "related-to", "replies-to"].join("|")}):`,
);

export class BdError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "BdError";
    this.code = code;
  }
}

const statusesResponseSchema = z.object({
  built_in_statuses: z.array(statusInfoSchema),
  custom_statuses: z.array(statusInfoSchema).optional().default([]),
});

/**
 * A bead id reaches bd as a positional argument, and bd reads a flag anywhere
 * in its argv. No bead id starts with "-", so one that does is refused here
 * and never reaches bd.
 */
function idArg(id: string): string {
  if (typeof id !== "string" || id === "" || id.startsWith("-")) {
    throw new BdError("Invalid bead id", "invalid_id");
  }
  return id;
}

/**
 * Run a bd command. Args are passed as an array (no shell), so there is no
 * shell to inject into. bd itself still reads a flag anywhere in its argv, so
 * free text must never be a bare positional argument: it goes as the value of
 * a flag (`--title=<text>`, `--description <text>`), or after `--`, and ids
 * go through idArg(). Always requests the JSON envelope.
 */
async function runBdRaw(
  args: string[],
  opts: { repoPath: string; actor?: string },
): Promise<string> {
  try {
    const { stdout } = await pExecFile(BD_BIN, args, {
      cwd: opts.repoPath,
      maxBuffer: MAX_BD_OUTPUT_MIB * 1024 * 1024,
      env: {
        ...process.env,
        BD_JSON_ENVELOPE: "1",
        ...(opts.actor ? { BEADS_ACTOR: opts.actor } : {}),
      },
    });
    return stdout;
  } catch (err: unknown) {
    const e = err as { stderr?: string; message?: string; code?: string };
    if (e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
      throw new BdError(
        `bd wrote more than ${MAX_BD_OUTPUT_MIB} MiB of output, which is more than Scotty reads from one command.`,
        "output_too_large",
      );
    }
    // bd emits a JSON error object to stderr with a `code` when --json is active.
    const stderr = (e.stderr || "").trim();
    try {
      const parsed = JSON.parse(stderr) as { error?: string; code?: string };
      if (parsed.error) throw new BdError(parsed.error, parsed.code);
    } catch (parseErr) {
      if (parseErr instanceof BdError) throw parseErr;
    }
    // bd emits the pending-migration block as PLAIN-TEXT stderr, not the JSON
    // envelope, so it would otherwise fall through uncoded and dump ~200 words
    // of raw text into a toast. Tag it here so the UI keys off a stable code
    // rather than string-matching in React. (gastownhall/beads#4259)
    if (/pending schema migration|BD_ALLOW_REMOTE_MIGRATE|#4259/i.test(stderr)) {
      throw new BdError(stderr, "schema_migration_required");
    }
    throw new BdError(stderr || e.message || "bd command failed");
  }
}

async function runBdJson<T = unknown>(
  args: string[],
  opts: { repoPath: string; actor?: string },
): Promise<T> {
  const out = await runBdRaw([...args, "--json"], opts);
  return unwrapEnvelope(JSON.parse(out)) as T;
}

/** Parse `bd export --json` JSONL output into validated beads. */
function parseExport(jsonl: string): Bead[] {
  const beads: Bead[] = [];
  for (const line of jsonl.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let obj: unknown;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const parsed = beadSchema.safeParse(obj);
    // Skip memory/non-issue records (they lack required issue fields).
    if (parsed.success && parsed.data.issue_type) {
      // bd export glues the direction spec into depends_on_id for edges created
      // via `bd dep add <id> blocked-by:<other>` (e.g. "blocked-by:bd-x1").
      // Strip the marker so the edge resolves to a real bead id; otherwise the
      // target never matches the bead index, so a queued gate never releases
      // when its predecessor closes.
      for (const d of parsed.data.dependencies ?? []) {
        d.depends_on_id = d.depends_on_id.replace(DEP_ID_PREFIX, "");
      }
      beads.push(parsed.data);
    }
  }
  return beads;
}

// ---- bd serialization (embedded Dolt is single-writer *per database*) ----
// EVERY bd invocation — including read-only `export`/`show` — rewrites the
// embedded-Dolt store, so reads MUST serialize with writes too. Running them
// concurrently corrupts persists ("Unable to write SST file …") and collides on
// compaction ("Another write batch or compaction is already active").
// Keyed by repoPath so same-project bd calls serialize while different projects
// run in parallel.
const writeChains = new Map<string, Promise<unknown>>();
function serializeWrite<T>(repoPath: string, fn: () => Promise<T>): Promise<T> {
  const prev = writeChains.get(repoPath) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  writeChains.set(
    repoPath,
    next.catch(() => {}),
  );
  return next;
}

const availabilityCache = new Map<string, boolean>();

export async function isBdAvailable(repoPath: string): Promise<boolean> {
  const hit = availabilityCache.get(repoPath);
  if (hit !== undefined) return hit;
  let ok = false;
  try {
    await pExecFile(BD_BIN, ["--version"], { timeout: 5000 });
    ok = fs.existsSync(path.join(repoPath, ".beads"));
  } catch {
    ok = false;
  }
  availabilityCache.set(repoPath, ok);
  return ok;
}

export function createBdStore(repoPath: string): BeadsStore {
  let cachedStatuses: StatusInfo[] | null = null;
  let statusesCachedAt = 0;
  let inflightStatuses: Promise<StatusInfo[]> | null = null;
  const ro = { repoPath };
  const rw = (actor: string) => ({ repoPath, actor });
  // Collapse concurrent list() callers (the polling views) onto one in-flight export.
  let inflightList: Promise<Bead[]> | null = null;

  async function show(id: string): Promise<Bead> {
    // bd 1.0.5 `show <id> --json` returns its envelope `data` as an ARRAY even
    // for a single id, while beadSchema expects one object. Unwrap before parse.
    const data = await runBdJson(["show", idArg(id)], ro);
    const rec = Array.isArray(data) ? data[0] : data;
    if (!rec) throw new BdError(`bead ${id} not found`, "not_found");
    const parsed = beadSchema.safeParse(rec);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ");
      throw new BdError(`could not parse bead ${id}: ${detail}`, "parse_error");
    }
    return parsed.data;
  }

  return {
    kind: "bd",

    async statuses() {
      const now = Date.now();
      if (cachedStatuses && now - statusesCachedAt < 30_000) return cachedStatuses;
      if (inflightStatuses) return inflightStatuses;
      inflightStatuses = serializeWrite(repoPath, async () => {
        // The next poll can be 30s away. Share one retry and cache only valid
        // responses, including projects with no custom statuses.
        const read = async () => statusesResponseSchema.parse(await runBdJson(["statuses"], ro));
        const parsed = await read().catch(read).catch(() => null);
        if (!parsed) {
          console.warn("Could not read Beads status metadata; falling back to built-in statuses");
          return BUILT_IN_STATUS_INFO.map((status) => ({ ...status, custom: false }));
        }
        const builtIns = parsed.built_in_statuses.map((status) => ({ ...status, custom: false }));
        const custom = parsed.custom_statuses.map((status) => ({ ...status, custom: true }));
        const seen = new Set<string>();
        const merged = [...builtIns, ...custom].filter((status) => {
          if (seen.has(status.name)) return false;
          seen.add(status.name);
          return true;
        });
        cachedStatuses = merged;
        statusesCachedAt = Date.now();
        return merged;
      });
      try {
        return await inflightStatuses;
      } finally {
        inflightStatuses = null;
      }
    },

    async list() {
      // Dedupe concurrent callers onto one in-flight export, and serialize that
      // export with all other bd ops so reads can't collide with writes/compaction.
      if (inflightList) return inflightList;
      inflightList = serializeWrite(repoPath, async () =>
        parseExport(await runBdRaw(["export", "--json"], ro)),
      );
      try {
        return await inflightList;
      } finally {
        inflightList = null;
      }
    },

    async get(id) {
      // Serialized too — `bd show` rewrites the store like any other invocation.
      return serializeWrite(repoPath, async () => {
        try {
          return await show(id);
        } catch (e) {
          if (e instanceof BdError && e.code === "not_found") return null;
          throw e;
        }
      });
    },

    create(input: CreateInput, actor: string) {
      return serializeWrite(repoPath, async () => {
        // The title is the value of --title=, never a positional argument, so
        // a title that starts with "-" stays a title. bd refuses a positional
        // title that starts with "-", also after "--".
        const args = [
          "create",
          `--title=${input.title}`,
          "-t",
          input.issue_type,
          "--priority",
          String(input.priority),
        ];
        if (input.description) args.push("--description", input.description);
        if (input.assignee) args.push("--assignee", input.assignee);
        if (input.labels?.length) args.push("-l", input.labels.join(","));
        if (input.parent) args.push("--parent", input.parent);
        const created = await runBdJson<{ id: string }>(args, rw(actor));
        const id = created.id;
        if (input.backlog) {
          await runBdRaw(["update", idArg(id), "-s", "deferred"], rw(actor));
        }
        return show(id);
      });
    },

    update(id, patch: UpdateInput, actor: string) {
      return serializeWrite(repoPath, async () => {
        const args = ["update", idArg(id)];
        if (patch.title !== undefined) args.push("--title", patch.title);
        if (patch.description !== undefined) args.push("--description", patch.description);
        if (patch.status !== undefined) args.push("-s", patch.status);
        if (patch.priority !== undefined) args.push("--priority", String(patch.priority));
        if (patch.issue_type !== undefined) args.push("-t", patch.issue_type);
        if (patch.assignee !== undefined) args.push("--assignee", patch.assignee);
        // `!== undefined` rather than a truthiness check: `""` is the detach
        // signal, so `if (patch.parent)` would make detaching inexpressible.
        if (patch.parent !== undefined) args.push("--parent", patch.parent);
        // Labels are replace-all. `bd update --set-labels ""` is silently
        // dropped (verified against bd 1.1.0) — an empty value never clears —
        // so the "remove every label" case has to go through --remove-label
        // with the bead's current labels instead.
        if (patch.labels !== undefined) {
          if (patch.labels.length) {
            args.push("--set-labels", patch.labels.join(","));
          } else {
            const current = (await show(id)).labels ?? [];
            if (current.length) args.push("--remove-label", current.join(","));
          }
        }
        // `bd update <id>` with no field flags is a no-op error; skip the call
        // when clearing labels on a bead that had none.
        if (args.length > 2) await runBdRaw(args, rw(actor));
        return show(id);
      });
    },

    setStatus(id, status, actor, reason) {
      return serializeWrite(repoPath, async () => {
        if (status === "closed") {
          const args = ["close", idArg(id)];
          // Only `bd close --reason` persists a close reason, and re-closing an
          // already-closed bead won't overwrite it — so this is the one chance
          // to record why. Args go through execFile, so prose is safe verbatim.
          const trimmed = reason?.trim();
          if (trimmed) args.push("--reason", trimmed);
          await runBdRaw(args, rw(actor));
        } else {
          await runBdRaw(["update", idArg(id), "-s", status], rw(actor));
        }
        return show(id);
      });
    },

    remove(id, actor) {
      return serializeWrite(repoPath, async () => {
        await runBdRaw(["delete", idArg(id), "--force"], rw(actor));
      });
    },

    addComment(id, text, actor) {
      return serializeWrite(repoPath, async () => {
        // "--" ends the flags, so the text after it is the comment whatever it
        // starts with.
        await runBdRaw(["comment", idArg(id), "--", text], rw(actor));
        return show(id);
      });
    },

    addDep(id, dependsOnId, type: DepType, actor) {
      return serializeWrite(repoPath, async () => {
        await runBdRaw(["dep", "add", idArg(id), idArg(dependsOnId), "-t", type], rw(actor));
        return show(id);
      });
    },

    removeDep(id, dependsOnId, actor) {
      return serializeWrite(repoPath, async () => {
        await runBdRaw(["dep", "remove", idArg(id), idArg(dependsOnId)], rw(actor));
        return show(id);
      });
    },

    createGate(blocks, reason, actor) {
      return serializeWrite(repoPath, async () => {
        const args = ["gate", "create", "--type", "human", "--blocks", blocks];
        if (reason) args.push("--reason", reason);
        // `bd gate create --json` returns the created gate object (incl. its id).
        const created = await runBdJson<{ id: string }>(args, rw(actor));
        return show(created.id);
      });
    },

    setMetadata(id, values, actor) {
      return serializeWrite(repoPath, async () => {
        const args = ["update", id];
        for (const [key, value] of Object.entries(values)) {
          if (value === null) args.push("--unset-metadata", key);
          else args.push("--set-metadata", `${key}=${value}`);
        }
        if (args.length > 2) await runBdRaw(args, rw(actor));
        return show(id);
      });
    },

    removeLabel(id, label, actor) {
      return serializeWrite(repoPath, async () => {
        await runBdRaw(["update", idArg(id), "--remove-label", label], rw(actor));
        return show(id);
      });
    },

    // bd's own commands, so the comment, the close reason and the labels
    // match a person who answers in the terminal exactly. The label is read
    // in the same serialized step as the write, so no other write from Scotty
    // comes between them.
    respondHuman(id, text, actor) {
      return serializeWrite(repoPath, async () => {
        const current = await show(id);
        if (!isHumanQuestion(current)) return null;
        if (current.status === "closed") return current;
        await runBdRaw(["human", "respond", idArg(id), "--response", text], rw(actor));
        return show(id);
      });
    },

    dismissHuman(id, actor) {
      return serializeWrite(repoPath, async () => {
        const current = await show(id);
        if (!isHumanQuestion(current)) return null;
        if (current.status === "closed") return current;
        await runBdRaw(["human", "dismiss", idArg(id)], rw(actor));
        return show(id);
      });
    },

    archive(id, actor) {
      return serializeWrite(repoPath, async () => {
        await runBdRaw(["close", idArg(id)], rw(actor));
        await runBdRaw(["label", "add", idArg(id), "archived"], rw(actor));
        return show(id);
      });
    },

    async doctor(): Promise<DoctorInfo> {
      try {
        const { stdout } = await pExecFile(BD_BIN, ["--version"], { cwd: repoPath });
        return {
          kind: "bd",
          ok: true,
          version: stdout.trim(),
          repoPath,
          message: `Connected to bd at ${repoPath}`,
        };
      } catch (e) {
        return {
          kind: "bd",
          ok: false,
          repoPath,
          message: (e as Error).message,
        };
      }
    },
  };
}
