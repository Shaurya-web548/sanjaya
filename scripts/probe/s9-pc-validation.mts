/**
 * Stage 9 check: the probability integral against an exact closed form, and
 * the frame transforms underneath it against their own invariances.
 *
 * Stage 4 already checks the quadrature against a seeded Monte Carlo and the
 * small-disc limit. Both are approximations: Monte Carlo carries sampling
 * error, and the small-disc limit is only the leading term. Neither can catch
 * an error smaller than its own noise floor, and neither touches the frame
 * transforms at all — the rotation of each object's RIC covariance into the
 * inertial frame, their summation, and the projection onto the encounter
 * plane. A sign error or a transposed basis there produces a plausible number
 * that is wrong, which is the failure mode worth designing out before a demo.
 *
 * Two independent checks are added here.
 *
 * ---------------------------------------------------------------------------
 * 1. An exact answer, not an estimated one.
 *
 * When the projected error ellipse is CIRCULAR the integral has a closed form:
 * the distance from the origin to a point drawn from an isotropic Gaussian of
 * width sigma centred at distance d is Rice-distributed, and its CDF is the
 * Marcum Q-function. See exactCircularPc below for the cancellation-free form
 * actually evaluated.
 *
 * It is elementary, and it shares no code, no assumptions and no failure modes
 * with the integrator in lib/pc.ts. Agreement across eight cases spanning four
 * orders of magnitude in disc-to-sigma ratio is therefore real evidence and not
 * two copies of one mistake.
 *
 * The elliptical case has no comparable closed form, which is why the
 * integrator exists. But one that is correct on every circular case and
 * provably invariant under the transforms below is not plausibly wrong only
 * when the axes differ.
 *
 * This is what caught the bug that mattered. The original 2D polar midpoint
 * rule returned a total mass of 1.000167 on a 5000 x 120 m ellipse and a
 * "probability" of 1.0063 at an extreme axis ratio, because resolving a narrow
 * minor axis across a wide disc needed more nodes than its cap allowed. It was
 * replaced by a line integral whose inner dimension is done in closed form by
 * erf; worst error across the same cases fell from 6.7e-5 to 3.4e-9.
 *
 * ---------------------------------------------------------------------------
 * 2. Invariances, which a wrong frame transform cannot satisfy.
 *
 * Collision probability is a physical scalar. Rotating the entire encounter in
 * inertial space must not change it. Neither may relabelling which object is
 * primary, since the uncertainty that matters is the uncertainty in the
 * difference of the two positions and that is symmetric. Neither may measuring
 * every length in feet instead of metres, provided the hard-body radius is
 * converted with them.
 *
 * These are strong tests. A transposed rotation matrix passes a Monte Carlo
 * check — the Monte Carlo draws from the same wrong covariance — but it cannot
 * pass rotational invariance on a real encounter geometry.
 *
 * ---------------------------------------------------------------------------
 * On published benchmarks.
 *
 * The field's reference set is Alfano's 2009 Monte Carlo study (AAS 09-233),
 * whose cases are widely used to validate Pc implementations. Its inputs are
 * not reproduced here: a reference Pc quoted without the covariance, miss and
 * hard-body radius that produced it cannot validate anything, and reproducing
 * the cases from memory would be inventing them. The closed form above is a
 * stronger check in any case — it is exact where a Monte Carlo benchmark
 * carries its own sampling error.
 */
import { ASSETS, DEBRIS } from "../../data/catalog.ts";
import { screenConjunctions, DEFAULT_SCREEN } from "../../lib/screen.ts";
import { makePropagator } from "../../lib/propagate.ts";
import {
  collisionProbability,
  encounterGeometry,
  COMBINED_HBR_M,
  type EncounterGeometry,
} from "../../lib/pc.ts";
import type { StateVector, Vec3 } from "../../lib/types.ts";

