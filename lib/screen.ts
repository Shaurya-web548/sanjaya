import type { Asset, CatalogObject, Conjunction, Vec3 } from "./types.ts";
import { makePropagator, radialShell, type Propagator } from "./propagate.ts";
import { HORIZON_MIN } from "./time.ts";
import { distance, norm, sub, toRic } from "./vec.ts";

/**
 * Conjunction screening.
 *
 * The naive form of this problem is every pair times every instant in the
 * horizon, which for this catalogue is 31 740 pairs across three days. Run
 * honestly that is tens of billions of distance evaluations. It is made
 * tractable in three passes, cheapest first, and each pass may discard a pair
 * only when it can do so without ever hiding a real approach:
 *
 *   1. Radial sieve. Two objects whose radial shells do not overlap can never
 *      be closer than the gap between those shells. Comparing perigee against
 *      apogee costs nothing and removes about 98% of this catalogue, because
 *      the fleet sits near 400-460 km while most of the Fengyun-1C cloud is
 *      above 700 km. The shells are widened first -- see SGP4_SHELL_SLACK_KM.
 *
 *   2. Coarse sweep. Survivors get a cached ephemeris on a shared grid and we
 *      look for local minima of separation. The step is chosen against the
 *      worst-case closing speed so a real approach cannot slip between two
 *      samples -- see coarseGuardKm.
 *
 *   3. Refinement. Each candidate minimum is bracketed and squeezed by ternary
 *      search on the true propagator, which converges because separation is
 *      smooth and unimodal in the neighbourhood of a close approach.
 */

export interface ScreenConfig {
  /** Report approaches closer than this, km. */
  screenRadiusKm: number;
  /** Coarse grid step, seconds. */
  coarseStepSec: number;
  /** Horizon, minutes since T0. */
  horizonMin: number;
}

export const DEFAULT_SCREEN: ScreenConfig = {
  screenRadiusKm: 25,
  coarseStepSec: 30,
  horizonMin: HORIZON_MIN,
};

/**
 * How far the radial shells are widened before the sieve compares them.
 *
 * SGP4 carries *mean* elements, so the radius actually swept over one orbit
 * runs about 10 km outside the Keplerian shell you get by converting them
 * (measured in scripts/probe/s2-propagate.mts). Under-sizing this slack
 * silently deletes real conjunctions, which is the one failure mode a screener
 * is not allowed to have, so it is set to twice the measured excursion.
 */
const SGP4_SHELL_SLACK_KM = 20;

/**
 * Worst-case closing speed between two LEO objects, km/s.
 *
 * Two circular 500 km orbits meeting head-on close at roughly 15 km/s. The
 * fastest approach actually measured in this catalogue is 15.30 km/s, between
 * a SkySat and a retrograde-crossing Cosmos-2251 fragment, so the round 15 that
 * this constant started at was already below the data. It is set above the
 * measured maximum with room to spare, because the cost of over-sizing it is a
 * few more candidate minima to refine and the cost of under-sizing it is a
 * conjunction that never gets reported.
 */
const MAX_CLOSING_KM_S = 18;

/**
 * The separation below which a coarse local minimum is worth refining.
 *
 * In half a grid step a pair can move this far relative to each other, so any
 * true approach must appear on the grid at least this close to a sample. Keep
 * candidates under that bound and nothing real is lost.
 */
function coarseGuardKm(cfg: ScreenConfig): number {
  return MAX_CLOSING_KM_S * (cfg.coarseStepSec / 2) + cfg.screenRadiusKm;
}

export interface ScreenStats {
  pairsTotal: number;
  pairsAfterSieve: number;
  objectsPropagated: number;
  coarseSamples: number;
  candidateMinima: number;
  refined: number;
  found: number;
  sieveMs: number;
  ephemerisMs: number;
  sweepMs: number;
  refineMs: number;
}

/** Cached coarse ephemeris for one object: flat x,y,z triples on the grid. */
interface Ephemeris {
  prop: Propagator;
  xyz: Float64Array;
  /** 1 where the propagator produced a usable state. */
  ok: Uint8Array;
}

function buildEphemeris(prop: Propagator, cfg: ScreenConfig, n: number): Ephemeris {
  const xyz = new Float64Array(n * 3);
  const ok = new Uint8Array(n);
  const stepMin = cfg.coarseStepSec / 60;
  for (let i = 0; i < n; i++) {
    const s = prop.at(i * stepMin);
    if (!s) continue;
    xyz[i * 3] = s.r[0];
    xyz[i * 3 + 1] = s.r[1];
    xyz[i * 3 + 2] = s.r[2];
    ok[i] = 1;
  }
  return { prop, xyz, ok };
}

/** Squeeze a bracketed minimum of separation down to sub-second precision. */
function refineTca(
  a: Propagator,
  b: Propagator,
  loMin: number,
  hiMin: number,
): { tcaMin: number; missKm: number } | null {
  const sep = (t: number): number => {
    const sa = a.at(t);
    const sb = b.at(t);
    if (!sa || !sb) return Number.POSITIVE_INFINITY;
    return distance(sa.r, sb.r);
  };
  let lo = loMin;
  let hi = hiMin;
  // Ternary search. Sixty thirds-reductions take a two-minute bracket far below
  // a microsecond, which is much finer than the model being refined.
  for (let i = 0; i < 60; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (sep(m1) < sep(m2)) hi = m2;
    else lo = m1;
  }
  const tcaMin = (lo + hi) / 2;
  const missKm = sep(tcaMin);
  if (!Number.isFinite(missKm)) return null;
  return { tcaMin, missKm };
}

