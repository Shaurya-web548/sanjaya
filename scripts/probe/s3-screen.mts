/** Stage 3 check: the sieve is safe, the sweep is dense enough, real approaches fall out. */
import { ASSETS, DEBRIS, displayName, CLOUD_OF } from "../../data/catalog.ts";
import { screenConjunctions, DEFAULT_SCREEN } from "../../lib/screen.ts";
import { clockLabel } from "../../lib/time.ts";

let fail = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name.padEnd(38)} ${detail}`);
  if (!ok) fail++;
};

console.log("=== screening 12 assets x 2645 fragments over 72 h ===");
const t = performance.now();
const { conjunctions, stats } = screenConjunctions(ASSETS, DEBRIS);
const totalMs = performance.now() - t;

console.log(`\n  pairs before sieve   ${stats.pairsTotal}`);
console.log(`  pairs after sieve    ${stats.pairsAfterSieve}  (${((1 - stats.pairsAfterSieve / stats.pairsTotal) * 100).toFixed(1)}% removed)`);
console.log(`  objects propagated   ${stats.objectsPropagated}`);
console.log(`  coarse samples each  ${stats.coarseSamples}`);
console.log(`  candidate minima     ${stats.candidateMinima}`);
console.log(`  inside screen radius ${stats.found}`);
console.log(`\n  sieve ${stats.sieveMs.toFixed(0)} ms | ephemeris ${stats.ephemerisMs.toFixed(0)} ms | sweep ${stats.sweepMs.toFixed(0)} ms | refine ${stats.refineMs.toFixed(0)} ms | total ${totalMs.toFixed(0)} ms`);

console.log(`\n=== closest 12 approaches (screen radius ${DEFAULT_SCREEN.screenRadiusKm} km) ===`);
const byMiss = [...conjunctions].sort((a, b) => a.missKm - b.missKm);
for (const c of byMiss.slice(0, 12)) {
  const [dr, di, dc] = c.missRtnKm;
  console.log(
    `  ${displayName(c.primaryId).padEnd(7)} vs ${displayName(c.secondaryId).padEnd(28)} ` +
      `${clockLabel(c.tcaMin).padEnd(19)} miss ${c.missKm.toFixed(3).padStart(7)} km  ` +
      `v_rel ${c.relSpeedKmS.toFixed(2).padStart(5)} km/s  RIC [${dr.toFixed(2)}, ${di.toFixed(2)}, ${dc.toFixed(2)}]`,
  );
}

// --- the sieve must not be hiding anything -----------------------------------
// Re-run with a much wider screen radius. Every conjunction found at 25 km must
// still be found, at the same time and distance. If the tighter run were losing
// approaches, the wide run would surface them.
console.log("\n=== sieve safety: re-screen at 60 km and check the 25 km set survives ===");
const wide = screenConjunctions(ASSETS, DEBRIS, { ...DEFAULT_SCREEN, screenRadiusKm: 60 });
const wideKey = new Map(wide.conjunctions.map((c) => [`${c.primaryId}-${c.secondaryId}-${Math.round(c.tcaMin)}`, c]));
let missing = 0;
let worstDelta = 0;
for (const c of conjunctions) {
  const k = `${c.primaryId}-${c.secondaryId}-${Math.round(c.tcaMin)}`;
  const w = wideKey.get(k);
  if (!w) { missing++; continue; }
  worstDelta = Math.max(worstDelta, Math.abs(w.missKm - c.missKm));
}
check("no conjunction lost by the tighter run", missing === 0, `${missing} missing of ${conjunctions.length}`);
check("miss distances agree between runs", worstDelta < 1e-6, `worst delta ${worstDelta.toExponential(2)} km`);
console.log(`  (60 km run found ${wide.conjunctions.length}, of which ${conjunctions.length} are inside 25 km)`);

// --- the coarse grid must be dense enough ------------------------------------
// Halving the step must not reveal approaches the 30 s grid missed.
console.log("\n=== grid safety: re-screen at a 15 s step ===");
const fine = screenConjunctions(ASSETS, DEBRIS, { ...DEFAULT_SCREEN, coarseStepSec: 15 });
const coarseKeys = new Set(conjunctions.map((c) => `${c.primaryId}-${c.secondaryId}-${Math.round(c.tcaMin)}`));
const onlyInFine = fine.conjunctions.filter((c) => !coarseKeys.has(`${c.primaryId}-${c.secondaryId}-${Math.round(c.tcaMin)}`));
check("30 s grid misses nothing a 15 s grid finds", onlyInFine.length === 0, `${onlyInFine.length} extra at 15 s`);
for (const c of onlyInFine.slice(0, 5)) {
  console.log(`      missed: ${displayName(c.primaryId)} vs ${displayName(c.secondaryId)} @ ${clockLabel(c.tcaMin)} ${c.missKm.toFixed(3)} km`);
}

// --- physical sanity ----------------------------------------------------------
console.log("\n=== physical sanity ===");
const speeds = conjunctions.map((c) => c.relSpeedKmS);
check("found at least one conjunction", conjunctions.length > 0, `${conjunctions.length} found`);
check("all inside the screen radius", conjunctions.every((c) => c.missKm <= DEFAULT_SCREEN.screenRadiusKm), `max ${Math.max(...conjunctions.map((c) => c.missKm)).toFixed(2)} km`);
check("relative speeds are plausible", speeds.every((s) => s > 0 && s < 16), `range ${Math.min(...speeds).toFixed(2)}-${Math.max(...speeds).toFixed(2)} km/s`);
check("RIC magnitude equals miss distance", conjunctions.every((c) => Math.abs(Math.hypot(...c.missRtnKm) - c.missKm) < 1e-6), "frame decomposition is consistent");
check("all inside the horizon", conjunctions.every((c) => c.tcaMin >= 0 && c.tcaMin <= DEFAULT_SCREEN.horizonMin), "no TCA outside 0..72 h");

// --- determinism --------------------------------------------------------------
const again = screenConjunctions(ASSETS, DEBRIS);
check("identical on a second run", JSON.stringify(again.conjunctions) === JSON.stringify(conjunctions), `${again.conjunctions.length} vs ${conjunctions.length}`);

console.log("\n=== who is exposed ===");
const perAsset = new Map<number, number>();
for (const c of conjunctions) perAsset.set(c.primaryId, (perAsset.get(c.primaryId) ?? 0) + 1);
for (const [id, n] of [...perAsset.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${displayName(id).padEnd(8)} ${n} approach${n === 1 ? "" : "es"}`);
}
const perCloud = new Map<string, number>();
for (const c of conjunctions) {
  const cl = CLOUD_OF[c.secondaryId] ?? "unattributed";
  perCloud.set(cl, (perCloud.get(cl) ?? 0) + 1);
}
console.log("  --");
for (const [cl, n] of perCloud) console.log(`  ${String(n).padStart(4)}  from ${cl}`);

console.log(fail === 0 ? "\nSTAGE 3 OK" : `\nSTAGE 3 FAILED (${fail})`);
process.exit(fail === 0 ? 0 : 1);
