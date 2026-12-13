<div align="center">

<h1>🛸 Bead Me Up, Scotty</h1>

<p>
  <b>The free, open-source visual UI for <a href="https://github.com/gastownhall/beads">Beads</a></b> — Steve Yegge's
  graph-based issue tracker for AI coding agents.<br/>
  <i>Brainstorm, create, and organize work in the same place your AI agent does.</i>
</p>

<table>
  <tr>
    <td>
      <p><strong>✨ A rich, interactive workspace for Beads</strong></p>
      <p><strong>Create beads, edit their details, drag them between columns, and change their status directly in the UI.</strong> Organize subtasks, connect dependencies, and steer the work alongside your AI agents — with changes written back to Beads.</p>
      <p>This is why Scotty was built: to give humans a visual way to <strong>work with beads</strong>, beyond simply viewing them.</p>
    </td>
  </tr>
</table>

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-6d5ef0?style=flat-square" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js&logoColor=white" alt="Next.js 16">
  <img src="https://img.shields.io/badge/Run_anywhere-scotty-22c55e?style=flat-square" alt="Global CLI: scotty">
  <a href="https://github.com/brendan-appstart/bead-me-up-scotty/stargazers"><img src="https://img.shields.io/github/stars/brendan-appstart/bead-me-up-scotty?style=flat-square&color=eab308" alt="GitHub stars"></a>
</p>

<a href="https://youtu.be/0zpg_FRX-wE" title="Watch the 2-minute demo">
  <img src=".github/screens/board.png" alt="Bead Me Up, Scotty — click to watch the demo" width="860">
</a>

<p><b>▶️ <a href="https://youtu.be/0zpg_FRX-wE">Watch the 2-minute demo</a></b></p>

<p>
  <a href="https://beadmeupscotty.com"><b>🌐 Website</b></a> ·
  <a href="https://youtu.be/0zpg_FRX-wE"><b>▶️ Demo video</b></a> ·
  <a href="https://github.com/brendan-appstart/bead-me-up-scotty"><b>⭐ Star the repo</b></a> ·
  <a href="https://github.com/gastownhall/beads"><b>🧵 Beads</b></a>
</p>

<table>
  <tr>
    <td width="50%" align="center"><img src=".github/screens/detail.png" alt="Detail drawer with inline editing"><br/><sub><b>Detail drawer — inline edit, deps & comments</b></sub></td>
    <td width="50%" align="center"><img src=".github/screens/graph.png" alt="Interactive dependency graph"><br/><sub><b>Live dependency graph</b></sub></td>
  </tr>
</table>

</div>

---