let fail = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name.padEnd(46)} ${detail}`);
  if (!ok) fail++;
};

const rel = (a: number, b: number) => (b === 0 ? Math.abs(a) : Math.abs(a - b) / Math.abs(b));

// ===========================================================================
// 1. Exact closed form for the circular case.
// ===========================================================================

/** Lanczos log-gamma, g = 7. Accurate to ~1e-15 for positive arguments. */
const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
  1.5056327351493116e-7,
];
function lgamma(z: number): number {
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  z -= 1;
  let a = LANCZOS[0];
  const t = z + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i] / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

/**
 * Exact Pc for a circular projected covariance, via the Rice distribution.
 *
 * The distance from the origin to a point drawn from an isotropic Gaussian of
 * width sigma centred at distance d is Rice-distributed, so
 *
 *     Pc = P(distance <= R) = 1 - Q1(d/sigma, R/sigma)
 *
 * with Q1 the Marcum Q-function. Computing it that way is numerically wrong in
 * both tails: for a large miss Q1 rounds to exactly 1 and the subtraction
 * returns 0 instead of a small number, and for a large disc it rounds to 0.
 * An earlier version of this probe did exactly that and reported Pc = 1 for a
 * 50-sigma miss.
 *
 * Expanding the complement instead removes the cancellation entirely. Using
 * sum_k Poisson(k; lambda) = 1,
 *
 *     Pc = 1 - sum_k Poisson(k; lambda) * Q(k+1, x)
 *        =     sum_k Poisson(k; lambda) * P(k+1, x)
 *
 * where lambda = d^2/2, x = R^2/2, and P is the regularised LOWER incomplete
 * gamma — which for integer order is the upper tail of a Poisson(x). Every
 * term is now positive and nothing is ever subtracted.
 *
 * The Poisson(lambda) weights are formed in log space, because lambda reaches
 * 1250 for the deep-tail case and exp(-1250) underflows to zero, which would
 * silently zero the whole sum.
 */
function exactCircularPc(sigma: number, missDist: number, hbr: number): number {
  const lambda = (missDist / sigma) ** 2 / 2;
  const x = (hbr / sigma) ** 2 / 2;

  // Upper-tail probabilities of a Poisson(x): S[k] = P(Poisson(x) >= k).
  const jMax = Math.ceil(x + 12 * Math.sqrt(x + 1) + 80);
  const pmf = new Float64Array(jMax + 2);
  for (let j = 0; j <= jMax; j++) {
    const lg = -x + j * Math.log(Math.max(x, Number.MIN_VALUE)) - lgamma(j + 1);
    pmf[j] = x === 0 ? (j === 0 ? 1 : 0) : Math.exp(lg);
  }
  const suffix = new Float64Array(jMax + 3);
  for (let j = jMax; j >= 0; j--) suffix[j] = suffix[j + 1] + pmf[j];

  const kMax = Math.ceil(lambda + 12 * Math.sqrt(lambda + 1) + 80);
  let sum = 0;
  for (let k = 0; k <= kMax; k++) {
    const lg = -lambda + k * Math.log(Math.max(lambda, Number.MIN_VALUE)) - lgamma(k + 1);
    const w = lambda === 0 ? (k === 0 ? 1 : 0) : Math.exp(lg);
    if (w === 0 && k > lambda) break;
    const tail = k + 1 <= jMax + 1 ? suffix[k + 1] : 0;
    sum += w * tail;
  }
  return sum;
}

const synth = (sx: number, sy: number, mx: number, my: number): EncounterGeometry => ({
  sigmaMajorM: sx,
  sigmaMinorM: sy,
  missMajorM: mx,
  missMinorM: my,
  missM: Math.hypot(mx, my),
  perpendicularityErrDeg: 0,
  sigmaPrimary: null as never,
  sigmaSecondary: null as never,
});

console.log("=== quadrature vs exact closed form (circular covariance) ===");
console.log("  Pc = sum_k Poisson(k; d^2/2) * P(k+1, R^2/2)  — Rice CDF, cancellation-free");
console.log();
console.log(
  `  ${"regime".padEnd(26)} ${"d/sig".padStart(6)} ${"R/sig".padStart(7)} ${"quadrature".padStart(13)} ${"exact".padStart(13)} ${"rel err".padStart(10)}`,
);

/**
 * Three regimes, because the quadrature behaves differently in each and a
 * single test case would only exercise one of them.
 *
 *   - operational: a 20 m hard body inside an error ellipse kilometres wide.
 *     The integrand is flat across the disc. This is where every real
 *     conjunction in this system sits.
 *   - comparable: disc and sigma within an order of magnitude. The integrand
 *     varies appreciably across the disc.
 *   - disc-dominated: the Gaussian peak sits inside the disc. This is the case
 *     that produced a "probability" of 1.0023 before the node count was made
 *     to scale with sigma, so it is the one most worth keeping.
 */
const circularCases: { name: string; sigma: number; miss: number; hbr: number }[] = [
  { name: "operational (tiny disc)", sigma: 1200, miss: 488, hbr: 20 },
  { name: "operational, far miss", sigma: 900, miss: 4200, hbr: 20 },
  { name: "operational, deep tail", sigma: 500, miss: 3000, hbr: 20 },
  { name: "comparable, centred", sigma: 100, miss: 0, hbr: 40 },
  { name: "comparable, offset", sigma: 100, miss: 150, hbr: 60 },
  { name: "disc-dominated", sigma: 25, miss: 10, hbr: 100 },
  { name: "disc-dominated, offset", sigma: 25, miss: 60, hbr: 120 },
  { name: "near-certain overlap", sigma: 10, miss: 5, hbr: 200 },
];

for (const c of circularCases) {
  const g = synth(c.sigma, c.sigma, c.miss, 0);
  const quad = collisionProbability(g, c.hbr);
  const exact = exactCircularPc(c.sigma, c.miss, c.hbr);
  const e = rel(quad, exact);
  console.log(
    `  ${c.name.padEnd(26)} ${(c.miss / c.sigma).toFixed(2).padStart(6)} ${(c.hbr / c.sigma).toFixed(3).padStart(7)} ${quad.toExponential(6).padStart(13)} ${exact.toExponential(6).padStart(13)} ${e.toExponential(2).padStart(10)}`,
  );
}
console.log();

const worstCircular = Math.max(
  ...circularCases.map((c) =>
    rel(collisionProbability(synth(c.sigma, c.sigma, c.miss, 0), c.hbr), exactCircularPc(c.sigma, c.miss, c.hbr)),
  ),
);
check("quadrature matches closed form", worstCircular < 1e-6, `worst relative error ${worstCircular.toExponential(2)}`);

// The series itself must be a probability, and must saturate correctly.
check(
  "closed form saturates to 1",
  rel(exactCircularPc(50, 0, 5000), 1) < 1e-10,
  `Pc(R=100 sigma, d=0) = ${exactCircularPc(50, 0, 5000).toFixed(12)}`,
);
check(
  "closed form vanishes in deep tail",
  exactCircularPc(100, 5000, 1) < 1e-100,
  `Pc(d=50 sigma) = ${exactCircularPc(100, 5000, 1).toExponential(2)}`,
);

// ===========================================================================
// 2. Quadrature normalisation on an elliptical geometry.
// ===========================================================================
console.log();
console.log("=== quadrature normalisation ===");

// Integrated over a disc large enough to contain essentially all the mass, the
// result must be 1 whatever the axis ratio. This is the one global statement
// that can be made about the elliptical case without a closed form.
for (const [sx, sy] of [
  [1000, 1000],
  [2000, 400],
  [5000, 120],
]) {
  const g = synth(sx, sy, 0, 0);
  const total = collisionProbability(g, 40 * Math.max(sx, sy));
  check(
    `total mass, sigma ${sx}x${sy} m`,
    rel(total, 1) < 1e-6,
    `integral = ${total.toFixed(9)}`,
  );
}

// A probability may never exceed one, whatever the ratio of disc to sigma.
let overUnity = 0;
let worstOver = 0;
for (const sigma of [5, 10, 50, 200, 1000]) {
  for (const hbr of [1, 20, 100, 500, 5000]) {
    for (const miss of [0, sigma, 3 * sigma]) {
      const p = collisionProbability(synth(sigma, sigma * 0.4, miss, 0), hbr);
      if (p > 1 + 1e-9) overUnity++;
      worstOver = Math.max(worstOver, p);
    }
  }
}
check("no case exceeds unity", overUnity === 0, `75 combinations, max Pc = ${worstOver.toFixed(9)}`);

// ===========================================================================
// 3. Invariances on a real encounter geometry.
// ===========================================================================
console.log();
console.log("=== frame invariance on a real encounter ===");

// Take the tightest genuine conjunction in the catalogue, so the transforms are
// exercised on real states rather than on synthetic numbers that might happen
// to be benign.
const { conjunctions } = screenConjunctions(ASSETS, DEBRIS, DEFAULT_SCREEN);
const tightest = [...conjunctions].sort((a, b) => a.missKm - b.missKm)[0];
if (!tightest) {
  console.log("  no conjunction available to test against");
  process.exit(1);
}

const primaryObj = ASSETS.find((a) => a.noradId === tightest.primaryId)!;
const secondaryObj = DEBRIS.find((d) => d.noradId === tightest.secondaryId)!;
const pProp = makePropagator(primaryObj)!;
const sProp = makePropagator(secondaryObj)!;
const sa = pProp.at(tightest.tcaMin)!;
const sb = sProp.at(tightest.tcaMin)!;

const basePc = collisionProbability(encounterGeometry(pProp, sProp, sa, sb, tightest.tcaMin, "tle"));
console.log(
  `  ${primaryObj.callSign} vs #${secondaryObj.noradId}, miss ${(tightest.missKm * 1000).toFixed(0)} m, Pc ${basePc.toExponential(4)}`,
);
console.log();

