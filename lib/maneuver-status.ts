/**
 * What happened to the burn after it was suggested.
 *
 * Proposing a manoeuvre is the easy half. The question an operator actually
 * lives with is the one after it: a burn has to be committed before it can be
 * flown, committing costs fuel and collection opportunities, and the
 * information that would tell you whether it was necessary keeps arriving
 * after the commit deadline has passed.
 *
 * ---------------------------------------------------------------------------
 * Why this is not just a status field
 *
 * The stage 10 measurement is what makes this worth modelling. The scenario
 * event sits above the action threshold from roughly 3 to 9 hours into the
 * run, and then fresh tracking stands it down. An operator watching that board
 * has to decide during the window when it looks dangerous, using only what is
 * known then. Wait for certainty and the burn window closes; act on what you
 * have and you will sometimes spend fuel on an event that was never going to
 * happen.
 *
 * That is not a flaw in the system, and it is not a flaw in the operator. It is
 * the actual shape of the problem, and a decision-support tool that hides it by
 * only ever showing the final answer is lying about the job. So the record here
 * keeps both: what was known at commit time, and what was known afterwards.
 *
 * A manoeuvre that is cancelled before commit is a save — the fuel was not
 * spent. One that stands down after commit was not a mistake; it was a
 * correct decision under the information available, and the log preserves
 * exactly what that information was.
 */

import type { ConjunctionState } from "./lifecycle.ts";

export type ManeuverStatus =
  /** Suggested, not yet committed. Still free to cancel. */
  | "proposed"
  /** Past the commit deadline and locked in. Fuel is spoken for. */
  | "committed"
  /** The burn time has passed. */
  | "executed"
  /** Stood down before commit. No fuel spent. */
  | "cancelled";

/**
 * How long before the burn a manoeuvre must be committed, in minutes.
 *
 * Real commit lead times come from the operations process rather than the
 * physics — the command load has to be built, reviewed, uplinked on a ground
 * pass, and verified. Four hours is a plausible figure for a small commercial
 * operator with automated ground segment, and it is what creates the tension
 * worth showing: the deadline lands while the event still looks dangerous, and
 * the tracking update that clears it arrives afterwards.
 */
export const COMMIT_LEAD_MIN = 4 * 60;

export interface ManeuverRecord {
  id: string;
  conjunctionId: string;
  assetId: number;
  assetCallSign: string;
  status: ManeuverStatus;
  /** Epoch at which the burn was first suggested. */
  proposedAtEpochMin: number;
  committedAtEpochMin: number | null;
  executedAtEpochMin: number | null;
  cancelledAtEpochMin: number | null;
  /** Scenario time of the burn itself. */
  burnMin: number;
  dvMps: number;
  /** Probability at the moment of proposal, and at commit if it got that far. */
  pcAtProposal: number;
  pcAtCommit: number | null;
  /** Latest probability seen for the conjunction, whatever the status. */
  pcLatest: number;
  /**
   * What the conjunction would read now if the burn had NOT been flown.
   *
   * Kept because a mitigated row reports its post-burn probability, which
   * quietly hides whether the burn was needed. Tracking keeps improving after
   * the commit deadline, and it frequently shows an event refining away that
   * fuel was already spent on. A tool that recommends a burn and then only ever
   * displays the world in which it was right is not decision support.
   */
  counterfactualPc: number | null;
  afterPc: number;
  /** Collection opportunities given up, as priced by the coupled layer. */
  missionLoss: number;
  /**
   * Which imaging tasks this burn actually moved, and where they went.
   *
   * The mission-loss figure above is a single number, and a single number is
   * the wrong shape for the question an operator asks after a burn: not "what
   * did it cost" but "what did it cost ME, and who picked up my work". A fleet
   * is a set of commitments to people waiting on pictures, and a burn is a
   * renegotiation of those commitments. Keeping the individual moves is what
   * lets the console name the flood zone that slipped and the satellite that
   * took it, instead of reporting a scalar nobody can act on.
   */
  reassignments: ReassignmentRecord[];
  note: string;
}

