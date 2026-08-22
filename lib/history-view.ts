/**
 * The history, shaped for reading.
 *
 * The run log is a record, not a report. It answers "what happened" only in
 * the sense that a flight recorder does — everything is in there, in order,
 * and none of it is legible at a glance. This turns it into the three things
 * an operator actually wants from a memory:
 *
 *   what is moving      — a probability track per conjunction, so a rise or a
 *                         collapse is visible as a shape rather than inferred
 *                         by comparing two numbers in a table
 *   what changed        — the decision feed, newest first, only the news
 *   what happened to us — per-satellite history, so "has this one been
 *                         disturbed before" has an answer
 *
 * Everything here reads the log and derives. Nothing recomputes physics, which
 * matters: if the trend view could disagree with the run that produced it, the
 * trend view would be worthless.
 */

import { readRuns, type RunRecord, type LoggedConjunction } from "./store.ts";
import { STATE_LABEL, type ConjunctionState } from "./lifecycle.ts";
import { MANEUVER_STATUS_LABEL, type ManeuverRecord } from "./maneuver-status.ts";
import { ACTION_THRESHOLD_PC, WATCH_THRESHOLD_PC } from "./risk.ts";
import { clockLabel } from "./time.ts";
import { nameOf, isScenarioObject } from "./scenario.ts";

export interface TrackPointView {
  epochMin: number;
  pc: number;
  state: ConjunctionState;
  sigmaMajorM: number;
  leadMin: number;
  updates: number;
}

/** One conjunction's whole life, across every run that saw it. */
export interface ConjunctionTrack {
  id: string;
  primary: string;
  secondary: string;
  injected: boolean;
  points: TrackPointView[];
  firstEpochMin: number;
  lastEpochMin: number;
  peakPc: number;
  latestPc: number;
  latestState: ConjunctionState;
  latestStateLabel: string;
  /** How the probability moved from first sighting to last. */
  direction: "rose" | "fell" | "steady";
  missKm: number;
  tcaMin: number;
  tcaLabel: string;
}

export interface FeedEntry {
  runId: string;
  epochMin: number;
  epochLabel: string;
  conjunctionId: string;
  primary: string;
  secondary: string;
  to: ConjunctionState;
  label: string;
  note: string;
  pc: number;
  injected: boolean;
}

export interface AssetHistory {
  callSign: string;
  noradId: number;
  /** Conjunctions this satellite has carried, ever. */
  conjunctionCount: number;
  /** How many of them reached the action threshold. */
  actionableCount: number;
  maneuvers: {
    status: string;
    statusLabel: string;
    burnLabel: string;
    dvMmps: number;
    pcAtCommit: number | null;
    counterfactualPc: number | null;
    missionLoss: number;
    reassignments: {
      targetName: string;
      priority: number;
      fromCallSign: string | null;
      toCallSign: string | null;
      delayHours: number;
      lost: boolean;
    }[];
    note: string;
  }[];
  /** Runs in which this satellite was the subject of a state change. */
  disturbances: number;
}

export interface HistoryView {
  present: boolean;
  runCount: number;
  firstEpochMin: number;
  lastEpochMin: number;
  lastEpochLabel: string;
  stepMin: number;
  lookaheadHours: number;
  thresholds: { action: number; watch: number };
  /** Board size and severity over time, for the sparkline strip. */
  timeline: {
    runId: string;
    epochMin: number;
    tracked: number;
    critical: number;
    transitions: number;
  }[];
  tracks: ConjunctionTrack[];
  feed: FeedEntry[];
  assets: AssetHistory[];
  totals: Record<ConjunctionState, number>;
  maneuverTotals: { proposed: number; committed: number; executed: number; cancelled: number };
}

function directionOf(points: TrackPointView[]): "rose" | "fell" | "steady" {
  if (points.length < 2) return "steady";
  const a = points[0].pc;
  const b = points[points.length - 1].pc;
  if (a <= 0 && b <= 0) return "steady";
  if (a <= 0) return "rose";
  const r = b / a;
  if (r >= 2) return "rose";
  if (r <= 0.5) return "fell";
  return "steady";
}

const EMPTY_TOTALS: Record<ConjunctionState, number> = {
  new: 0,
  watching: 0,
  escalating: 0,
  actionable: 0,
  "stood-down": 0,
  mitigated: 0,
  resolved: 0,
};

/**
 * Build the history view.
 *
 * `feedLimit` bounds the decision feed only. Truncating it is safe because the
 * feed is explicitly a recency view, and the count of everything is reported
 * separately so a reader can tell the list was cut rather than being quietly
 * shown a subset presented as the whole.
 */
