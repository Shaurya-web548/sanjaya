import type { CatalogObject } from "./types.ts";
import { makePropagator, type Propagator } from "./propagate.ts";
import { distance } from "./vec.ts";

/**
 * Scenario injection.
 *
 * The committed catalogue is real, and over these three days the worst thing
 * that genuinely happens to this fleet is a 2.4 km pass at a collision
 * probability around 3e-6. That is the honest answer, and it is also the answer
 * that makes a demonstration impossible: no operator spends fuel at 3e-6, so
 * nothing downstream of the alert would ever fire.
 *
 * Waiting for a real emergency is not an option, so this module manufactures
 * one, under three rules:
 *
 *   1. It is a REAL FRAGMENT, not an invented object. The injected element set
 *      is a genuine catalogued fragment with one orbital element altered.
 *   2. It is altered PHYSICALLY. Only the mean anomaly moves — where the
 *      fragment sits along an orbit it already occupies. The orbit itself, its
 *      inclination, altitude, eccentricity and drag, are untouched. The two
 *      objects were always going to cross this point; the injection changes
 *      only whether they arrive together.
 *   3. It is LABELLED, everywhere it appears, all the way to the dashboard. A
 *      demo that hides its own scaffolding is just a lie with a progress bar.
 *
 * The result goes through the identical screening, probability and tasking code
 * as every real object. Nothing downstream knows it is special.
 */

/** Marks an object as manufactured for the scenario. Surfaced in the UI. */
export const INJECTED_PREFIX = "SCENARIO";

export function isInjected(o: { name: string }): boolean {
  return o.name.startsWith(INJECTED_PREFIX);
}

/** TLE checksum: digits sum mod 10, with a minus sign counting as one. */
function tleChecksum(line68: string): number {
  let sum = 0;
  for (const ch of line68.slice(0, 68)) {
    if (ch >= "0" && ch <= "9") sum += ch.charCodeAt(0) - 48;
    else if (ch === "-") sum += 1;
  }
  return sum % 10;
}

/** Rewrite line 2 with a new mean anomaly, fixing the checksum. */
export function setMeanAnomaly(tle2: string, degrees: number): string {
  const m = ((degrees % 360) + 360) % 360;
  const field = m.toFixed(4).padStart(8, " ");
  if (field.length !== 8) throw new Error(`mean anomaly field overflow: "${field}"`);
  const body = tle2.slice(0, 43) + field + tle2.slice(51, 68);
  return body + String(tleChecksum(body));
}

/** Read the mean anomaly out of line 2, degrees. */
export function getMeanAnomaly(tle2: string): number {
  return Number(tle2.slice(43, 51));
}

/** Rewrite the catalogue number in both lines, fixing both checksums. */
function setNoradId(tle1: string, tle2: string, id: number): [string, string] {
  const idField = String(id).padStart(5, "0");
  const b1 = tle1.slice(0, 2) + idField + tle1.slice(7, 68);
  const b2 = tle2.slice(0, 2) + idField + tle2.slice(7, 68);
  return [b1 + String(tleChecksum(b1)), b2 + String(tleChecksum(b2))];
}

export interface InjectionResult {
  object: CatalogObject;
  /** Mean anomaly shift applied, degrees. */
  deltaMeanAnomalyDeg: number;
  /** Miss distance achieved against the target asset, km. */
  achievedMissKm: number;
  /** When that approach happens, minutes since T0. */
  tcaMin: number;
  /** What the unmodified fragment would have done, km. */
  originalMissKm: number;
}

/** Closest approach of two propagators, coarse scan then ternary refinement. */
function closestApproach(
  a: Propagator,
  b: Propagator,
  fromMin: number,
  toMin: number,
  coarseStepMin: number,
): { missKm: number; tcaMin: number } {
  const sep = (t: number): number => {
    const sa = a.at(t);
    const sb = b.at(t);
    return sa && sb ? distance(sa.r, sb.r) : Number.POSITIVE_INFINITY;
  };
  let bestT = fromMin;
  let best = Number.POSITIVE_INFINITY;
  for (let t = fromMin; t <= toMin; t += coarseStepMin) {
    const d = sep(t);
    if (d < best) {
      best = d;
      bestT = t;
    }
  }
  let lo = Math.max(fromMin, bestT - coarseStepMin);
  let hi = Math.min(toMin, bestT + coarseStepMin);
  for (let i = 0; i < 60; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (sep(m1) < sep(m2)) hi = m2;
    else lo = m1;
  }
  const tcaMin = (lo + hi) / 2;
  return { missKm: sep(tcaMin), tcaMin };
}

