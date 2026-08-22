import type { Conjunction, ScoredConjunction, Severity, Asset } from "./types.ts";
import type { Propagator } from "./propagate.ts";
import { collisionProbability, encounterGeometry, missInSigmas, COMBINED_HBR_M } from "./pc.ts";
import { norm } from "./vec.ts";
import { estimateOffsetM } from "./observation.ts";

/**
 * Risk scoring and alerting.
 *
 * Probability answers "how likely". It does not answer "how much does it
 * matter", and an operator has to decide with both. Two conjunctions at the
 * same Pc are not equally worth a burn if one of them would destroy a satellite
 * that is currently the only one able to see a flood, and would do it at an
 * altitude where the wreckage stays in orbit for a century.
 *
 * So the ranking is Pc x consequence, and the two are kept visibly separate
 * rather than blended into one opaque number. The severity BAND, meanwhile,
 * comes from Pc alone — because the decision to act is a probability decision
 * with an industry-recognised threshold, and quietly letting consequence push
 * an unlikely event into a red band would be exactly the kind of invisible
 * judgement this system is supposed to remove.
 */

/**
 * The probability at which this operator commits to a manoeuvre.
 *
 * 1e-4 is the classic threshold, and it comes from human spaceflight and large
 * institutional satellites, where a burn is expensive, disruptive, and spends a
 * scarce resource. A small commercial imaging fleet is in the opposite
 * position: dozens of satellites, cheap propulsion, and a burn that costs some
 * fuel and a few collection opportunities rather than a mission. Operators in
 * that position act earlier, and this system is built for that operator, so the
 * threshold is set an order of magnitude lower and stated openly rather than
 * inherited by default.
 */
export const ACTION_THRESHOLD_PC = 1e-5;

/** Below the action threshold but worth watching for a new tracking update. */
export const WATCH_THRESHOLD_PC = 1e-6;

/** Below this, the event is reported for completeness and nothing more. */
export const NOTICE_THRESHOLD_PC = 1e-9;

export function severityFor(pc: number): Severity {
  if (pc >= ACTION_THRESHOLD_PC) return "critical";
  if (pc >= WATCH_THRESHOLD_PC) return "warning";
  if (pc >= NOTICE_THRESHOLD_PC) return "advisory";
  return "cleared";
}

/**
 * Roughly how long debris created at this altitude would stay in orbit.
 *
 * Drag falls off steeply with altitude: wreckage from a collision at 400 km
 * re-enters within a few years, while the Fengyun-1C cloud at 850 km is still
 * being tracked nearly two decades on and will be for centuries. A collision is
 * therefore not just a loss of one satellite — it is a durable hazard imposed
 * on everyone else flying that shell, and the consequence term has to carry
 * that or the system will treat a high collision as no worse than a low one.
 *
 * Returned normalised to 0..1 over the LEO band rather than in years, because
 * the years figure is far too uncertain to state as if it were known.
 */
export function persistenceWeight(altitudeKm: number): number {
  const lo = 350;
  const hi = 900;
  const x = Math.min(1, Math.max(0, (altitudeKm - lo) / (hi - lo)));
  // Squared, so the top of the band dominates the way the physics does.
  return x * x;
}

export interface ConsequenceBreakdown {
  /** Value of the imaging work this asset is currently holding, 0..1. */
  missionValue: number;
  /** How long the debris would persist, 0..1. */
  debrisPersistence: number;
  /** Energy of the impact relative to a severe LEO closing speed, 0..1. */
  impactEnergy: number;
  /** Weighted total, 0..1. */
  total: number;
  altitudeKm: number;
}

const WEIGHTS = { missionValue: 0.4, debrisPersistence: 0.35, impactEnergy: 0.25 };

/**
 * What is lost if this conjunction connects.
 *
 * `missionValue` is the hook the coupled decision layer pulls on: it rises when
 * the threatened satellite is the one holding a high-priority collect, which is
 * how a tasking decision ends up influencing a collision-avoidance ranking.
 */
export function consequenceOf(
  conjunction: Conjunction,
  altitudeKm: number,
  assignedTargetPriority: number | null,
): ConsequenceBreakdown {
  // No assignment still costs the fleet a satellite; call that a floor.
  const missionValue = assignedTargetPriority === null ? 0.35 : 0.35 + 0.65 * (assignedTargetPriority / 100);
  const debrisPersistence = persistenceWeight(altitudeKm);
  // 15 km/s is about the worst closing speed two LEO objects can manage.
  const impactEnergy = Math.min(1, (conjunction.relSpeedKmS / 15) ** 2);
  const total =
    WEIGHTS.missionValue * missionValue +
    WEIGHTS.debrisPersistence * debrisPersistence +
    WEIGHTS.impactEnergy * impactEnergy;
  return { missionValue, debrisPersistence, impactEnergy, total, altitudeKm };
}

