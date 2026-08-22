import type { Conjunction, StateVector, Vec3 } from "./types.ts";
import type { Propagator } from "./propagate.ts";
import { collisionProbability, encounterGeometry, COMBINED_HBR_M } from "./pc.ts";
import { add, distance, ricBasis, scale, sub, norm } from "./vec.ts";
import type { TrackingSource } from "./types.ts";

/**
 * Collision avoidance manoeuvres.
 *
 * The instinct is that dodging debris means moving sideways, out of the way.
 * It is the wrong instinct, and acting on it wastes most of the fuel: a radial
 * or cross-track push has to physically buy the separation you want, metre for
 * metre, and it mostly decays back within an orbit.
 *
 * The efficient move is to change WHEN you arrive, not where you pass. A small
 * push along the velocity vector raises the orbit slightly, a higher orbit has
 * a longer period, and a longer period means the satellite falls a little
 * further behind on every revolution. That lag accumulates:
 *
 *     in-track offset  =  3 * dv * (time since burn)
 *
 * Three times the burn, multiplied by all the time left. With a day and a half
 * of warning, opening eleven kilometres of separation costs about 0.03 m/s -
 * thirty millimetres per second, roughly a quarter of one percent of what a
 * SkySat-class bus carries.
 * Lead time is the resource being spent here, far more than propellant, which
 * is exactly why late warnings are so expensive and why an alerting system that
 * cries wolf has a real cost — every ignored alert burns lead time.
 *
 * The burn is modelled with the Clohessy-Wiltshire solution for an impulsive
 * in-track kick on a near-circular orbit, which carries both the secular drift
 * above and the periodic radial and in-track breathing that comes with it:
 *
 *     radial(t)   = (2 dv / n) * (1 - cos(n t))
 *     in-track(t) = (4 dv / n) * sin(n t)  -  3 dv t
 *
 * This is a first-order model and it is honest about being one: it is accurate
 * while the displacement stays small compared with the orbit, which for the
 * millimetre-per-second burns considered here it comfortably does. What it does
 * not do is re-fit an element set, so it should not be used to propagate the
 * post-burn orbit for days beyond the encounter.
 */

/** Sign convention: positive dv is prograde, which RAISES the orbit and makes the satellite arrive LATE. */
export interface BurnSpec {
  /** Minutes since T0. */
  burnMin: number;
  /** Along-track impulse, metres per second. */
  dvMps: number;
}

export interface CwOffset {
  radialM: number;
  inTrackM: number;
}

/** Clohessy-Wiltshire displacement from an in-track impulse. */
export function cwOffset(dvMps: number, elapsedMin: number, meanMotionRadPerMin: number): CwOffset {
  if (elapsedMin <= 0) return { radialM: 0, inTrackM: 0 };
  const n = meanMotionRadPerMin;
  const dv = dvMps / 1000; // km/s
  const t = elapsedMin * 60; // seconds
  const nt = n * elapsedMin; // radians
  const nPerSec = n / 60;

  const radialKm = (2 * dv / nPerSec) * (1 - Math.cos(nt));
  const inTrackKm = (4 * dv / nPerSec) * Math.sin(nt) - 3 * dv * t;
  return { radialM: radialKm * 1000, inTrackM: inTrackKm * 1000 };
}

/**
 * A propagator that behaves as though the burn had happened.
 *
 * Wrapping rather than re-fitting means every downstream consumer — the closest
 * approach search, the encounter geometry, the probability integral, the ground
 * track used for imaging — sees the post-burn satellite through the identical
 * interface and needs no special case. The manoeuvre becomes just another
 * trajectory.
 */
export function burnedPropagator(base: Propagator, burn: BurnSpec): Propagator {
  const n = base.satrec.no; // rad/min
  return {
    ...base,
    at(minutes: number): StateVector | null {
      const s = base.at(minutes);
      if (!s) return null;
      if (minutes <= burn.burnMin) return s;
      const off = cwOffset(burn.dvMps, minutes - burn.burnMin, n);
      const { radial, inTrack } = ricBasis(s.r, s.v);
      const shift = add(
        scale(radial, off.radialM / 1000),
        scale(inTrack, off.inTrackM / 1000),
      ) as Vec3;
      return { t: s.t, r: add(s.r, shift) as Vec3, v: s.v };
    },
  };
}

/** Closest approach between two propagators near a known time. */
function refineNear(
  a: Propagator,
  b: Propagator,
  aboutMin: number,
  halfWindowMin: number,
): { tcaMin: number; missKm: number } {
  const sep = (t: number): number => {
    const sa = a.at(t);
    const sb = b.at(t);
    return sa && sb ? distance(sa.r, sb.r) : Number.POSITIVE_INFINITY;
  };
  let lo = aboutMin - halfWindowMin;
  let hi = aboutMin + halfWindowMin;
  // Coarse pass first: the burn moves TCA, so the old one is only a hint.
  let bestT = aboutMin;
  let best = Number.POSITIVE_INFINITY;
  for (let t = lo; t <= hi; t += 1 / 60) {
    const d = sep(t);
    if (d < best) { best = d; bestT = t; }
  }
  lo = bestT - 1 / 60;
  hi = bestT + 1 / 60;
  for (let i = 0; i < 60; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (sep(m1) < sep(m2)) hi = m2;
    else lo = m1;
  }
  const tcaMin = (lo + hi) / 2;
  return { tcaMin, missKm: sep(tcaMin) };
}

