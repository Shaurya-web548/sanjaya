import type { StateVector, TrackingSource, Vec3 } from "./types.ts";
import type { Propagator } from "./propagate.ts";
import { addCov, positionSigma, quadForm, ricCovarianceToInertial, type RicSigma } from "./covariance.ts";
import { cross, dot, norm, sub, unit } from "./vec.ts";

/**
 * Collision probability by Foster's 2D method.
 *
 * Distance alone cannot tell you whether to burn fuel. A 500 m miss between two
 * objects known to 50 m is an emergency; the same 500 m between objects known
 * to 20 km is noise. Ranking by miss distance is exactly the behaviour that
 * trains operators to ignore alerts, which is the problem this system exists to
 * fix. So the ranking here is by probability, and probability needs geometry.
 *
 * The method, which is the standard one used operationally:
 *
 *   1. At TCA the relative position is perpendicular to the relative velocity —
 *      that is what "closest approach" means. So the miss vector already lies in
 *      the plane normal to the relative velocity. That plane is the ENCOUNTER
 *      PLANE, and the whole encounter can be collapsed onto it.
 *
 *   2. Over the seconds either side of TCA the pair moves in a straight line at
 *      constant relative velocity — at 10-15 km/s the encounter lasts
 *      milliseconds, far too briefly for gravity to curve anything. This is the
 *      "linear relative motion" assumption, and it is what makes a 3D problem
 *      through time into a 2D problem at an instant.
 *
 *   3. Both position covariances are summed (the uncertainty that matters is
 *      the uncertainty in the DIFFERENCE of the positions) and projected onto
 *      the encounter plane, giving a 2x2 covariance and an error ellipse.
 *
 *   4. The two objects are replaced by a single circle of radius HBR — the sum
 *      of their physical radii — centred at the primary. Pc is then the
 *      integral of the 2D Gaussian over that circle.
 *
 * The integral has no closed form. Chan's method expands it as a series;
 * here it is evaluated by polar quadrature instead, which is a few lines, has
 * no convergence caveats, and is checked against a seeded Monte Carlo draw in
 * scripts/probe/s4-pc.mts.
 *
 * Where this is optimistic: the linear assumption breaks down for very slow
 * encounters (below roughly 0.1 km/s), where the pair lingers and the true
 * probability needs a 3D integration through time. Nothing in this catalogue
 * comes close to that regime — the slowest measured approach is ~3 km/s — but
 * a production system would need to detect and handle it.
 */

/**
 * Hard-body radius of one of our own satellites, metres.
 *
 * A SkySat-class bus is roughly 0.6 x 0.6 x 0.95 m with deployed panels; 2.5 m
 * circumscribes it with margin.
 */
export const ASSET_HBR_M = 2.5;

/**
 * Hard-body radius assumed for a fragment of unknown size, metres.
 *
 * Catalogued debris has no published dimension, and assuming it is small is the
 * unsafe direction to be wrong in. Conjunction assessment practice is to use a
 * deliberately conservative default when the secondary's size is unknown, which
 * makes the reported Pc an upper bound rather than a guess.
 */
export const DEBRIS_HBR_M = 17.5;

/** Combined hard-body radius for an asset-versus-fragment screening, metres. */
export const COMBINED_HBR_M = ASSET_HBR_M + DEBRIS_HBR_M;

export interface EncounterGeometry {
  /** 1-sigma along the major axis of the projected error ellipse, m. */
  sigmaMajorM: number;
  /** 1-sigma along the minor axis, m. */
  sigmaMinorM: number;
  /** Miss vector resolved onto those axes, m. */
  missMajorM: number;
  missMinorM: number;
  /** Miss distance in the plane, m. Equals the 3D miss at TCA. */
  missM: number;
  /** How far from perpendicular the miss and relative velocity are, degrees. */
  perpendicularityErrDeg: number;
  sigmaPrimary: RicSigma;
  sigmaSecondary: RicSigma;
}

/**
 * Build the encounter-plane geometry for one conjunction.
 *
 * `primary` and `secondary` states must be evaluated at the same TCA.
 */
