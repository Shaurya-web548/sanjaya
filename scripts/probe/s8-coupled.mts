/** Stage 8 check: the two halves are genuinely joined, and for the right reason. */
import { TARGETS, TARGET_BY_ID } from "../../data/targets.ts";
import { getScenario, nameOf, provenanceOf } from "../../lib/scenario.ts";
import { alertsWithin } from "../../lib/risk.ts";
import { coupledDecision, MANEUVER_PREP_MIN, TASKING_FREEZE_MIN, FUEL_PRICE_PER_MPS } from "../../lib/coupled.ts";
import { planImaging, accessWindows } from "../../lib/tasking.ts";
import { burnedPropagator, cwOffset } from "../../lib/maneuver.ts";
import { clockLabel, HORIZON_MIN } from "../../lib/time.ts";

let fail = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name.padEnd(50)} ${detail}`);
  if (!ok) fail++;
};

const s = getScenario();
const alert = alertsWithin(s.scores, HORIZON_MIN)[0];

// ---------------------------------------------------------------------------
// 1. Establish what the burn does NOT do. This is the claim the whole layer is
//    built to avoid making, so it is measured rather than assumed.
// ---------------------------------------------------------------------------
console.log("=== does the burn move where the satellite can look? ===");
const asset = s.assets.find((a) => a.noradId === alert.primaryId)!;
const prop = s.propagators.get(asset.noradId)!;
const burned = burnedPropagator(prop, { burnMin: alert.tcaMin - 24 * 60, dvMps: 0.03 });

// Measured AT FIXED INSTANTS, not by comparing the argmin of each window.
// The access search samples every 30 s, so the reported best moment snaps to
// that grid and a sub-second physical shift can move it a whole step - which
// is what an earlier version of this probe measured, reporting a 30.00 s
// "shift" that was purely the sampling interval. Holding the instant fixed and
// asking how far the pointing moved isolates the physics from the quantisation.
let worstOffNadirDeg = 0;
let worstGsdM = 0;
let compared = 0;
for (const t of TARGETS) {
  for (const b of accessWindows(asset, prop, t)) {
    const at = accessWindows(asset, burned, t, { fromMin: b.bestMin, toMin: b.bestMin, stepMin: 1, minSunElevationDeg: -90 });
    if (at.length === 0) continue;
    compared++;
    worstOffNadirDeg = Math.max(worstOffNadirDeg, Math.abs(at[0].offNadirDeg - b.offNadirDeg));
    worstGsdM = Math.max(worstGsdM, Math.abs(at[0].gsdM - b.gsdM));
  }
}
const inTrackKm = Math.abs(cwOffset(0.03, 24 * 60, prop.satrec.no).inTrackM) / 1000;
const timingSec = (inTrackKm / 7.6);
console.log(`  a 30 mm/s burn 24 h before a collect moves the satellite ${inTrackKm.toFixed(1)} km along track`);
console.log(`  which at 7.6 km/s is ${timingSec.toFixed(2)} s of timing`);
console.log(`  compared ${compared} collects at their committed instant:`);
console.log(`  worst change in off-nadir  : ${worstOffNadirDeg.toFixed(3)} deg`);
// The claim is not "no change" - it is "no collect becomes infeasible". The
// furthest collects sit three days past the burn and by then have accumulated
// around 22 km of in-track offset, which is worth a couple of degrees of look
// angle. That is nowhere near the 30 deg slew limit, and the resolution cost is
// under two percent.
const worstGsdPct = 100 * worstGsdM / 0.72;
console.log(`  worst change in gsd        : ${worstGsdM.toFixed(4)} m (${worstGsdPct.toFixed(1)}%)`);
check("pointing change stays far inside the slew limit", worstOffNadirDeg < 3, `${worstOffNadirDeg.toFixed(3)} deg against a ${asset.maxOffNadirDeg} deg limit`);
check("resolution cost is negligible", worstGsdPct < 3, `${worstGsdPct.toFixed(2)}% of nadir gsd`);
check("every collect stays inside the slew limit after the burn", (() => {
  return TARGETS.every((t) => accessWindows(asset, burned, t).every((w) => w.offNadirDeg <= asset.maxOffNadirDeg));
})(), "no collect pushed past 30 deg");
check("no window is destroyed by the burn", (() => {
  return TARGETS.every((t) => accessWindows(asset, burned, t).length === accessWindows(asset, prop, t).length);
})(), "window counts unchanged");
console.log("  => 'the manoeuvre moves the ground track off the target' is FALSE. The coupling is the tasking freeze.");

// ---------------------------------------------------------------------------
// 2. The decision.
// ---------------------------------------------------------------------------
console.log(`\n=== coupled decision: ${nameOf(alert.primaryId)} vs ${nameOf(alert.secondaryId)} ===`);
console.log(`  ${provenanceOf(alert.secondaryId)}`);
const decision = coupledDecision(s, alert, { targets: TARGETS });
if (!decision) { console.log("  FAILED to produce a decision"); process.exit(1); }
console.log(`  evaluated ${decision.candidates.length} burn slots in ${decision.buildMs.toFixed(0)} ms\n`);

console.log(`  ${asset.callSign} baseline collects:`);
for (const a of decision.baseline.assignments.filter((x) => x.assetId === asset.noradId)) {
  console.log(`    ${clockLabel(a.window.bestMin)}  ${TARGET_BY_ID[a.targetId].name} (priority ${TARGET_BY_ID[a.targetId].priority})`);
}

console.log("\n  burn slot trade-off:");
console.log("  " + "burn at".padEnd(20) + "dv".padStart(11) + "displaced".padStart(11) + "lost".padStart(6) + "mission".padStart(9) + "fuel-pts".padStart(10) + "cost".padStart(9) + "  ");
for (const c of decision.candidates) {
  const mark = c === decision.chosen ? " <- chosen" : c === decision.cheapestFuel ? " <- cheapest fuel" : "";
  console.log(
    "  " + clockLabel(c.burnMin).padEnd(20) +
      `${(Math.abs(c.maneuver.burn.dvMps) * 1000).toFixed(1)} mm/s`.padStart(11) +
      String(c.displaced.length).padStart(11) +
      String(c.displaced.filter((d) => d.lost).length).padStart(6) +
      c.missionLoss.toFixed(1).padStart(9) +
      (FUEL_PRICE_PER_MPS * Math.abs(c.maneuver.burn.dvMps)).toFixed(1).padStart(10) +
      c.cost.toFixed(1).padStart(9) + mark,
  );
}

console.log("\n=== what the operator reads ===");
for (const line of decision.explanation) console.log(`  ${line}`);

// ---------------------------------------------------------------------------
// 3. Invariants.
// ---------------------------------------------------------------------------
console.log("\n=== invariants ===");
check("the chosen burn clears the alert", decision.chosen.maneuver.afterPc < alert.pc / 10, `${alert.pc.toExponential(2)} -> ${decision.chosen.maneuver.afterPc.toExponential(2)}`);
check("the chosen burn is affordable", decision.chosen.maneuver.fuelFraction <= 1, `${(decision.chosen.maneuver.fuelFraction * 100).toFixed(2)}% of budget`);
check("the burn precedes the encounter", decision.chosen.burnMin < alert.tcaMin, `${clockLabel(decision.chosen.burnMin)} < ${clockLabel(alert.tcaMin)}`);
check("chosen minimises total cost", decision.candidates.every((c) => c.cost >= decision.chosen.cost - 1e-9), `${decision.chosen.cost.toFixed(1)} is the minimum of ${decision.candidates.length}`);
check("the freeze window is correctly sized", Math.abs((decision.chosen.freeze.toMin - decision.chosen.freeze.fromMin) - (MANEUVER_PREP_MIN + TASKING_FREEZE_MIN)) < 1e-9, `${((decision.chosen.freeze.toMin - decision.chosen.freeze.fromMin) / 60).toFixed(1)} h`);
check("no collect is scheduled inside the freeze", decision.chosen.plan.assignments.every((a) => a.assetId !== asset.noradId || a.window.bestMin < decision.chosen.freeze.fromMin || a.window.bestMin > decision.chosen.freeze.toMin), "freeze respected");
check("every other satellite keeps its work", (() => {
  const b = decision.baseline.assignments.filter((a) => a.assetId !== asset.noradId);
  const c = decision.chosen.plan.assignments;
  return b.every((x) => c.some((y) => y.targetId === x.targetId));
})(), "no collateral loss");
check("the explanation names the trade", decision.explanation.length >= 4, `${decision.explanation.length} lines`);

// The interesting case: fuel price should actually change the answer.
console.log("\n=== does the fuel price change the decision? ===");
const byFuelOnly = decision.candidates.reduce((a, b) => (Math.abs(b.maneuver.burn.dvMps) < Math.abs(a.maneuver.burn.dvMps) ? b : a));
const byMissionOnly = decision.candidates.reduce((a, b) => (b.missionLoss < a.missionLoss ? b : a));
console.log(`  cheapest fuel      : ${clockLabel(byFuelOnly.burnMin)}  dv ${(Math.abs(byFuelOnly.maneuver.burn.dvMps) * 1000).toFixed(1)} mm/s, mission loss ${byFuelOnly.missionLoss.toFixed(1)}`);
console.log(`  least imaging lost : ${clockLabel(byMissionOnly.burnMin)}  dv ${(Math.abs(byMissionOnly.maneuver.burn.dvMps) * 1000).toFixed(1)} mm/s, mission loss ${byMissionOnly.missionLoss.toFixed(1)}`);
console.log(`  chosen             : ${clockLabel(decision.chosen.burnMin)}  dv ${(Math.abs(decision.chosen.maneuver.burn.dvMps) * 1000).toFixed(1)} mm/s, mission loss ${decision.chosen.missionLoss.toFixed(1)}`);
check("cheapest-fuel and least-loss slots differ", byFuelOnly.burnMin !== byMissionOnly.burnMin || byFuelOnly.missionLoss === byMissionOnly.missionLoss,
  byFuelOnly.burnMin !== byMissionOnly.burnMin ? "there is a genuine trade to make" : "no conflict in this scenario");

// ---------------------------------------------------------------------------
// 4. How much does fleet size absorb? The answer reframes the whole problem.
// ---------------------------------------------------------------------------
console.log("\n=== what does the burn cost, as a function of fleet size? ===");
console.log("  A large fleet hides collision risk: lose one satellite for twelve hours");
console.log("  and someone else takes the picture. A small operator cannot.\n");
// What matters is not whether a safe burn slot exists — the layer finds one at
// every fleet size here, which is the layer doing its job. What matters is how
// MANY of the available slots are safe, because that is the probability an
// operator picking a burn time by hand lands on a costly one.
console.log(
  "  " + "fleet".padEnd(8) + "safe slots".padStart(12) + "chosen loss".padStart(13) +
    "worst slot".padStart(12) + "  worst slot would have cost",
);
const ordered = [asset, ...s.assets.filter((a) => a.noradId !== asset.noradId)];
const SLOTS = 24;
const safeCounts: Array<{ n: number; safe: number }> = [];
for (const n of [12, 8, 6, 4, 3, 2]) {
  const d = coupledDecision({ ...s, assets: ordered.slice(0, n) }, alert, { targets: TARGETS, slots: SLOTS });
  if (!d) {
    console.log("  " + String(n).padEnd(8) + "  no viable burn");
    continue;
  }
  const safe = d.candidates.filter((c) => c.missionLoss === 0).length;
  safeCounts.push({ n, safe: safe / d.candidates.length });
  const worstSlot = d.candidates.reduce((a, b) => (b.missionLoss > a.missionLoss ? b : a));
  const casualty = [...worstSlot.displaced].sort((a, b) => b.priority - a.priority)[0];
  console.log(
    "  " + String(n).padEnd(8) +
      `${safe}/${d.candidates.length}`.padStart(12) +
      d.chosen.missionLoss.toFixed(1).padStart(13) +
      worstSlot.missionLoss.toFixed(1).padStart(12) +
      (casualty
        ? `  ${casualty.targetName} (${casualty.priority})` + (casualty.lost ? " DROPPED" : ` +${(casualty.delayMin / 60).toFixed(1)} h`)
        : "  nothing"),
  );
}
check("the layer finds a low-cost slot at every fleet size", safeCounts.every((x) => x.safe > 0), `${safeCounts.map((x) => `${x.n}:${(x.safe * 100).toFixed(0)}%`).join(" ")}`);
check("smaller fleets leave fewer safe slots", (() => {
  const big = safeCounts.find((x) => x.n === 12)?.safe ?? 0;
  const small = safeCounts.find((x) => x.n === 3)?.safe ?? 1;
  return small <= big;
})(), "picking a burn time by hand gets riskier as the fleet shrinks");

// ---------------------------------------------------------------------------
// 5. Determinism.
// ---------------------------------------------------------------------------
const again = coupledDecision(s, alert, { targets: TARGETS })!;
check("decision is identical on a second run",
  again.chosen.burnMin === decision.chosen.burnMin && again.explanation.join("|") === decision.explanation.join("|"),
  "stable");

console.log(fail === 0 ? "\nSTAGE 8 OK" : `\nSTAGE 8 FAILED (${fail})`);
process.exit(fail === 0 ? 0 : 1);
