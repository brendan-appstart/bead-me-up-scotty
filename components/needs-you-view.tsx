"use client";
import * as React from "react";
import { GateApproval } from "@/components/gate-approval";
import { useApp } from "@/components/app-context";
import { useRespondHuman, useDismissHuman } from "@/hooks/use-beads";
import { Icon, typeIconName } from "@/components/icons";
import { OriginBadge } from "@/components/board/bead-card";
import { beadOrigin } from "@/lib/attribution";
import {
  needsHuman,
  isHumanQuestion,
  waitingOnAnswer,
  readyHumanGate,
  gateBlocks,
  parentOf,
  typeColor,
  relTime,
  fmtDateTime,
} from "@/lib/beads-view";
import { reviewLinks } from "@/lib/review-links";
import { DescriptionContent } from "@/components/description-content";
import { ReviewLinkChips } from "@/components/review-link-chips";
import type { Bead } from "@/lib/schema";
import { isSubmitKey } from "@/lib/keyboard-shortcuts";

/**
 * Mission Control — "Needs You" decision inbox. Surfaces two kinds of items
 * waiting on a person:
 *   1. Beads an agent flagged for a decision (the `human` label, via `bd human`)
 *      — answered inline (comment + clear the flag) or dismissed. A bead that
 *      also carries `human-question` closes instead, as `bd human` does (#88).
 *   2. Human-approval gates (`bd gate create --type human`) whose blockers are
 *      resolved — approved (closed, which unblocks dependents) from here so they
 *      don't sit invisibly waiting on the board (bead 8qc / gh-6).
 */
/** Priority first, most recently touched breaks ties. */
const byPriorityThenRecency = (a: Bead, b: Bead) =>
  a.priority - b.priority ||
  new Date(b.updated_at ?? 0).getTime() - new Date(a.updated_at ?? 0).getTime();

