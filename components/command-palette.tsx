"use client";
import { BUILT_IN_STATUS_INFO } from "@/lib/schema";
import * as React from "react";
import { Command } from "cmdk";
import { useRouter } from "next/navigation";
import { useTheme } from "@/components/theme-provider";
import { THEMES } from "@/lib/themes";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Icon } from "@/components/icons";
import { useApp, type View } from "@/components/app-context";
import { useProjects } from "@/hooks/use-projects";
import { useSetStatus, useUpdateBead } from "@/hooks/use-beads";
import { type Bead } from "@/lib/schema";
import { statusLabel, catColor, typeLabel } from "@/lib/beads-view";
import { findShortcut, type KeyboardShortcut } from "@/lib/keyboard-shortcuts";
import { ShortcutKeys } from "@/components/keyboard-help-dialog";
import { copyBeadId } from "@/components/copyable-id";
import { navViews } from "@/lib/views";

// Issue shortcuts act on the board selection; the ones listed here do the same
// thing as the matching bead-page entry. "Close" is left without one because C
// opens the close-with-reason dialog instead.
const SHORTCUTS = {
  create: findShortcut("Global", "Create an issue"),
  toggleTheme: findShortcut("Global", "Toggle light / dark theme"),
  switchProject: findShortcut("Repositories", "Choose a repository"),
  openDetails: findShortcut("Issues", "Open selected issue", "O"),
  setStatus: findShortcut("Issues", "Set selected issue status"),
  setPriority: findShortcut("Issues", "Set selected issue priority"),
  copyId: findShortcut("Issues", "Copy selected issue ID"),
};

const PRIORITIES = ["Critical", "High", "Medium", "Low", "Backlog"];
const RECENTS_KEY = "bmus.palette.recentBeads";

// Recents are ephemeral UI state, so they live in localStorage (client-side)
// rather than the server-side app config.
function loadRecents(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const v = JSON.parse(localStorage.getItem(RECENTS_KEY) || "[]");
    return Array.isArray(v) ? v.slice(0, 6) : [];
  } catch {
    return [];
  }
}
function pushRecent(id: string) {
  if (typeof window === "undefined") return;
  const next = [id, ...loadRecents().filter((x) => x !== id)].slice(0, 6);
  localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
}

export type PalettePage = "root" | "bead" | "status" | "priority" | "projects" | "theme";

export function CommandPalette({
  open,
  onOpenChangeAction,
  onViewAction,
  initialPage = "root",
  initialBeadId = null,
}: {
  open: boolean;
  onOpenChangeAction: (o: boolean) => void;
  onViewAction: (v: View) => void;
  initialPage?: PalettePage;
  initialBeadId?: string | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChangeAction}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-(--palette-max-height) flex-col gap-0 overflow-hidden rounded-2xl border border-border bg-[var(--surface)] p-0 shadow-[var(--shadow-lg)] sm:max-w-[640px]"
        style={{ width: 640, maxWidth: "94vw" }}
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <PaletteBody
          onView={onViewAction}
          close={() => onOpenChangeAction(false)}
          initialPage={initialPage}
          initialBeadId={initialBeadId}
        />
      </DialogContent>
    </Dialog>
  );
}

