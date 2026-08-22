/**
 * The live monitor.
 *
 * Walks the scenario clock forward on a wall-clock interval, running one
 * assessment per step and appending it to the log. This is the thing that
 * makes the system a monitor rather than a report: the board advances on its
 * own, events arrive, states change, and a burn is followed from proposal to
 * execution while somebody watches.
 *
 * Scenario time is compressed against wall time so three days of orbital
 * mechanics can be watched in a few minutes. The compression is presentation
 * only — every number produced is identical to the same epoch computed offline
 * by `npm run replay`, because a run depends on its epoch and nothing else.
 *
 *   npm run monitor                     30 min steps every 3 s
 *   npm run monitor -- --step 15        finer steps
 *   npm run monitor -- --every 1000     faster wall clock
 *   npm run monitor -- --fresh          discard existing history first
 *
 * Resumes from the existing log by default, so a restart continues the story
 * rather than re-announcing every conjunction as new.
 */
import { epochSchedule } from "../lib/runner.ts";
import { tickAndAppend, resumeFrom, emptyMonitorState } from "../lib/monitor.ts";
import { readRuns, replaceLog, RUN_LOG_PATH } from "../lib/store.ts";
import { STATE_LABEL } from "../lib/lifecycle.ts";
import { MANEUVER_STATUS_LABEL } from "../lib/maneuver-status.ts";
import { clockLabel } from "../lib/time.ts";

function flag(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = Number(process.argv[i + 1]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

const stepMin = flag("step", 30);
const everyMs = flag("every", 3000);
const fresh = process.argv.includes("--fresh");

if (fresh) replaceLog([]);

const epochs = epochSchedule(stepMin);
let state = fresh ? emptyMonitorState() : resumeFrom(readRuns());
let index = state.runCount;

if (index >= epochs.length) {
  console.log(`history is already complete (${index} runs). Use --fresh to start over.`);
  process.exit(0);
}

console.log(`monitor: ${epochs.length - index} runs remaining, ${stepMin} min steps every ${everyMs} ms`);
console.log(`appending to ${RUN_LOG_PATH}`);
if (index > 0) console.log(`resuming from run ${index}`);
console.log();

let stopping = false;
process.on("SIGINT", () => {
  stopping = true;
  console.log("\nstopping after this tick.");
});

/** Colourless severity mark, so the line reads in any terminal. */
function mark(state: string): string {
  switch (state) {
    case "actionable":
      return "!!";
    case "escalating":
      return "^ ";
    case "new":
      return "+ ";
    case "stood-down":
      return "v ";
    case "resolved":
      return "- ";
    default:
      return "  ";
  }
}

const timer = setInterval(() => {
  if (stopping || index >= epochs.length) {
    clearInterval(timer);
    const done = index >= epochs.length;
    console.log();
    console.log(done ? `complete — ${index} runs in the log.` : `stopped at run ${index}.`);
    process.exit(0);
  }

  const epochMin = epochs[index];
  const step = tickAndAppend(epochMin, state);
  state = step.state;
  index++;

  const r = step.record;
  const worst = [...r.conjunctions].sort((a, b) => b.pc - a.pc)[0];
  const head =
    `${r.runId}  ${clockLabel(epochMin).padEnd(18)}` +
    ` ${String(r.conjunctions.length).padStart(2)} tracked` +
    ` ${String(r.counts.critical).padStart(2)} critical`;

  const tail = worst
    ? `  worst Pc ${worst.pc.toExponential(2)} ${STATE_LABEL[worst.state]}`
    : "  board clear";
  console.log(head + tail);

  // Only news, so the stream stays readable while it runs.
  for (const t of r.transitions) {
    if (t.to === "watching") continue;
    console.log(`      ${mark(t.to)} ${t.note}`);
  }

  for (const m of r.maneuvers) {
    if (m.committedAtEpochMin === epochMin || m.executedAtEpochMin === epochMin || m.cancelledAtEpochMin === epochMin) {
      console.log(`      >> ${m.assetCallSign} burn ${MANEUVER_STATUS_LABEL[m.status]} — ${m.note}`);
    }
  }
}, everyMs);