/** One imaging task displaced by a burn. */
export interface ReassignmentRecord {
  targetId: string;
  targetName: string;
  priority: number;
  /** Call sign that held it before the burn, and after. Equal when only delayed. */
  fromCallSign: string | null;
  toCallSign: string | null;
  /** Minutes later than the baseline plan. Negative means earlier. */
  delayMin: number;
  /** True when no viable pass remained and the collect was dropped outright. */
  lost: boolean;
}

export interface ManeuverUpdate {
  record: ManeuverRecord;
  /** Set when the status changed at this epoch, for the decision feed. */
  transition: { from: ManeuverStatus; to: ManeuverStatus; note: string } | null;
}

/**
 * Advance one manoeuvre to a given epoch.
 *
 * Terminal states are terminal: an executed burn cannot be un-flown by later
 * information, and a cancelled one is not resurrected if the same conjunction
 * climbs again — that would be a new decision and deserves its own record.
 */
export function advanceManeuver(
  record: ManeuverRecord,
  epochMin: number,
  conjunctionState: ConjunctionState,
  pcNow: number,
): ManeuverUpdate {
  const next: ManeuverRecord = { ...record, pcLatest: pcNow };

  if (record.status === "executed" || record.status === "cancelled") {
    return { record: next, transition: null };
  }

  const commitDeadline = record.burnMin - COMMIT_LEAD_MIN;

  if (record.status === "proposed") {
    // Stood down while still free to cancel — the fuel is saved.
    if (conjunctionState === "stood-down" || conjunctionState === "resolved") {
      return {
        record: {
          ...next,
          status: "cancelled",
          cancelledAtEpochMin: epochMin,
          note: `Cancelled before commit — the event stood down at Pc ${pcNow.toExponential(2)}. ${Math.abs(record.dvMps * 1000).toFixed(0)} mm/s of fuel not spent.`,
        },
        transition: {
          from: "proposed",
          to: "cancelled",
          note: `Burn cancelled. Fresh tracking cleared the conjunction before the commit deadline — no fuel spent.`,
        },
      };
    }

    if (epochMin >= commitDeadline) {
      return {
        record: {
          ...next,
          status: "committed",
          committedAtEpochMin: epochMin,
          pcAtCommit: pcNow,
          note: `Committed at Pc ${pcNow.toExponential(2)}. Command load locked; the burn will fly whatever arrives next.`,
        },
        transition: {
          from: "proposed",
          to: "committed",
          note: `Burn committed — ${(COMMIT_LEAD_MIN / 60).toFixed(0)} h to ignition. Decision locked at Pc ${pcNow.toExponential(2)}.`,
        },
      };
    }

    return { record: next, transition: null };
  }

  // Committed. It flies at burn time regardless of what is learned after.
  if (epochMin >= record.burnMin) {
    const wasted = pcNow < record.pcAtProposal / 10;
    return {
      record: {
        ...next,
        status: "executed",
        executedAtEpochMin: epochMin,
        note: wasted
          ? `Executed. Tracking after commit put the conjunction at Pc ${pcNow.toExponential(2)} — the burn was not needed in hindsight, and was correct on what was known at commit.`
          : `Executed as planned at Pc ${pcNow.toExponential(2)}.`,
      },
      transition: {
        from: "committed",
        to: "executed",
        note: wasted
          ? `Burn executed. In hindsight unnecessary — Pc fell to ${pcNow.toExponential(2)} after the commit deadline. Correct on the information available.`
          : `Burn executed. Conjunction cleared.`,
      },
    };
  }

  return { record: next, transition: null };
}

/** Whether a conjunction in this state warrants proposing a burn. */
export function warrantsManeuver(state: ConjunctionState): boolean {
  return state === "actionable";
}

export const MANEUVER_STATUS_LABEL: Record<ManeuverStatus, string> = {
  proposed: "PROPOSED",
  committed: "COMMITTED",
  executed: "EXECUTED",
  cancelled: "CANCELLED",
};
