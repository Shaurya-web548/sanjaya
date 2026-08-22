/**
 * Observation epochs — why a second look at the same sky gives a different
 * answer.
 *
 * Everything else in this system is a pure function of a frozen snapshot, and
 * deliberately so: the same scenario has to produce the same conjunctions and
 * the same probabilities on every machine. But a monitoring system that
 * recomputes a frozen scenario returns an identical answer every time, and a
 * log of twenty identical rows is not memory — it is a screenshot taken twenty
 * times. Something real has to change between runs, or the run history, the
 * re-alerting and the trend view are all decoration.
 *
 * The honest thing that changes is not the geometry. It is what is KNOWN about
 * the geometry.
 *
 * ---------------------------------------------------------------------------
 * The mechanism
 *
 * A conjunction assessment is a statement about a predicted position, and the
 * uncertainty in that prediction is governed by how far it has been propagated
 * since the last orbit determination — not by how far in the future the event
 * is in absolute terms. lib/covariance.ts already models this: uncertainty
 * grows with the propagation span.
 *
 * So when an object is re-observed and a fresh orbit determination is issued,
 * the span from that determination to the event shrinks, the error ellipse
 * tightens, and the probability moves. This is not a modelling convenience —
 * it is the entire reason real operators watch a conjunction for days instead
 * of deciding once. A close approach seven days out sits inside an ellipse
 * tens of kilometres long and is almost always unactionable; the same
 * geometry two days out, after several tracking updates, can be an emergency.
 * Probability rising as an event approaches, then collapsing once the ellipse
 * is tight enough to show the miss is real, is the characteristic shape of
 * conjunction assessment.
 *
 * That shape is what makes the state machine in lib/lifecycle.ts meaningful.
 * NEW, WATCHING and RESOLVED are not labels sprayed onto static rows; they are
 * where a conjunction actually is on that curve.
 *
 * ---------------------------------------------------------------------------
 * What is assumed, stated plainly
 *
 * Real tracking cadences are not public and vary by object, sensor coverage
 * and how much anyone cares. The cadences below are stated plausible values,
 * chosen to reflect a genuine ordering — an operator knows its own satellite
 * far more often than the public catalogue is refreshed, and an object under a
 * paid radar campaign sits between the two. The ordering is the defensible
 * part; the exact numbers are an assumption, in the same way and for the same
 * reason as the covariance coefficients themselves.
 *
 * Determinism is preserved: observation times are a fixed function of the
 * epoch, not of a wall clock or a random draw. Two runs at the same epoch
 * agree exactly, which is what makes a difference between two runs at
 * different epochs mean something.
 */

import type { TrackingSource } from "./types.ts";
import { rngFor } from "./seed.ts";

/**
 * How often each class of object is re-observed, in minutes.
 *
 *  - `owner`     our own satellite. Onboard GNSS, downlinked every pass, with
 *                an orbit determination folded in a few times a day. Taken
 *                here as every three hours, roughly every second orbit.
 *  - `precision` an object under a dedicated radar campaign, which is what an
 *                operator pays for once something looks threatening. Six
 *                hours.
 *  - `tle`       the public catalogue. Element sets for LEO objects are
 *                typically refreshed once or twice a day, and for a small
 *                fragment often less. Twelve hours.
 */
export const CADENCE_MIN: Record<TrackingSource, number> = {
  owner: 180,
  precision: 360,
  tle: 720,
};

/**
 * Scenario time of the most recent orbit determination for an object, as seen
 * from an observation epoch.
 *
 * `tleEpochMin` is negative — the element set predates T0 by its age.
 *
 * Before the first refresh the answer is the element epoch itself, which is
 * precisely the behaviour the system had before observation epochs existed.
 * That is not an accident: it means a run at epoch 0 reproduces every
 * previously committed number exactly, so the probes, the recorded headline
 * probability and the dashboard's frozen scenario all still hold, and the
 * epoch machinery is additive rather than a rewrite of the physics.
 *
 * After that, determinations land on a fixed grid of multiples of the cadence.
 * A grid rather than a jittered sequence keeps the whole thing reproducible.
 */
export function lastOdMin(
  source: TrackingSource,
  tleEpochMin: number,
  epochMin: number,
  cadenceMin: number = CADENCE_MIN[source],
): number {
  if (epochMin < cadenceMin) return tleEpochMin;
  const k = Math.floor(epochMin / cadenceMin);
  return k * cadenceMin;
}

/**
 * How long a prediction has been propagated, in days, from the last orbit
 * determination to the moment being predicted.
 *
 * Clamped at zero. A negative span would mean predicting backwards to before
 * the determination that informs it, which is not a case this system produces
 * but is worth refusing rather than quietly returning a negative uncertainty.
 */
export function propagationSpanDays(lastOd: number, atMin: number): number {
  return Math.max(0, (atMin - lastOd) / 1440);
}

/**
 * How many fresh orbit determinations an object has received by an epoch.
 *
 * Shown in the run log so a reader can see why a probability moved: a row
 * whose probability jumped between two runs should have taken an update
 * between them, and if it did not, something else changed and is worth
 * looking at.
 */
export function updateCount(source: TrackingSource, epochMin: number): number {
  const cadence = CADENCE_MIN[source];
  return epochMin < cadence ? 0 : Math.floor(epochMin / cadence);
}

/**
 * How far the ESTIMATED miss sits from the truth at a given uncertainty.
 *
 * Shrinking the error ellipse while holding the predicted miss fixed is not
 * refinement — it is certainty about an unchanged answer, and it has a
 * predetermined outcome. For any non-zero miss the probability then falls
 * monotonically to zero on every conjunction, every time. The stage 10 probe
 * showed exactly that: the scenario event slid from 4.7e-5 to 1e-26 in a
 * straight line. Every event would resolve downward, no event could ever
 * escalate, and a state machine built on top would only ever walk one path.
 *
 * That is not how conjunction assessment behaves. A covariance is a statement
 * that the truth lies within about one sigma of the current estimate — which
 * says equally that the current estimate lies within about one sigma of the
 * truth. So when tracking improves, the ellipse tightens AND the estimate
 * moves, and the estimate can move either way. Most conjunctions refine away
 * and stand down. Some refine toward the primary and become real. An operator
 * cannot tell which in advance, and that uncertainty is the entire reason a
 * conjunction is watched for days instead of decided once.
 *
 * Modelled here as a fixed standard-normal draw per conjunction, scaled by the
 * uncertainty currently in force. The draw is keyed on the conjunction's own
 * id, so it is the same on every run and at every epoch — the estimate walks a
 * fixed path toward the truth rather than jittering, and two runs at the same
 * epoch still agree exactly. As sigma falls the offset falls with it, so the
 * estimate converges on the screened geometry, which is taken as truth.
 *
 * The coupling is 1: the offset is drawn at exactly the sigma the covariance
 * claims, because anything else would be asserting the covariance is wrong.
 */
export function estimateOffsetM(conjunctionId: string, sigmaMajorM: number): number {
  return standardNormalFor(conjunctionId) * sigmaMajorM;
}

/**
 * One fixed standard-normal value per label, by Box-Muller on the seeded
 * stream. Deterministic and stable across runs.
 */
function standardNormalFor(label: string): number {
  const rnd = rngFor(`estimate:${label}`);
  const u1 = Math.max(1e-12, rnd());
  const u2 = rnd();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
