/** Stage 6 check: the burn model obeys orbital mechanics and actually clears the alert. */
import { getScenario, nameOf, provenanceOf } from "../../lib/scenario.ts";
import { alertsWithin, WATCH_THRESHOLD_PC, ACTION_THRESHOLD_PC } from "../../lib/risk.ts";
import { cwOffset, burnedPropagator, planAvoidance } from "../../lib/maneuver.ts";
import { clockLabel, leadTimeLabel, HORIZON_MIN } from "../../lib/time.ts";
import { norm, sub } from "../../lib/vec.ts";
import { periodMin } from "../../lib/propagate.ts";

let fail = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name.padEnd(46)} ${detail}`);
  if (!ok) fail++;
};

const s = getScenario();
const alert = alertsWithin(s.scores, HORIZON_MIN)[0];
const primary = s.propagators.get(alert.primaryId)!;
const secondary = s.propagators.get(alert.secondaryId)!;

// ---------------------------------------------------------------- CW model
console.log("=== Clohessy-Wiltshire response to a 1 m/s in-track impulse ===");
const n = primary.satrec.no;
const P = periodMin(primary);
console.log("  elapsed     radial(m)   in-track(m)");
for (const h of [0.5, 1, 3, 6, 12, 24, 48]) {
  const o = cwOffset(1, h * 60, n);
  console.log(`  ${String(h).padStart(4)} h    ${o.radialM.toFixed(1).padStart(9)}   ${o.inTrackM.toFixed(0).padStart(11)}`);
}

// The secular term must dominate and must be linear in both dv and time.
{
  const a = cwOffset(1, 24 * 60, n).inTrackM;
  const b = cwOffset(2, 24 * 60, n).inTrackM;
  const c = cwOffset(1, 48 * 60, n).inTrackM;
  check("in-track offset is linear in dv", Math.abs(b / a - 2) < 0.01, `${(b / a).toFixed(4)}x for 2x burn`);

  // Doubling the time does NOT exactly double the offset, and asserting that it
  // does is asserting the wrong physics. The in-track response is a secular
  // drift of 3*dv*t plus a periodic term of amplitude 4*dv/n, and where that
  // periodic term sits depends on the phase of the orbit at the sample. An
  // earlier version of this probe used a flat 2% tolerance; it passed for one
  // satellite and failed for another purely because their mean motions differ.
  // The bound below is derived rather than guessed.
  const periodicAmp = (4 * (1 / 1000) / (n / 60)) * 1000; // metres, dv = 1 m/s
  const secular24 = 3 * (1 / 1000) * 24 * 3600 * 1000;
  const loRatio = (2 * secular24 - periodicAmp) / (secular24 + periodicAmp);
  const hiRatio = (2 * secular24 + periodicAmp) / (secular24 - periodicAmp);
  check(
    "in-track offset is linear in time to within the periodic term",
    c / a >= loRatio && c / a <= hiRatio,
    `${(c / a).toFixed(4)}x, inside the analytic band ${loRatio.toFixed(3)}-${hiRatio.toFixed(3)} set by a ${periodicAmp.toFixed(0)} m periodic term`,
  );

  // Analytic check: secular drift is exactly 3 * dv * t.
  const t = 24 * 3600;
  const analytic = 3 * (1 / 1000) * t * 1000; // metres
  const modelled = Math.abs(cwOffset(1, 24 * 60, n).inTrackM);
  check("matches 3 * dv * t", Math.abs(modelled - analytic) / analytic < 0.01, `${modelled.toFixed(0)} m vs ${analytic.toFixed(0)} m`);

  // The radial term must breathe, not grow: its amplitude is 2*dv/n and it
  // returns to zero every orbit. Compared against the analytic amplitude rather
  // than a magic number, so the check states the physics it is testing.
  const rad = [0.25, 0.5, 0.75, 1].map((f) => cwOffset(1, f * P, n).radialM);
  const analyticAmp = (2 * (1 / 1000) / (n / 60)) * 1000; // metres, for dv = 1 m/s
  check("radial amplitude equals 2*dv/n", Math.abs(Math.max(...rad) - 2 * analyticAmp) / (2 * analyticAmp) < 0.01, `peak ${Math.max(...rad).toFixed(0)} m vs ${(2 * analyticAmp).toFixed(0)} m`);
  check("radial term returns to zero each orbit", Math.abs(rad[3]) < 1, `${rad[3].toFixed(2)} m after one full orbit`);
  check("radial stays far below in-track drift", Math.max(...rad) < Math.abs(cwOffset(1, 24 * 60, n).inTrackM) / 50, `${Math.max(...rad).toFixed(0)} m vs ${Math.abs(cwOffset(1, 24 * 60, n).inTrackM).toFixed(0)} m in-track at 24 h`);
  console.log(`  radial over one orbit (${P.toFixed(1)} min): ${rad.map((r) => r.toFixed(0)).join(", ")} m  (amplitude 2*dv/n = ${analyticAmp.toFixed(0)} m)`);
}

// A prograde burn must raise the orbit.
{
  const b = burnedPropagator(primary, { burnMin: 0, dvMps: 50 });
  const t = P / 2;
  const dAlt = (norm(b.at(t)!.r) - norm(primary.at(t)!.r)) * 1000;
  check("prograde burn raises the orbit", dAlt > 0, `+${dAlt.toFixed(1)} m at half an orbit`);
  const rb = burnedPropagator(primary, { burnMin: 0, dvMps: -50 });
  const dAlt2 = (norm(rb.at(t)!.r) - norm(primary.at(t)!.r)) * 1000;
  check("retrograde burn lowers the orbit", dAlt2 < 0, `${dAlt2.toFixed(1)} m at half an orbit`);
  check("no displacement before the burn", norm(sub(burnedPropagator(primary, { burnMin: 100, dvMps: 50 }).at(50)!.r, primary.at(50)!.r)) === 0, "identical before burn time");
}

// ------------------------------------------------------------- the alert
console.log(`\n=== clearing the alert: ${nameOf(alert.primaryId)} vs ${nameOf(alert.secondaryId)} ===`);
console.log(`  ${provenanceOf(alert.secondaryId)}`);
console.log(`  before: miss ${(alert.missKm * 1000).toFixed(0)} m, Pc ${alert.pc.toExponential(3)}, TCA ${clockLabel(alert.tcaMin)}`);

const asset = s.assets.find((a) => a.noradId === alert.primaryId)!;
console.log(`  ${asset.callSign} has ${asset.fuelMps} m/s of budget remaining\n`);

console.log("  lead time vs required burn:");
console.log("  " + "burn at".padEnd(20) + "lead".padEnd(13) + "dv".padStart(12) + "in-track".padStart(12) + "miss after".padStart(12) + "Pc after".padStart(11) + "  fuel");
const plans = [];
for (const burnHours of [48, 36, 24, 12, 6, 2]) {
  const burnMin = alert.tcaMin - burnHours * 60;
  if (burnMin < 0) continue;
  const plan = planAvoidance(primary, secondary, alert, {
    earliestBurnMin: burnMin,
    targetPc: WATCH_THRESHOLD_PC,
    fuelMps: asset.fuelMps,
    secondaryTracking: "precision",
  });
  if (!plan) { console.log(`  ${clockLabel(burnMin).padEnd(20)}${String(burnHours + " h").padEnd(13)}   NOT ACHIEVABLE within budget`); continue; }
  plans.push({ burnHours, plan });
  console.log(
    "  " + clockLabel(burnMin).padEnd(20) + `${burnHours} h`.padEnd(13) +
      `${(Math.abs(plan.burn.dvMps) * 1000).toFixed(1)} mm/s`.padStart(12) +
      `${(Math.abs(plan.inTrackOffsetM) / 1000).toFixed(2)} km`.padStart(12) +
      `${plan.afterMissKm.toFixed(2)} km`.padStart(12) +
      plan.afterPc.toExponential(2).padStart(11) +
      `  ${(plan.fuelFraction * 100).toFixed(2)}%`,
  );
}

check("earlier burns cost less fuel", plans.length >= 2 && Math.abs(plans[0].plan.burn.dvMps) < Math.abs(plans[plans.length - 1].plan.burn.dvMps),
  `${(Math.abs(plans[0].plan.burn.dvMps) * 1000).toFixed(1)} mm/s at ${plans[0].burnHours} h vs ${(Math.abs(plans[plans.length - 1].plan.burn.dvMps) * 1000).toFixed(1)} mm/s at ${plans[plans.length - 1].burnHours} h`);

// The recommended plan: burn as soon as practical.
const recommended = planAvoidance(primary, secondary, alert, {
  earliestBurnMin: Math.max(0, alert.tcaMin - 36 * 60),
  targetPc: WATCH_THRESHOLD_PC,
  fuelMps: asset.fuelMps,
  secondaryTracking: "precision",
})!;

console.log(`\n  recommended: ${recommended.rationale}`);
console.log(`    miss ${(recommended.beforeMissKm * 1000).toFixed(0)} m -> ${recommended.afterMissKm.toFixed(2)} km`);
console.log(`    Pc   ${recommended.beforePc.toExponential(3)} -> ${recommended.afterPc.toExponential(3)}  (${(recommended.beforePc / recommended.afterPc).toFixed(0)}x reduction)`);
console.log(`    TCA moves ${((recommended.afterTcaMin - recommended.beforeTcaMin) * 60).toFixed(2)} s`);
console.log(`    altitude change ${recommended.altitudeChangeM.toFixed(1)} m`);
console.log(`    spends ${(recommended.fuelFraction * 100).toFixed(2)}% of ${asset.callSign}'s budget`);

