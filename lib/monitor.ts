/**
 * One tick of the monitor.
 *
 * Assess at this epoch, work out what changed since the last look, advance any
 * burn that was already in flight, propose one if something now warrants it,
 * and write the whole thing down. That sequence is the product: everything
 * else in this repository exists to make one tick answerable, and the run log
 * is what makes a sequence of ticks add up to more than the last one.
 *
 * The order is not arbitrary. Manoeuvres advance BEFORE states are resolved,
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
 * Rebuild the monitor's working state from a log that already exists.
 *
 * A loop that forgets everything when it restarts would re-announce every
 * conjunction as NEW and re-propose burns that are already in flight, which
 * would make the history actively misleading. Everything needed is already in
 * the last record — each conjunction carries its resolved state, its
 * probability and how many runs it has been seen in — so resuming is a read
 * rather than a replay.
 */
export function resumeFrom(records: RunRecord[]): MonitorState {
  const last = records[records.length - 1];
  if (!last) return emptyMonitorState();

  const prior = new Map<string, PriorView>();
  for (const c of last.conjunctions) {
    prior.set(c.id, { state: c.state, pc: c.pc, seenCount: c.seenCount });
  }

  /**
   * Conjunctions that had already left the board stay closed.
   *
   * Without this, an event that resolved twenty runs ago is absent from the
   * last record, so a resumed loop would treat its next appearance as NEW.
   * They cannot come back — the window only advances — but carrying them
   * forward makes that a property of the state rather than an assumption.
   */
  for (const r of records) {
    for (const t of r.transitions) {
      if (t.to !== "resolved" || prior.has(t.conjunctionId)) continue;
      prior.set(t.conjunctionId, { state: "resolved", pc: t.toPc, seenCount: 1 });
    }
  }

  return {
    prior,
    maneuvers: new Map(last.maneuvers.map((m) => [m.conjunctionId, m])),
    runCount: records.length,
  };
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
    counterfactualPc: row.pc,
    afterPc: chosen.maneuver.afterPc,
    missionLoss: chosen.missionLoss,
    reassignments: chosen.displaced.map((d) => ({
      targetId: d.targetId,
      targetName: d.targetName,
      priority: d.priority,
      fromCallSign: d.before ? nameOf(d.before.assetId) : null,
      toCallSign: d.after ? nameOf(d.after.assetId) : null,
      delayMin: d.delayMin,
      lost: d.lost,
    })),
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
  const transitions: StateTransition[] = [];
  const maneuvers = new Map(state.maneuvers);

  /**
   * Manoeuvres advance BEFORE states are resolved, using what was known coming
   * into this tick.
   *
   * The ordering matters and the first cut had it backwards. A burn's fate
   * depends on the conjunction's state, but a flown burn also changes the
   * conjunction — so resolving states first and advancing burns afterwards left
   * an executed avoidance manoeuvre sitting next to a row still reading
   * ACTIONABLE at the pre-burn probability, run after run. The system said it
   * had solved the problem and then kept reporting the problem.
   *
   * Advancing first, against the previous run's state, breaks the cycle: the
   * decision uses the information available when the tick began, which is also
   * what an operator would have had.
   */
  for (const [conjunctionId, record] of maneuvers) {
    const row = run.active.find((c) => c.id === conjunctionId);
    const priorState: ConjunctionState =
      state.prior.get(conjunctionId)?.state ?? (row ? "watching" : "resolved");
    const pcNow = row?.pc ?? record.pcLatest;
    const { record: advanced, transition } = advanceManeuver(
      record,
      epochMin,
      priorState,
      pcNow,
    );
    // `run.active` is the assessment before any mitigation override, so this
    // is the probability the conjunction would carry had the burn not flown.
    maneuvers.set(conjunctionId, { ...advanced, counterfactualPc: row?.pc ?? advanced.counterfactualPc });
    if (transition) {
      transitions.push({
        conjunctionId,
        from: null,
        to: priorState,
        fromPc: null,
        toPc: pcNow,
        note: `${advanced.assetCallSign}: ${transition.note}`,
      });
    }
  }

  /**
   * A flown burn replaces the conjunction's probability with the post-burn one.
   *
   * `afterPc` is not an assertion — lib/maneuver.ts computes it by applying the
   * delta-v and re-propagating, so it is the same calculation as the original
   * assessment run against the changed orbit. Reporting it is what makes the
   * board agree with the fleet.
   */
  const mitigated = new Set(
    [...maneuvers.values()].filter((m) => m.status === "executed").map((m) => m.conjunctionId),
  );
  const rows: RunConjunction[] = run.active.map((row) => {
    const m = mitigated.has(row.id) ? maneuvers.get(row.id) : undefined;
    if (!m) return row;
    return { ...row, pc: m.afterPc, risk: m.afterPc * row.consequence };
  });

  const diff = diffRun(rows, state.prior, mitigated);
  transitions.push(...diff.transitions);

  const conjunctions: LoggedConjunction[] = rows.map((row) => ({
    ...row,
    state: diff.states.get(row.id) ?? "watching",
    previousPc: diff.previousPc.get(row.id) ?? null,
    seenCount: diff.seenCounts.get(row.id) ?? 1,
  }));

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
    alertId: conjunctions.find((c) => c.state === "actionable")?.id ?? null,
    counts: countStates(conjunctions),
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

/**
 * Severity tally for a run, counted after mitigation is applied.
 *
 * Taking this from the raw assessment instead would report a cleared
 * conjunction as still critical, because the raw score knows nothing about the
 * burn that was flown.
 */
function countStates(rows: LoggedConjunction[]): RunRecord["counts"] {
  const counts = { critical: 0, warning: 0, advisory: 0, cleared: 0 };
  for (const r of rows) {
    if (r.state === "mitigated" || r.state === "resolved") counts.cleared++;
    else if (r.severity in counts) counts[r.severity as keyof typeof counts]++;
  }
  return counts;
}
