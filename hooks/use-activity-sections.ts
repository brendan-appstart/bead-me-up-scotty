"use client";
import * as React from "react";

/**
 * Open/closed state of the Activity view's Agents and Pipeline rows, kept per
 * browser (like the sidebar's width) and shared across projects. Both rows are
 * open until the viewer closes one. A browser that refuses storage keeps the
 * choice for the session.
 */
export type ActivitySection = "agents" | "pipeline";
type Closed = Partial<Record<ActivitySection, true>>;

const KEY = "bmus.activity.sections";
const EVENT = "bmus:activity-sections";

let sessionValue: string | undefined;

function read(): string {
  try { return globalThis.localStorage?.getItem(KEY) || ""; } catch { return ""; }
}
function snapshot(): string { return sessionValue ?? read(); }
function subscribe(callback: () => void) {
  window.addEventListener(EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}
function parse(raw: string): Closed {
  try {
    const stored = JSON.parse(raw || "{}");
    return {
      ...(stored?.agents === true ? { agents: true } : {}),
      ...(stored?.pipeline === true ? { pipeline: true } : {}),
    };
  } catch { return {}; }
}

export function useActivitySections() {
  // Server render and hydration see both rows open, the default.
  const raw = React.useSyncExternalStore(subscribe, snapshot, () => "");
  const closed = React.useMemo(() => parse(raw), [raw]);
  const isOpen = React.useCallback((section: ActivitySection) => !closed[section], [closed]);
  const toggle = React.useCallback((section: ActivitySection) => {
    const next: Closed = { ...parse(snapshot()) };
    if (next[section]) delete next[section];
    else next[section] = true;
    const value = JSON.stringify(next);
    try { localStorage.setItem(KEY, value); sessionValue = undefined; }
    catch { sessionValue = value; }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return { isOpen, toggle };
}