A local, single-user web UI for **[beads](https://github.com/gastownhall/beads)**
(`bd`) — Steve Yegge's distributed graph issue tracker. beads ships a powerful CLI
but no interactive visualizer that also lets you *create* work. This app is that
visualizer: a fast, graph-aware task board for humans, on top of a tracker built
for AI agents.

## Quick install

With [Homebrew](https://brew.sh) (macOS or Linux):

```bash
brew install brendan-appstart/tap/bead-me-up-scotty
scotty
```

Update with `brew upgrade bead-me-up-scotty`. Other options (from source, global
npm, Docker) are below.

## Features

- **Board** — a status-driven view that includes Backlog, Ready, In Progress,
  Blocked, Done, and any custom statuses configured in the active Beads project,
  with dense cards showing id, type, priority, assignee, dep/comment counts, and an
  origin badge. Custom statuses retain their Beads category and appear in the
  Status filter, detail editor, command palette, Board, List, and Insights views.
  Insights counts cards in custom columns, but throughput, cycle time, and aging
  use only built-in statuses.
  Filter by status / type / priority / origin, full-text search, and a
  show/hide-archived toggle. Keyboard: `n` new, `/` search, `Esc` close. An
  opt-in [Waiting column](#waiting-column-opt-in) puts work that has not
  started on the left.
- **Backlog ↔ Ready drag-and-drop** — drag cards between columns to change status
  (Backlog = `deferred`, Done = `bd close`); updates are optimistic.
- **Create / edit** — add tasks and epics (type, priority, description, assignee,
  labels, parent epic, start-in-backlog) and edit status/priority inline.
- **Epics & progress** — epics with live `closed ÷ children` progress bars and
  expandable child lists; add a child straight into an epic.
- **Dependencies & graph** — view/add/remove typed dependencies in the detail
  drawer, plus an interactive React Flow dependency graph (drag node→node to link).
- **Comments** — author-stamped comment threads with a composer on every bead.
- **Needs You** — answer or dismiss the beads that agents flag with `bd human`.
  By default the bead stays open, so an agent can keep working on it. A bead that
  also carries the `human-question` label exists only for the answer: **Respond &
  close** and **Dismiss & close** close it as `bd human respond` and `bd human
  dismiss` do, so it no longer blocks the beads that wait on it (each one becomes
  ready once nothing else blocks it). A second click on an answered bead changes
  nothing. Each card says how many active beads wait on its answer.
- **Bead links** — open a bead directly with `/p/<project>?bead=<id>`. The address
  bar follows the open drawer; its **Copy link** button copies a shareable link,
  including in read-only mode. Drawer navigation keeps its own Back trail.
- **Archive & delete** — archive (reversible `bd close` + `archived` label) or
  delete (`bd delete`, behind a confirm).
- **Human-vs-agent attribution** — every bead and comment shows 👤 (human) or 🤖
  (agent), derived from a configurable human allowlist.
- **Settings** — repo path, human actor + allowlist, poll interval, and light/dark
  theme. Live polling keeps the board fresh when agents change data underneath you.

### Waiting column (opt-in)

On a board that agents fill, most open beads with an open blocker are the later
steps of a plan: nobody needs to act on them, and they move on by themselves.
The standard layout puts them in **Blocked**, next to the beads that wait on a
person. Turn on **Waiting column** in Settings → Board to split the two:

| Column | Holds |
| --- | --- |
| **Waiting** (Backlog's place) | `deferred` beads, and open beads that wait only on other open work |
| **Ready** | unchanged |
| **Blocked** | status `blocked`, and open beads that wait on something a person can act on now |
| **In Progress** | unchanged: started work stays here, even when it gains a blocker |
| **Done** | unchanged |

A project's custom statuses keep their own columns, right after **In Progress**,
in both layouts, and **Custom statuses only** shows only those columns in both.

"Waits on a person" uses the rules of **Needs You**: a blocking dependency with
the `human` label (`bd human` sets it) that is not itself blocked, or a human
gate that is ready to approve and not deferred. The `human` label decides; labels
such as `question`, `assumption` or `blocker` only describe the item. A person
item that is deferred, closed or still blocked counts as other work, so its
dependents sit in Waiting until the person can act.

A drop still sets the column's status (Waiting = `deferred`). When the card then
sits in another column than the one it was dropped on, a toast says where it went
and why. For example, a deferred card that waits on other work, dropped on Ready,
becomes `open` and stays in Waiting.
List, Insights and Activity use the same layout. Waiting keeps Backlog's id, so
saved orders carry over when you switch.

The choice applies to the current browser. Set `SCOTTY_WAITING_COLUMN=1` (or
`true`) when launching Scotty to make the Waiting layout the default for browsers
that have not chosen, for example when one server shows a team's board in several
browsers.

### Focus: compare assignees and recent completions

Open **Focus** in the project sidebar. It starts with the existing ungrouped
**In flight**, **Blocked**, and **Next up** columns. In flight includes work
marked `in_progress` or `hooked`; Next up remains ready P0/P1 work.

Choose **Group by → Assignee** in the Focus header to compare each assignee's
work across those columns. Work without an assignee has its own **No assignee**
row. Choose **None** to return to the original layout.

Turn on **Recently finished** to add the latest seven matching completions,
ordered by completion time. The count shows how many are displayed out of the
full matching set; **Show all … completed** expands it, and **Show latest 7**
restores the summary. Existing label-lane filters apply before this limit.
Active and blocked work is never capped, and archived beads stay excluded.

These are temporary display controls for the current Focus visit. They don't
change bead data or the project landing-view preference. Keyboard navigation,
detail links, and read-only protections also work in the grouped layout.

## How it works

- **beads has no HTTP API**, so the app shells out to the `bd` CLI
  (`bd … --json`, `BD_JSON_ENVELOPE=1`). `bd` stays the single source of truth —
  the app adds **zero** new persisted schema. The only adapter is
  [`lib/bd.ts`](lib/bd.ts); see the spec in [`design/design.md`](design/design.md).
- The UI was designed in **Claude Design** and rebuilt faithfully here with
  Next.js + shadcn/Tailwind. The original export and a screen/token map live in
  [`design/ui-export/`](design/ui-export/).

### Backlog, statuses & attribution
- **Backlog** maps to beads' built-in `deferred` status; **Ready** = open &
  unblocked. The built-in Board columns remain stable, while custom Beads statuses
  are loaded from `bd statuses --json` and rendered as additional status columns.
  Dragging between columns runs `bd update --status` / `bd close`.
- beads has no human-vs-agent flag, so the UI stamps its own writes with a
  configured **human actor** (`BEADS_ACTOR`); anyone in the human allowlist renders
  as 👤, everyone else as 🤖. **Archive** = `bd close` + an `archived` label
  (reversible); **Delete** = `bd delete`.

## Releases and updates

[Latest stable release](https://github.com/brendan-appstart/bead-me-up-scotty/releases/latest)
contains version-specific installation instructions, changes, and screenshots.
The sidebar displays the running app version.

In **Settings → Software updates**, choose **Stable releases** (the default) or
**Development (main)**. Stable checks published GitHub releases for all installation
types. Development checks the latest main commit and requires a Git checkout.
Checks run on load and every five minutes; disabling them takes effect immediately.
These GitHub requests are independent of the optional usage-statistics setting.

When a new version is available, click the sidebar notice to read its release notes.
A clean main/detached Git checkout can install the exact advertised target with
**Update now**. Dependencies are restored with `npm ci` and the app is rebuilt.
The supervised `npm run serve` launcher restarts automatically; other launchers
need a manual restart. Local changes or diverged history must be resolved first.
Global copies, source downloads, and Docker installations receive the notice with
manual update instructions. No update is installed automatically.

See [v0.2.0 release notes](docs/releases/v0.2.0.md) for the first versioned release.

## Run it

**Prerequisites:** Node 20+ and npm. For live mode you also need the
[`bd`](https://github.com/gastownhall/beads) binary on your `PATH` and a `.beads`
repo (`bd init`). No `bd`? The app falls back to demo mode automatically.

```bash
npm install
npm run dev            # http://localhost:3000
```

- **With real data:** run from (or point Settings at) a directory containing a
  `.beads` repo, with `bd` on your `PATH`. Override the repo with
  `BEADS_REPO=/path/to/project` and the binary with `BD_BIN=/path/to/bd`.
- **Demo mode:** if `bd` isn't installed (or you set `BEADS_DEMO=1`), the app runs
  against an in-memory dataset seeded from the design export — so you can explore
  every feature without beads. The sidebar shows which mode is active.

Set the human actor / allowlist, repo path, and theme in **Settings** (stored
under your OS config dir, not in beads).

### Focus view

**Focus** is an optional view for current work: In flight, Blocked, and Next up
(open, unblocked P0/P1 work). Board is the default whenever you open or reload a
project. Enable **Use Focus as the default view** in Settings to start in Focus instead. This toggle is off
by default and saves automatically for all projects in the current browser.
Lower-priority backlog and completed work remain
available in Board and List.

Set `SCOTTY_LANE_PREFIX=ctx:` to enable lane filters from labels such as
`ctx:frontend`. Without a prefix, lane filters are hidden. If a selected lane
vanishes during a live refresh, Focus shows all lanes again.

### Read-only viewing

Enable **Read-only mode** in Settings to monitor progress without editing beads.
The slim **Read Only Mode** banner stays above the project workspace. Click it
to keep or disable the mode, choose a small or large banner, or pick its background
and text colors. Appearance changes are saved automatically in this browser.

The mode applies to the current browser session, including its other tabs. A
session cookie preserves it through reloads; browser session restoration may
also restore that cookie. Other browser sessions are unaffected. Settings lets
you enable it again after dismissing the banner.

Set `SCOTTY_READ_ONLY=1` (or `true`) when launching Scotty to make read-only the
default for new browser sessions. A browser can explicitly override that default
from the banner. This is a local viewing preference, not a permissions system.
Project write requests are rejected by the server while the requesting browser
is read-only; application settings remain available.

### Opening Scotty by a hostname

Scotty only answers browsers that address it as `localhost` (or `*.localhost`)
or by an IP address such as `127.0.0.1` or `192.168.1.20`. Requests that arrive
under any other hostname, and writes sent from another website, are refused.
This stops web pages you visit from changing your beads or reading them through
DNS rebinding. If you reach Scotty through a LAN name (`mybox.local`) or a
reverse proxy domain, allow it explicitly:

```bash
SCOTTY_ALLOWED_HOSTS=mybox.local,tracker.example.com scotty
```

`SCOTTY_ALLOWED_HOSTS=*` accepts any hostname. That turns off the DNS-rebinding
protection, so only use it when something else (a reverse proxy, a private
network) decides who can reach Scotty. Writes sent from other websites are
still refused even with `*`; to accept writes from a proxy's address, list
that name explicitly. Each refusal explains which setting would allow it, both
in the browser and once in the terminal running Scotty.

Scripts and tools that call the API at `localhost` or an IP address are
unaffected; only browser requests carry the `Origin` header that the
cross-site check looks at.

### Serving Scotty under a sub-path

To put Scotty at `https://example.com/board` instead of the root of a host, set
`SCOTTY_BASE_PATH` to the sub-path. It becomes Next's `basePath`, and the pages,
assets, API, live-update stream, notification links and copied permalinks all
move under it. Unset (the default) changes nothing.

Next reads the setting when it builds and again when it starts, and the client
bundle has it inlined, so set it for both. The `scotty` command reads it too: it
waits for the server, adds the current folder's project and opens the browser
under the sub-path, and it refuses to start when the setting differs from the
one the build was made with. A Homebrew install is built without the setting, so
it serves at the root; for a sub-path, build Scotty yourself as below. For the
Docker image, pass it when you build:
`docker build --build-arg SCOTTY_BASE_PATH=/board -t bead-me-up-scotty .`.
The image's server keeps the build's base path, so `docker run -e` cannot change it.

```bash
SCOTTY_BASE_PATH=/board npm run build
SCOTTY_BASE_PATH=/board npm run start   # or, after `npm link`: SCOTTY_BASE_PATH=/board scotty
# Scotty is now at http://localhost:3000/board (port 19847 when started with `scotty`);
# /api/... is no longer served at the root
```

Your proxy must pass the prefix through unchanged (do not strip it) and must
also forward the bare `/board`, because Next redirects `/board/` to `/board`. It
should not buffer the server-sent-events stream. Remember `SCOTTY_ALLOWED_HOSTS`
for the public hostname (see above).

```caddy
example.com {
  reverse_proxy /board* 127.0.0.1:3000
}
```

```nginx
location /board {
  proxy_pass http://127.0.0.1:3000;      # no URI part: /board stays in the path
  proxy_set_header Host $host;
  proxy_http_version 1.1;
  proxy_buffering off;                   # /api/p/<id>/beads/stream is SSE
}
```

Code that reuses `lib/api-client.ts` outside Scotty's own UI, such as a second
front end that reaches Scotty's API through its own server, can point every call
at another prefix without editing the file. Call `setApiRoot("/api/tracker")`
once at startup, and requests go to `/api/tracker/api/...`; `apiUrl()` builds
any other API URL, such as the live-update stream, under the same root. The file
has only type imports and reads no environment variables, so it works outside
Next as it ships.

`scripts/test-base-path.mjs` checks a build under `/sub`; its header shows how
to run it.

### Docker

```bash
docker build -t bead-me-up-scotty .
docker run -p 3000:3000 bead-me-up-scotty      # → http://localhost:3000
```

> The build runs `npm ci`, which needs the committed `package-lock.json` for
> reproducible installs. The lockfile is tracked in the repo (a `.gitignore`
> negation keeps it that way even if your global gitignore excludes lockfiles),
> so a clean clone builds without a prior `npm install`.

The image includes the `bd` CLI, so real data works out of the box — just
mount your project directory and point `BEADS_REPO` at it:

```bash
BEADS_REPO=/path/to/project
docker run -d -p 3000:3000 \
  --name beads_ui \
  -v $BEADS_REPO:/data \
  -e BEADS_REPO=/data \
  bead-me-up-scotty
```

The container runs as a non-root `nextjs` user with `HOME=/home/nextjs` and
`XDG_CONFIG_HOME=/home/nextjs/.config`, so `bd` and app settings have a valid
runtime config directory. On Linux, if `bd` fails with permission errors writing
to the mounted `.beads` directory, run as your host user: `--user $(id -u):$(id -g)`
(the config dirs are world-writable, so settings keep working). Settings live
inside the container, so they are lost when it is recreated — bind-mount the
config dir to keep them:

```bash
-v "$HOME/.config/bead-me-up-scotty:/home/nextjs/.config/bead-me-up-scotty"
```

Container limitations:

- The image has no `git`, so Dolt remote sync (`refs/dolt/data`) and `bd init`
  don't work inside it — run those on the host. UI edits (create/update/close)
  work fine; they just won't auto-push until you sync from the host.
- **Refine with AI** shells out to the Claude Code CLI, which isn't bundled;
  the button shows an error in the container.
- The bundled `bd` version is pinned in the Dockerfile (`ARG BD_VERSION`);
  override with `--build-arg BD_VERSION=<version>` to match your host.
- To serve under a sub-path, build with `--build-arg SCOTTY_BASE_PATH=/board`
  (see [Serving Scotty under a sub-path](#serving-scotty-under-a-sub-path)).
- Opening the container as `http://localhost:3000` or by IP works as-is; to use
  a hostname, pass `-e SCOTTY_ALLOWED_HOSTS=<name>` (see
  [Opening Scotty by a hostname](#opening-scotty-by-a-hostname)).

## Install globally

Install once from a clone, then run `scotty` (or `bead-me-up-scotty`) from **any**
directory. It starts the production server on port 19847 and opens your browser.
Run it from a folder that has a `.beads` repo to jump straight to that project;
otherwise you get the project picker. Requires Node 20+.

If Scotty is already running on port 19847, `scotty` opens that instance instead
of starting a second one. If another program holds port 19847, it moves to the
next port that is free or already running Scotty, and prints a warning, because
an installed app (below) only looks on port 19847. An explicit `--port` also
opens a Scotty already running there, but otherwise fails instead of moving.

A running Scotty keeps the settings it started with, so if you launch with
different environment settings, such as `SCOTTY_READ_ONLY` or `BEADS_ACTOR`,
`scotty` exits instead of reusing it and asks you to stop it first. If the
running Scotty is an older build than the one installed, for example after an
upgrade, `scotty` still opens it but tells you to restart it.

**Upgrading from a version that used port 3000:** `scotty` and `npm run serve`
now default to port 19847. Your browser keeps bookmarks, settings saved in
`localStorage` (theme, board preferences, WIP limits, notification preferences
and command palette recents) and notification permission separately for each
origin, so they stay behind on `http://localhost:3000`. Run
`scotty --port 3000` or `PORT=3000 npm run serve` to keep using them. Both
launchers print this reminder once.

Flags: `-p, --port <n>` · `--no-open` · `--help`.

**Recommended — `npm link` (keep the clone):**

```bash
git clone <repo-url> bead-me-up-scotty
cd bead-me-up-scotty
npm install
npm run build
npm link
scotty                 # from anywhere
```

The global command is a symlink to the clone, so keep it on disk and re-run
`npm run build` after pulling changes. Uninstall: `npm rm -g bead-me-up-scotty`.

**Alternative — global copy (clone is deletable):**

```bash
git clone <repo-url> bead-me-up-scotty
cd bead-me-up-scotty
npm install
rm -rf .next           # ensure a clean build (only the prod build is shipped)
npm run build
npm install -g .
scotty                 # from anywhere; the clone can now be deleted
```

To update, rebuild and re-run `npm install -g .`. If `npm install -g .` hits a
permissions error, use a user-owned npm prefix:
`npm config set prefix ~/.npm-global` and add `~/.npm-global/bin` to your `PATH`.

### Install as an app

Scotty can run in its own window with a dock or taskbar icon, outside your
normal browser tabs. Start `scotty`, then:

- **Chrome or Edge:** open the browser menu and choose *Cast, save and share →
  Install page as app* (Chrome) or *Apps → Install this site as an app* (Edge),
  or click the install icon in the address bar.
- **Safari on macOS 14+:** choose *File → Add to Dock*.
- **Firefox:** desktop Firefox can't install web apps.

The app window is a view onto the local server, so `scotty` must be running for
it to load. Install it from the default port 19847, since the installed app is
tied to that port.

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind v4 · shadcn/ui ·
TanStack Query (polling + optimistic DnD) · dnd-kit (board) · @xyflow/react
(dependency graph) · Zod (validates `bd` output *and* forms).

## Project layout

```
app/                  # pages + API route handlers (the only server entry points)
  api/beads/**        # GET list, POST create, [id] PATCH/DELETE, status, comments, deps, archive
  api/doctor, config  # bd preflight + local config
lib/
  bd.ts               # the ONLY bd CLI bridge (execFile, JSON envelope, write mutex)
  demo-store.ts       # in-memory fallback seeded from the export
  store.ts            # picks bd vs demo
  schema.ts           # Zod schemas + types (bd data model)
  beads-view.ts       # pure view-model helpers (status/priority colors, blocked, epic progress)
  attribution.ts      # human-vs-agent origin
components/           # sidebar, board (dnd), detail drawer, create modal, epics, graph, settings
```

## Verify

```bash
npm run build         # typecheck + production build
npm run lint          # eslint
```

## Security

Please report vulnerabilities privately, not in a public issue. See
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © Brendan

### Basic usage statistics

Scotty ships with a public, ingestion-only PostHog project token and reports one
`app_active` event per UTC day while the UI is used. **Fresh installations are
enabled and configured by default; no `.env` setup is needed.** Cloning or
installing alone does not send an event; opening the app does.

Operators can set `POSTHOG_KEY` to their own PostHog **project token**, never a
personal API key, and `POSTHOG_HOST` to their ingestion endpoint (default:
`https://us.i.posthog.com`). An explicitly empty `POSTHOG_KEY=` disables reporting
even when the preference is on. These are runtime environment settings; Next.js
also loads them from a local `.env`. Do not commit `.env` or private API keys.

**Settings → Usage statistics → Share basic usage statistics** is enabled by
default. Switching it off stops future events across all projects and browsers
connected to that local server. It does not delete previously received events.
The preference lives in
`$XDG_CONFIG_HOME/bead-me-up-scotty/telemetry.json` (default:
`~/.config/bead-me-up-scotty/telemetry.json`), outside the Beads database.
The random installation ID is stored alongside it in `telemetry.json.id`;
daily event records, attempt reservations, and acknowledgements live in
`telemetry.json.days/`. They coordinate server processes without a lock that
could remain stuck after a crash. Existing opt-outs and daily reservations
remain honored after an update.

Scotty sends only the random installation/event IDs, app version, timestamp,
and PostHog flags that disable person profiles and GeoIP enrichment. No browser analytics SDK is
loaded; no automatic page/click capture or session recording is enabled. Bead
content, project names/paths, user names, emails, URLs, and browser headers are
never included. PostHog receives the network connection and records the app
server's IP address, even though GeoIP enrichment is disabled.
An idle server/background tab sends nothing. Failures time out after three
seconds and never affect app operations. Failed deliveries can retry during
later UI use, at least ten minutes apart and at most three attempts per UTC day.
Retries retain the same event ID and timestamp for PostHog's eventual
deduplication; no past days are backfilled. Opting out stops pending retries.
If the preference cannot be read or the daily reservation cannot be saved,
reporting stops.

In PostHog, create a Product Analytics trend for `app_active`, choose **Unique
users**, and use daily, weekly, or monthly intervals. This measures approximate
active **installations**, not people: multiple machines count separately, shared
servers count once, and offline or opted-out installations are absent. Deleting the preference file restores the default setting; deleting the ID file
resets the installation identity.

Verify the capture and privacy rules with `node scripts/test-telemetry.mjs`
(Node 22.18+ for native TypeScript support). The tests use temporary local storage
and a fake network transport; they do not send production events.

For the Settings browser checks, start an isolated server with
`XDG_CONFIG_HOME=/tmp/scotty-usage-test POSTHOG_KEY='' BEADS_DEMO=1 SCOTTY_READ_ONLY=1 npm run start -- --port 3197`,
then run `SCOTTY_TEST_URL=http://localhost:3197 node scripts/test-telemetry-ui.mjs`.
The test refuses to run against an installation configured to send events.

## A small usage signal, and a thank you

When PostHog reporting is configured, Scotty sends a small signal that the app
was used, at most once a day. It helps us get a rough sense of how many
installations are active and whether people keep coming back.

The event includes a randomly generated installation ID, the app version, and
a timestamp. The ID lets us recognize the same installation on another day;
it isn't your name, email, or account. We don't send your beads, project names,
file paths, or anything you type, and we don't record your sessions or clicks.
Person profiles and location enrichment are disabled. PostHog still receives
the network connection, so we don't promise “100% anonymity.”

**You can turn it off at any time in Settings → Usage statistics → Share basic
usage statistics.** That stops future events, and your choice stays saved across
restarts. The app works just as well with reporting disabled.

Feel free to disable it. But knowing that people are using the app helps my
team and me decide where to focus our time, and encourages us to keep adding
updates and making it better. I truly appreciate everyone who shares feedback,
including through this small usage signal. Seeing that something we've built
is useful to you is inspiring. Thank you for being part of it.


### Custom-only Board layout

If a project defines custom statuses in Beads, turn on **Custom statuses only** in the Board toolbar. A direct link can include `?view=board&columns=custom`. This hides the built-in columns on the Board only and never changes status data. Cards with built-in statuses remain accessible in the List. Projects without custom statuses still show the usual Board. Custom-status cards with unresolved dependencies still appear in their own columns in this layout.
