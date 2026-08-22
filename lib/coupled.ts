import type { Assignment, Target } from "./types.ts";
import type { Propagator } from "./propagate.ts";
import type { FullScore } from "./risk.ts";
import { WATCH_THRESHOLD_PC } from "./risk.ts";
import { planAvoidance, type ManeuverPlan } from "./maneuver.ts";
import { planImaging, type PlanResult, type Unavailability } from "./tasking.ts";
import type { Scenario } from "./scenario.ts";
import { clockLabel, leadTimeLabel } from "./time.ts";

/**
 * The coupled decision layer.
 *
 * This is the part that does not exist in the tools operators actually use.
 * Conjunction assessment lives in one system and imaging tasking lives in
 * another, and the link between them is a human noticing. But the two are
 * physically joined: the satellite that has to survive is the same satellite
 * that owes someone a photograph, and a decision made in one system silently
 * spends a resource belonging to the other.
 *
 * FIRST, THE CLAIM THIS LAYER DOES NOT MAKE. The intuitive story — "the
 * satellite manoeuvres, so its ground track moves, so it can no longer see the
 * target" — is false, and it is worth being precise about why, because it is
 * the story a demonstration is tempted to tell. The burn that clears this alert
 * moves the satellite a few kilometres along its own track, growing to roughly
 * twenty over the three days that follow. At 7.6 km/s that is a second or two
 * of timing, and it is worth under two degrees of look angle even on the
 * furthest collect - against a thirty degree slew limit, and at a cost of under
 * two percent of ground sample distance. Measured in the stage 8 probe: not one
 * window is destroyed and not one collect is pushed past the slew limit.
 * Nothing about WHERE the satellite can look stops it doing its job.
 *
 * WHAT ACTUALLY COUPLES THEM IS TIME, in two directions.
 *
 *   Manoeuvre -> tasking. A satellite executing an avoidance burn is not
 *   available for imaging. Its attitude is committed to the thruster rather
 *   than the camera beforehand, and afterwards its orbit is no longer the orbit
 *   the tasking system holds. You do not commit a sub-metre pointing collect on
 *   an ephemeris you have not re-determined, so tasking is frozen until
 *   telemetry has been downlinked and a new orbit fitted. That freeze, not the
 *   geometry, is what costs pictures.
 *
 *   Tasking -> manoeuvre. Which satellite is carrying the flood collect changes
 *   what a collision would cost, and therefore where that conjunction belongs
 *   in the ranking. Consequence is not a property of the orbit alone.
 *
 * And because the operator chooses WHEN to burn, those two facts turn into a
 * real decision rather than a notification. Burning early is cheap in fuel and
 * expensive in pictures, because the freeze lands earlier in the plan while
 * more of it is still ahead. Burning late is the reverse. This layer prices
 * both and picks, and then says what it picked and what it gave up.
 */

/** Minutes before the burn during which the satellite is preparing and cannot image. */
export const MANEUVER_PREP_MIN = 30;

/**
 * Minutes after the burn during which tasking stays frozen.
 *
 * Not a settling time — the bus is stable within minutes. This is the orbit
 * determination: telemetry has to reach the ground on the next station passes,
 * a new fit has to be produced, and it has to reach the tasking system before
 * anyone can promise a metre-scale pointing collect on it. Twelve hours is
 * roughly seven orbits and is a realistic figure for a GNSS-equipped small
 * satellite with a commercial ground network. It is the single most
 * consequential number in this file: halve it and most of the conflicts this
 * layer resolves stop existing.
 */
export const TASKING_FREEZE_MIN = 12 * 60;

/**
 * How much a metre per second of propellant is worth, in target-priority points.
 *
 * This is a policy dial, not a physical constant, and it deserves to be argued
 * about rather than buried. At 150, giving up a priority-95 flood collect is
 * worth about 0.63 m/s of extra fuel, while giving up a priority-40 routine
 * survey is worth only 0.27 m/s. Set it near zero and the system always burns
 * at the cheapest moment and lets the pictures fall where they may; set it very
 * high and it will spend most of a satellite's remaining life to protect one
 * frame. The right value belongs to whoever owns the fleet.
 */
export const FUEL_PRICE_PER_MPS = 150;

/** Lead time the operator needs to command a burn at all. */
export const COMMAND_LEAD_MIN = 45;

export interface DisplacedCollect {
  targetId: string;
  targetName: string;
  priority: number;
  /** Where it sat in the baseline plan. */
  before: Assignment | null;
  /** Where it sits after the manoeuvre, if anywhere. */
  after: Assignment | null;
  /** Minutes later than baseline. Negative means earlier. */
  delayMin: number;
  lost: boolean;
}