export function getHistoryView(feedLimit = 60, records?: RunRecord[]): HistoryView {
  const runs = records ?? readRuns();

  if (runs.length === 0) {
    return {
      present: false,
      runCount: 0,
      firstEpochMin: 0,
      lastEpochMin: 0,
      lastEpochLabel: "—",
      stepMin: 0,
      lookaheadHours: 0,
      thresholds: { action: ACTION_THRESHOLD_PC, watch: WATCH_THRESHOLD_PC },
      timeline: [],
      tracks: [],
      feed: [],
      assets: [],
      totals: { ...EMPTY_TOTALS },
      maneuverTotals: { proposed: 0, committed: 0, executed: 0, cancelled: 0 },
    };
  }

  // ---- probability tracks ------------------------------------------------
  const byConjunction = new Map<string, { rows: LoggedConjunction[]; epochs: number[] }>();
  for (const run of runs) {
    for (const c of run.conjunctions) {
      let entry = byConjunction.get(c.id);
      if (!entry) {
        entry = { rows: [], epochs: [] };
        byConjunction.set(c.id, entry);
      }
      entry.rows.push(c);
      entry.epochs.push(run.epochMin);
    }
  }

  const tracks: ConjunctionTrack[] = [];
  for (const [id, entry] of byConjunction) {
    const points: TrackPointView[] = entry.rows.map((r, i) => ({
      epochMin: entry.epochs[i],
      pc: r.pc,
      state: r.state,
      sigmaMajorM: r.sigmaMajorM,
      leadMin: r.leadMin,
      updates: r.updates,
    }));
    const last = entry.rows[entry.rows.length - 1];
    tracks.push({
      id,
      primary: nameOf(last.primaryId),
      secondary: nameOf(last.secondaryId),
      injected: last.injected || isScenarioObject(last.secondaryId),
      points,
      firstEpochMin: points[0].epochMin,
      lastEpochMin: points[points.length - 1].epochMin,
      peakPc: Math.max(...points.map((p) => p.pc)),
      latestPc: last.pc,
      latestState: last.state,
      latestStateLabel: STATE_LABEL[last.state],
      direction: directionOf(points),
      missKm: last.missKm,
      tcaMin: last.tcaMin,
      tcaLabel: clockLabel(last.tcaMin),
    });
  }
  // Whatever got closest to mattering, first.
  tracks.sort((a, b) => b.peakPc - a.peakPc);

  // ---- decision feed -----------------------------------------------------
  const nameFor = new Map<string, { primary: string; secondary: string; injected: boolean }>();
  for (const t of tracks) {
    nameFor.set(t.id, { primary: t.primary, secondary: t.secondary, injected: t.injected });
  }

  const feed: FeedEntry[] = [];
  for (const run of runs) {
    for (const t of run.transitions) {
      const names = nameFor.get(t.conjunctionId);
      feed.push({
        runId: run.runId,
        epochMin: run.epochMin,
        epochLabel: clockLabel(run.epochMin),
        conjunctionId: t.conjunctionId,
        primary: names?.primary ?? "—",
        secondary: names?.secondary ?? "—",
        to: t.to,
        label: STATE_LABEL[t.to] ?? String(t.to).toUpperCase(),
        note: t.note,
        pc: t.toPc,
        injected: names?.injected ?? false,
      });
    }
  }
  feed.reverse(); // newest first

  const totals = { ...EMPTY_TOTALS };
  for (const e of feed) totals[e.to] = (totals[e.to] ?? 0) + 1;

  // ---- per-satellite -----------------------------------------------------
  const assetRows = new Map<
    number,
    { conjunctions: Set<string>; actionable: Set<string>; disturbances: number }
  >();
  for (const run of runs) {
    for (const c of run.conjunctions) {
      let a = assetRows.get(c.primaryId);
      if (!a) {
        a = { conjunctions: new Set(), actionable: new Set(), disturbances: 0 };
        assetRows.set(c.primaryId, a);
      }
      a.conjunctions.add(c.id);
      if (c.state === "actionable") a.actionable.add(c.id);
    }
    for (const t of run.transitions) {
      const owner = runs
        .flatMap((r) => r.conjunctions)
        .find((c) => c.id === t.conjunctionId)?.primaryId;
      if (owner === undefined) continue;
      const a = assetRows.get(owner);
      if (a) a.disturbances++;
    }
  }

  const lastRun = runs[runs.length - 1];
  const maneuversByAsset = new Map<number, ManeuverRecord[]>();
  for (const m of lastRun.maneuvers) {
    const list = maneuversByAsset.get(m.assetId) ?? [];
    list.push(m);
    maneuversByAsset.set(m.assetId, list);
  }

  const assets: AssetHistory[] = [...assetRows.entries()]
    .map(([noradId, a]) => ({
      callSign: nameOf(noradId),
      noradId,
      conjunctionCount: a.conjunctions.size,
      actionableCount: a.actionable.size,
      disturbances: a.disturbances,
      maneuvers: (maneuversByAsset.get(noradId) ?? []).map((m) => ({
        status: m.status,
        statusLabel: MANEUVER_STATUS_LABEL[m.status],
        burnLabel: clockLabel(m.burnMin),
        dvMmps: Math.abs(m.dvMps) * 1000,
        pcAtCommit: m.pcAtCommit,
        counterfactualPc: m.counterfactualPc ?? null,
        missionLoss: m.missionLoss,
        reassignments: (m.reassignments ?? []).map((r) => ({
          targetName: r.targetName,
          priority: r.priority,
          fromCallSign: r.fromCallSign,
          toCallSign: r.toCallSign,
          delayHours: r.delayMin / 60,
          lost: r.lost,
        })),
        note: m.note,
      })),
    }))
    .sort((x, y) => y.maneuvers.length - x.maneuvers.length || y.actionableCount - x.actionableCount);

  const maneuverTotals = { proposed: 0, committed: 0, executed: 0, cancelled: 0 };
  for (const m of lastRun.maneuvers) maneuverTotals[m.status]++;

  return {
    present: true,
    runCount: runs.length,
    firstEpochMin: runs[0].epochMin,
    lastEpochMin: lastRun.epochMin,
    lastEpochLabel: clockLabel(lastRun.epochMin),
    stepMin: runs.length > 1 ? runs[1].epochMin - runs[0].epochMin : 0,
    lookaheadHours: lastRun.lookaheadMin / 60,
    thresholds: { action: ACTION_THRESHOLD_PC, watch: WATCH_THRESHOLD_PC },
    timeline: runs.map((r) => ({
      runId: r.runId,
      epochMin: r.epochMin,
      tracked: r.conjunctions.length,
      critical: r.counts.critical,
      transitions: r.transitions.length,
    })),
    tracks,
    feed: feed.slice(0, feedLimit),
    assets,
    totals,
    maneuverTotals,
  };
}
