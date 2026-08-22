import type { StateVector, TrackingSource, Vec3 } from "./types.ts";
import type { Propagator } from "./propagate.ts";
import { ricBasis } from "./vec.ts";
import { lastOdMin, propagationSpanDays } from "./observation.ts";

/**
 * Position uncertainty.
 *
 * THIS IS THE ASSUMPTION THAT CARRIES THE WHOLE PROBABILITY CALCULATION, and it
 * is the one thing here that is modelled rather than measured. Say so out loud.
 *
 * A two-line element set contains no covariance. Real conjunction assessment —
 * the kind CSpOC and commercial SSA providers do — attaches a covariance to
 * each object from the orbit determination that produced it, derived from the
 * actual tracking residuals. That data is not public, so nothing built on
 * public TLEs can reproduce it. What can be done honestly is to model the
 * uncertainty from the things a TLE *does* tell you, and to be explicit that
 * the resulting probabilities are indicative rather than operational.
 *
 * Three facts drive the model:
 *
 *   1. The error is overwhelmingly IN-TRACK. A small error in semi-major axis
 *      becomes an error in orbital period, which integrates into a growing
 *      along-track lead or lag. Radial and cross-track errors stay bounded and
 *      roughly periodic. This is why a covariance ellipsoid in LEO is a long
 *      thin cigar lying along the velocity vector, not a ball.
 *
 *   2. It GROWS WITH AGE. TLE accuracy is roughly a kilometre near epoch and
 *      degrades by a couple of km per day either side. This catalogue's element
 *      ages run from 8 hours to 30 days (see the stage 2 probe), so the spread
 *      matters: a month-old fragment is not known to anything like the
 *      precision of a satellite refreshed yesterday.
 *
 *   3. It grows FASTER FOR HIGH-DRAG OBJECTS. Atmospheric drag is the least
 *      predictable force in LEO, so a fit for an object strongly affected by it
 *      decays faster. A TLE reports exactly that susceptibility in its B* drag
 *      term, so B* is used here to modulate the growth rate. This is why a light
 *      fragment with a large area-to-mass ratio ends up with a much wider
 *      uncertainty than the satellite it is being screened against.
 *
 * The coefficients below are stated plausible values consistent with published
 * TLE accuracy studies. They are not fitted to truth data, because no truth
 * data is available here.
 */

/** 1-sigma in-track uncertainty at the element epoch, km. */
const SIGMA_IN_TRACK_AT_EPOCH_KM = 0.8;

/** Base in-track growth away from epoch, km per day. */
const IN_TRACK_GROWTH_KM_PER_DAY = 1.6;

/**
 * B* value treated as "typical drag". Objects above this grow their uncertainty
 * faster, in proportion. Chosen near the median of this catalogue.
 */
const BSTAR_REFERENCE = 2.0e-4;

/** Ceiling on the drag multiplier, so one absurd fitted B* cannot dominate. */
const MAX_DRAG_FACTOR = 5;

/** Radial 1-sigma as a fraction of in-track. The ellipsoid is a cigar, not a ball. */
const RADIAL_RATIO = 0.18;

/** Cross-track 1-sigma as a fraction of in-track. */
const CROSS_TRACK_RATIO = 0.25;

/**
 * Where an object's position knowledge comes from.
 *
 * This distinction is not cosmetic. An operator does not learn where its own
 * satellite is by reading a public TLE — it has onboard GNSS and a recent orbit
 * determination, and knows its own state to tens of metres. That is precisely
 * why operators submit ephemerides to the 18th Space Defense Squadron: a
 * screening run against an owner ephemeris is far tighter than one run against
 * two TLEs.
 *
 * Getting this wrong in the safe-sounding direction is still wrong. An earlier
 * version of this model derived our own satellites' uncertainty from their TLEs
 * like everything else, and the stage 4 probe caught the consequence: a SkySat
 * at 450 km came out *less* well known than a typical fragment, because it sits
 * deep enough in the atmosphere to have a large fitted B*. That is a true
 * statement about TLEs and a false statement about the operator's actual
 * knowledge.
 */
export type KnowledgeSource = TrackingSource;

/**
 * Non-TLE tracking qualities, as 1-sigma in-track uncertainty at the last orbit
 * determination and its growth per day.
 *
 * "owner" is our own satellite: onboard GNSS and a recent fit put it inside
 * tens of metres. "precision" is what a dedicated radar campaign delivers for
 * a debris object — commercial SSA providers track LEO debris to a few hundred
 * metres, which is roughly an order of magnitude better than a TLE and is the
 * entire reason an operator would pay for it.
 *
 * The gap between these rows and the TLE model above is the most consequential
 * number in this system. A conjunction that is unactionable on public elements
 * becomes an emergency on precision data at the identical miss distance,
 * because the error ellipse shrinks and the probability concentrates.
 */