export interface BurnCandidate {
  burnMin: number;
  maneuver: ManeuverPlan;
  freeze: Unavailability;
  plan: PlanResult;
  displaced: DisplacedCollect[];
  /** Priority-weighted value of imaging given up, in target-priority points. */
  missionLoss: number;
  /** missionLoss + fuel priced into the same units. */
  cost: number;
}

export interface CoupledDecision {
  alert: FullScore;
  baseline: PlanResult;
  /** The burn the system recommends. */
  chosen: BurnCandidate;
  /** The cheapest burn by fuel alone, for contrast. Often not the chosen one. */
  cheapestFuel: BurnCandidate;
  candidates: BurnCandidate[];
  /** Plain-language account of the decision, one line per point. */
  explanation: string[];
  buildMs: number;
}

/** Compare a re-planned schedule against the baseline. */
function diffPlans(baseline: PlanResult, candidate: PlanResult, targets: Target[]): DisplacedCollect[] {
  const byId = new Map(targets.map((t) => [t.id, t]));
  const b = new Map(baseline.assignments.map((a) => [a.targetId, a]));
  const c = new Map(candidate.assignments.map((a) => [a.targetId, a]));
  const out: DisplacedCollect[] = [];

  for (const [targetId, before] of b) {
    const after = c.get(targetId) ?? null;
    const target = byId.get(targetId)!;
    const changed = !after || after.assetId !== before.assetId || Math.abs(after.window.bestMin - before.window.bestMin) > 1e-9;
    if (!changed) continue;
    out.push({
      targetId,
      targetName: target.name,
      priority: target.priority,
      before,
      after,
      delayMin: after ? after.window.bestMin - before.window.bestMin : Number.POSITIVE_INFINITY,
      lost: after === null,
    });
  }
  return out;
}

/**
 * What the displacement costs, in target-priority points.
 *
 * Losing a collect entirely costs its full priority. Delaying one costs a
 * fraction that grows with the delay and saturates after a day, because for
 * disaster response a picture that arrives a day late has lost most of its
 * value but not all of it — and a picture that never arrives has lost all of it.
 */
function missionLossOf(displaced: DisplacedCollect[]): number {
  let loss = 0;
  for (const d of displaced) {
    if (d.lost) {
      loss += d.priority;
    } else if (d.delayMin > 0) {
      loss += d.priority * Math.min(1, d.delayMin / (24 * 60)) * 0.6;
    }
  }
  return loss;
}

export interface CoupleOptions {
  targets: Target[];
  /** Now, minutes since T0. */
  nowMin?: number;
  /** How many burn slots to evaluate across the available lead time. */
  slots?: number;
  targetPc?: number;
}

/**
 * Decide the burn, and re-plan the imaging around it.
 */
export function coupledDecision(
  scenario: Scenario,
  alert: FullScore,
  opts: CoupleOptions,
): CoupledDecision | null {
  const t0 = performance.now();
  const nowMin = opts.nowMin ?? 0;
  const slots = opts.slots ?? 24;
  const targetPc = opts.targetPc ?? WATCH_THRESHOLD_PC;

  const primary = scenario.propagators.get(alert.primaryId);
  const secondary = scenario.propagators.get(alert.secondaryId);
  const asset = scenario.assets.find((a) => a.noradId === alert.primaryId);
  if (!primary || !secondary || !asset) return null;

  // The baseline plan, and the access windows behind it. The windows are
  // computed once and reused for every candidate: the burn does not move them
  // (see the note at the top of this file), so recomputing them per candidate
  // would be both slow and a tacit claim that it does.
  const baseline = planImaging({
    assets: scenario.assets,
    propagators: scenario.propagators,
    targets: opts.targets,
  });

  const earliest = nowMin + COMMAND_LEAD_MIN;
  const latest = alert.tcaMin - 60;
  if (latest <= earliest) return null;

  const candidates: BurnCandidate[] = [];
  for (let i = 0; i < slots; i++) {
    const burnMin = earliest + ((latest - earliest) * i) / (slots - 1);
    const maneuver = planAvoidance(primary, secondary, alert, {
      earliestBurnMin: burnMin,
      targetPc,
      fuelMps: asset.fuelMps,
      secondaryTracking: "precision",
    });
    if (!maneuver) continue;

    const freeze: Unavailability = {
      assetId: asset.noradId,
      fromMin: burnMin - MANEUVER_PREP_MIN,
      toMin: burnMin + TASKING_FREEZE_MIN,
      reason: `${asset.callSign}'s collision-avoidance burn and post-burn orbit determination`,
    };

    const plan = planImaging({
      assets: scenario.assets,
      propagators: scenario.propagators,
      targets: opts.targets,
      unavailable: [freeze],
      precomputedWindows: baseline.allWindows,
    });

    const displaced = diffPlans(baseline, plan, opts.targets);
    const missionLoss = missionLossOf(displaced);
    candidates.push({
      burnMin,
      maneuver,
      freeze,
      plan,
      displaced,
      missionLoss,
      cost: missionLoss + FUEL_PRICE_PER_MPS * Math.abs(maneuver.burn.dvMps),
    });
  }
  if (candidates.length === 0) return null;

  const chosen = candidates.reduce((a, b) => (b.cost < a.cost ? b : a));
  const cheapestFuel = candidates.reduce((a, b) =>
    Math.abs(b.maneuver.burn.dvMps) < Math.abs(a.maneuver.burn.dvMps) ? b : a,
  );

  return {
    alert,
    baseline,
    chosen,
    cheapestFuel,
    candidates,
    explanation: explain(alert, asset.callSign, chosen, cheapestFuel, nowMin),
    buildMs: performance.now() - t0,
  };
}