export interface ScoreInput {
  conjunction: Conjunction;
  primary: Propagator;
  secondary: Propagator;
  /** Priority of whatever this asset is currently tasked to image, if anything. */
  assignedTargetPriority: number | null;
  /** How the secondary's position is known. Moves Pc by orders of magnitude. */
  secondaryTracking: Asset["tracking"];
}

export interface FullScore extends ScoredConjunction {
  breakdown: ConsequenceBreakdown;
  /** Miss distance expressed in sigmas of the error ellipse. */
  nSigma: number;
  /** Time from now until TCA is unrecoverable, minutes. */
  leadMin: number;
}

export function scoreConjunction(input: ScoreInput, nowMin = 0): FullScore {
  const { conjunction: c, primary, secondary } = input;
  const sa = primary.at(c.tcaMin);
  const sb = secondary.at(c.tcaMin);
  if (!sa || !sb) throw new Error(`cannot evaluate ${c.id}: propagation failed at TCA`);

  // `nowMin` is both the lead-time reference and the observation epoch: the
  // moment the assessment is being made. Passing it to the geometry is what
  // lets a later look at the same encounter see the tighter error ellipse that
  // intervening tracking updates bought. See lib/observation.ts.
  const tracking = input.secondaryTracking ?? "tle";
  const geom = encounterGeometry(primary, secondary, sa, sb, c.tcaMin, tracking, nowMin);

  /**
   * Refinement moves the estimate, not just the ellipse around it.
   *
   * The screened geometry is treated as the estimate AS OF EPOCH 0, not as
   * ground truth — which is what it actually is, since it comes from elements
   * with a stated uncertainty. Truth is taken to sit one epoch-0 sigma away
   * along the major axis, in a direction fixed per conjunction, and the
   * estimate walks toward it as the ellipse tightens.
   *
   * Written as a difference from the epoch-0 offset so that a run at epoch 0
   * applies no adjustment at all and reproduces the frozen scenario exactly.
   * Without this the ellipse would shrink around a fixed miss, every
   * conjunction's probability would slide monotonically to zero, and nothing
   * could ever escalate. See estimateOffsetM.
   */
  let adjusted = geom;
  if (nowMin !== 0) {
    const atZero = encounterGeometry(primary, secondary, sa, sb, c.tcaMin, tracking, 0);
    const walk =
      estimateOffsetM(c.id, geom.sigmaMajorM) - estimateOffsetM(c.id, atZero.sigmaMajorM);
    const missMajorM = geom.missMajorM + walk;
    adjusted = {
      ...geom,
      missMajorM,
      missM: Math.hypot(missMajorM, geom.missMinorM),
    };
  }

  const pc = collisionProbability(adjusted, COMBINED_HBR_M);
  const altitudeKm = norm(sa.r) - 6378.137;
  const breakdown = consequenceOf(c, altitudeKm, input.assignedTargetPriority);

  return {
    ...c,
    pc,
    hbrM: COMBINED_HBR_M,
    sigmaM: { major: adjusted.sigmaMajorM, minor: adjusted.sigmaMinorM },
    consequence: breakdown.total,
    risk: pc * breakdown.total,
    severity: severityFor(pc),
    breakdown,
    nSigma: missInSigmas(adjusted),
    leadMin: c.tcaMin - nowMin,
  };
}

/** Highest risk first. Ties break on the sooner event, which is the one that runs out of time. */
export function rankByRisk(scores: FullScore[]): FullScore[] {
  return [...scores].sort((a, b) => b.risk - a.risk || a.tcaMin - b.tcaMin);
}

/** Conjunctions above the action threshold inside a given lead time. */
export function alertsWithin(scores: FullScore[], windowMin: number, nowMin = 0): FullScore[] {
  return rankByRisk(
    scores.filter(
      (s) => s.severity === "critical" && s.tcaMin >= nowMin && s.tcaMin - nowMin <= windowMin,
    ),
  );
}

/** Assets carrying at least one critical conjunction. */
export function assetsAtRisk(scores: FullScore[]): Set<number> {
  return new Set(scores.filter((s) => s.severity === "critical").map((s) => s.primaryId));
}
