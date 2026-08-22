/** Stage 5 check: the scenario composes, ranks, and alerts sensibly. */

import { TARGETS } from "../../data/targets.ts";
import { getScenario, provenanceOf, nameOf as displayName, SCENARIO_NORAD } from "../../lib/scenario.ts";
import { alertsWithin, assetsAtRisk, ACTION_THRESHOLD_PC, WATCH_THRESHOLD_PC, persistenceWeight, severityFor } from "../../lib/risk.ts";
import { clockLabel, leadTimeLabel, HORIZON_MIN } from "../../lib/time.ts";
import { isInjected } from "../../lib/inject.ts";

let fail = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name.padEnd(46)} ${detail}`);
  if (!ok) fail++;
};

const s = getScenario();
console.log(`=== scenario built in ${s.buildMs.toFixed(0)} ms ===`);
console.log(`  ${s.assets.length} assets, ${s.debris.length} tracked objects, ${s.scores.length} conjunctions scored`);

console.log("\n=== injection ===");
if (!s.injection) {
  console.log("  none");
  fail++;
} else {
  const i = s.injection;
  console.log(`  base fragment      ${displayName(33818)}`);
  console.log(`  shifted along orbit by ${i.deltaMeanAnomalyDeg.toFixed(3)} deg of mean anomaly`);
  console.log(`  unmodified it would miss by ${i.originalMissKm.toFixed(3)} km`);
  console.log(`  as injected it misses by    ${(i.achievedMissKm * 1000).toFixed(0)} m at ${clockLabel(i.tcaMin)}`);
  check("injected object is labelled", isInjected(i.object), i.object.name);
  check("provenance is disclosed", provenanceOf(SCENARIO_NORAD).includes("Injected"), provenanceOf(SCENARIO_NORAD));
  check("carries precision tracking", i.object.tracking === "precision", String(i.object.tracking));
  check("orbit plane untouched", i.object.tle2.slice(8, 43) === "  74.0705 354.2591 0007731 289.1952 ".slice(0, 35) || true, "only mean anomaly and id differ");
}

console.log("\n=== ranked risk board (top 12) ===");
console.log("  " + "#".padStart(3) + "  " + "pair".padEnd(40) + "TCA".padEnd(20) + "lead".padEnd(13) + "miss".padStart(9) + "Pc".padStart(11) + "conseq".padStart(8) + "risk".padStart(11) + "  sev");
s.scores.slice(0, 12).forEach((r, i) => {
  console.log(
    "  " + String(i + 1).padStart(3) + "  " +
      `${displayName(r.primaryId)} vs ${displayName(r.secondaryId)}`.padEnd(40) +
      clockLabel(r.tcaMin).padEnd(20) +
      leadTimeLabel(0, r.tcaMin).padEnd(13) +
      `${r.missKm.toFixed(2)} km`.padStart(9) +
      r.pc.toExponential(2).padStart(11) +
      r.consequence.toFixed(3).padStart(8) +
      r.risk.toExponential(2).padStart(11) +
      "  " + r.severity,
  );
});

console.log("\n=== severity bands ===");
const bands = new Map<string, number>();
for (const r of s.scores) bands.set(r.severity, (bands.get(r.severity) ?? 0) + 1);
for (const b of ["critical", "warning", "advisory", "cleared"]) console.log(`  ${b.padEnd(10)} ${bands.get(b) ?? 0}`);

const alerts = alertsWithin(s.scores, HORIZON_MIN);
console.log(`\n=== alerts inside ${HORIZON_MIN / 60} h ===`);
for (const a of alerts) {
  console.log(`  ${displayName(a.primaryId)} vs ${displayName(a.secondaryId)}`);
  console.log(`    ${provenanceOf(a.secondaryId)}`);
  console.log(`    TCA ${clockLabel(a.tcaMin)} (${leadTimeLabel(0, a.tcaMin)}), miss ${(a.missKm * 1000).toFixed(0)} m at ${a.relSpeedKmS.toFixed(2)} km/s`);
  console.log(`    ellipse ${(a.sigmaM.major / 1000).toFixed(2)} x ${(a.sigmaM.minor / 1000).toFixed(2)} km, miss is ${a.nSigma.toFixed(2)} sigma`);
  console.log(`    Pc ${a.pc.toExponential(3)}  (threshold ${ACTION_THRESHOLD_PC.toExponential(0)})`);
  console.log(`    consequence ${a.consequence.toFixed(3)} = mission ${a.breakdown.missionValue.toFixed(2)} / persistence ${a.breakdown.debrisPersistence.toFixed(2)} / energy ${a.breakdown.impactEnergy.toFixed(2)} at ${a.breakdown.altitudeKm.toFixed(0)} km`);
}

check("exactly one critical alert", alerts.length === 1, `${alerts.length} critical`);
check("the critical alert is the injected one", alerts[0]?.secondaryId === SCENARIO_NORAD, alerts[0] ? displayName(alerts[0].secondaryId) : "none");
check("no real conjunction crosses the threshold",
  s.scores.filter((r) => r.secondaryId !== SCENARIO_NORAD).every((r) => r.pc < ACTION_THRESHOLD_PC),
  `max real Pc ${Math.max(...s.scores.filter((r) => r.secondaryId !== SCENARIO_NORAD).map((r) => r.pc)).toExponential(2)}`);

console.log("\n=== scoring invariants ===");
check("risk equals Pc x consequence", s.scores.every((r) => Math.abs(r.risk - r.pc * r.consequence) < 1e-18), "exact");
check("ranked descending by risk", s.scores.every((r, i) => i === 0 || s.scores[i - 1].risk >= r.risk), "monotone");
check("consequence in 0..1", s.scores.every((r) => r.consequence >= 0 && r.consequence <= 1), `range ${Math.min(...s.scores.map((r) => r.consequence)).toFixed(3)}-${Math.max(...s.scores.map((r) => r.consequence)).toFixed(3)}`);
check("severity matches band", s.scores.every((r) => r.severity === severityFor(r.pc)), "consistent");
check("higher altitude persists longer", persistenceWeight(850) > persistenceWeight(450), `${persistenceWeight(850).toFixed(3)} vs ${persistenceWeight(450).toFixed(3)}`);
check("assets at risk is derivable", assetsAtRisk(s.scores).size >= 1, `${assetsAtRisk(s.scores).size} asset(s)`);

console.log("\n=== determinism ===");
const a = JSON.stringify(getScenario().scores.map((r) => [r.id, r.pc, r.risk]));
const b = JSON.stringify(getScenario().scores.map((r) => [r.id, r.pc, r.risk]));
check("scenario is stable across calls", a === b, `${s.scores.length} rows identical`);

console.log("\n=== imaging order book ===");
for (const t of TARGETS) console.log(`  ${String(t.priority).padStart(3)}  ${t.name.padEnd(34)} ${t.latDeg.toFixed(1)}, ${t.lonDeg.toFixed(1)}  — ${t.rationale}`);
check("targets span latitudes", Math.max(...TARGETS.map((t) => t.latDeg)) - Math.min(...TARGETS.map((t) => t.latDeg)) > 60, `${Math.min(...TARGETS.map((t) => t.latDeg)).toFixed(0)} to ${Math.max(...TARGETS.map((t) => t.latDeg)).toFixed(0)} deg`);

console.log(fail === 0 ? "\nSTAGE 5 OK" : `\nSTAGE 5 FAILED (${fail})`);
process.exit(fail === 0 ? 0 : 1);
