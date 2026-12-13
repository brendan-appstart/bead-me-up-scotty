import type { NextConfig } from "next";
import packageInfo from "./package.json";
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";

// Build metadata baked in at build time (bead wxu). BUILD_NUMBER = git commit
// count; BUILD_SHA = 7-char short hash. CI can override via env vars of the same
// name; falls back to empty (the badge then hides) when git is unavailable.
function git(cmd: string): string {
  try {
    return execSync(cmd, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}
const BUILD_NUMBER = process.env.BUILD_NUMBER || git("git rev-list --count HEAD");
const BUILD_SHA = process.env.BUILD_SHA || git("git rev-parse --short=7 HEAD");
// Written to .next/BUILD_ID and inlined into the server, so the launcher can
// spot a running server left over from an older build. Build workers load
// this file again, so they inherit the ID through the environment.
const BUILD_ID = (process.env.SCOTTY_BUILD_ID ||= randomUUID());

// Serve the whole app under a sub-path (e.g. "/board") behind a reverse proxy.
// Read at build time (Next inlines it into the client bundle) and again by
// `next start`, so it must be set for both. Normalised to a leading slash and
// no trailing slash ("board/" -> "/board", "/" -> ""); empty (the default)
// serves at the root.
const BASE_PATH = (process.env.SCOTTY_BASE_PATH || "").replace(/^\/*/, "/").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  basePath: BASE_PATH || undefined,
  // Standalone output is opt-in (set in the Dockerfile builder stage): the
  // local launchers (npm start, scripts/serve.mjs, bin/bead-me-up-scotty.mjs)
  // all run `next start`, which does not support standalone output, and
  // package.json `files` ships `.next` — an unconditional standalone build
  // would pack .next/standalone/node_modules into every global install.
  ...(process.env.NEXT_STANDALONE ? { output: "standalone" as const } : {}),
  generateBuildId: () => BUILD_ID,
  // Inlined into the bundle (client + server) so the build badge can read them.
  env: {
    SCOTTY_BUILD_ID: BUILD_ID,
    NEXT_PUBLIC_APP_VERSION: packageInfo.version,
    NEXT_PUBLIC_BUILD_NUMBER: BUILD_NUMBER,
    NEXT_PUBLIC_BUILD_SHA: BUILD_SHA,
    NEXT_PUBLIC_SCOTTY_BASE_PATH: BASE_PATH,
  },
  // Eleventy is a CLI/Node tool we shell out to at runtime — never bundle it.
  serverExternalPackages: ["@11ty/eleventy"],
  logging: {
    // The board refetches /beads every few seconds (poll + SSE), which floods the
    // dev console. Suppress those high-frequency poll/stream request logs only —
    // every other request and all errors are still reported.
    incomingRequests: {
      ignore: [/\/api\/p\/[^/]+\/beads(\/stream)?(\?|$)/],
    },
  },
};

export default nextConfig;
