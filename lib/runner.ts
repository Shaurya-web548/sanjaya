/**
 * One assessment, at one observation epoch.
 *
 * This is the unit the monitoring loop repeats and the run log records. It
 * answers the question an operator actually asks on a shift: given what is
 * known right now, what is coming, how bad is it, and does anything need to be
 * done about it.
 *
 * ---------------------------------------------------------------------------
 * What is recomputed, and what is not
 *
 * SCREENING is not repeated. Finding which pairs in a 2,657-object catalogue
 * come within 25 km over three days is by far the most expensive step, and its
 * answer does not depend on the observation epoch: the orbits are what they
 * are, and looking at them later does not move them. So the screen runs once
 * and every epoch reuses it.
 *
 * SCORING is repeated in full. That is where the epoch enters — through the
 * error ellipse, which tightens as tracking updates arrive (lib/observation.ts)
 * — and it is cheap, a few dozen conjunctions each needing one propagation
 * pair and one probability integral.
 *
 * This split is what makes a monitoring loop affordable without throwing away
 * catalogue coverage. The obvious alternative, cutting the catalogue to a few
 * dozen objects so a full rescreen fits in each tick, would trade away the one
 * thing that makes the risk picture credible.
 *
 * ---------------------------------------------------------------------------
 * The rolling window
 *
 * An operator does not care equally about everything in the next three days.
 * Each run reports the conjunctions whose closest approach falls inside a
 * LOOKAHEAD window ahead of the epoch. As the epoch advances, events enter that
 * window, are watched across several runs while their probability moves, and
 * eventually leave it — either because their moment passed or because
 * something was done. That traversal is what lib/lifecycle.ts turns into
 * states, and it is the reason the states mean something rather than being
 * labels attached to a static table.
 */

import { getScenario, type Scenario } from "./scenario.ts";
import { scoreConjunction, rankByRisk, severityFor, ACTION_THRESHOLD_PC, type FullScore } from "./risk.ts";
import { updateCount } from "./observation.ts";
import { HORIZON_MIN, isoAt } from "./time.ts";
import type { TrackingSource } from "./types.ts";

/**
 * How far ahead each run looks, in minutes.
 *
 * 24 hours is a working choice rather than a physical one. It has to be long
 * enough that an event is seen several times before it has to be decided —
 * with the default 30-minute tick that is up to 48 looks — and short enough
 * that the board is not permanently full of events three days out that nobody
 * can act on yet.
 */
export const LOOKAHEAD_MIN = 24 * 60;

/** One conjunction as assessed at one epoch. */
export interface RunConjunction {
  id: string;
  primaryId: number;
  secondaryId: number;
  tcaMin: number;
  /** Minutes from this epoch to closest approach. */
  leadMin: number;
  missKm: number;
  relSpeedKmS: number;
  pc: number;
  risk: number;
  consequence: number;
  severity: string;
  nSigma: number;
  /** Error-ellipse semi-axes at this epoch, metres. */
  sigmaMajorM: number;
  sigmaMinorM: number;
  tracking: TrackingSource;
  /** Orbit determinations received by this epoch. */
  updates: number;
  injected: boolean;
}

export interface RunResult {
  epochMin: number;
  epochIso: string;
  lookaheadMin: number;
  /** Conjunctions with closest approach inside the lookahead window. */
  active: RunConjunction[];
  /** Everything scored at this epoch, window or not. Used for trend continuity. */
  all: RunConjunction[];
  /** Highest-risk active conjunction above the action threshold, if any. */
  alertId: string | null;
  counts: { critical: number; warning: number; advisory: number; cleared: number };
  /** Wall time spent scoring, milliseconds. Screening is excluded — it is shared. */
  scoreMs: number;
}

/** Score every screened conjunction as it appears from a given epoch. */
export function scoreAtEpoch(epochMin: number, scenario: Scenario = getScenario()): FullScore[] {
  const trackingOf = new Map(
    scenario.debris.map((d) => [d.noradId, (d.tracking ?? "tle") as TrackingSource] as const),
  );

  const scores: FullScore[] = [];
  for (const c of scenario.scores) {
    const primary = scenario.propagators.get(c.primaryId);
    const secondary = scenario.propagators.get(c.secondaryId);
    if (!primary || !secondary) continue;
    scores.push(
      scoreConjunction(
        {
          // The screened geometry is reused verbatim; only the uncertainty
          // attached to it is re-evaluated at this epoch.
          conjunction: {
            id: c.id,
            primaryId: c.primaryId,
            secondaryId: c.secondaryId,
            tcaMin: c.tcaMin,
            missKm: c.missKm,
            relSpeedKmS: c.relSpeedKmS,
            missRtnKm: c.missRtnKm,
          },
          primary,
          secondary,
          assignedTargetPriority: null,
          secondaryTracking: trackingOf.get(c.secondaryId) ?? "tle",
        },
        epochMin,
      ),
    );
  }
  return rankByRisk(scores);
}

/** Run one assessment at one observation epoch. */
export function runAt(
  epochMin: number,
  opts: { lookaheadMin?: number; scenario?: Scenario } = {},
): RunResult {
  const lookaheadMin = opts.lookaheadMin ?? LOOKAHEAD_MIN;
  const scenario = opts.scenario ?? getScenario();
  const t0 = performance.now();

  const scored = scoreAtEpoch(epochMin, scenario);
  const trackingOf = new Map(
    scenario.debris.map((d) => [d.noradId, (d.tracking ?? "tle") as TrackingSource] as const),
  );
  const injectedId = scenario.injection?.object.noradId ?? -1;

  const toRow = (s: FullScore): RunConjunction => {
    const tracking = trackingOf.get(s.secondaryId) ?? "tle";
    return {
      id: s.id,
      primaryId: s.primaryId,
      secondaryId: s.secondaryId,
      tcaMin: s.tcaMin,
      leadMin: s.tcaMin - epochMin,
      missKm: s.missKm,
      relSpeedKmS: s.relSpeedKmS,
      pc: s.pc,
      risk: s.risk,
      consequence: s.consequence,
      severity: s.severity,
      nSigma: s.nSigma,
      sigmaMajorM: s.sigmaM.major,
      sigmaMinorM: s.sigmaM.minor,
      tracking,
      updates: updateCount(tracking, epochMin),
      injected: s.secondaryId === injectedId,
    };
  };

  const all = scored.map(toRow);
  const active = all.filter((r) => r.leadMin >= 0 && r.leadMin <= lookaheadMin);

  const counts = { critical: 0, warning: 0, advisory: 0, cleared: 0 };
  for (const r of active) {
    if (r.severity in counts) counts[r.severity as keyof typeof counts]++;
  }

  const alert = active.find((r) => r.pc >= ACTION_THRESHOLD_PC) ?? null;

  return {
    epochMin,
    epochIso: isoAt(epochMin),
    lookaheadMin,
    active,
    all,
    alertId: alert?.id ?? null,
    counts,
    scoreMs: performance.now() - t0,
  };
}

/**
 * Epochs a monitoring loop would visit across the scenario.
 *
 * Stops one lookahead short of the horizon, because past that point the window
 * extends beyond the propagated span and a run would report a thinning board
 * for a reason that has nothing to do with the sky.
 */
export function epochSchedule(stepMin: number, lookaheadMin = LOOKAHEAD_MIN): number[] {
  const last = HORIZON_MIN - lookaheadMin;
  const out: number[] = [];
  for (let e = 0; e <= last; e += stepMin) out.push(e);
  return out;
}

export { severityFor };