export interface ManeuverOption {
  burn: BurnSpec;
  afterMissKm: number;
  afterPc: number;
  afterTcaMin: number;
  /** In-track offset accumulated by TCA, metres. */
  inTrackOffsetM: number;
  /** Change in altitude the burn produces, metres. */
  altitudeChangeM: number;
}

export interface ManeuverPlan extends ManeuverOption {
  conjunctionId: string;
  assetId: number;
  beforeMissKm: number;
  beforePc: number;
  beforeTcaMin: number;
  /** Fraction of the asset's remaining budget this spends. */
  fuelFraction: number;
  /** Why this burn and not another. */
  rationale: string;
}

export interface PlanOptions {
  /** Earliest the burn can be commanded, minutes since T0. */
  earliestBurnMin: number;
  /** Drive Pc below this. */
  targetPc: number;
  /** Asset's remaining budget, m/s. */
  fuelMps: number;
  secondaryTracking: TrackingSource;
}

/** Evaluate one candidate burn against one conjunction. */
function evaluate(
  primary: Propagator,
  secondary: Propagator,
  conjunction: Conjunction,
  burn: BurnSpec,
  secondaryTracking: TrackingSource,
): ManeuverOption | null {
  const burned = burnedPropagator(primary, burn);
  const { tcaMin, missKm } = refineNear(burned, secondary, conjunction.tcaMin, 3);
  const sa = burned.at(tcaMin);
  const sb = secondary.at(tcaMin);
  const unburned = primary.at(tcaMin);
  if (!sa || !sb || !unburned) return null;

  const geom = encounterGeometry(burned, secondary, sa, sb, tcaMin, secondaryTracking);
  const off = cwOffset(burn.dvMps, conjunction.tcaMin - burn.burnMin, primary.satrec.no);
  return {
    burn,
    afterMissKm: missKm,
    afterPc: collisionProbability(geom, COMBINED_HBR_M),
    afterTcaMin: tcaMin,
    inTrackOffsetM: off.inTrackM,
    altitudeChangeM: (norm(sa.r) - norm(unburned.r)) * 1000,
  };
}

/**
 * Find the cheapest burn that drives this conjunction below the target
 * probability.
 *
 * Both directions are tried. Sliding forward and sliding back are not
 * equivalent — the debris is a real object at a real place, and moving toward
 * it is possible — so the sign is chosen by result rather than by convention.
 * Magnitude is then found by bisection, because the miss distance grows
 * monotonically with burn size once the direction is right.
 */
export function planAvoidance(
  primary: Propagator,
  secondary: Propagator,
  conjunction: Conjunction,
  opts: PlanOptions,
): ManeuverPlan | null {
  const burnMin = Math.max(opts.earliestBurnMin, 0);
  // A burn after the encounter cannot prevent it.
  if (burnMin >= conjunction.tcaMin) return null;

  const before = evaluate(primary, secondary, conjunction, { burnMin, dvMps: 0 }, opts.secondaryTracking);
  if (!before) return null;

  const feasible = (dv: number): ManeuverOption | null =>
    evaluate(primary, secondary, conjunction, { burnMin, dvMps: dv }, opts.secondaryTracking);

  let bestSign = 0;
  let bestProbe: ManeuverOption | null = null;
  for (const sign of [1, -1]) {
    const probe = feasible(sign * opts.fuelMps);
    if (!probe) continue;
    if (!bestProbe || probe.afterPc < bestProbe.afterPc) {
      bestProbe = probe;
      bestSign = sign;
    }
  }
  if (!bestProbe || bestSign === 0) return null;
  // Even spending the entire budget cannot clear it. Say so rather than
  // returning a burn that does not work.
  if (bestProbe.afterPc > opts.targetPc) return null;

  // Bisect on magnitude for the cheapest burn that still clears the threshold.
  let lo = 0;
  let hi = opts.fuelMps;
  let best = bestProbe;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const r = feasible(bestSign * mid);
    if (r && r.afterPc <= opts.targetPc) {
      best = r;
      hi = mid;
    } else {
      lo = mid;
    }
  }

  const dv = Math.abs(best.burn.dvMps);
  const leadHours = (conjunction.tcaMin - burnMin) / 60;
  return {
    ...best,
    conjunctionId: conjunction.id,
    assetId: conjunction.primaryId,
    beforeMissKm: before.afterMissKm,
    beforePc: before.afterPc,
    beforeTcaMin: conjunction.tcaMin,
    fuelFraction: dv / opts.fuelMps,
    rationale:
      `${(dv * 1000).toFixed(1)} mm/s ${bestSign > 0 ? "prograde" : "retrograde"} at ${leadHours.toFixed(1)} h lead ` +
      `builds ${Math.abs(best.inTrackOffsetM).toFixed(0)} m of in-track separation by TCA`,
  };
}