/** Rotation about an arbitrary axis by an arbitrary angle, Rodrigues form. */
function rotator(axis: Vec3, angleRad: number): (v: Vec3) => Vec3 {
  const n = Math.hypot(axis[0], axis[1], axis[2]);
  const [kx, ky, kz] = [axis[0] / n, axis[1] / n, axis[2] / n];
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return (v: Vec3): Vec3 => {
    const dotkv = kx * v[0] + ky * v[1] + kz * v[2];
    const crx = ky * v[2] - kz * v[1];
    const cry = kz * v[0] - kx * v[2];
    const crz = kx * v[1] - ky * v[0];
    return [
      v[0] * c + crx * s + kx * dotkv * (1 - c),
      v[1] * c + cry * s + ky * dotkv * (1 - c),
      v[2] * c + crz * s + kz * dotkv * (1 - c),
    ];
  };
}

/**
 * Rotating both objects rigidly rotates every frame built from them — the RIC
 * bases, the inertial covariances, the encounter plane. If the covariance
 * rotation were transposed, or the encounter-plane basis built left-handed,
 * the ellipse would no longer follow the geometry and this would move.
 */
const rotations: { name: string; axis: Vec3; deg: number }[] = [
  { name: "90 deg about x", axis: [1, 0, 0], deg: 90 },
  { name: "37 deg about z", axis: [0, 0, 1], deg: 37 },
  { name: "180 deg about y", axis: [0, 1, 0], deg: 180 },
  { name: "123 deg about (1,2,3)", axis: [1, 2, 3], deg: 123 },
];

