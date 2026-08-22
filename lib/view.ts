import { TARGETS, TARGET_BY_ID } from "../data/targets.ts";
import { SNAPSHOT_META } from "../data/catalog.ts";
import { getScenario, nameOf, provenanceOf, isScenarioObject, SCENARIO_NORAD } from "./scenario.ts";
import { alertsWithin, ACTION_THRESHOLD_PC, WATCH_THRESHOLD_PC } from "./risk.ts";
import { coupledDecision, MANEUVER_PREP_MIN, TASKING_FREEZE_MIN, FUEL_PRICE_PER_MPS } from "./coupled.ts";
import { encounterGeometry, collisionProbability, COMBINED_HBR_M } from "./pc.ts";
import { groundTrack, periodMin } from "./propagate.ts";
import { HORIZON_MIN, T0, clockLabel, leadTimeLabel } from "./time.ts";
import type { Severity } from "./types.ts";

/**
 * The view model.
 *
 * Everything the dashboard renders is computed here, once, on the server, and
 * handed across as plain serialisable data. The 650 kB element snapshot and the
 * propagators built from it never reach the browser — only the handful of
 * numbers a person actually looks at.
 *
 * It is also the seam where the engine's vocabulary is translated into the
 * operator's. Below this line things are called `sigmaMajorM` and `tcaMin`;
 * above it they are an error ellipse and a time of closest approach.
 */

export interface ConjunctionRow {
  id: string;
  primary: string;
  secondary: string;
  provenance: string;
  injected: boolean;
  tcaLabel: string;
  leadLabel: string;
  tcaMin: number;
  missKm: number;
  relSpeedKmS: number;
  pc: number;
  nSigma: number;
  consequence: number;
  risk: number;
  severity: Severity;
  ellipseKm: { major: number; minor: number };
  altitudeKm: number;
  breakdown: { missionValue: number; debrisPersistence: number; impactEnergy: number };
}

export interface EncounterView {
  /** Encounter-plane ellipse and miss, in metres. */
  sigmaMajorM: number;
  sigmaMinorM: number;
  missMajorM: number;
  missMinorM: number;
  hbrM: number;
  pc: number;
  /** Same geometry priced on public elements instead, for contrast. */
  tlePc: number;
  tleSigmaMajorM: number;
  tleSigmaMinorM: number;
}

export interface BurnSlotView {
  burnMin: number;
  burnLabel: string;
  dvMmps: number;
  missionLoss: number;
  fuelPoints: number;
  cost: number;
  displacedCount: number;
  lostCount: number;
  chosen: boolean;
  cheapestFuel: boolean;
}

export interface CollectView {
  targetId: string;
  targetName: string;
  priority: number;
  rationale: string;
  assetCallSign: string;
  whenLabel: string;
  whenMin: number;
  offNadirDeg: number;
  sunElevDeg: number;
  gsdM: number;
  /** How this row changed when the burn was folded in. */
  change: "unchanged" | "moved" | "dropped";
  changeNote?: string;
}

export interface TrackPoint {
  latDeg: number;
  lonDeg: number;
}

export interface FleetRow {
  callSign: string;
  noradId: number;
  altitudeKm: number;
  periodMin: number;
  fuelMps: number;
  collects: number;
  conjunctions: number;
  status: "nominal" | "maneuvering" | "at-risk";
}

export interface FleetSizeRow {
  fleet: number;
  safeSlots: number;
  totalSlots: number;
  worstLoss: number;
  worstCasualty: string;
}

export interface ViewModel {
  meta: {
    t0Iso: string;
    horizonHours: number;
    source: string;
    earliestEpoch: string;
    latestEpoch: string;
    assetCount: number;
    debrisCount: number;
    targetCount: number;
  };
  screening: {
    pairsTotal: number;
    pairsAfterSieve: number;
    sievedPct: number;
    objectsPropagated: number;
    found: number;
    totalMs: number;
  };
  thresholds: { action: number; watch: number; hbrM: number; fuelPricePerMps: number };
  bands: Record<Severity, number>;
  conjunctions: ConjunctionRow[];
  alert: ConjunctionRow | null;
  encounter: EncounterView | null;
  decision: {
    explanation: string[];
    burnLabel: string;
    burnMin: number;
    dvMmps: number;
    fuelPct: number;
    beforePc: number;
    afterPc: number;
    beforeMissKm: number;
    afterMissKm: number;
    inTrackKm: number;
    altitudeChangeM: number;
    freezeFromLabel: string;
    freezeToLabel: string;
    prepMin: number;
    freezeHours: number;
    slots: BurnSlotView[];
  } | null;
  baselineCollects: CollectView[];
  revisedCollects: CollectView[];
  fleet: FleetRow[];
  fleetSizes: FleetSizeRow[];
  tracks: { callSign: string; points: TrackPoint[]; highlighted: boolean }[];
  debrisTrack: TrackPoint[];
  targets: { id: string; name: string; latDeg: number; lonDeg: number; priority: number }[];
  injection: {
    baseName: string;
    baseNorad: number;
    deltaMeanAnomalyDeg: number;
    originalMissKm: number;
    achievedMissM: number;
  } | null;
  buildMs: number;
}