function PaletteBody({
  onView,
  close,
  initialPage,
  initialBeadId,
}: {
  onView: (v: View) => void;
  close: () => void;
  initialPage: PalettePage;
  initialBeadId: string | null;
}) {
  const { beads, index, meta, openDetail, openCreate, projectId, readOnly } = useApp();
  const router = useRouter();
  const { mode, setTheme, toggle } = useTheme();
  const setStatus = useSetStatus();
  const update = useUpdateBead();
  const { data: projectsData } = useProjects();
  const projects = projectsData?.projects ?? [];

  const safeInitialPage =
    readOnly && (initialPage === "status" || initialPage === "priority")
      ? initialBeadId ? "bead" : "root"
      : initialPage;
  const [page, setPage] = React.useState<PalettePage>(safeInitialPage);
  const [search, setSearch] = React.useState("");
  const [activeId, setActiveId] = React.useState<string | null>(initialBeadId);
  const activeBead = activeId ? index.get(activeId) : undefined;

  const run = (fn: () => void) => {
    fn();
    close();
  };
  const runMutation = (fn: () => void) => {
    if (readOnly) return;
    run(fn);
  };
  const toBead = (id: string) => {
    setActiveId(id);
    setSearch("");
    setPage("bead");
  };
  const goBack = () => {
    setSearch("");
    setPage(page === "status" || page === "priority" ? "bead" : "root");
  };

  const recents = React.useMemo(
    () => loadRecents().map((id) => index.get(id)).filter(Boolean) as Bead[],
    [index],
  );

  return (
    <Command
      label="Command palette"
      className="flex min-h-0 w-full max-h-[min(680px,var(--palette-max-height))] flex-col"
      onKeyDown={(e) => {
        // Backspace on an empty query steps back out of a sub-page.
        if (e.key === "Backspace" && search === "" && page !== "root") {
          e.preventDefault();
          goBack();
        }
      }}
    >
      <div className="flex items-center gap-2 border-b border-border px-3">
        {page !== "root" ? (
          <button
            onClick={goBack}
            title="Back"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-3)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <Icon name="chevron" size={16} className="rotate-90" />
          </button>
        ) : (
          <Icon name="search" size={16} className="ml-1 text-[var(--text-3)]" />
        )}
        <Command.Input
          autoFocus
          value={search}
          onValueChange={setSearch}
          placeholder={
            page === "bead"
              ? `Action for ${activeBead?.id ?? ""}…`
              : page === "status"
                ? "Set status…"
                : page === "priority"
                  ? "Set priority…"
                  : page === "projects"
                    ? "Switch project…"
                    : page === "theme"
                      ? "Pick a theme…"
                      : "Search beads or run a command…"
          }
          className="h-12 flex-1 bg-transparent text-[14px] text-[var(--text)] outline-none placeholder:text-[var(--text-3)]"
        />
      </div>

      <Command.List className="min-h-0 flex-1 overflow-y-auto p-2 pb-4">
        <Command.Empty className="px-3 py-6 text-center text-[13px] text-[var(--text-3)]">
          No results.
        </Command.Empty>

        {page === "root" && (
          <>
            <Command.Group heading="Actions">
              {!readOnly && <Item icon="plus" value="create bead new" shortcut={SHORTCUTS.create} onSelect={() => run(() => openCreate())}>
                Create bead…
              </Item>}
              <Item
                icon={mode === "dark" ? "sun" : "moon"}
                value="toggle theme dark light"
                shortcut={SHORTCUTS.toggleTheme}
                onSelect={() => run(() => toggle())}
              >
                Toggle theme · {mode === "dark" ? "light" : "dark"}
              </Item>
              <Item
                icon="settings"
                value="change theme palette dracula nord"
                onSelect={() => { setSearch(""); setPage("theme"); }}
              >
                Change theme…
              </Item>
              <Item icon="logo" value="switch project" shortcut={SHORTCUTS.switchProject} onSelect={() => { setSearch(""); setPage("projects"); }}>
                Switch project…
              </Item>
            </Command.Group>

            <Command.Group heading="Go to">
              {navViews(!!meta?.gamification).map((v) => (
                <Item
                  key={v.key}
                  icon={v.icon}
                  value={`go ${v.label}`}
                  shortcut={findShortcut("Views", v.label)}
                  onSelect={() => run(() => onView(v.key))}>
                  {v.label}
                </Item>
              ))}
            </Command.Group>

            {recents.length > 0 && search === "" && (
              <Command.Group heading="Recent beads">
                {recents.map((b) => (
                  <BeadItem key={`r-${b.id}`} bead={b} valuePrefix="recent " onSelect={() => toBead(b.id)} />
                ))}
              </Command.Group>
            )}

            <Command.Group heading="Beads">
              {beads.slice(0, 300).map((b) => (
                <BeadItem key={b.id} bead={b} onSelect={() => toBead(b.id)} />
              ))}
            </Command.Group>
          </>
        )}

        {page === "bead" && activeBead && (
          <Command.Group heading={`${activeBead.id} · ${activeBead.title.slice(0, 52)}`}>
            <Item
              icon="search"
              value="open details view"
              shortcut={SHORTCUTS.openDetails}
              onSelect={() => { pushRecent(activeBead.id); run(() => openDetail(activeBead.id)); }}
            >
              Open details
            </Item>
            <Item icon="link" value="copy id" shortcut={SHORTCUTS.copyId} onSelect={() => run(() => copyBeadId(activeBead.id))}>
              Copy ID
            </Item>
            {!readOnly && <>
            <Item
              icon="user"
              value="claim in progress"
              onSelect={() => runMutation(() => setStatus.mutate({ id: activeBead.id, status: "in_progress" }))}
            >
              Claim · set In Progress
            </Item>
            <Item
              icon="check"
              value="close done"
              onSelect={() => runMutation(() => setStatus.mutate({ id: activeBead.id, status: "closed" }))}
            >
              Close
            </Item>
            <Item icon="chevron" value="set status" shortcut={SHORTCUTS.setStatus} onSelect={() => { setSearch(""); setPage("status"); }}>
              Set status…
            </Item>
            <Item icon="chevron" value="set priority" shortcut={SHORTCUTS.setPriority} onSelect={() => { setSearch(""); setPage("priority"); }}>
              Set priority…
            </Item>
            </>}
          </Command.Group>
        )}

        {!readOnly && page === "status" && activeBead && (
          <Command.Group heading="Set status">
            {(meta?.statuses ?? BUILT_IN_STATUS_INFO).map((s) => (
              <Item
                key={s.name}
                dotColor={catColor(s.name, meta?.statuses)}
                value={`status ${statusLabel(s.name)}`}
                onSelect={() => runMutation(() => setStatus.mutate({ id: activeBead.id, status: s.name }))}
              >
                {statusLabel(s.name)}
              </Item>
            ))}
          </Command.Group>
        )}

        {!readOnly && page === "priority" && activeBead && (
          <Command.Group heading="Set priority">
            {[0, 1, 2, 3, 4].map((p) => (
              <Item
                key={p}
                value={`priority ${p} ${PRIORITIES[p]}`}
                onSelect={() => runMutation(() => update.mutate({ id: activeBead.id, patch: { priority: p } }))}
              >
                P{p} · {PRIORITIES[p]}
              </Item>
            ))}
          </Command.Group>
        )}

        {page === "projects" && (
          <Command.Group heading="Switch project">
            <Item icon="logo" value="project demo" onSelect={() => run(() => router.push("/p/demo"))}>
              Demo{projectId === "demo" ? " · current" : ""}
            </Item>
            {projects
              .filter((p) => p.id !== "demo")
              .map((p) => (
                <Item
                  key={p.id}
                  icon="logo"
                  value={`project ${p.name} ${p.id}`}
                  onSelect={() => run(() => router.push(`/p/${p.id}`))}
                >
                  {p.name}
                  {p.id === projectId ? " · current" : ""}
                </Item>
              ))}
          </Command.Group>
        )}

        {page === "theme" && (
          <Command.Group heading="Theme">
            {THEMES.map((t) => (
              <Item
                key={t.id}
                dotColor={t.swatch[2]}
                value={`theme ${t.name} ${t.id}`}
                onSelect={() => run(() => setTheme(t.id))}
              >
                {t.name}
              </Item>
            ))}
          </Command.Group>
        )}
      </Command.List>
    </Command>
  );
}

