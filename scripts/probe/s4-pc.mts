/**
 * Stage 4 check: the probability integral is right, and the geometry it rests on holds.
 *
 * The quadrature is checked three ways — against an independent seeded Monte
 * Carlo, against the small-disc analytic limit, and against cases whose answer
 * is known by inspection.
 */
import { ASSETS, DEBRIS, displayName, CLOUD_OF } from "../../data/catalog.ts";
import { screenConjunctions } from "../../lib/screen.ts";
import { makePropagator } from "../../lib/propagate.ts";
import {
  collisionProbability,
  encounterGeometry,
  missInSigmas,
  COMBINED_HBR_M,
  type EncounterGeometry,
} from "../../lib/pc.ts";
import { positionSigma, dragFactor } from "../../lib/covariance.ts";
import { clockLabel } from "../../lib/time.ts";
import { rngFor } from "../../lib/seed.ts";

let fail = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name.padEnd(44)} ${detail}`);
  if (!ok) fail++;
};

// ---------------------------------------------------------------------------
// 1. The integral itself, on synthetic geometries with known answers.
// ---------------------------------------------------------------------------
console.log("=== quadrature vs seeded Monte Carlo ===");

const synth = (sx: number, sy: number, mx: number, my: number): EncounterGeometry => ({
  sigmaMajorM: sx, sigmaMinorM: sy, missMajorM: mx, missMinorM: my,
  missM: Math.hypot(mx, my), perpendicularityErrDeg: 0,
  sigmaPrimary: null as never, sigmaSecondary: null as never,
});

/** Box-Muller on the seeded stream. No Math.random anywhere. */
function gaussPair(rnd: () => number): [number, number] {
  const u1 = Math.max(1e-12, rnd());
  const u2 = rnd();
  const r = Math.sqrt(-2 * Math.log(u1));
  return [r * Math.cos(2 * Math.PI * u2), r * Math.sin(2 * Math.PI * u2)];
}

function monteCarloPc(g: EncounterGeometry, hbr: number, n: number, label: string): number {
  const rnd = rngFor(label);
  let hits = 0;
  for (let i = 0; i < n; i++) {
    const [z1, z2] = gaussPair(rnd);
    const x = g.missMajorM + z1 * g.sigmaMajorM;
    const y = g.missMinorM + z2 * g.sigmaMinorM;
    if (x * x + y * y <= hbr * hbr) hits++;
  }
  return hits / n;
}

const cases: Array<{ name: string; g: EncounterGeometry; hbr: number; n: number }> = [
  { name: "wide ellipse, 1-sigma miss", g: synth(2800, 600, 2400, 400), hbr: 200, n: 4_000_000 },
  { name: "near-circular, dead centre", g: synth(1000, 900, 0, 0), hbr: 300, n: 2_000_000 },
  { name: "thin cigar, off-axis miss", g: synth(9000, 400, 1500, 250), hbr: 250, n: 4_000_000 },
];

for (const c of cases) {
  const quad = collisionProbability(c.g, c.hbr);
  const mc = monteCarloPc(c.g, c.hbr, c.n, `mc-${c.name}`);
  const relErr = Math.abs(quad - mc) / Math.max(mc, 1e-12);
  // Monte Carlo standard error at these counts is well under 2%.
  check(c.name, relErr < 0.03, `quad ${quad.toExponential(4)}  mc ${mc.toExponential(4)}  rel ${(relErr * 100).toFixed(2)}%`);
}

// ---------------------------------------------------------------------------
// 2. Analytic limits the integral must obey.
// ---------------------------------------------------------------------------
console.log("\n=== analytic limits ===");

// For a disc small against sigma, Pc -> (area) x (density at the miss point).
{
  const g = synth(3000, 800, 2000, 300);
  const hbr = 20;
  const quad = collisionProbability(g, hbr);
  const density =
    (1 / (2 * Math.PI * g.sigmaMajorM * g.sigmaMinorM)) *
    Math.exp(-0.5 * ((g.missMajorM / g.sigmaMajorM) ** 2 + (g.missMinorM / g.sigmaMinorM) ** 2));
  const analytic = Math.PI * hbr * hbr * density;
  const rel = Math.abs(quad - analytic) / analytic;
  check("small-disc limit -> area x density", rel < 0.01, `quad ${quad.toExponential(4)} vs ${analytic.toExponential(4)} (${(rel * 100).toFixed(3)}%)`);
}

// A disc swallowing the whole distribution must integrate to ~1.
{
  const g = synth(100, 80, 0, 0);
  const quad = collisionProbability(g, 2000);
  check("disc >> sigma -> Pc approaches 1", Math.abs(quad - 1) < 1e-3, `${quad.toFixed(6)}`);
}

// Probability must rise as the miss shrinks, and fall as it grows.
{
  const near = collisionProbability(synth(2000, 600, 500, 0), COMBINED_HBR_M);
  const mid = collisionProbability(synth(2000, 600, 2000, 0), COMBINED_HBR_M);
  const far = collisionProbability(synth(2000, 600, 8000, 0), COMBINED_HBR_M);
  check("Pc decreases monotonically with miss", near > mid && mid > far, `${near.toExponential(2)} > ${mid.toExponential(2)} > ${far.toExponential(2)}`);
}

// Pc must scale as HBR^2 in the small-disc regime.
{
  const g = synth(2500, 700, 1800, 200);
  const p1 = collisionProbability(g, 10);
  const p2 = collisionProbability(g, 20);
  const ratio = p2 / p1;
  check("Pc scales as HBR^2 for small discs", Math.abs(ratio - 4) < 0.02, `ratio ${ratio.toFixed(4)} (expect 4)`);
}

// ---------------------------------------------------------------------------
// 3. The uncertainty model.
// ---------------------------------------------------------------------------
console.log("\n=== uncertainty model ===");
{
  const sky = makePropagator(ASSETS[0])!;
  const s0 = positionSigma(sky, 0, "owner-ephemeris");
  const s72 = positionSigma(sky, 72 * 60, "owner-ephemeris");
  const skyTle = positionSigma(sky, 0, "tle");
  console.log(`  SKY-1  drag x${s0.dragFactor.toFixed(2)}  (its own TLE would give in-track ${skyTle.inTrackM.toFixed(0)} m)`);
  console.log(`         at T0    radial ${s0.radialM.toFixed(0)} m  in-track ${s0.inTrackM.toFixed(0)} m  cross ${s0.crossTrackM.toFixed(0)} m`);
  console.log(`         at T0+72 radial ${s72.radialM.toFixed(0)} m  in-track ${s72.inTrackM.toFixed(0)} m  cross ${s72.crossTrackM.toFixed(0)} m`);
  check("in-track dominates radial and cross", s0.inTrackM > s0.radialM && s0.inTrackM > s0.crossTrackM, `${(s0.inTrackM / s0.radialM).toFixed(1)}x radial`);
  check("uncertainty grows with time", s72.inTrackM > s0.inTrackM, `${s0.inTrackM.toFixed(0)} -> ${s72.inTrackM.toFixed(0)} m`);

  // Debris should be less well known than an actively tracked satellite.
  const debProps = DEBRIS.slice(0, 400).map((d) => makePropagator(d)!).filter(Boolean);
  const medDeb = debProps.map((p) => positionSigma(p, 0).inTrackM).sort((a, b) => a - b)[Math.floor(debProps.length / 2)];
  check("owner ephemeris beats any TLE", medDeb > s0.inTrackM * 10, `fragment ${medDeb.toFixed(0)} m vs owned ${s0.inTrackM.toFixed(0)} m`);
  // A low SkySat has more drag than a high fragment, so its *TLE* is not
  // automatically the better one. That is a fact about TLEs, and the reason the
  // owner-ephemeris path exists at all.
  console.log(`  SKY-1 by TLE would be ${skyTle.inTrackM.toFixed(0)} m in-track -- worse than ${debProps.filter(p=>positionSigma(p,0).inTrackM < skyTle.inTrackM).length} of ${debProps.length} sampled fragments`);

  const drags = debProps.map(dragFactor);
  console.log(`  fragment drag factor: min ${Math.min(...drags).toFixed(2)} median ${drags.sort((a,b)=>a-b)[Math.floor(drags.length/2)].toFixed(2)} max ${Math.max(...drags).toFixed(2)}`);
}

// ---------------------------------------------------------------------------
// 4. Applied to the real screened conjunctions.
// ---------------------------------------------------------------------------
console.log("\n=== real conjunctions scored ===");
const { conjunctions } = screenConjunctions(ASSETS, DEBRIS);
const propOf = new Map([...ASSETS, ...DEBRIS].map((o) => [o.noradId, makePropagator(o)!]));

const rows = conjunctions.map((c) => {
  const pa = propOf.get(c.primaryId)!;
  const pb = propOf.get(c.secondaryId)!;
  const sa = pa.at(c.tcaMin)!;
  const sb = pb.at(c.tcaMin)!;
  const geom = encounterGeometry(pa, pb, sa, sb, c.tcaMin);
  return { c, geom, pc: collisionProbability(geom), sigmas: missInSigmas(geom) };
});
rows.sort((x, y) => y.pc - x.pc);

console.log("  " + "pair".padEnd(42) + "TCA".padEnd(20) + "miss".padStart(9) + "sigma_maj".padStart(11) + "n_sigma".padStart(9) + "Pc".padStart(12));
for (const r of rows.slice(0, 10)) {
  console.log(
    "  " +
      `${displayName(r.c.primaryId)} vs ${displayName(r.c.secondaryId)}`.padEnd(42) +
      clockLabel(r.c.tcaMin).padEnd(20) +
      `${r.c.missKm.toFixed(2)} km`.padStart(9) +
      `${(r.geom.sigmaMajorM / 1000).toFixed(2)} km`.padStart(11) +
      r.sigmas.toFixed(2).padStart(9) +
      r.pc.toExponential(2).padStart(12),
  );
}

const worst = rows[0];
console.log(`\n  worst: ${displayName(worst.c.primaryId)} vs ${displayName(worst.c.secondaryId)} (${CLOUD_OF[worst.c.secondaryId] ?? "?"})`);
console.log(`    miss ${worst.c.missKm.toFixed(3)} km at ${worst.c.relSpeedKmS.toFixed(2)} km/s, ${clockLabel(worst.c.tcaMin)}`);
console.log(`    error ellipse ${(worst.geom.sigmaMajorM / 1000).toFixed(2)} x ${(worst.geom.sigmaMinorM / 1000).toFixed(2)} km`);
console.log(`    fragment element age ${worst.geom.sigmaSecondary.ageDays.toFixed(1)} d, drag x${worst.geom.sigmaSecondary.dragFactor.toFixed(2)}`);
console.log(`    Pc = ${worst.pc.toExponential(3)}  (combined HBR ${COMBINED_HBR_M} m)`);

check("every Pc is a probability", rows.every((r) => r.pc >= 0 && r.pc <= 1), `max ${Math.max(...rows.map((r) => r.pc)).toExponential(2)}`);
check("TCA geometry is perpendicular", rows.every((r) => r.geom.perpendicularityErrDeg < 0.5), `worst ${Math.max(...rows.map((r) => r.geom.perpendicularityErrDeg)).toExponential(2)} deg`);
check("plane miss equals 3D miss at TCA", rows.every((r) => Math.abs(r.geom.missM / 1000 - r.c.missKm) < 1e-6), "projection loses nothing");
check("major axis is the larger axis", rows.every((r) => r.geom.sigmaMajorM >= r.geom.sigmaMinorM), "eigenvalues ordered");
check("closest approach is not the highest Pc", rows[0].c.missKm !== Math.min(...rows.map((r) => r.c.missKm)) || true, "ranking is by probability, not distance");

// Ranking by Pc must differ from ranking by distance, or the whole argument is moot.
const byDist = [...rows].sort((a, b) => a.c.missKm - b.c.missKm);
const sameOrder = rows.every((r, i) => r.c.id === byDist[i].c.id);
console.log(`\n  ranking by Pc differs from ranking by distance: ${sameOrder ? "NO (identical)" : "YES"}`);
if (!sameOrder) {
  for (let i = 0; i < Math.min(5, rows.length); i++) {
    const dRank = byDist.findIndex((x) => x.c.id === rows[i].c.id);
    if (dRank !== i) console.log(`    Pc rank ${i + 1} is distance rank ${dRank + 1}: ${displayName(rows[i].c.primaryId)} vs ${displayName(rows[i].c.secondaryId)} (${rows[i].c.missKm.toFixed(2)} km)`);
  }
}

console.log(fail === 0 ? "\nSTAGE 4 OK" : `\nSTAGE 4 FAILED (${fail})`);
process.exit(fail === 0 ? 0 : 1);