check("burn clears the action threshold", recommended.afterPc < ACTION_THRESHOLD_PC, `${recommended.afterPc.toExponential(2)} < ${ACTION_THRESHOLD_PC.toExponential(0)}`);
check("burn clears the watch threshold", recommended.afterPc < WATCH_THRESHOLD_PC, `${recommended.afterPc.toExponential(2)}`);
check("miss distance increases", recommended.afterMissKm > recommended.beforeMissKm, `${(recommended.beforeMissKm * 1000).toFixed(0)} m -> ${(recommended.afterMissKm * 1000).toFixed(0)} m`);
check("burn is affordable", recommended.fuelFraction <= 1, `${(recommended.fuelFraction * 100).toFixed(2)}% of budget`);
check("burn is physically small", Math.abs(recommended.burn.dvMps) < 0.5, `${(Math.abs(recommended.burn.dvMps) * 1000).toFixed(1)} mm/s = ${Math.abs(recommended.burn.dvMps).toFixed(4)} m/s`);
check("orbit barely moves", Math.abs(recommended.altitudeChangeM) < 500, `${recommended.altitudeChangeM.toFixed(1)} m`);

// A burn commanded after TCA is not a plan.
check("refuses a burn after the encounter",
  planAvoidance(primary, secondary, alert, { earliestBurnMin: alert.tcaMin + 10, targetPc: WATCH_THRESHOLD_PC, fuelMps: asset.fuelMps, secondaryTracking: "precision" }) === null,
  "returns null");

console.log(fail === 0 ? "\nSTAGE 6 OK" : `\nSTAGE 6 FAILED (${fail})`);
process.exit(fail === 0 ? 0 : 1);