export function encounterGeometry(
  primary: Propagator,
  secondary: Propagator,
  statePrimary: StateVector,
  stateSecondary: StateVector,
  tcaMin: number,
  secondaryTracking: TrackingSource = "tle",
): EncounterGeometry {
  const relPos = sub(stateSecondary.r, statePrimary.r) as Vec3;
  const relVel = sub(stateSecondary.v, statePrimary.v) as Vec3;

  // The primary is ours: we screen it against our own ephemeris, not its TLE.
  // The secondary uses whatever source its catalogue entry declares.
  const sigmaPrimary = positionSigma(primary, tcaMin, "owner");
  const sigmaSecondary = positionSigma(secondary, tcaMin, secondaryTracking);
  const combined = addCov(
    ricCovarianceToInertial(statePrimary, sigmaPrimary),
    ricCovarianceToInertial(stateSecondary, sigmaSecondary),
  );

  // Encounter-plane basis. e1 points along the miss, e2 completes the plane.
  const vHat = unit(relVel);
  const e1 = unit(relPos);
  const e2 = unit(cross(vHat, e1));

  // At a true TCA the miss is perpendicular to the relative velocity. Report
  // how well that holds so the probe can catch a mis-converged refinement.
  const cosang = Math.abs(dot(unit(relPos), vHat));
  const perpendicularityErrDeg = Math.abs(90 - (Math.acos(Math.min(1, cosang)) * 180) / Math.PI);

  // Project the 3x3 onto the plane -> symmetric 2x2 [[a, b], [b, c]].
  const a = quadForm(combined, e1, e1);
  const b = quadForm(combined, e1, e2);
  const c = quadForm(combined, e2, e2);

  // Analytic eigendecomposition of the symmetric 2x2.
  const tr = a + c;
  const det = a * c - b * b;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const lambdaMajor = tr / 2 + disc;
  const lambdaMinor = Math.max(1e-12, tr / 2 - disc);

  // Eigenvector for the major axis, expressed in the (e1, e2) basis.
  let ux: number, uy: number;
  if (Math.abs(b) > 1e-12) {
    ux = lambdaMajor - c;
    uy = b;
  } else {
    // Already diagonal: the major axis is whichever of e1, e2 carries more variance.
    ux = a >= c ? 1 : 0;
    uy = a >= c ? 0 : 1;
  }
  const un = Math.hypot(ux, uy) || 1;
  ux /= un;
  uy /= un;

  // The miss vector is (|relPos|, 0) in the (e1, e2) basis, by construction of e1.
  const missM = norm(relPos) * 1000;
  const missMajorM = missM * ux;
  const missMinorM = missM * -uy;

  return {
    sigmaMajorM: Math.sqrt(lambdaMajor),
    sigmaMinorM: Math.sqrt(lambdaMinor),
    missMajorM,
    missMinorM,
    missM,
    perpendicularityErrDeg,
    sigmaPrimary,
    sigmaSecondary,
  };
}

/** Floor on quadrature resolution, and the ceiling that keeps it bounded. */
const MIN_RADIAL_NODES = 96;
const MAX_RADIAL_NODES = 4096;

/** Radial nodes wanted per 1-sigma of the tightest axis. */
const NODES_PER_SIGMA = 24;

/**
 * Probability that the two objects come within `hbrM` of each other.
 *
 * Integrates the projected 2D Gaussian over the hard-body disc using midpoint
 * polar quadrature. The disc is centred at the origin (the primary) and the
 * Gaussian is centred on the miss vector.
 *
 * The grid is sized against sigma, not against the disc. In the regime this
 * system actually operates in — a 20 m hard body inside an error ellipse
 * kilometres across — the integrand is nearly flat over the disc and a coarse
 * grid is exact to seven digits. But when the disc is large compared with
 * sigma the Gaussian peak sits inside it and a fixed grid under-resolves that
 * peak; the stage 4 probe caught exactly this, returning a "probability" of
 * 1.0023. A quantity that can exceed one is not a probability, so the node
 * count now scales with the ratio of the two.
 */
export function collisionProbability(geom: EncounterGeometry, hbrM: number = COMBINED_HBR_M): number {
  const sx = geom.sigmaMajorM;
  const sy = geom.sigmaMinorM;
  if (!(sx > 0) || !(sy > 0)) return 0;

  const mx = geom.missMajorM;
  const my = geom.missMinorM;

  const radialNodes = Math.min(
    MAX_RADIAL_NODES,
    Math.max(MIN_RADIAL_NODES, Math.ceil((NODES_PER_SIGMA * hbrM) / Math.min(sy, hbrM))),
  );
  const angularNodes = 2 * radialNodes;

  const dr = hbrM / radialNodes;
  const dth = (2 * Math.PI) / angularNodes;
  const k = 1 / (2 * Math.PI * sx * sy);

  let sum = 0;
  for (let i = 0; i < radialNodes; i++) {
    const r = (i + 0.5) * dr;
    for (let j = 0; j < angularNodes; j++) {
      const th = (j + 0.5) * dth;
      const x = r * Math.cos(th) - mx;
      const y = r * Math.sin(th) - my;
      const e = -0.5 * ((x * x) / (sx * sx) + (y * y) / (sy * sy));
      // Skip terms that cannot contribute; exp(-750) underflows to zero anyway.
      if (e > -745) sum += Math.exp(e) * r;
    }
  }
  return k * sum * dr * dth;
}

/**
 * Miss distance expressed in sigmas along the major axis of the error ellipse.
 *
 * This is the number that explains a counter-intuitive ranking to an operator:
 * a distant conjunction between well-known objects can sit at 8 sigma and be
 * ignorable, while a further one involving a month-old fragment sits at 1 sigma
 * and is not.
 */
export function missInSigmas(geom: EncounterGeometry): number {
  return Math.hypot(geom.missMajorM / geom.sigmaMajorM, geom.missMinorM / geom.sigmaMinorM);
}
