/**
 * Stage 11 check: the run log, the state machine, and what happens to a burn
 * after it is suggested.
 *
 * Three things have to be true for a history to be worth keeping.
 *
 *   1. It survives the round trip, including a crash mid-write. A log that
 *      cannot be read after an interrupted append has lost everything, not
 *      just the last line.
 *   2. It is reproducible. Every run is a pure function of its epoch, so
 *      replaying the same epochs must produce byte-identical records — which
 *      is what lets the committed log be verified rather than trusted.
 *   3. The states are derived from the numbers and agree with them. A row
 *      labelled STOOD DOWN whose probability rose would be worse than no
 *      label at all.
 *
 * The manoeuvre lifecycle is tested directly rather than through the scenario.
 * The scenario's own burn commits immediately — the chosen slot is 45 minutes
 * out and the commit lead is four hours — so the cancel path never fires in
 * it. A path that is implemented but never exercised is a path that does not
 * work, so it is driven here with constructed inputs.
 */
import { mkdtempSync, writeFileSync, appendFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { epochSchedule } from "../../lib/runner.ts";
import { replay, stepMonitor, emptyMonitorState } from "../../lib/monitor.ts";
import { appendRun, readRuns, replaceLog, nextRunId, type RunRecord } from "../../lib/store.ts";
import {
  resolveState,
  diffRun,
  ESCALATION_FACTOR,
  type PriorView,
  type ConjunctionState,
} from "../../lib/lifecycle.ts";
import { advanceManeuver, COMMIT_LEAD_MIN, type ManeuverRecord } from "../../lib/maneuver-status.ts";
import { ACTION_THRESHOLD_PC, WATCH_THRESHOLD_PC } from "../../lib/risk.ts";
import type { RunConjunction } from "../../lib/runner.ts";

let fail = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name.padEnd(46)} ${detail}`);
  if (!ok) fail++;
};

const scratch = mkdtempSync(join(tmpdir(), "sanjaya-probe-"));
const logPath = join(scratch, "runs.jsonl");

// ---------------------------------------------------------------------------
// 1. The log survives the round trip.
// ---------------------------------------------------------------------------
console.log("=== the log ===");

const stub = (runId: string, epochMin: number): RunRecord => ({
  runId,
  epochMin,
  epochIso: `2026-08-23T00:00:00Z`,
  lookaheadMin: 1440,
  conjunctions: [],
  transitions: [],
  maneuvers: [],
  alertId: null,
  counts: { critical: 0, warning: 0, advisory: 0, cleared: 0 },
  scoreMs: 1,
});

appendRun(stub("run-0000", 0), logPath);
appendRun(stub("run-0001", 30), logPath);
appendRun(stub("run-0002", 60), logPath);
check("appends round-trip", readRuns(logPath).length === 3, "3 runs written and read back");

// A run killed mid-write leaves a partial line. Everything before it must
// still read, or one interrupted tick destroys the whole history.
appendFileSync(logPath, '{"runId":"run-0003","epochMin":90,"conj', "utf8");
const afterTruncation = readRuns(logPath);
check(
  "a truncated tail does not poison the log",
  afterTruncation.length === 3 && afterTruncation[2].runId === "run-0002",
  `${afterTruncation.length} intact runs recovered`,
);

replaceLog([stub("run-0000", 0)], logPath);
check("atomic replace works", readRuns(logPath).length === 1, "log rewritten to 1 run");

check("run ids sort chronologically", nextRunId(9) < nextRunId(10), `${nextRunId(9)} < ${nextRunId(10)}`);

// ---------------------------------------------------------------------------
// 2. Replay is reproducible.
// ---------------------------------------------------------------------------
console.log();
console.log("=== reproducibility ===");

const epochs = epochSchedule(60);
const passA = replay(epochs);
const passB = replay(epochs);
check(
  "replaying the same epochs is byte-identical",
  JSON.stringify(passA.map((r) => ({ ...r, scoreMs: 0 }))) ===
    JSON.stringify(passB.map((r) => ({ ...r, scoreMs: 0 }))),
  `${passA.length} runs compared field by field`,
);

// ---------------------------------------------------------------------------
// 3. States follow the numbers.
// ---------------------------------------------------------------------------
console.log();
console.log("=== state machine ===");

const row = (over: Partial<RunConjunction> = {}): RunConjunction => ({
  id: "c1",
  primaryId: 1,
  secondaryId: 2,
  tcaMin: 1000,
  leadMin: 600,
  missKm: 0.5,
  relSpeedKmS: 10,
  pc: 1e-8,
  risk: 1e-8,
  consequence: 0.5,
  severity: "advisory",
  nSigma: 3,
  sigmaMajorM: 1000,
  sigmaMinorM: 200,
  tracking: "tle",
  updates: 0,
  injected: false,
  ...over,
});

const prior = (over: Partial<PriorView> = {}): PriorView => ({
  state: "watching",
  pc: 1e-8,
  seenCount: 1,
  ...over,
});

check(
  "first sighting is NEW",
  resolveState(row(), null) === "new",
  "no prior view",
);
check(
  "above the action threshold is ACTIONABLE",
  resolveState(row({ pc: ACTION_THRESHOLD_PC * 2 }), prior()) === "actionable",
  `Pc >= ${ACTION_THRESHOLD_PC}`,
);
check(
  "an elapsed conjunction is RESOLVED whatever its Pc",
  resolveState(row({ leadMin: -10, pc: ACTION_THRESHOLD_PC * 100 }), prior()) === "resolved",
  "closest approach already passed",
);
check(
  `a ${ESCALATION_FACTOR}x rise is ESCALATING`,
  resolveState(row({ pc: 1e-5 * 0.5 }), prior({ pc: 1e-7 })) === "escalating",
  "and stays above the watch threshold",
);
check(
  "a small rise is not",
  resolveState(row({ pc: 2e-6 }), prior({ pc: 1.5e-6 })) === "watching",
  `below ${ESCALATION_FACTOR}x`,
);
check(
  "falling away from ACTIONABLE is STOOD DOWN",
  resolveState(row({ pc: WATCH_THRESHOLD_PC / 100 }), prior({ state: "actionable", pc: 1e-4 })) ===
    "stood-down",
  "was raised, now below the watch band",
);
check(
  "a conjunction that was never raised never stands down",
  resolveState(row({ pc: 1e-12 }), prior({ state: "watching", pc: 1e-11 })) === "watching",
  "quiet rows do not announce calming down",
);

// Leaving the board announces itself rather than vanishing.
const priorMap = new Map<string, PriorView>([["gone", prior({ state: "watching", pc: 1e-7 })]]);
const diff = diffRun([], priorMap);
check(
  "a conjunction leaving the window is closed out",
  diff.transitions.length === 1 && diff.transitions[0].to === "resolved",
  "silent disappearance is indistinguishable from a bug",
);

// A steady row should not re-announce every run, or the feed becomes the board.
const steadyPrior = new Map<string, PriorView>([["c1", prior({ state: "watching", pc: 1e-8 })]]);
const steadyDiff = diffRun([row()], steadyPrior);
check(
  "an unchanged row produces no news",
  steadyDiff.transitions.length === 0,
  "the feed stays a list of changes",
);

// ...but one that still needs a decision must keep saying so.
const loudPrior = new Map<string, PriorView>([["c1", prior({ state: "actionable", pc: 1e-4 })]]);
const loudDiff = diffRun([row({ pc: 1e-4 })], loudPrior);
check(
  "an ACTIONABLE row re-announces every run",
  loudDiff.transitions.length === 1,
  "a standing decision is not old news",
);

// ---------------------------------------------------------------------------
// 4. The burn lifecycle, including the path the scenario never takes.
// ---------------------------------------------------------------------------
console.log();
console.log("=== manoeuvre status ===");

const mnv = (over: Partial<ManeuverRecord> = {}): ManeuverRecord => ({
  id: "mnv-c1",
  conjunctionId: "c1",
  assetId: 1,
  assetCallSign: "SKY-1",
  status: "proposed",
  proposedAtEpochMin: 100,
  committedAtEpochMin: null,
  executedAtEpochMin: null,
  cancelledAtEpochMin: null,
  burnMin: 2000,
  dvMps: 0.01,
  pcAtProposal: 5e-5,
  pcAtCommit: null,
  pcLatest: 5e-5,
  afterPc: 1e-7,
  missionLoss: 0,
  reassignments: [],
  note: "",
  ...over,
});

// Well before the deadline, nothing happens.
check(
  "a proposal holds before its deadline",
  advanceManeuver(mnv(), 200, "actionable", 5e-5).record.status === "proposed",
  `deadline is burn - ${COMMIT_LEAD_MIN / 60} h`,
);

// THE PATH THE SCENARIO NEVER TAKES: stood down while still cancellable.
const cancelled = advanceManeuver(mnv(), 500, "stood-down", 1e-9);
check(
  "standing down before commit cancels the burn",
  cancelled.record.status === "cancelled" && cancelled.record.cancelledAtEpochMin === 500,
  "fuel not spent",
);

// At the deadline it locks.
const committed = advanceManeuver(mnv(), 2000 - COMMIT_LEAD_MIN, "actionable", 4e-5);
check(
  "reaching the deadline commits",
  committed.record.status === "committed" && committed.record.pcAtCommit === 4e-5,
  "and records what was known at that moment",
);

// Once committed, a stand-down no longer saves the fuel.
const lateStandDown = advanceManeuver(committed.record, 1900, "stood-down", 1e-12);
check(
  "a stand-down after commit does not un-commit",
  lateStandDown.record.status === "committed",
  "the command load is already built",
);

// It flies, and the log says plainly that hindsight disagreed.
const executed = advanceManeuver(committed.record, 2000, "stood-down", 1e-12);
check(
  "the burn executes at burn time",
  executed.record.status === "executed" && executed.record.executedAtEpochMin === 2000,
  "",
);
check(
  "hindsight is recorded, not hidden",
  /not needed in hindsight/.test(executed.record.note),
  "correct at commit, unnecessary after",
);

// Terminal is terminal.
const afterExecuted = advanceManeuver(executed.record, 3000, "actionable", 9e-5);
check(
  "an executed burn cannot be un-flown",
  afterExecuted.record.status === "executed",
  "later information does not rewrite what happened",
);
const afterCancelled = advanceManeuver(cancelled.record, 3000, "actionable", 9e-5);
check(
  "a cancelled burn is not resurrected",
  afterCancelled.record.status === "cancelled",
  "a fresh climb deserves its own decision",
);

// ---------------------------------------------------------------------------
// 5. End to end on the real scenario.
// ---------------------------------------------------------------------------
console.log();
console.log("=== end to end ===");

let state = emptyMonitorState();
const seen = new Set<ConjunctionState>();
let transitionTotal = 0;
for (const e of epochSchedule(30)) {
  const step = stepMonitor(e, state);
  state = step.state;
  transitionTotal += step.record.transitions.length;
  for (const c of step.record.conjunctions) seen.add(c.state);
}
console.log(`  states reached: ${[...seen].sort().join(", ")}`);
check(
  "the scenario exercises the state machine",
  seen.has("new") && seen.has("watching") && seen.has("actionable"),
  `${transitionTotal} transitions across 97 runs`,
);
check(
  "a burn was tracked to a terminal state",
  [...state.maneuvers.values()].some((m) => m.status === "executed" || m.status === "cancelled"),
  [...state.maneuvers.values()].map((m) => `${m.assetCallSign} ${m.status}`).join(", ") || "none",
);

rmSync(scratch, { recursive: true, force: true });

console.log();
if (fail > 0) {
  console.log(`${fail} check(s) failed.`);
  process.exit(1);
}
console.log("stage 11 ok — history persists, states follow the numbers, burns are tracked to the end");