export function screenConjunctions(
  assets: Asset[],
  debris: CatalogObject[],
  cfg: ScreenConfig = DEFAULT_SCREEN,
): { conjunctions: Conjunction[]; stats: ScreenStats } {
  const tSieve = performance.now();

  // ---- pass 1: radial sieve --------------------------------------------
  const assetProps = assets
    .map((a) => makePropagator(a))
    .filter((p): p is Propagator => p !== null);
  const debrisProps = debris
    .map((d) => makePropagator(d))
    .filter((p): p is Propagator => p !== null);

  const slack = SGP4_SHELL_SLACK_KM + cfg.screenRadiusKm;
  const shellOf = new Map<Propagator, { perigeeKm: number; apogeeKm: number }>();
  for (const p of [...assetProps, ...debrisProps]) shellOf.set(p, radialShell(p));

  const pairsTotal = assetProps.length * debrisProps.length;
  const survivors: Array<[Propagator, Propagator]> = [];
  for (const a of assetProps) {
    const sa = shellOf.get(a)!;
    for (const d of debrisProps) {
      const sd = shellOf.get(d)!;
      const disjoint =
        sd.perigeeKm - slack > sa.apogeeKm + slack || sa.perigeeKm - slack > sd.apogeeKm + slack;
      if (!disjoint) survivors.push([a, d]);
    }
  }
  const sieveMs = performance.now() - tSieve;

  // ---- pass 2: coarse sweep --------------------------------------------
  const tEph = performance.now();
  const nSamples = Math.floor((cfg.horizonMin * 60) / cfg.coarseStepSec) + 1;
  const needed = new Set<Propagator>();
  for (const [a, d] of survivors) {
    needed.add(a);
    needed.add(d);
  }
  const eph = new Map<Propagator, Ephemeris>();
  for (const p of needed) eph.set(p, buildEphemeris(p, cfg, nSamples));
  const ephemerisMs = performance.now() - tEph;

  const tSweep = performance.now();
  const guard = coarseGuardKm(cfg);
  const stepMin = cfg.coarseStepSec / 60;
  type Candidate = { a: Propagator; d: Propagator; i: number };
  const candidates: Candidate[] = [];

  for (const [a, d] of survivors) {
    const ea = eph.get(a)!;
    const ed = eph.get(d)!;
    let prev = Number.POSITIVE_INFINITY;
    let cur = Number.POSITIVE_INFINITY;
    for (let i = 0; i < nSamples; i++) {
      let next = Number.POSITIVE_INFINITY;
      if (ea.ok[i] && ed.ok[i]) {
        const dx = ea.xyz[i * 3] - ed.xyz[i * 3];
        const dy = ea.xyz[i * 3 + 1] - ed.xyz[i * 3 + 1];
        const dz = ea.xyz[i * 3 + 2] - ed.xyz[i * 3 + 2];
        next = Math.sqrt(dx * dx + dy * dy + dz * dz);
      }
      // `cur` sits at index i-1 and is a local minimum of sampled separation.
      if (i >= 2 && cur <= prev && cur <= next && cur < guard) {
        candidates.push({ a, d, i: i - 1 });
      }
      prev = cur;
      cur = next;
    }
  }
  const sweepMs = performance.now() - tSweep;

  // ---- pass 3: refine ---------------------------------------------------
  const tRefine = performance.now();
  const found: Conjunction[] = [];
  for (const c of candidates) {
    const lo = Math.max(0, (c.i - 1) * stepMin);
    const hi = Math.min(cfg.horizonMin, (c.i + 1) * stepMin);
    const r = refineTca(c.a, c.d, lo, hi);
    if (!r || r.missKm > cfg.screenRadiusKm) continue;

    const sa = c.a.at(r.tcaMin);
    const sd = c.d.at(r.tcaMin);
    if (!sa || !sd) continue;

    const relPos = sub(sd.r, sa.r) as Vec3;
    const relVel = sub(sd.v, sa.v) as Vec3;

    found.push({
      id: `${c.a.noradId}-${c.d.noradId}-${r.tcaMin.toFixed(3)}`,
      primaryId: c.a.noradId,
      secondaryId: c.d.noradId,
      tcaMin: r.tcaMin,
      missKm: r.missKm,
      relSpeedKmS: norm(relVel),
      missRtnKm: toRic(relPos, sa.r, sa.v),
    });
  }
  const refineMs = performance.now() - tRefine;

  // One approach can be caught twice when the minimum sits on a sample. Keep
  // the closest reading of each.
  const byApproach = new Map<string, Conjunction>();
  for (const c of found) {
    const key = `${c.primaryId}-${c.secondaryId}-${Math.round(c.tcaMin)}`;
    const held = byApproach.get(key);
    if (!held || c.missKm < held.missKm) byApproach.set(key, c);
  }
  const deduped = [...byApproach.values()].sort((x, y) => x.tcaMin - y.tcaMin);

  return {
    conjunctions: deduped,
    stats: {
      pairsTotal,
      pairsAfterSieve: survivors.length,
      objectsPropagated: needed.size,
      coarseSamples: nSamples,
      candidateMinima: candidates.length,
      refined: found.length,
      found: deduped.length,
      sieveMs,
      ephemerisMs,
      sweepMs,
      refineMs,
    },
  };
}
