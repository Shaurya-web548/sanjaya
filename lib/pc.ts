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
  observationEpochMin = 0,
): EncounterGeometry {
  const relPos = sub(stateSecondary.r, statePrimary.r) as Vec3;
  const relVel = sub(stateSecondary.v, statePrimary.v) as Vec3;

  // The primary is ours: we screen it against our own ephemeris, not its TLE.
  // The secondary uses whatever source its catalogue entry declares.
  // Both are evaluated as of the observation epoch, so a later assessment of
  // the same encounter sees the tighter ellipse that fresh tracking bought.
  const sigmaPrimary = positionSigma(primary, tcaMin, "owner", observationEpochMin);
  const sigmaSecondary = positionSigma(secondary, tcaMin, secondaryTracking, observationEpochMin);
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
const MIN_THETA_NODES = 1024;
const MAX_THETA_NODES = 200_000;

/** Nodes wanted per 1-sigma of the tightest axis across the disc. */
const NODES_PER_SIGMA = 25;

/** ln(Gamma(1/2)) = ln(sqrt(pi)). Used by the incomplete gamma below. */
const LN_GAMMA_HALF = 0.572364942924700087;

/**
 * Regularised lower incomplete gamma P(a, x), by series below the transition
 * and by continued fraction above it. Both converge to machine precision in a
 * few dozen terms; the split is at x = a + 1, where each is in its good regime.
 */
function gammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  const lnGammaA = a === 0.5 ? LN_GAMMA_HALF : NaN;

  if (x < a + 1) {
    // Series: P(a,x) = e^-x x^a / Gamma(a) * sum_n x^n / (a(a+1)...(a+n))
    let ap = a;
    let del = 1 / a;
    let sum = del;
    for (let n = 0; n < 300; n++) {
      ap++;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-17) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - lnGammaA);
  }

  // Continued fraction for Q(a,x), by modified Lentz.
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 300; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-17) break;
  }
  const q = Math.exp(-x + a * Math.log(x) - lnGammaA) * h;
  return 1 - q;
}

/** Error function, to machine precision. erf(x) = sign(x) * P(1/2, x^2). */
function erf(x: number): number {
  if (x === 0) return 0;
  const p = gammaP(0.5, x * x);
  return x > 0 ? p : -p;
}

const SQRT2 = Math.SQRT2;
const SQRT_2PI = Math.sqrt(2 * Math.PI);

/**
 * Probability that the two objects come within `hbrM` of each other.
 *
 * Integrates the projected 2D Gaussian over the hard-body disc. The disc is
 * centred at the origin (the primary) and the Gaussian is centred on the miss
 * vector.
 *
 * The integral is reduced to one dimension before any quadrature happens. For
 * a fixed y the disc spans x in +/- sqrt(R^2 - y^2), and the Gaussian is
 * separable, so the integral across x is a difference of error functions and
 * is exact. Only the sweep over y is quadratured:
 *
 *   Pc = INT_-R^R  N(y; my, sy) * [ Phi((X-mx)/sx) - Phi((-X-mx)/sx) ] dy
 *
 * with X = sqrt(R^2 - y^2). Substituting y = R sin(theta) removes the
 * square-root cusp at the two edges of the disc, where the integrand's
 * derivative is otherwise infinite and any equally-spaced rule converges at
 * barely better than first order.
 *
 * This replaced a 2D polar midpoint rule, which the stage 9 probe found could
 * return values above 1 — a total mass of 1.0002 on a 5000 x 120 m ellipse and
 * a "probability" of 1.0063 at an extreme axis ratio. The cause was the node
 * ceiling: resolving a 120 m minor axis across a 200 km disc needed more
 * radial nodes than the cap allowed, so the grid quietly under-resolved the
 * peak. Reducing a dimension analytically fixes that at the root rather than by
 * raising the cap — one axis now carries no quadrature error at all, and the
 * remaining sweep is cheap enough to resolve properly.
 */
export function collisionProbability(geom: EncounterGeometry, hbrM: number = COMBINED_HBR_M): number {
  const sx = geom.sigmaMajorM;
  const sy = geom.sigmaMinorM;
  if (!(sx > 0) || !(sy > 0) || !(hbrM > 0)) return 0;

  const mx = geom.missMajorM;
  const my = geom.missMinorM;
  const R = hbrM;

  // Resolve the tightest scale that varies across the disc: the minor axis if
  // it is narrower than the disc, otherwise the disc itself.
  const finest = Math.min(sy, R);
  const nodes = Math.min(
    MAX_THETA_NODES,
    Math.max(MIN_THETA_NODES, Math.ceil((NODES_PER_SIGMA * R) / finest)),
  );

  const dth = Math.PI / nodes;
  const invSy = 1 / sy;
  const kx = 1 / (SQRT2 * sx);

  let sum = 0;
  for (let i = 0; i < nodes; i++) {
    const th = -Math.PI / 2 + (i + 0.5) * dth;
    const cos = Math.cos(th);
    const y = R * Math.sin(th);
    const X = R * cos;

    const zy = (y - my) * invSy;
    const e = -0.5 * zy * zy;
    if (e < -745) continue; // underflows to zero anyway

    // Exact mass across the chord, as a difference of error functions.
    const chord = 0.5 * (erf((X - mx) * kx) - erf((-X - mx) * kx));
    sum += Math.exp(e) * chord * cos;
  }

  return (sum * R * dth) / (SQRT_2PI * sy);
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