let worstRot = 0;
for (const r of rotations) {
  const R = rotator(r.axis, (r.deg * Math.PI) / 180);
  const rot = (s: StateVector): StateVector => ({ t: s.t, r: R(s.r), v: R(s.v) });
  // The propagators are only consulted for their B* and element age, which
  // rotation does not touch, so passing them through unrotated is correct.
  const g = encounterGeometry(pProp, sProp, rot(sa), rot(sb), tightest.tcaMin, "tle");
  const pc = collisionProbability(g);
  const e = rel(pc, basePc);
  worstRot = Math.max(worstRot, e);
  console.log(`  ${r.name.padEnd(26)} Pc ${pc.toExponential(6)}   rel err ${e.toExponential(2)}`);
}
console.log();
check("Pc invariant under rotation", worstRot < 1e-9, `worst relative error ${worstRot.toExponential(2)}`);

/**
 * Swapping which object is primary reverses the miss vector and exchanges the
 * two RIC frames. The summed covariance is unchanged, so Pc must be too: e1
 * flips sign, e2 does not (both relative vectors flip, and their cross product
 * is therefore unchanged), so the projected 2x2 keeps its trace and its
 * determinant and the eigenvalues come out identical.
 *
 * Both objects must be given the SAME tracking quality for this to be a test
 * of the geometry. encounterGeometry always treats its primary as ours and its
 * secondary as catalogued, so swapping while leaving the sources alone would
 * compare an asset-known-well/debris-known-badly pair against the reverse —
 * two different physical situations that should legitimately differ. An
 * earlier version of this probe did exactly that and reported a 16 km ellipse
 * against a 265 m one, which is a correct answer to the wrong question.
 */
