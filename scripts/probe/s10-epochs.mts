/**
 * Stage 10 check: does a second look actually differ, and does it differ for
 * the right reason?
 *
 * This is the load-bearing check for everything built on top of it. Run
 * history, state-aware re-alerting and the trend view are only worth having if
 * consecutive runs genuinely disagree. If they returned identical rows the
 * honest answer to "is this dynamic or just a rerun?" would be "just a rerun",
 * and the right thing to do would be to say so rather than ship a log of
 * twenty identical lines.
 *
 * Four things have to hold.
 *
 *   1. Epoch 0 reproduces the frozen scenario exactly. The epoch model is
 *      additive, not a rewrite, and every previously committed number must
 *      survive it.
 *   2. The error ellipse shrinks as epochs advance, because tracking updates
 *      arrive and the propagation span to a fixed event gets shorter.
 *   3. Probability therefore moves — and moves in the shape conjunction
 *      assessment actually produces, rising as the ellipse concentrates onto a
 *      real close approach.
 *   4. The window rolls: events enter it, are seen repeatedly, and leave.
 *
 * And the whole thing must stay deterministic: two runs at the same epoch have
 * to agree exactly, or a difference between two runs at different epochs
 * proves nothing.
 */
import { getScenario } from "../../lib/scenario.ts";
import { runAt, scoreAtEpoch, epochSchedule, LOOKAHEAD_MIN } from "../../lib/runner.ts";
import { ACTION_THRESHOLD_PC, WATCH_THRESHOLD_PC } from "../../lib/risk.ts";
import { CADENCE_MIN, lastOdMin, updateCount } from "../../lib/observation.ts";
import { clockLabel } from "../../lib/time.ts";
import { nameOf } from "../../lib/scenario.ts";

