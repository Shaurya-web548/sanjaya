/**
 * What a conjunction is DOING, as opposed to what it is.
 *
 * A probability is a fact about one moment. An operator needs the derivative:
 * is this new, is it getting worse, has it settled, is it over. Those are the
 * questions that decide whether to look at a row at all, and answering them is
 * the difference between a table that has to be read in full every time and a
 * board that tells you what changed.
 *
 * ---------------------------------------------------------------------------
 * States are derived, never stored
 *
 * Nothing here is a flag written onto a conjunction and mutated. Each state is
 * computed by comparing this run against the previous one, which means the
 * whole history can be rebuilt from the runs alone and no state can drift out
 * of agreement with the numbers that justify it. If a row says ESCALATING,
 * the two probabilities that make it so are in the log and can be checked.
 *
 * ---------------------------------------------------------------------------
 * The states
 *
 *   NEW           first appearance inside the lookahead window
 *   WATCHING      seen before, below the action threshold, not moving sharply
 *   ESCALATING    probability has risen materially since the last look
 *   ACTIONABLE    at or above the action threshold — a burn is justified now
 *   STOOD_DOWN    was actionable or escalating, has since fallen below watch
 *   RESOLVED      closest approach has passed
 *
 * STOOD_DOWN is the state worth having and the one a distance-ranked tool
 * cannot produce. Most conjunctions refine away as tracking improves — the
 * stage 10 probe measures eleven of thirteen doing exactly that — and an
 * operator who is not told which alarms went away is left carrying all of
 * them. That is alert fatigue, and it is the failure the problem statement
 * names.
 */

import { ACTION_THRESHOLD_PC, WATCH_THRESHOLD_PC } from "./risk.ts";
import type { RunConjunction } from "./runner.ts";

export type ConjunctionState =
  | "new"
  | "watching"
  | "escalating"
  | "actionable"
  | "stood-down"
  | "mitigated"
  | "resolved";

/**
 * How much a probability must move to count as escalating.
 *
 * A factor rather than a difference, because these span many orders of
 * magnitude and an absolute step would be meaningless at both ends. Set at 3x
 * so that ordinary drift between tracking updates does not trip it and a
 * genuine concentration of the ellipse onto the miss does.
 */
export const ESCALATION_FACTOR = 3;

export interface StateTransition {
  conjunctionId: string;
  from: ConjunctionState | null;
  to: ConjunctionState;
  /** Probability before and after, for the decision feed. */
  fromPc: number | null;
  toPc: number;
  /** One line explaining the move, in an operator's words. */
  note: string;
}

/** What the previous run knew about one conjunction. */
export interface PriorView {
  state: ConjunctionState;
  pc: number;
  seenCount: number;
}

/**
 * Resolve one conjunction's state at this run.
 *
 * Order matters. Elapsed beats everything — a passed conjunction is over
 * whatever its probability says. Actionable beats escalating, because what an
 * operator does about a row above the threshold does not depend on how it got
 * there. Stand-down is only reachable from a state that was raised, so a
 * conjunction that was always quiet is never announced as having calmed down.
 */
export function resolveState(
  row: RunConjunction,
  prior: PriorView | null,
  mitigated = false,
): ConjunctionState {
  if (row.leadMin < 0) return "resolved";
  // A flown avoidance burn settles the question. The probability reported for
  // a mitigated row is the post-burn one, so letting it fall through to the
  // threshold test would re-raise an event that has already been dealt with.
  if (mitigated) return "mitigated";
  if (row.pc >= ACTION_THRESHOLD_PC) return "actionable";

  if (!prior) return "new";

  const wasRaised = prior.state === "actionable" || prior.state === "escalating";
  if (wasRaised && row.pc < WATCH_THRESHOLD_PC) return "stood-down";

  // Once stood down, stay stood down unless it climbs back into the watch band.
  if (prior.state === "stood-down" && row.pc < WATCH_THRESHOLD_PC) return "stood-down";

  if (prior.pc > 0 && row.pc / prior.pc >= ESCALATION_FACTOR && row.pc >= WATCH_THRESHOLD_PC) {
    return "escalating";
  }

  return "watching";
}

function ratioLabel(from: number, to: number): string {
  if (from <= 0 || to <= 0) return "";
  const r = to / from;
  if (r >= 1) return `${r.toFixed(1)}x higher`;
  return `${(1 / r).toFixed(1)}x lower`;
}

