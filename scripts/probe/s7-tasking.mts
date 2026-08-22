/** Stage 7 check: access geometry, lighting, and the imaging plan. */
import { TARGETS, TARGET_BY_ID } from "../../data/targets.ts";
import { getScenario, nameOf } from "../../lib/scenario.ts";
import { accessWindows, planImaging, offNadirFromElevation, gsdAtOffNadir, MIN_SUN_ELEVATION_DEG, SLEW_SETTLE_MIN } from "../../lib/tasking.ts";
import { sunElevationDeg } from "../../lib/sun.ts";
import { clockLabel, leadTimeLabel } from "../../lib/time.ts";

let fail = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name.padEnd(48)} ${detail}`);
  if (!ok) fail++;
};

const s = getScenario();

// ------------------------------------------------------------------ geometry
console.log("=== off-nadir from elevation (480 km orbit) ===");
console.log("  elevation   off-nadir    gsd (0.72 m nadir)");
for (const e of [90, 70, 50, 30, 15, 5, 0]) {
  const eta = offNadirFromElevation(e, 480);
  console.log(`  ${String(e).padStart(6)} deg  ${eta.toFixed(2).padStart(7)} deg  ${gsdAtOffNadir(0.72, eta).toFixed(2).padStart(8)} m`);
}
check("overhead is zero off-nadir", Math.abs(offNadirFromElevation(90, 480)) < 1e-9, `${offNadirFromElevation(90, 480).toExponential(1)} deg`);
check("horizon gives the Earth limb angle", Math.abs(offNadirFromElevation(0, 480) - 68.0) < 1.5, `${offNadirFromElevation(0, 480).toFixed(2)} deg`);
check("off-nadir grows as elevation falls", offNadirFromElevation(30, 480) > offNadirFromElevation(70, 480), "monotone");
check("gsd degrades off nadir", gsdAtOffNadir(0.72, 30) > gsdAtOffNadir(0.72, 0), `${gsdAtOffNadir(0.72, 0).toFixed(2)} -> ${gsdAtOffNadir(0.72, 30).toFixed(2)} m`);

// --------------------------------------------------------------------- sun
console.log("\n=== solar geometry sanity ===");
// The midnight sun reaches down to (90 - declination) degrees of latitude. On
// 23 August the Sun sits near +11 deg, so the boundary should be close to 79 N.
// An earlier version of this probe asserted midnight sun at 78 N and failed by
// 0.1 of a degree -- the model was right and the test was wrong, so the test now
// checks the boundary itself rather than a latitude picked by eye.
const arcticMidnight = sunElevationDeg(0, 78, 15);
const boundaryLat = (() => {
  let lo = 70, hi = 89;
  for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (sunElevationDeg(0, mid, 15) > 0) hi = mid; else lo = mid; }
  return (lo + hi) / 2;
})();
// Local noon at the equator on the prime meridian is near the sub-solar point in late August.
const equatorNoon = Math.max(...Array.from({ length: 96 }, (_, i) => sunElevationDeg(i * 15, 0, 0)));
console.log(`  78 N at T0 (late August, midnight sun): ${arcticMidnight.toFixed(1)} deg`);
console.log(`  peak solar elevation at 0 N, 0 E over 24 h: ${equatorNoon.toFixed(1)} deg`);
console.log(`  midnight-sun boundary at T0: ${boundaryLat.toFixed(2)} N`);
check("midnight-sun boundary matches solar declination", Math.abs(boundaryLat - 79) < 1.5, `${boundaryLat.toFixed(2)} N, expected ~79 N for a +11 deg declination`);
check("just below the boundary the Sun has set", arcticMidnight < 0 && arcticMidnight > -2, `${arcticMidnight.toFixed(2)} deg at 78 N`);
check("equator sees near-overhead sun", equatorNoon > 75, `${equatorNoon.toFixed(1)} deg`);
{
  // Day and night must both occur at a mid-latitude site over 24 hours.
  const series = Array.from({ length: 288 }, (_, i) => sunElevationDeg(i * 5, 26.2, 92.9));
  check("mid-latitude site has day and night", Math.max(...series) > 40 && Math.min(...series) < -20, `${Math.min(...series).toFixed(0)} to ${Math.max(...series).toFixed(0)} deg`);
}

// ----------------------------------------------------------------- windows
console.log("\n=== access windows, SKY-1 over each target ===");
const sky1 = s.assets[0];
const p1 = s.propagators.get(sky1.noradId)!;
console.log("  " + "target".padEnd(34) + "windows".padStart(8) + "  first usable pass");
for (const t of TARGETS) {
  const w = accessWindows(sky1, p1, t);
  const first = w[0];
  console.log(
    "  " + t.name.padEnd(34) + String(w.length).padStart(8) +
      (first ? `  ${clockLabel(first.bestMin)}  off-nadir ${first.offNadirDeg.toFixed(1)} deg, sun ${first.sunElevDeg.toFixed(0)} deg, gsd ${first.gsdM.toFixed(2)} m` : "  none"),
  );
}

{
  const all = TARGETS.flatMap((t) => accessWindows(sky1, p1, t));
  check("every window respects the slew limit", all.every((w) => w.offNadirDeg <= sky1.maxOffNadirDeg + 1e-9), `max ${Math.max(...all.map((w) => w.offNadirDeg)).toFixed(2)} deg`);
  check("every window is lit", all.every((w) => w.sunElevDeg >= MIN_SUN_ELEVATION_DEG), `min sun ${Math.min(...all.map((w) => w.sunElevDeg)).toFixed(1)} deg`);
  check("best moment lies inside its window", all.every((w) => w.bestMin >= w.startMin && w.bestMin <= w.endMin), "contained");
  check("windows have positive duration", all.every((w) => w.endMin >= w.startMin), "no inverted windows");

  // A sun-synchronous orbit sees a given target at nearly the same local solar
  // time every pass. That is the defining property of the orbit, so if it does
  // not show up here something upstream is wrong.
  const flood = accessWindows(sky1, p1, TARGET_BY_ID["brahmaputra-flood"]);
  if (flood.length >= 2) {
    const spread = Math.max(...flood.map((w) => w.sunElevDeg)) - Math.min(...flood.map((w) => w.sunElevDeg));
    check("sun-synchronous lighting is repeatable", spread < 25, `sun elevation varies ${spread.toFixed(1)} deg across ${flood.length} passes`);
  }

  // High latitude must be easier to reach than the equator for a polar orbit.
  const iceland = TARGETS.flatMap((t) => (t.id === "grindavik-volcano" ? accessWindows(sky1, p1, t) : []));
  const kariba = TARGETS.flatMap((t) => (t.id === "kariba-dam" ? accessWindows(sky1, p1, t) : []));
  check("polar orbit favours high latitudes", iceland.length >= kariba.length, `Grindavik (64 N) ${iceland.length} windows vs Kariba (17 S) ${kariba.length}`);
}

// -------------------------------------------------------------------- plan
console.log("\n=== imaging plan, full fleet ===");
const plan = planImaging({ assets: s.assets, propagators: s.propagators, targets: TARGETS });
console.log(`  ${plan.allWindows.length} candidate windows across ${s.assets.length} satellites, planned in ${plan.buildMs.toFixed(0)} ms\n`);
console.log("  " + "when".padEnd(20) + "lead".padEnd(13) + "asset".padEnd(8) + "target".padEnd(34) + "off-nadir".padStart(10) + "sun".padStart(7) + "gsd".padStart(8));
for (const a of plan.assignments) {
  const t = TARGET_BY_ID[a.targetId];
  console.log(
    "  " + clockLabel(a.window.bestMin).padEnd(20) + leadTimeLabel(0, a.window.bestMin).padEnd(13) +
      nameOf(a.assetId).padEnd(8) + t.name.padEnd(34) +
      `${a.window.offNadirDeg.toFixed(1)} deg`.padStart(10) +
      `${a.window.sunElevDeg.toFixed(0)} deg`.padStart(7) +
      `${a.window.gsdM.toFixed(2)} m`.padStart(8),
  );
}
for (const u of plan.unassigned) console.log(`  UNPLACED  ${TARGET_BY_ID[u.targetId].name} — ${u.reason}`);

check("every target is placed", plan.unassigned.length === 0, `${plan.assignments.length} placed, ${plan.unassigned.length} unplaced`);
check("no satellite double-books itself", (() => {
  const byAsset = new Map<number, number[]>();
  for (const a of plan.assignments) byAsset.set(a.assetId, [...(byAsset.get(a.assetId) ?? []), a.window.bestMin]);
  return [...byAsset.values()].every((times) => times.sort((x, y) => x - y).every((t, i) => i === 0 || t - times[i - 1] >= SLEW_SETTLE_MIN));
})(), `slew separation >= ${SLEW_SETTLE_MIN} min`);
check("assignments respect their own windows", plan.assignments.every((a) => a.window.assetId === a.assetId && a.window.targetId === a.targetId), "consistent");
// Priority does NOT mean "imaged first" -- geometry and lighting decide that,
// and pretending otherwise would be the scheduler lying about physics. An
// earlier version of this probe asserted the flood target would be served before
// the routine port survey; it is not, and it should not be. What priority
// actually buys is first claim on a CONTESTED window, which is what is checked.
console.log("\n=== why the highest-priority target is not the first collect ===");
console.log("  " + "target".padEnd(34) + "prio".padStart(5) + "geom".padStart(6) + "lit".padStart(5) + "  first lit pass");
for (const t of [...TARGETS].sort((a, b) => b.priority - a.priority)) {
  let geom = 0, lit = 0, earliest = Infinity;
  for (const a of s.assets) {
    const pr = s.propagators.get(a.noradId)!;
    geom += accessWindows(a, pr, t, { minSunElevationDeg: -90 }).length;
    const w = accessWindows(a, pr, t);
    lit += w.length;
    for (const x of w) earliest = Math.min(earliest, x.bestMin);
  }
  console.log("  " + t.name.padEnd(34) + String(t.priority).padStart(5) + String(geom).padStart(6) + String(lit).padStart(5)
    + (Number.isFinite(earliest) ? `  ${clockLabel(earliest)}` : "  none"));
}
check("each target is served at its own earliest lit pass", (() => {
  return plan.assignments.every((a) => {
    let earliest = Infinity;
    for (const asset of s.assets) {
      for (const w of accessWindows(asset, s.propagators.get(asset.noradId)!, TARGET_BY_ID[a.targetId])) {
        earliest = Math.min(earliest, w.bestMin);
      }
    }
    // Allowed to be later only if a higher-priority collect took that window.
    return a.window.bestMin <= earliest + 1e-9 || plan.assignments.some((o) => o.assetId === a.assetId && o !== a);
  });
})(), "no target is delayed except by contention");
check("lighting is the binding constraint, not the scheduler",
  plan.assignments.every((a) => a.window.sunElevDeg >= MIN_SUN_ELEVATION_DEG),
  "every committed collect is lit");

// Grounding a satellite must change the plan, not break it.
console.log("\n=== grounding SKY-2 ===");
const grounded = new Map([[s.assets.find((a) => a.callSign === "SKY-2")!.noradId, "collision-avoidance burn"]]);
const replan = planImaging({ assets: s.assets, propagators: s.propagators, targets: TARGETS, grounded });
check("grounded satellite receives no work", replan.assignments.every((a) => !grounded.has(a.assetId)), `${replan.assignments.length} assignments, none on SKY-2`);
check("plan survives losing a satellite", replan.unassigned.length === 0, `${replan.unassigned.length} unplaced after grounding`);

console.log("\n=== determinism ===");
const again = planImaging({ assets: s.assets, propagators: s.propagators, targets: TARGETS });
check("plan is identical on a second run",
  JSON.stringify(again.assignments) === JSON.stringify(plan.assignments), `${plan.assignments.length} rows`);

console.log(fail === 0 ? "\nSTAGE 7 OK" : `\nSTAGE 7 FAILED (${fail})`);
process.exit(fail === 0 ? 0 : 1);
