/**
 * One tick of the monitor.
 *
 * Assess at this epoch, work out what changed since the last look, advance any
 * burn that was already in flight, propose one if something now warrants it,
 * and write the whole thing down. That sequence is the product: everything
 * else in this repository exists to make one tick answerable, and the run log
 * is what makes a sequence of ticks add up to more than the last one.
 *
 * The order is not arbitrary. States are resolved BEFORE manoeuvres advance,
 * because a burn's fate depends on what the conjunction is doing — a stand-down
 * cancels a proposal that has not yet been committed. And a new proposal is
 * made only on the run where a conjunction first becomes actionable, not on
 * every run it stays actionable, so that the plan is made once and then
 * tracked rather than silently re-planned underneath the operator.
 */

import { getScenario, nameOf, type Scenario } from "./scenario.ts";
import { runAt, scoreAtEpoch, type RunConjunction } from "./runner.ts";
import { coupledDecision } from "./coupled.ts";
import { TARGETS } from "../data/targets.ts";
import {
  diffRun,
  priorFrom,
  type ConjunctionState,
  type PriorView,
  type StateTransition,
} from "./lifecycle.ts";
import {
  advanceManeuver,
  warrantsManeuver,
  type ManeuverRecord,
} from "./maneuver-status.ts";
import { appendRun, nextRunId, type LoggedConjunction, type RunRecord } from "./store.ts";

export interface MonitorState {
  prior: Map<string, PriorView>;
  /** One record per conjunction that has ever warranted a burn. */
  maneuvers: Map<string, ManeuverRecord>;
  runCount: number;
}

export function emptyMonitorState(): MonitorState {
  return { prior: new Map(), maneuvers: new Map(), runCount: 0 };
}

/**
 * Plan a burn for a conjunction that has just become actionable.
 *
 * Deliberately the expensive path, and deliberately rare. The coupled decision
 * prices two dozen candidate burn times against the imaging plan, which is far
 * too costly to repeat every tick and would be pointless if it were repeated —
 * the answer would not change until the geometry did.
 *
 * Returns null when the decision layer cannot find a workable burn, which is a
 * real outcome and not an error: an event with too little lead time left has
 * no plan, and saying so is more useful than inventing one.
 */
function proposeManeuver(
  scenario: Scenario,
  epochMin: number,
  row: RunConjunction,
): ManeuverRecord | null {
  const scored = scoreAtEpoch(epochMin, scenario).find((x) => x.id === row.id);
  if (!scored) return null;

  // `nowMin` matters here. Without it the decision layer prices burn slots
  // across the whole window starting at T0, and will happily return a burn
  // scheduled before the epoch that asked for it — the first cut proposed a
  // 00:45 burn at epoch 180 and then immediately marked it executed. A burn
  // can only be planned into the future, and the future starts now.
  const decision = coupledDecision(scenario, scored, { targets: TARGETS, nowMin: epochMin });
  if (!decision) return null;

  const chosen = decision.chosen;
  return {
    id: `mnv-${row.id}`,
    conjunctionId: row.id,
    assetId: row.primaryId,
    assetCallSign: nameOf(row.primaryId),
    status: "proposed",
    proposedAtEpochMin: epochMin,
    committedAtEpochMin: null,
    executedAtEpochMin: null,
    cancelledAtEpochMin: null,
    burnMin: chosen.burnMin,
    dvMps: chosen.maneuver.burn.dvMps,
    pcAtProposal: row.pc,
    pcAtCommit: null,
    pcLatest: row.pc,
    afterPc: chosen.maneuver.afterPc,
    missionLoss: chosen.missionLoss,
    note: `Proposed at Pc ${row.pc.toExponential(2)} with ${(row.leadMin / 60).toFixed(1)} h of lead time.`,
  };
}

export interface StepResult {
  record: RunRecord;
  state: MonitorState;
}

/** Run one tick and return the record plus the state the next tick needs. */
export function stepMonitor(
  epochMin: number,
  state: MonitorState,
  scenario: Scenario = getScenario(),
): StepResult {
  const run = runAt(epochMin, { scenario });
  const diff = diffRun(run.active, state.prior);

  const conjunctions: LoggedConjunction[] = run.active.map((row) => ({
    ...row,
    state: diff.states.get(row.id) ?? "watching",
    previousPc: diff.previousPc.get(row.id) ?? null,
    seenCount: diff.seenCounts.get(row.id) ?? 1,
  }));

  // ---- manoeuvres -------------------------------------------------------
  const transitions: StateTransition[] = [...diff.transitions];
  const maneuvers = new Map(state.maneuvers);

  // Advance what already exists.
  for (const [conjunctionId, record] of maneuvers) {
    const row = conjunctions.find((c) => c.id === conjunctionId);
    const conjunctionState: ConjunctionState =
      row?.state ?? diff.states.get(conjunctionId) ?? "resolved";
    const pcNow = row?.pc ?? record.pcLatest;
    const { record: advanced, transition } = advanceManeuver(
      record,
      epochMin,
      conjunctionState,
      pcNow,
    );
    maneuvers.set(conjunctionId, advanced);
    if (transition) {
      transitions.push({
        conjunctionId,
        from: null,
        to: conjunctionState,
        fromPc: null,
        toPc: pcNow,
        note: `${advanced.assetCallSign}: ${transition.note}`,
      });
    }
  }

  // Propose for anything newly actionable that has no record yet.
  for (const row of conjunctions) {
    if (!warrantsManeuver(row.state)) continue;
    if (maneuvers.has(row.id)) continue;
    const proposed = proposeManeuver(scenario, epochMin, row);
    if (!proposed) continue;
    maneuvers.set(row.id, proposed);
    transitions.push({
      conjunctionId: row.id,
      from: null,
      to: "actionable",
      fromPc: null,
      toPc: row.pc,
      note: `${proposed.assetCallSign}: burn proposed — ${Math.abs(proposed.dvMps * 1000).toFixed(0)} mm/s, taking Pc ${row.pc.toExponential(2)} to ${proposed.afterPc.toExponential(2)}.`,
    });
  }

  const record: RunRecord = {
    runId: nextRunId(state.runCount),
    epochMin,
    epochIso: run.epochIso,
    lookaheadMin: run.lookaheadMin,
    conjunctions,
    transitions,
    maneuvers: [...maneuvers.values()],
    alertId: run.alertId,
    counts: run.counts,
    scoreMs: run.scoreMs,
  };

  return {
    record,
    state: {
      prior: priorFrom(run.active, diff.states, diff.seenCounts, state.prior),
      maneuvers,
      runCount: state.runCount + 1,
    },
  };
}

/**
 * Replay a whole sequence of epochs from scratch.
 *
 * This is what makes the committed run log verifiable rather than something a
 * reader has to take on trust: the entire history is a pure function of the
 * epochs it visited, so anyone can regenerate it and diff.
 */
export function replay(epochs: number[], scenario: Scenario = getScenario()): RunRecord[] {
  let state = emptyMonitorState();
  const out: RunRecord[] = [];
  for (const e of epochs) {
    const step = stepMonitor(e, state, scenario);
    out.push(step.record);
    state = step.state;
  }
  return out;
}

/** Run one tick and append it to the log. Used by the live loop. */
export function tickAndAppend(
  epochMin: number,
  state: MonitorState,
  scenario: Scenario = getScenario(),
): StepResult {
  const step = stepMonitor(epochMin, state, scenario);
  appendRun(step.record);
  return step;
}