const forward = encounterGeometry(pProp, sProp, sa, sb, tightest.tcaMin, "owner");
const swapped = encounterGeometry(sProp, pProp, sb, sa, tightest.tcaMin, "owner");
const swapErr = rel(collisionProbability(swapped), collisionProbability(forward));
check(
  "Pc symmetric under relabelling",
  swapErr < 1e-9,
  `Pc ${collisionProbability(forward).toExponential(6)} vs ${collisionProbability(swapped).toExponential(6)}`,
);

/**
 * Scale invariance. Pc is dimensionless, so measuring every length in a
 * different unit — sigma, miss and hard-body radius together — must leave it
 * unchanged. This catches a stray hard-coded metre-to-kilometre factor, which
 * is the single most common unit bug in this domain.
 */
console.log();
console.log("=== scale invariance ===");
let worstScale = 0;
for (const k of [0.3048, 3, 1000]) {
  const g0 = synth(1200, 340, 488, 120);
  const gk = synth(1200 * k, 340 * k, 488 * k, 120 * k);
  const p0 = collisionProbability(g0, 20);
  const pk = collisionProbability(gk, 20 * k);
  const e = rel(pk, p0);
  worstScale = Math.max(worstScale, e);
  console.log(`  x${String(k).padEnd(8)} Pc ${p0.toExponential(6)} -> ${pk.toExponential(6)}   rel err ${e.toExponential(2)}`);
}
console.log();
check("Pc invariant under unit change", worstScale < 1e-6, `worst relative error ${worstScale.toExponential(2)}`);

// ===========================================================================
// 4. Monotonicity — the directions the answer must move in.
// ===========================================================================
console.log();
console.log("=== monotonicity ===");

let missMonotone = true;
let prev = Infinity;
for (const d of [0, 200, 400, 800, 1600, 3200]) {
  const p = collisionProbability(synth(1000, 400, d, 0), 20);
  if (p > prev) missMonotone = false;
  prev = p;
}
check("Pc falls as miss grows", missMonotone, "6 miss distances, 0 to 3200 m");

let hbrMonotone = true;
prev = -Infinity;
for (const R of [1, 5, 20, 50, 200, 800]) {
  const p = collisionProbability(synth(1000, 400, 500, 0), R);
  if (p < prev) hbrMonotone = false;
  prev = p;
}
check("Pc rises as hard body grows", hbrMonotone, "6 radii, 1 to 800 m");

let sigmaPeak = true;
// Shrinking the ellipse around a fixed non-zero miss must eventually drive Pc
// down, after rising through the point where the ellipse best concentrates on
// the miss. A model that only ever rose with precision would be wrong.
const sweep = [4000, 2000, 1000, 500, 250, 120, 60, 30].map((s) =>
  collisionProbability(synth(s, s * 0.35, 488, 0), 20),
);
const peakIdx = sweep.indexOf(Math.max(...sweep));
sigmaPeak = peakIdx > 0 && peakIdx < sweep.length - 1;
check(
  "Pc peaks then falls as ellipse tightens",
  sigmaPeak,
  `peak at sigma index ${peakIdx} of ${sweep.length - 1}, Pc ${Math.max(...sweep).toExponential(3)}`,
);

console.log();
if (fail > 0) {
  console.log(`${fail} check(s) failed.`);
  process.exit(1);
}
console.log("stage 9 ok — quadrature validated against exact closed form and frame invariances");
