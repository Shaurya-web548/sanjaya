import type { Asset, CatalogObject } from "./types.ts";
import { ASSETS, DEBRIS, CLOUD_OF } from "../data/catalog.ts";
import { makePropagator, type Propagator } from "./propagate.ts";
import { screenConjunctions, DEFAULT_SCREEN, type ScreenStats } from "./screen.ts";
import { injectCloseApproach, type InjectionResult } from "./inject.ts";
import { scoreConjunction, rankByRisk, type FullScore } from "./risk.ts";
import { HORIZON_MIN } from "./time.ts";

/**
 * The scenario: one deterministic pipeline from committed elements to a ranked
 * risk picture.
 *
 * Everything here is a pure function of the committed snapshot, so the result
 * is memoised at module scope. That is safe precisely because nothing in this
 * system reads a clock or draws a random number — the same inputs cannot
 * produce a different answer later, so a cached answer is never stale.
 */

/**
 * The scenario fragment.
 *
 * Nothing in the real catalogue threatens this fleet hard enough to justify a
 * burn over these three days — the worst genuine event sits near Pc 3e-6, well
 * under any action threshold. That is the honest finding, and it is also why a
 * demonstration needs a manufactured event: without one, the alerting,
 * manoeuvre and re-tasking paths never fire and cannot be shown to work.
 *
 * Two things about the construction are worth stating plainly, because they are
 * what make it defensible rather than theatre:
 *
 *   - It is a real fragment from the 2009 Iridium-Cosmos collision (Cosmos-2251
 *     debris #35602), moved 52 degrees along the orbit it already occupies. Its
 *     inclination, altitude, eccentricity and drag are untouched. Unmodified it
 *     passes SKY-8 at 49.4 km; slid along its own track it passes at 488 m. The
 *     orbits always crossed. Only the arrival time is changed.
 *
 *   - It arrives as a PRECISION TRACKING update rather than a public element
 *     set, which is what makes it actionable at all. The identical 488 m miss
 *     scores Pc 9.97e-6 on TLE-grade uncertainty and Pc 4.67e-5 on radar-grade,
 *     because the error ellipse shrinks from 10.19 x 1.91 km to 1.06 x 0.20 km.
 *     Nearly five times the probability from data quality alone, with the
 *     geometry identical — one side of the threshold to the other. That
 *     contrast is arguably the most useful thing this scenario demonstrates.
 */
const SCENARIO_BASE_NORAD = 35602;
const SCENARIO_NORAD = 99001;
const SCENARIO_TARGET_CALLSIGN = "SKY-8";
const SCENARIO_AIM_MISS_KM = 0.15;

export interface Scenario {
  assets: Asset[];
  debris: CatalogObject[];
  /** Propagator per NORAD id, built once. */
  propagators: Map<number, Propagator>;
  scores: FullScore[];
  stats: ScreenStats;
  injection: InjectionResult | null;
  buildMs: number;
}

function buildScenario(): Scenario {
  const t0 = performance.now();

  const target = ASSETS.find((a) => a.callSign === SCENARIO_TARGET_CALLSIGN);
  const base = DEBRIS.find((d) => d.noradId === SCENARIO_BASE_NORAD);
  let injection: InjectionResult | null = null;
  if (target && base) {
    const tp = makePropagator(target);
    if (tp) {
      injection = injectCloseApproach(base, tp, {
        aimMissKm: SCENARIO_AIM_MISS_KM,
        searchFromMin: 0,
        searchToMin: HORIZON_MIN,
        noradId: SCENARIO_NORAD,
        label: "FRAGMENT ALPHA",
      });
    }
  }

  const debris = injection ? [...DEBRIS, injection.object] : DEBRIS;
  const { conjunctions, stats } = screenConjunctions(ASSETS, debris, DEFAULT_SCREEN);

  const propagators = new Map<number, Propagator>();
  for (const o of [...ASSETS, ...debris]) {
    const p = makePropagator(o);
    if (p) propagators.set(o.noradId, p);
  }
  const trackingOf = new Map(debris.map((d) => [d.noradId, d.tracking ?? "tle"] as const));

  // Mission value is filled in later by the coupled layer, once the imaging
  // plan exists and we know which asset is holding which collect. Scoring here
  // uses no assignment, which is the correct baseline: the risk picture must
  // stand on its own before tasking is allowed to influence it.
  const scores: FullScore[] = [];
  for (const c of conjunctions) {
    const primary = propagators.get(c.primaryId);
    const secondary = propagators.get(c.secondaryId);
    if (!primary || !secondary) continue;
    scores.push(
      scoreConjunction({
        conjunction: c,
        primary,
        secondary,
        assignedTargetPriority: null,
        secondaryTracking: trackingOf.get(c.secondaryId) ?? "tle",
      }),
    );
  }

  return {
    assets: ASSETS,
    debris,
    propagators,
    scores: rankByRisk(scores),
    stats,
    injection,
    buildMs: performance.now() - t0,
  };
}

let cached: Scenario | null = null;

/** The scenario, built once. */
export function getScenario(): Scenario {
  if (!cached) cached = buildScenario();
  return cached;
}

/** Which break-up a fragment came from, or a note that we made it. */
export function provenanceOf(noradId: number): string {
  if (noradId === SCENARIO_NORAD) return "Injected scenario object — not a real conjunction";
  return CLOUD_OF[noradId] ?? "unattributed";
}

/**
 * Display name that also knows about the injected object.
 *
 * data/catalog.ts builds its lookup from the committed snapshot alone, so it
 * cannot name a scenario object that is created at build time. Everything that
 * renders a conjunction should call this rather than the catalogue's own
 * displayName, or the one row that most needs to be labelled as manufactured is
 * the one row that shows up as a bare catalogue number.
 */
export function nameOf(noradId: number): string {
  const s = getScenario();
  const o = s.debris.find((d) => d.noradId === noradId) ?? s.assets.find((a) => a.noradId === noradId);
  if (!o) return `#${noradId}`;
  if (o.kind === "asset") return (o as Asset).callSign;
  return o.noradId === SCENARIO_NORAD ? o.name : `${o.name} #${o.noradId}`;
}

/** True when this object was manufactured for the scenario. */
export function isScenarioObject(noradId: number): boolean {
  return noradId === SCENARIO_NORAD;
}

export { SCENARIO_NORAD };
