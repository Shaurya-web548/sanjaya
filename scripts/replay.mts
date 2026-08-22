/**
 * Rebuild the run log from scratch.
 *
 * Every run is a pure function of its epoch, so the whole history can be
 * regenerated exactly. That is what makes a committed log honest: it is a
 * cache of something reproducible rather than a recording nobody can check.
 * Run this and diff the result against the committed file to verify it.
 *
 *   npm run replay              default 30 min steps
 *   npm run replay -- 15        15 min steps
 */
import { epochSchedule } from "../lib/runner.ts";
import { replay } from "../lib/monitor.ts";
import { replaceLog, RUN_LOG_PATH } from "../lib/store.ts";
import { STATE_LABEL } from "../lib/lifecycle.ts";
import { clockLabel } from "../lib/time.ts";

const stepMin = Number(process.argv[2] ?? 30);
if (!Number.isFinite(stepMin) || stepMin <= 0) {
  console.error(`bad step: ${process.argv[2]}`);
  process.exit(1);
}

const epochs = epochSchedule(stepMin);
console.log(`replaying ${epochs.length} runs at ${stepMin} min steps...`);

const t0 = performance.now();
const records = replay(epochs);
const ms = performance.now() - t0;

replaceLog(records);

const transitions = records.reduce((n, r) => n + r.transitions.length, 0);
const stateTally = new Map<string, number>();
for (const r of records) {
  for (const t of r.transitions) {
    stateTally.set(t.to, (stateTally.get(t.to) ?? 0) + 1);
  }
}

console.log(`wrote ${records.length} runs to ${RUN_LOG_PATH}`);
console.log(`${transitions} transitions in ${ms.toFixed(0)} ms (${(ms / records.length).toFixed(1)} ms/run)`);
console.log();
console.log("transitions by state:");
for (const [state, n] of [...stateTally].sort((a, b) => b[1] - a[1])) {
  const label = STATE_LABEL[state as keyof typeof STATE_LABEL] ?? state.toUpperCase();
  console.log(`  ${label.padEnd(12)} ${String(n).padStart(4)}`);
}

const finalManeuvers = records[records.length - 1]?.maneuvers ?? [];
if (finalManeuvers.length) {
  console.log();
  console.log("manoeuvres:");
  for (const m of finalManeuvers) {
    console.log(
      `  ${m.assetCallSign.padEnd(8)} ${m.status.toUpperCase().padEnd(10)} burn ${clockLabel(m.burnMin)}  ${Math.abs(m.dvMps * 1000).toFixed(0)} mm/s`,
    );
    console.log(`    ${m.note}`);
  }
}