/** A sentence a person can read, explaining why the state moved. */
export function transitionNote(
  row: RunConjunction,
  from: ConjunctionState | null,
  to: ConjunctionState,
  fromPc: number | null,
): string {
  const lead = `${(row.leadMin / 60).toFixed(1)} h to closest approach`;
  const move = fromPc !== null ? ratioLabel(fromPc, row.pc) : "";

  switch (to) {
    case "new":
      return `Entered the board at Pc ${row.pc.toExponential(2)}, ${lead}.`;
    case "actionable":
      return from === "actionable"
        ? `Still above the action threshold at Pc ${row.pc.toExponential(2)}, ${lead}.`
        : `Crossed the action threshold — Pc ${row.pc.toExponential(2)}${move ? `, ${move}` : ""}, ${lead}.`;
    case "escalating":
      return `Probability rising: Pc ${row.pc.toExponential(2)}${move ? `, ${move}` : ""} after ${row.updates} tracking update${row.updates === 1 ? "" : "s"}.`;
    case "stood-down":
      return `Stood down. Fresh tracking tightened the ellipse to ${(row.sigmaMajorM / 1000).toFixed(2)} km and the miss refined clear — Pc ${row.pc.toExponential(2)}${move ? `, ${move}` : ""}. No burn needed.`;
    case "mitigated":
      return `Cleared by the avoidance burn. Post-burn Pc ${row.pc.toExponential(2)}, ${lead}.`;
    case "resolved":
      return `Closest approach passed at ${row.missKm.toFixed(2)} km. Closed.`;
    default:
      return `Holding at Pc ${row.pc.toExponential(2)}, ${lead}.`;
  }
}

export interface DiffResult {
  states: Map<string, ConjunctionState>;
  seenCounts: Map<string, number>;
  previousPc: Map<string, number | null>;
  transitions: StateTransition[];
}

/**
 * Resolve every row's state against the previous run, and report what moved.
 *
 * Only genuine changes become transitions. A conjunction sitting in WATCHING
 * across ten runs produces one entry when it arrives and nothing after, which
 * is what keeps the decision feed a list of news rather than a re-print of the
 * board.
 *
 * The exception is ACTIONABLE, which re-announces on every run. A row that
 * still needs a decision is not old news, and letting it fall silent after its
 * first appearance is precisely how a real alert gets missed.
 */
export function diffRun(
  rows: RunConjunction[],
  prior: Map<string, PriorView>,
  mitigatedIds: Set<string> = new Set(),
): DiffResult {
  const states = new Map<string, ConjunctionState>();
  const seenCounts = new Map<string, number>();
  const previousPc = new Map<string, number | null>();
  const transitions: StateTransition[] = [];

  for (const row of rows) {
    const before = prior.get(row.id) ?? null;
    const state = resolveState(row, before, mitigatedIds.has(row.id));

    states.set(row.id, state);
    seenCounts.set(row.id, (before?.seenCount ?? 0) + 1);
    previousPc.set(row.id, before?.pc ?? null);

    const changed = !before || before.state !== state;
    if (changed || state === "actionable") {
      transitions.push({
        conjunctionId: row.id,
        from: before?.state ?? null,
        to: state,
        fromPc: before?.pc ?? null,
        toPc: row.pc,
        note: transitionNote(row, before?.state ?? null, state, before?.pc ?? null),
      });
    }
  }

  /**
   * Conjunctions that were on the board and are not any more.
   *
   * They dropped out because their closest approach passed — the window only
   * ever advances — so they close as resolved. Announcing that is the point:
   * a row vanishing silently from a board is indistinguishable from a bug.
   */
  const present = new Set(rows.map((r) => r.id));
  for (const [id, before] of prior) {
    if (present.has(id)) continue;
    if (before.state === "resolved") continue;
    transitions.push({
      conjunctionId: id,
      from: before.state,
      to: "resolved",
      fromPc: before.pc,
      toPc: before.pc,
      note: `Left the window. Last assessed at Pc ${before.pc.toExponential(2)}.`,
    });
    states.set(id, "resolved");
  }

  return { states, seenCounts, previousPc, transitions };
}

/** Build the prior view for the next run from the run just completed. */
export function priorFrom(
  rows: { id: string; pc: number }[],
  states: Map<string, ConjunctionState>,
  seenCounts: Map<string, number>,
  carried: Map<string, PriorView> = new Map(),
): Map<string, PriorView> {
  const next = new Map<string, PriorView>(carried);
  for (const row of rows) {
    next.set(row.id, {
      state: states.get(row.id) ?? "watching",
      pc: row.pc,
      seenCount: seenCounts.get(row.id) ?? 1,
    });
  }
  // Anything the diff closed out stays closed, so it is never announced twice.
  for (const [id, state] of states) {
    if (state !== "resolved") continue;
    const existing = next.get(id);
    if (existing) next.set(id, { ...existing, state: "resolved" });
  }
  return next;
}

/** Human label for a state, used on the board and in the feed. */
export const STATE_LABEL: Record<ConjunctionState, string> = {
  new: "NEW",
  watching: "WATCHING",
  escalating: "ESCALATING",
  actionable: "ACTIONABLE",
  "stood-down": "STOOD DOWN",
  mitigated: "MITIGATED",
  resolved: "RESOLVED",
};