/** The account the operator reads. Numbers, not adjectives. */
function explain(
  alert: FullScore,
  callSign: string,
  chosen: BurnCandidate,
  cheapest: BurnCandidate,
  nowMin: number,
): string[] {
  const lines: string[] = [];
  const dv = Math.abs(chosen.maneuver.burn.dvMps);
  const dvCheap = Math.abs(cheapest.maneuver.burn.dvMps);

  lines.push(
    `${callSign} is ${leadTimeLabel(nowMin, alert.tcaMin)} from a ${(alert.missKm * 1000).toFixed(0)} m approach at ` +
      `${alert.relSpeedKmS.toFixed(1)} km/s. Collision probability ${alert.pc.toExponential(2)}, which is ` +
      `${(alert.pc / 1e-5).toFixed(1)}x this fleet's action threshold.`,
  );

  lines.push(
    `Recommended burn ${clockLabel(chosen.burnMin)}: ${(dv * 1000).toFixed(1)} mm/s, ` +
      `${(chosen.maneuver.fuelFraction * 100).toFixed(2)}% of remaining budget. ` +
      `Pc falls to ${chosen.maneuver.afterPc.toExponential(2)} and the miss opens to ${chosen.maneuver.afterMissKm.toFixed(1)} km.`,
  );

  lines.push(
    `Tasking is frozen from ${clockLabel(chosen.freeze.fromMin)} to ${clockLabel(chosen.freeze.toMin)} — ` +
      `${MANEUVER_PREP_MIN} minutes of attitude preparation, then ${TASKING_FREEZE_MIN / 60} hours while the post-burn orbit is re-determined. ` +
      `The burn moves ${callSign} about ${(Math.abs(chosen.maneuver.inTrackOffsetM) / 1000).toFixed(1)} km along its own track and ` +
      `${chosen.maneuver.altitudeChangeM.toFixed(0)} m in altitude, so where it can point is essentially unchanged. What it loses is the hours, not the geometry.`,
  );

  if (chosen.burnMin !== cheapest.burnMin) {
    const extraDv = dv - dvCheap;
    lines.push(
      `The cheapest slot by fuel alone is ${clockLabel(cheapest.burnMin)} at ${(dvCheap * 1000).toFixed(1)} mm/s, ` +
        `but its freeze costs ${cheapest.missionLoss.toFixed(0)} priority-points of imaging against ${chosen.missionLoss.toFixed(0)} for the recommended slot. ` +
        `Spending ${(extraDv * 1000).toFixed(1)} mm/s more buys that back.`,
    );
    for (const d of cheapest.displaced.slice(0, 3)) {
      lines.push(
        `  — the cheap slot would have ${d.lost ? "dropped" : "delayed"} ${d.targetName} (priority ${d.priority})` +
          (d.lost ? " entirely." : ` by ${(d.delayMin / 60).toFixed(1)} h.`),
      );
    }
  } else {
    lines.push(`This is also the cheapest slot by fuel, so nothing is being traded away.`);
  }

  if (chosen.displaced.length === 0) {
    lines.push(`No committed collect is displaced. The imaging plan is unchanged.`);
  } else {
    for (const d of chosen.displaced) {
      if (d.lost) {
        lines.push(`${d.targetName} (priority ${d.priority}) cannot be re-placed inside the horizon and is dropped.`);
      } else {
        lines.push(
          `${d.targetName} (priority ${d.priority}) moves from ${clockLabel(d.before!.window.bestMin)} to ` +
            `${clockLabel(d.after!.window.bestMin)}, ${d.delayMin >= 0 ? `${(d.delayMin / 60).toFixed(1)} h later` : `${(-d.delayMin / 60).toFixed(1)} h earlier`}` +
            (d.after!.assetId !== d.before!.assetId ? `, reassigned to another satellite` : ``) +
            `, off-nadir ${d.before!.window.offNadirDeg.toFixed(1)} to ${d.after!.window.offNadirDeg.toFixed(1)} deg.`,
        );
      }
    }
  }

  return lines;
}