function severityCounts(rows: ConjunctionRow[]): Record<Severity, number> {
  const b: Record<Severity, number> = { critical: 0, warning: 0, advisory: 0, cleared: 0 };
  for (const r of rows) b[r.severity]++;
  return b;
}

let cached: ViewModel | null = null;

export function getViewModel(): ViewModel {
  if (cached) return cached;
  const t0 = performance.now();

  const s = getScenario();
  const alerts = alertsWithin(s.scores, HORIZON_MIN);
  const alertScore = alerts[0] ?? null;

  const conjunctions: ConjunctionRow[] = s.scores.map((r) => ({
    id: r.id,
    primary: nameOf(r.primaryId),
    secondary: nameOf(r.secondaryId),
    provenance: provenanceOf(r.secondaryId),
    injected: isScenarioObject(r.secondaryId),
    tcaLabel: clockLabel(r.tcaMin),
    leadLabel: leadTimeLabel(0, r.tcaMin),
    tcaMin: r.tcaMin,
    missKm: r.missKm,
    relSpeedKmS: r.relSpeedKmS,
    pc: r.pc,
    nSigma: r.nSigma,
    consequence: r.consequence,
    risk: r.risk,
    severity: r.severity,
    ellipseKm: { major: r.sigmaM.major / 1000, minor: r.sigmaM.minor / 1000 },
    altitudeKm: r.breakdown.altitudeKm,
    breakdown: {
      missionValue: r.breakdown.missionValue,
      debrisPersistence: r.breakdown.debrisPersistence,
      impactEnergy: r.breakdown.impactEnergy,
    },
  }));

  // ---- the alert, priced two ways -------------------------------------
  let encounter: EncounterView | null = null;
  if (alertScore) {
    const p = s.propagators.get(alertScore.primaryId)!;
    const q = s.propagators.get(alertScore.secondaryId)!;
    const sa = p.at(alertScore.tcaMin)!;
    const sb = q.at(alertScore.tcaMin)!;
    const precise = encounterGeometry(p, q, sa, sb, alertScore.tcaMin, "precision");
    const asTle = encounterGeometry(p, q, sa, sb, alertScore.tcaMin, "tle");
    // Same geometry, worse data. This pair of numbers is the point: tracking
    // quality is not a refinement of the answer, it is which side of the
    // action threshold the answer lands on.
    encounter = {
      sigmaMajorM: precise.sigmaMajorM,
      sigmaMinorM: precise.sigmaMinorM,
      missMajorM: precise.missMajorM,
      missMinorM: precise.missMinorM,
      hbrM: COMBINED_HBR_M,
      pc: collisionProbability(precise),
      tlePc: collisionProbability(asTle),
      tleSigmaMajorM: asTle.sigmaMajorM,
      tleSigmaMinorM: asTle.sigmaMinorM,
    };
  }

  // ---- the coupled decision -------------------------------------------
  const decisionRaw = alertScore ? coupledDecision(s, alertScore, { targets: TARGETS }) : null;

  const toCollect = (
    a: { targetId: string; assetId: number; window: { bestMin: number; offNadirDeg: number; sunElevDeg: number; gsdM: number } },
    change: CollectView["change"],
    note?: string,
  ): CollectView => {
    const t = TARGET_BY_ID[a.targetId];
    return {
      targetId: a.targetId,
      targetName: t.name,
      priority: t.priority,
      rationale: t.rationale,
      assetCallSign: nameOf(a.assetId),
      whenLabel: clockLabel(a.window.bestMin),
      whenMin: a.window.bestMin,
      offNadirDeg: a.window.offNadirDeg,
      sunElevDeg: a.window.sunElevDeg,
      gsdM: a.window.gsdM,
      change,
      changeNote: note,
    };
  };

  const baselineCollects = (decisionRaw?.baseline.assignments ?? []).map((a) => toCollect(a, "unchanged"));
  const displacedById = new Map((decisionRaw?.chosen.displaced ?? []).map((d) => [d.targetId, d]));
  const revisedCollects = (decisionRaw?.chosen.plan.assignments ?? []).map((a) => {
    const d = displacedById.get(a.targetId);
    if (!d) return toCollect(a, "unchanged");
    const note =
      d.after && d.before
        ? `${d.delayMin >= 0 ? "+" : ""}${(d.delayMin / 60).toFixed(1)} h` +
          (d.after.assetId !== d.before.assetId ? `, reassigned from ${nameOf(d.before.assetId)}` : "")
        : undefined;
    return toCollect(a, "moved", note);
  });
  for (const d of decisionRaw?.chosen.displaced ?? []) {
    if (!d.lost || !d.before) continue;
    revisedCollects.push({ ...toCollect(d.before, "dropped"), changeNote: "no viable pass remains" });
  }
  revisedCollects.sort((a, b) => a.whenMin - b.whenMin);

  // ---- fleet ------------------------------------------------------------
  const collectsPerAsset = new Map<number, number>();
  for (const a of decisionRaw?.baseline.assignments ?? []) {
    collectsPerAsset.set(a.assetId, (collectsPerAsset.get(a.assetId) ?? 0) + 1);
  }
  const conjPerAsset = new Map<number, number>();
  for (const r of s.scores) conjPerAsset.set(r.primaryId, (conjPerAsset.get(r.primaryId) ?? 0) + 1);

  const fleet: FleetRow[] = s.assets.map((a) => {
    const p = s.propagators.get(a.noradId)!;
    const st = p.at(0)!;
    const alt = Math.sqrt(st.r[0] ** 2 + st.r[1] ** 2 + st.r[2] ** 2) - 6378.137;
    return {
      callSign: a.callSign,
      noradId: a.noradId,
      altitudeKm: alt,
      periodMin: periodMin(p),
      fuelMps: a.fuelMps,
      collects: collectsPerAsset.get(a.noradId) ?? 0,
      conjunctions: conjPerAsset.get(a.noradId) ?? 0,
      status:
        alertScore && a.noradId === alertScore.primaryId
          ? "maneuvering"
          : (conjPerAsset.get(a.noradId) ?? 0) > 0
            ? "at-risk"
            : "nominal",
    };
  });

  // ---- fleet-size sensitivity ------------------------------------------
  const fleetSizes: FleetSizeRow[] = [];
  if (alertScore) {
    const ordered = [
      s.assets.find((a) => a.noradId === alertScore.primaryId)!,
      ...s.assets.filter((a) => a.noradId !== alertScore.primaryId),
    ];
    for (const n of [12, 8, 6, 4, 3]) {
      const d = coupledDecision({ ...s, assets: ordered.slice(0, n) }, alertScore, { targets: TARGETS, slots: 24 });
      if (!d) continue;
      const worst = d.candidates.reduce((x, y) => (y.missionLoss > x.missionLoss ? y : x));
      const casualty = [...worst.displaced].sort((x, y) => y.priority - x.priority)[0];
      fleetSizes.push({
        fleet: n,
        safeSlots: d.candidates.filter((c) => c.missionLoss === 0).length,
        totalSlots: d.candidates.length,
        worstLoss: worst.missionLoss,
        worstCasualty: casualty
          ? `${casualty.targetName}${casualty.lost ? " dropped" : ` +${(casualty.delayMin / 60).toFixed(1)} h`}`
          : "nothing",
      });
    }
  }

  // ---- ground tracks ----------------------------------------------------
  // One orbit either side of the encounter, sampled coarsely. Enough to read
  // the geometry, small enough to serialise.
  const centre = alertScore ? alertScore.tcaMin : HORIZON_MIN / 2;
  const span = 100;
  const tracks = s.assets.slice(0, 12).map((a) => {
    const p = s.propagators.get(a.noradId)!;
    return {
      callSign: a.callSign,
      highlighted: !!alertScore && a.noradId === alertScore.primaryId,
      points: groundTrack(p, Math.max(0, centre - span), Math.min(HORIZON_MIN, centre + span), 2).map((g) => ({
        latDeg: g.latDeg,
        lonDeg: g.lonDeg,
      })),
    };
  });
  const debrisProp = alertScore ? s.propagators.get(alertScore.secondaryId) : undefined;
  const debrisTrack = debrisProp
    ? groundTrack(debrisProp, Math.max(0, centre - span), Math.min(HORIZON_MIN, centre + span), 2).map((g) => ({
        latDeg: g.latDeg,
        lonDeg: g.lonDeg,
      }))
    : [];

  const alertRow = alertScore ? conjunctions.find((c) => c.id === alertScore.id) ?? null : null;

  cached = {
    meta: {
      t0Iso: T0.toISOString().replace(".000", ""),
      horizonHours: HORIZON_MIN / 60,
      source: SNAPSHOT_META.source,
      earliestEpoch: SNAPSHOT_META.earliestEpoch,
      latestEpoch: SNAPSHOT_META.latestEpoch,
      assetCount: s.assets.length,
      debrisCount: s.debris.length,
      targetCount: TARGETS.length,
    },
    screening: {
      pairsTotal: s.stats.pairsTotal,
      pairsAfterSieve: s.stats.pairsAfterSieve,
      sievedPct: 100 * (1 - s.stats.pairsAfterSieve / s.stats.pairsTotal),
      objectsPropagated: s.stats.objectsPropagated,
      found: s.stats.found,
      totalMs: s.stats.sieveMs + s.stats.ephemerisMs + s.stats.sweepMs + s.stats.refineMs,
    },
    thresholds: {
      action: ACTION_THRESHOLD_PC,
      watch: WATCH_THRESHOLD_PC,
      hbrM: COMBINED_HBR_M,
      fuelPricePerMps: FUEL_PRICE_PER_MPS,
    },
    bands: severityCounts(conjunctions),
    conjunctions,
    alert: alertRow,
    encounter,
    decision: decisionRaw
      ? {
          explanation: decisionRaw.explanation,
          burnLabel: clockLabel(decisionRaw.chosen.burnMin),
          burnMin: decisionRaw.chosen.burnMin,
          dvMmps: Math.abs(decisionRaw.chosen.maneuver.burn.dvMps) * 1000,
          fuelPct: decisionRaw.chosen.maneuver.fuelFraction * 100,
          beforePc: decisionRaw.chosen.maneuver.beforePc,
          afterPc: decisionRaw.chosen.maneuver.afterPc,
          beforeMissKm: decisionRaw.chosen.maneuver.beforeMissKm,
          afterMissKm: decisionRaw.chosen.maneuver.afterMissKm,
          inTrackKm: Math.abs(decisionRaw.chosen.maneuver.inTrackOffsetM) / 1000,
          altitudeChangeM: decisionRaw.chosen.maneuver.altitudeChangeM,
          freezeFromLabel: clockLabel(decisionRaw.chosen.freeze.fromMin),
          freezeToLabel: clockLabel(decisionRaw.chosen.freeze.toMin),
          prepMin: MANEUVER_PREP_MIN,
          freezeHours: TASKING_FREEZE_MIN / 60,
          slots: decisionRaw.candidates.map((c) => ({
            burnMin: c.burnMin,
            burnLabel: clockLabel(c.burnMin),
            dvMmps: Math.abs(c.maneuver.burn.dvMps) * 1000,
            missionLoss: c.missionLoss,
            fuelPoints: FUEL_PRICE_PER_MPS * Math.abs(c.maneuver.burn.dvMps),
            cost: c.cost,
            displacedCount: c.displaced.length,
            lostCount: c.displaced.filter((d) => d.lost).length,
            chosen: c === decisionRaw.chosen,
            cheapestFuel: c === decisionRaw.cheapestFuel,
          })),
        }
      : null,
    baselineCollects,
    revisedCollects,
    fleet,
    fleetSizes,
    tracks,
    debrisTrack,
    targets: TARGETS.map((t) => ({ id: t.id, name: t.name, latDeg: t.latDeg, lonDeg: t.lonDeg, priority: t.priority })),
    injection: s.injection
      ? {
          baseName: "COSMOS 2251 DEB",
          baseNorad: 35602,
          deltaMeanAnomalyDeg: s.injection.deltaMeanAnomalyDeg,
          originalMissKm: s.injection.originalMissKm,
          achievedMissM: s.injection.achievedMissKm * 1000,
        }
      : null,
    buildMs: performance.now() - t0,
  };
  return cached;
}

export { SCENARIO_NORAD };