let fail = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name.padEnd(46)} ${detail}`);
  if (!ok) fail++;
};

const s = getScenario();

// ---------------------------------------------------------------------------
// 1. Epoch 0 is the frozen scenario, unchanged.
// ---------------------------------------------------------------------------
console.log("=== epoch 0 reproduces the frozen scenario ===");

const atZero = scoreAtEpoch(0, s);
let worstDrift = 0;
for (const a of atZero) {
  const original = s.scores.find((x) => x.id === a.id);
  if (!original) continue;
  const d = original.pc === 0 ? Math.abs(a.pc) : Math.abs(a.pc - original.pc) / original.pc;
  worstDrift = Math.max(worstDrift, d);
}
check(
  "every probability identical at epoch 0",
  worstDrift < 1e-12,
  `${atZero.length} conjunctions, worst drift ${worstDrift.toExponential(2)}`,
);

// ---------------------------------------------------------------------------
// 2. Determinism.
// ---------------------------------------------------------------------------
const twiceA = runAt(600, { scenario: s });
const twiceB = runAt(600, { scenario: s });
check(
  "same epoch gives the same answer",
  JSON.stringify(twiceA.active.map((r) => [r.id, r.pc])) ===
    JSON.stringify(twiceB.active.map((r) => [r.id, r.pc])),
  `${twiceA.active.length} active rows compared`,
);

// ---------------------------------------------------------------------------
// 3. Tracking cadence.
// ---------------------------------------------------------------------------
console.log();
console.log("=== observation cadence ===");
console.log(
  `  owner ${CADENCE_MIN.owner} min · precision ${CADENCE_MIN.precision} min · tle ${CADENCE_MIN.tle} min`,
);
check(
  "no refresh has happened at epoch 0",
  updateCount("tle", 0) === 0 && updateCount("owner", 0) === 0,
  "which is why epoch 0 is unchanged",
);
check(
  "our own satellites refresh fastest",
  CADENCE_MIN.owner < CADENCE_MIN.precision && CADENCE_MIN.precision < CADENCE_MIN.tle,
  "owner < precision < tle",
);
// A determination never lands after the epoch that asked for it.
let causal = true;
for (const e of [0, 100, 400, 900, 2000, 3600]) {
  for (const src of ["tle", "precision", "owner"] as const) {
    if (lastOdMin(src, -1000, e) > e) causal = false;
  }
}
check("no determination lands in the future", causal, "checked across 6 epochs, 3 sources");

// ---------------------------------------------------------------------------
// 4. The ellipse tightens, and probability moves.
// ---------------------------------------------------------------------------
console.log();
console.log("=== the alert, watched across epochs ===");

/**
 * Follow the scenario conjunction, which is the one the demo turns on.
 *
 * It is deliberately NOT looked up via the epoch-0 alert: at epoch 0 its
 * closest approach is 26.8 h away and the lookahead is 24 h, so it is not on
 * the board yet. That is the correct behaviour and it is also the more useful
 * one — the event arrives into the window partway through the run, which is
 * exactly the transition the NEW state exists to mark. An earlier version of
 * this probe assumed the alert was present from the first run and reported
 * nothing to follow.
 */
const injectedNorad = s.injection?.object.noradId;
const alertId = s.scores.find((x) => x.secondaryId === injectedNorad)?.id ?? null;
if (!alertId) {
  console.log("  no scenario conjunction found — nothing to follow");
  process.exit(1);
}

const epochs = [0, 180, 360, 540, 720, 900, 1080, 1260, 1440, 1560];
console.log();
console.log(
  `  ${"epoch".padStart(6)} ${"clock".padEnd(18)} ${"lead".padStart(9)} ${"ellipse major".padStart(14)} ${"Pc".padStart(11)} ${"upd".padStart(4)}  state`,
);

const track: { epochMin: number; pc: number; sigma: number; lead: number }[] = [];
for (const e of epochs) {
  const r = runAt(e, { scenario: s });
  const row = r.all.find((x) => x.id === alertId);
  if (!row) continue;
  const inWindow = row.leadMin >= 0 && row.leadMin <= LOOKAHEAD_MIN;
  const state =
    row.leadMin < 0
      ? "elapsed"
      : !inWindow
        ? "beyond window"
        : row.pc >= ACTION_THRESHOLD_PC
          ? "ACTIONABLE"
          : row.pc >= WATCH_THRESHOLD_PC
            ? "watching"
            : "quiet";
  if (inWindow) track.push({ epochMin: e, pc: row.pc, sigma: row.sigmaMajorM, lead: row.leadMin });
  console.log(
    `  ${String(e).padStart(6)} ${clockLabel(e).padEnd(18)} ${(row.leadMin / 60).toFixed(1).padStart(7)} h ${(row.sigmaMajorM / 1000).toFixed(2).padStart(11)} km ${row.pc.toExponential(2).padStart(11)} ${String(row.updates).padStart(4)}  ${state}`,
  );
}

console.log();
const shrank = track.length > 1 && track[track.length - 1].sigma < track[0].sigma;
check(
  "error ellipse tightens with tracking",
  shrank,
  track.length > 1
    ? `${(track[0].sigma / 1000).toFixed(2)} km -> ${(track[track.length - 1].sigma / 1000).toFixed(2)} km`
    : "insufficient samples",
);

const pcs = track.map((t) => t.pc);
const spread = Math.max(...pcs) / Math.max(Math.min(...pcs), Number.MIN_VALUE);
check(
  "probability actually moves between runs",
  spread > 1.5,
  `${pcs.length} in-window looks, Pc spans ${spread.toFixed(1)}x`,
);

// ---------------------------------------------------------------------------
// 5. The window rolls.
// ---------------------------------------------------------------------------
console.log();
console.log("=== the board changes between runs ===");

const sched = epochSchedule(30);
console.log(`  ${sched.length} epochs at 30 min steps, ${LOOKAHEAD_MIN / 60} h lookahead`);

let entered = 0;
let left = 0;
let identicalPairs = 0;
let comparedPairs = 0;
let prevIds = new Set<string>();
let prevSig = "";
const sample = sched.filter((_, i) => i % 4 === 0);
for (const e of sample) {
  const r = runAt(e, { scenario: s });
  const ids = new Set(r.active.map((x) => x.id));
  const sig = r.active.map((x) => `${x.id}:${x.pc.toExponential(6)}`).join("|");
  if (prevSig !== "") {
    for (const id of ids) if (!prevIds.has(id)) entered++;
    for (const id of prevIds) if (!ids.has(id)) left++;
    comparedPairs++;
    if (sig === prevSig) identicalPairs++;
  }
  prevSig = sig;
  prevIds = ids;
}
check(
  "conjunctions enter and leave the window",
  entered > 0 && left > 0,
  `${entered} entered, ${left} left across ${sample.length} sampled runs`,
);

/**
 * Most consecutive runs differ — but not all of them, and demanding that they
 * all did would be demanding the wrong thing.
 *
 * Uncertainty is a function of the span since the last orbit determination.
 * Between two determinations that span is fixed, so two runs taken in the same
 * gap with no event crossing the window boundary genuinely produce identical
 * numbers. That is the model being consistent, not the loop being asleep: an
 * operator who refreshes the board twice in an hour and no new tracking has
 * landed should see the same board.
 */
check(
  "the board moves, without pretending to move",
  identicalPairs < comparedPairs / 2,
  `${comparedPairs - identicalPairs} of ${comparedPairs} consecutive pairs differ; the rest fall between tracking updates`,
);

// ---------------------------------------------------------------------------
// 6. Refinement is not one-directional.
// ---------------------------------------------------------------------------
console.log();
console.log("=== which way do conjunctions refine? ===");

const early = runAt(180, { scenario: s });
const late = runAt(1500, { scenario: s });
let rose = 0;
let fell = 0;
let steady = 0;
for (const a of early.all) {
  const b = late.all.find((x) => x.id === a.id);
  if (!b || a.pc <= 0 || b.pc <= 0) continue;
  const ratio = b.pc / a.pc;
  if (ratio > 2) rose++;
  else if (ratio < 0.5) fell++;
  else steady++;
}
console.log(`  ${rose} rose · ${fell} fell · ${steady} held steady, epoch 180 -> 1500`);
console.log("  (most conjunctions refine away — which is exactly why alert fatigue exists)");
check(
  "refinement moves both ways",
  rose > 0 && fell > 0,
  `${rose} escalated, ${fell} de-escalated`,
);

// ---------------------------------------------------------------------------
// 6. Cost.
// ---------------------------------------------------------------------------
console.log();
console.log("=== cost of a tick ===");
const t = performance.now();
for (const e of sample) runAt(e, { scenario: s });
const perRun = (performance.now() - t) / sample.length;
console.log(`  ${perRun.toFixed(1)} ms per run, screening reused across all of them`);
check("a tick is cheap enough to loop", perRun < 500, `${perRun.toFixed(1)} ms`);

console.log();
if (fail > 0) {
  console.log(`${fail} check(s) failed.`);
  process.exit(1);
}
console.log("stage 10 ok — runs differ, and they differ because knowledge improved");