function Item({
  icon,
  dotColor,
  value,
  shortcut,
  children,
  onSelect,
}: {
  icon?: string;
  dotColor?: string;
  value?: string;
  shortcut?: KeyboardShortcut;
  children: React.ReactNode;
  onSelect: () => void;
}) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className="flex cursor-pointer items-center gap-[10px] rounded-[8px] px-3 py-[7px] text-[13.5px] text-[var(--text)] data-[selected=true]:bg-[var(--surface-2)]"
    >
      {dotColor ? (
        <span className="h-[8px] w-[8px] flex-shrink-0 rounded-full" style={{ background: dotColor }} />
      ) : icon ? (
        <Icon name={icon} size={15} className="flex-shrink-0 text-[var(--text-2)]" />
      ) : (
        <span className="w-[15px] flex-shrink-0" />
      )}
      <span className="flex-1 truncate">{children}</span>
      {shortcut && (
        // The help dialog's key caps are taller than a palette row's text, so let
        // them overhang the padding rather than making keyed rows taller.
        <span className="-my-1">
          <ShortcutKeys keys={shortcut.keys} sequence={shortcut.sequence} />
        </span>
      )}
    </Command.Item>
  );
}

function BeadItem({
  bead,
  onSelect,
  valuePrefix = "",
}: {
  bead: Bead;
  onSelect: () => void;
  valuePrefix?: string;
}) {
  const { meta } = useApp();
  return (
    <Command.Item
      value={`${valuePrefix}${bead.id} ${bead.title}`}
      onSelect={onSelect}
      className="flex cursor-pointer items-center gap-[10px] rounded-[8px] px-3 py-[7px] text-[13.5px] data-[selected=true]:bg-[var(--surface-2)]"
    >
      <span
        className="h-[8px] w-[8px] flex-shrink-0 rounded-full"
        style={{ background: catColor(bead.status, meta?.statuses) }}
        title={statusLabel(bead.status)}
      />
      <span className="flex-shrink-0 font-mono text-[11px] text-[var(--text-3)]">{bead.id}</span>
      <span className="flex-1 truncate text-[var(--text)]">{bead.title}</span>
      <span className="flex-shrink-0 text-[10px] uppercase tracking-[.03em] text-[var(--text-3)]">
        {typeLabel(bead.issue_type)}
      </span>
    </Command.Item>
  );
}