const NON_TLE_QUALITY: Record<Exclude<KnowledgeSource, "tle">, { atOdKm: number; growthKmPerDay: number }> = {
  owner: { atOdKm: 0.03, growthKmPerDay: 0.06 },
  precision: { atOdKm: 0.15, growthKmPerDay: 0.32 },
};

export interface RicSigma {
  radialM: number;
  inTrackM: number;
  crossTrackM: number;
  /** Days from element epoch to the moment being evaluated. */
  ageDays: number;
  /** The drag multiplier applied, for display. */
  dragFactor: number;
  source: KnowledgeSource;
}

/** How much faster this object's fit decays than a typical one. */
export function dragFactor(prop: Propagator): number {
  const b = Math.abs(prop.satrec.bstar);
  return Math.min(MAX_DRAG_FACTOR, 1 + b / BSTAR_REFERENCE);
}

/**
 * 1-sigma position uncertainty of one object at a scenario time, in RIC.
 *
 * `observationEpochMin` is when the assessment is being MADE; `atMin` is the
 * moment being predicted. The uncertainty is governed by the span between the
 * last orbit determination available at that epoch and the event — not by how
 * far the event is from T0. See lib/observation.ts for why that distinction is
 * the whole basis of run-to-run change.
 *
 * At epoch 0 no refresh has happened yet for any source, so this reduces
 * exactly to the original age-from-element-epoch model and every previously
 * committed number is reproduced unchanged.
 */
export function positionSigma(
  prop: Propagator,
  atMin: number,
  source: KnowledgeSource = "tle",
  observationEpochMin = 0,
): RicSigma {
  const k = dragFactor(prop);

  if (source !== "tle") {
    // Measured from an orbit determination, the first of which we take to be
    // at T0, so this grows with the span since the most recent one.
    const q = NON_TLE_QUALITY[source];
    const od = lastOdMin(source, 0, observationEpochMin);
    const days = propagationSpanDays(od, atMin);
    const inTrackKm = q.atOdKm + q.growthKmPerDay * k * days;
    return {
      radialM: inTrackKm * RADIAL_RATIO * 1000,
      inTrackM: inTrackKm * 1000,
      crossTrackM: inTrackKm * CROSS_TRACK_RATIO * 1000,
      ageDays: days,
      dragFactor: k,
      source,
    };
  }

  // The element set predates T0 by its age, so its epoch is negative on the
  // scenario clock.
  const tleEpochMin = -prop.elementAgeDays * 1440;
  const od = lastOdMin("tle", tleEpochMin, observationEpochMin);
  const ageDays = propagationSpanDays(od, atMin);
  const inTrackKm = SIGMA_IN_TRACK_AT_EPOCH_KM + IN_TRACK_GROWTH_KM_PER_DAY * k * ageDays;
  return {
    radialM: inTrackKm * RADIAL_RATIO * 1000,
    inTrackM: inTrackKm * 1000,
    crossTrackM: inTrackKm * CROSS_TRACK_RATIO * 1000,
    ageDays,
    dragFactor: k,
    source,
  };
}

/** Symmetric 3x3, row-major. */
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];

/**
 * The RIC covariance rotated into the inertial frame the states live in.
 *
 * C_inertial = R * diag(sigma_r^2, sigma_i^2, sigma_c^2) * R^T, where the rows
 * of R are the RIC basis vectors expressed inertially. Two covariances may only
 * be added once they are in a common frame, which is the whole reason for this
 * step: each object has its own RIC frame and they do not coincide.
 */
export function ricCovarianceToInertial(state: StateVector, sigma: RicSigma): Mat3 {
  const { radial, inTrack, crossTrack } = ricBasis(state.r, state.v);
  const axes: Vec3[] = [radial, inTrack, crossTrack];
  const vars = [sigma.radialM ** 2, sigma.inTrackM ** 2, sigma.crossTrackM ** 2];

  const c = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const a = axes[k];
    const w = vars[k];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        c[i * 3 + j] += w * a[i] * a[j];
      }
    }
  }
  return c as unknown as Mat3;
}

/** Sum of two covariances. Valid only in a shared frame. */
export function addCov(a: Mat3, b: Mat3): Mat3 {
  return a.map((v, i) => v + b[i]) as unknown as Mat3;
}

/** v^T M w, used to project a covariance onto a direction pair. */
export function quadForm(m: Mat3, v: Vec3, w: Vec3): number {
  let s = 0;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      s += v[i] * m[i * 3 + j] * w[j];
    }
  }
  return s;
}