export function NeedsYouView() {
  const { beads, index } = useApp();
  const inbox = React.useMemo(
    () => beads.filter(needsHuman).sort(byPriorityThenRecency),
    [beads],
  );
  const gates = React.useMemo(
    () => beads.filter((b) => readyHumanGate(b, index)),
    [beads, index],
  );
  // Ready gates grouped by the parent epic of the bead each gate blocks, so
  // approvals read in plan order: epics ranked by their most urgent gate,
  // gates within an epic by priority then recency. Gates whose blocked bead
  // has no epic parent trail in an ungrouped section.
  const gateGroups = React.useMemo(() => {
    const groups = new Map<string, { label: string; labelId: string | null; list: Bead[] }>();
    for (const g of gates) {
      const blocked = gateBlocks(g.id, beads)[0];
      const parent = blocked ? parentOf(blocked, index) : null;
      const key = parent?.id ?? "__ungrouped__";
      if (!groups.has(key)) {
        groups.set(key, { label: parent ? parent.title : "Ungrouped", labelId: parent?.id ?? null, list: [] });
      }
      groups.get(key)!.list.push(g);
    }
    return [...groups.entries()]
      .map(([key, grp]) => ({
        key,
        label: grp.label,
        labelId: grp.labelId,
        urgency: Math.min(...grp.list.map((g) => g.priority)),
        list: [...grp.list].sort(byPriorityThenRecency),
      }))
      .sort(
        (a, b) =>
          Number(a.key === "__ungrouped__") - Number(b.key === "__ungrouped__") ||
          a.urgency - b.urgency,
      );
  }, [gates, beads, index]);
  const total = inbox.length + gates.length;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-border px-6 py-4">
        <Icon name="user" size={18} className="text-[var(--text-2)]" />
        <h1 className="text-[15px] font-[650]">Needs You</h1>
        <span className="text-[12px] text-[var(--text-3)]">
          · {total === 0 ? "nothing waiting" : `${total} waiting on you`}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {total === 0 ? (
          <div className="p-10 text-center text-[13px] text-[var(--text-3)]">
            🎉 Nothing needs you right now. Agents flag beads here with{" "}
            <span className="font-mono">bd human</span>, and human-approval gates
            (<span className="font-mono">bd gate create --type human</span>) show
            up once their blockers clear.
          </div>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-3">
            {gateGroups.map((grp) => (
              <section key={grp.key} className="flex flex-col gap-2">
                <div className="flex items-baseline gap-2 px-1 pt-1">
                  <h2 className="text-[12px] font-[650] uppercase tracking-wide text-[var(--text-3)]">
                    {grp.label}
                  </h2>
                  <span className="text-[11px] text-[var(--text-3)]">
                    {grp.list.length === 1 ? "1 gate" : `${grp.list.length} gates`}
                  </span>
                </div>
                {grp.list.map((g) => (
                  <GateCard key={g.id} gate={g} />
                ))}
              </section>
            ))}
            {inbox.map((b) => (
              <NeedsYouCard key={b.id} bead={b} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The full description, rendered as markdown like the detail drawer: the
 * person is deciding from this card, so a clamped plain-text excerpt hides
 * the context they need.
 */
function CardDescription({ bead }: { bead: Bead }) {
  const { projectId } = useApp();
  if (!bead.description) return null;
  return (
    <DescriptionContent
      text={bead.description}
      projectId={projectId}
      className="mb-3 text-[12.5px] leading-[1.5] text-[var(--text-2)]"
    />
  );
}

function ReviewLinks({ bead }: { bead: Bead }) {
  const links = reviewLinks(bead);
  if (!links.length) return (
    <p className="mb-3 text-[12px] text-[var(--text-3)]">
      No supporting links found. Review the bead details before deciding.
    </p>
  );
  return (
    <div className="mb-3">
      <div className="mb-1 text-[11px] font-semibold text-[var(--text-3)]">Links &amp; attachments</div>
      <ReviewLinkChips links={links} />
    </div>
  );
}

/**
 * A ready human-approval gate. "Approve" closes the gate (via `bd close`), which
 * resolves it and unblocks every bead depending on it.
 */
function GateCard({ gate }: { gate: Bead }) {
  const { beads, openDetail, selectedBeadId, selectBead } = useApp();
  const blocks = React.useMemo(() => gateBlocks(gate.id, beads), [gate.id, beads]);

  return (
    <div
      role="button"
      tabIndex={0}
      data-keyboard-bead-id={gate.id}
      aria-current={selectedBeadId === gate.id ? "true" : undefined}
      onFocus={() => selectBead(gate.id)}
      className={`rounded-[12px] border bg-[var(--surface)] p-4 focus-visible:outline-none ${
        selectedBeadId === gate.id
          ? "border-[var(--brand)] ring-2 ring-[var(--brand)]/30"
          : "border-border"
      }`}
    >
      <div className="mb-1 flex items-center gap-2">
        <Icon name="gate" size={15} style={{ color: "var(--brand)" }} />
        <button
          onClick={() => openDetail(gate.id)}
          className="font-mono text-[11px] text-[var(--text-3)] hover:text-[var(--text)]"
        >
          {gate.id}
        </button>
        <span className="rounded-full border border-border bg-[var(--surface-2)] px-2 py-[1px] text-[10px] font-[650] uppercase tracking-wide text-[var(--text-2)]">
          Approval gate
        </span>
        <span className="flex-1" />
        <span title={fmtDateTime(gate.updated_at)} className="text-[11px] text-[var(--text-3)]">
          {relTime(gate.updated_at)}
        </span>
      </div>
      <button
        onClick={() => openDetail(gate.id)}
        className="mb-2 block text-left text-[14px] font-[600] leading-snug text-[var(--text)] hover:underline"
      >
        {gate.title}
      </button>
      <CardDescription bead={gate} />
      <ReviewLinks bead={gate} />
      {blocks.length > 0 && (
        <p className="mb-3 text-[12px] leading-[1.5] text-[var(--text-2)]">
          Approving unblocks{" "}
          {blocks.map((b, i) => (
            <React.Fragment key={b.id}>
              {i > 0 && ", "}
              <button
                onClick={() => openDetail(b.id)}
                title={b.id}
                className="font-medium text-[var(--text)] hover:underline"
              >
                {b.title.length > 64 ? `${b.title.slice(0, 64)}…` : b.title}
              </button>
            </React.Fragment>
          ))}
          .
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        <GateApproval id={gate.id} />
      </div>
    </div>
  );
}

function NeedsYouCard({ bead }: { bead: Bead }) {
  const { beads, humanAllowlist, openDetail, readOnly, selectedBeadId, selectBead } = useApp();
  const respond = useRespondHuman();
  const dismiss = useDismissHuman();
  const [text, setText] = React.useState("");
  const o = beadOrigin(bead, humanAllowlist);
  // Say before the click what the buttons do: a `human-question` bead closes.
  const closes = isHumanQuestion(bead);
  const waiting = React.useMemo(() => waitingOnAnswer(bead.id, beads), [bead.id, beads]);
  const busy = respond.isPending || dismiss.isPending;
  const canRespond = !readOnly && !busy && !!text.trim();
  const submit = () => respond.mutate({ id: bead.id, text: text.trim() });

  return (
    <div
      role="button"
      tabIndex={0}
      data-keyboard-bead-id={bead.id}
      aria-current={selectedBeadId === bead.id ? "true" : undefined}
      onFocus={() => selectBead(bead.id)}
      className={`rounded-[12px] border bg-[var(--surface)] p-4 focus-visible:outline-none ${
        selectedBeadId === bead.id
          ? "border-[var(--brand)] ring-2 ring-[var(--brand)]/30"
          : "border-border"
      }`}
    >
      <div className="mb-1 flex items-center gap-2">
        <Icon name={typeIconName(bead.issue_type)} size={14} style={{ color: typeColor(bead.issue_type) }} />
        <button
          onClick={() => openDetail(bead.id)}
          className="font-mono text-[11px] text-[var(--text-3)] hover:text-[var(--text)]"
        >
          {bead.id}
        </button>
        <OriginBadge origin={o} title={o === "human" ? "Human" : "Agent"} />
        <span className="flex-1" />
        <span title={fmtDateTime(bead.updated_at)} className="text-[11px] text-[var(--text-3)]">
          {relTime(bead.updated_at)}
        </span>
      </div>
      <button
        onClick={() => openDetail(bead.id)}
        className="mb-2 block text-left text-[14px] font-[600] leading-snug text-[var(--text)] hover:underline"
      >
        {bead.title}
      </button>
      <CardDescription bead={bead} />
      <ReviewLinks bead={bead} />
      {waiting.length > 0 && (
        <p className="mb-3 text-[12px] leading-[1.5] text-[var(--text-2)]">
          {waiting.length === 1 ? "1 bead is" : `${waiting.length} beads are`} waiting on this answer:{" "}
          {waiting.map((b, i) => (
            <React.Fragment key={b.id}>
              {i > 0 && ", "}
              <button
                onClick={() => openDetail(b.id)}
                className="font-mono text-[var(--text)] hover:underline"
              >
                {b.id}
              </button>
            </React.Fragment>
          ))}
          .
        </p>
      )}
      <textarea
        disabled={readOnly}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (!isSubmitKey(e)) return;
          e.preventDefault();
          if (canRespond) submit();
        }}
        rows={2}
        placeholder={closes
          ? "Answer the agent's question… (posts a comment and closes the bead)"
          : "Answer the agent's question… (posts a comment; the bead stays open)"}
        className="mb-2 w-full resize-y rounded-[9px] border border-border bg-[var(--surface-2)] p-[9px_11px] text-[13px] leading-[1.5] text-[var(--text)] outline-none focus:border-[var(--brand)]"
      />
      <div className="flex items-center justify-end gap-2">
        <button
          disabled={readOnly || busy}
          onClick={() => dismiss.mutate({ id: bead.id })}
          className="h-8 rounded-lg border border-border bg-[var(--surface-2)] px-3 text-[12.5px] font-[550] text-[var(--text-2)] hover:bg-[var(--surface-3)] disabled:opacity-50"
        >
          {closes ? "Dismiss & close" : "Dismiss"}
        </button>
        <button
          disabled={!canRespond}
          onClick={submit}
          className="flex h-8 items-center gap-[6px] rounded-lg px-3 text-[12.5px] font-[550] text-white disabled:opacity-50"
          style={{ background: "var(--brand)" }}
        >
          <Icon name="check" size={14} /> {closes ? "Respond & close" : "Respond"}
        </button>
      </div>
    </div>
  );
}