/**
 * Build a scenario fragment that passes close to `target`.
 *
 * Sweeping the mean anomaly blindly does not work: at a closing speed above
 * 10 km/s the pair covers a thousand kilometres between two coarse samples, so
 * any grid loose enough to sweep is far too loose to see the approach it is
 * looking for. A first attempt at this did exactly that and bottomed out at
 * 5.7 km while aiming for 250 m.
 *
 * The search used instead exploits what a mean-anomaly shift actually *is*.
 * SGP4 advances the mean anomaly as M(t) = M0 + n*t, so adding dM to M0 is the
 * same as sliding the fragment along its own track in time by dM/n. Finding the
 * shift that causes a collision therefore reduces to finding the two moments,
 * one on each track, where the tracks themselves pass closest — a pure geometry
 * question with no timing in it — and then shifting the fragment by exactly the
 * gap between those two moments so it arrives when the asset does.
 *
 * That runs on cached ephemerides in one pass, and it is exact rather than
 * lucky.
 */
export function injectCloseApproach(
  base: CatalogObject,
  target: Propagator,
  opts: { aimMissKm: number; searchFromMin: number; searchToMin: number; noradId: number; label: string },
): InjectionResult | null {
  const baseProp = makePropagator(base);
  if (!baseProp) return null;
  const baseM = getMeanAnomaly(base.tle2);

  const original = closestApproach(target, baseProp, opts.searchFromMin, opts.searchToMin, 0.25);

  // --- find where the two tracks pass closest, ignoring timing -------------
  const stepMin = 1 / 6; // 10 s
  const n = Math.floor((opts.searchToMin - opts.searchFromMin) / stepMin) + 1;
  const ax = new Float64Array(n * 3);
  const bx = new Float64Array(n * 3);
  const aOk = new Uint8Array(n);
  const bOk = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const t = opts.searchFromMin + i * stepMin;
    const sa = target.at(t);
    const sb = baseProp.at(t);
    if (sa) { ax[i * 3] = sa.r[0]; ax[i * 3 + 1] = sa.r[1]; ax[i * 3 + 2] = sa.r[2]; aOk[i] = 1; }
    if (sb) { bx[i * 3] = sb.r[0]; bx[i * 3 + 1] = sb.r[1]; bx[i * 3 + 2] = sb.r[2]; bOk[i] = 1; }
  }

  // The fragment may be slid by up to one of its own orbital periods.
  const periodMin = (2 * Math.PI) / baseProp.satrec.no;
  const maxLag = Math.ceil(periodMin / stepMin);

  let bestI = -1;
  let bestJ = -1;
  let bestSep = Number.POSITIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    if (!aOk[i]) continue;
    const axi = ax[i * 3], ayi = ax[i * 3 + 1], azi = ax[i * 3 + 2];
    const jLo = Math.max(0, i - maxLag);
    const jHi = Math.min(n - 1, i + maxLag);
    for (let j = jLo; j <= jHi; j++) {
      if (!bOk[j]) continue;
      const dx = axi - bx[j * 3];
      const dy = ayi - bx[j * 3 + 1];
      const dz = azi - bx[j * 3 + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestSep) { bestSep = d2; bestI = i; bestJ = j; }
    }
  }
  if (bestI < 0 || bestJ < 0) return null;

  // Slide the fragment by the gap between the two moments. dM = n_motion * dt.
  const lagMin = (bestJ - bestI) * stepMin;
  const seedDeltaDeg = ((baseProp.satrec.no * lagMin) * 180) / Math.PI;

  const evaluate = (deltaDeg: number): { missKm: number; tcaMin: number; tle2: string } => {
    const tle2 = setMeanAnomaly(base.tle2, baseM + deltaDeg);
    const p = makePropagator({ ...base, tle2 });
    if (!p) return { missKm: Number.POSITIVE_INFINITY, tcaMin: 0, tle2 };
    const near = opts.searchFromMin + bestI * stepMin;
    const r = closestApproach(target, p, Math.max(opts.searchFromMin, near - 30), Math.min(opts.searchToMin, near + 30), stepMin);
    return { ...r, tle2 };
  };

  // Walk outward from the seed until the miss opens up to the aim distance.
  let bestDelta = seedDeltaDeg;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let d = -0.05; d <= 0.05; d += 0.0005) {
    const cand = seedDeltaDeg + d;
    const { missKm } = evaluate(cand);
    const score = Math.abs(missKm - opts.aimMissKm);
    if (score < bestScore) { bestScore = score; bestDelta = cand; }
  }

  const final = evaluate(bestDelta);
  if (!Number.isFinite(final.missKm)) return null;

  const [t1, t2] = setNoradId(base.tle1, final.tle2, opts.noradId);
  return {
    object: {
      noradId: opts.noradId,
      name: `${INJECTED_PREFIX} ${opts.label}`,
      kind: "debris",
      tle1: t1,
      tle2: t2,
      // A conjunction message from a precision tracking provider, not a TLE.
      // This is what makes the event actionable at all -- see the note above.
      tracking: "precision",
    },
    deltaMeanAnomalyDeg: bestDelta,
    achievedMissKm: final.missKm,
    tcaMin: final.tcaMin,
    originalMissKm: original.missKm,
  };
}
