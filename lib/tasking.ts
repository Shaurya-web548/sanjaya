import { gstime, eciToEcf, ecfToLookAngles, degreesToRadians } from "satellite.js";
import type { AccessWindow, Asset, Assignment, Schedule, Target, UnassignedTarget } from "./types.ts";
import type { Propagator } from "./propagate.ts";
import { minutesToDate, HORIZON_MIN } from "./time.ts";
import { sunElevationDeg } from "./sun.ts";

/**
 * The tasking engine: who can photograph what, and when.
 *
 * "Which satellite can image this place soonest" sounds like a question about
 * distance. It is really a question about three constraints that have to hold
 * at the same instant, and the whole difficulty is that they rarely do:
 *
 *   GEOMETRY  The satellite has to be able to point at the target. A SkySat is
 *             agile, but not unlimited — past about 30 degrees off nadir the
 *             slant range stretches, the ground footprint smears, and the
 *             resolution you were promised is no longer the resolution you get.
 *
 *   LIGHT     The target has to be lit. This kills roughly half of all
 *             geometric opportunities outright, and degrades many of the rest:
 *             a sun-synchronous orbit crosses the equator at a fixed local
 *             solar time, which means for any given target the lighting on
 *             every pass is nearly identical — good passes stay good and bad
 *             ones stay bad.
 *
 *   TIMING    A satellite cannot slew from one target to the next instantly,
 *             and it cannot be in two places at once.
 *
 * The engine reports the best moment inside each window rather than the first,
 * because the first moment in an access window is its worst: the target is on
 * the horizon, the slew is at its limit and the resolution at its coarsest.
 */

/** Off-nadir beyond which a collect is not worth commanding. Overridden per asset. */
const DEFAULT_MAX_OFF_NADIR_DEG = 30;

/**
 * Minimum solar elevation for a usable optical collect, degrees.
 *
 * Above the horizon is not the same as usable. At low sun angles shadows
 * dominate the scene and the atmospheric slant path scatters most of the
 * contrast out of it, which for damage assessment or flood delineation is the
 * difference between a product and a picture.
 */
export const MIN_SUN_ELEVATION_DEG = 20;

/** Minutes an asset needs between two collects to slew, settle and downlink. */
export const SLEW_SETTLE_MIN = 12;

/** Sampling step for the access search, minutes. */
const ACCESS_STEP_MIN = 0.5;

const EARTH_RADIUS_KM = 6378.137;

/**
 * Off-nadir angle from the elevation seen at the target.
 *
 * From the ground the satellite sits at elevation E; from the satellite the
 * same line of sight sits at angle eta from nadir. The two are linked by the
 * plane triangle through the Earth's centre:
 *
 *     sin(eta) = (Re / (Re + h)) * cos(E)
 *
 * Directly overhead gives E = 90 and eta = 0; on the horizon gives E = 0 and
 * eta at its maximum, the Earth limb angle.
 */
export function offNadirFromElevation(elevationDeg: number, altitudeKm: number): number {
  const ratio = EARTH_RADIUS_KM / (EARTH_RADIUS_KM + altitudeKm);
  const s = ratio * Math.cos(elevationDeg * (Math.PI / 180));
  return Math.asin(Math.max(-1, Math.min(1, s))) * (180 / Math.PI);
}

/**
 * Ground sample distance achieved at a given slew, metres.
 *
 * Two effects compound off nadir: the slant range grows, and the footprint is
 * projected onto ground that is tilted away from the sensor. The usual
 * first-order treatment gives an inverse-cosine-squared degradation, which is
 * what is used here. It is an approximation and is treated as one — the point
 * is that a 30 degree collect is meaningfully coarser than a nadir collect, not
 * that the second decimal place is right.
 */
export function gsdAtOffNadir(nadirGsdM: number, offNadirDeg: number): number {
  const c = Math.cos(offNadirDeg * (Math.PI / 180));
  return nadirGsdM / (c * c);
}

interface EcfSample {
  x: number;
  y: number;
  z: number;
  altKm: number;
}

/** Cache an asset's ground-frame track once; every target then reuses it. */
function ecfTrack(prop: Propagator, fromMin: number, toMin: number, stepMin: number): (EcfSample | null)[] {
  const n = Math.floor((toMin - fromMin) / stepMin) + 1;
  const out: (EcfSample | null)[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const t = fromMin + i * stepMin;
    const s = prop.at(t);
    if (!s) continue;
    const gmst = gstime(minutesToDate(t));
    const ecf = eciToEcf({ x: s.r[0], y: s.r[1], z: s.r[2] }, gmst);
    const r = Math.sqrt(s.r[0] ** 2 + s.r[1] ** 2 + s.r[2] ** 2);
    out[i] = { x: ecf.x, y: ecf.y, z: ecf.z, altKm: r - EARTH_RADIUS_KM };
  }
  return out;
}

export interface AccessSearchOptions {
  fromMin?: number;
  toMin?: number;
  stepMin?: number;
  minSunElevationDeg?: number;
}

/**
 * Every window in which `asset` could image `target`.
 *
 * A window is a contiguous run of samples where the slew stays inside the
 * asset's limit. Within each, the best moment is the one of smallest off-nadir.
 */
export function accessWindows(
  asset: Asset,
  prop: Propagator,
  target: Target,
  opts: AccessSearchOptions = {},
): AccessWindow[] {
  const fromMin = opts.fromMin ?? 0;
  const toMin = opts.toMin ?? HORIZON_MIN;
  const stepMin = opts.stepMin ?? ACCESS_STEP_MIN;
  const minSun = opts.minSunElevationDeg ?? MIN_SUN_ELEVATION_DEG;
  const maxOffNadir = asset.maxOffNadirDeg ?? DEFAULT_MAX_OFF_NADIR_DEG;

  const track = ecfTrack(prop, fromMin, toMin, stepMin);
  const observer = {
    latitude: degreesToRadians(target.latDeg),
    longitude: degreesToRadians(target.lonDeg),
    height: 0,
  };

  const windows: AccessWindow[] = [];
  let openStart: number | null = null;
  let bestOffNadir = Infinity;
  let bestMin = 0;


  const closeWindow = (endMin: number) => {
    if (openStart === null) return;
    const sunElev = sunElevationDeg(bestMin, target.latDeg, target.lonDeg);
    if (sunElev >= minSun) {
      windows.push({
        assetId: asset.noradId,
        targetId: target.id,
        startMin: openStart,
        endMin,
        bestMin,
        offNadirDeg: bestOffNadir,
        sunElevDeg: sunElev,
        gsdM: gsdAtOffNadir(asset.gsdM, bestOffNadir),
      });
    }
    openStart = null;
    bestOffNadir = Infinity;
  };

  for (let i = 0; i < track.length; i++) {
    const t = fromMin + i * stepMin;
    const s = track[i];
    let inView = false;
    let offNadir = Infinity;

    if (s) {
      const look = ecfToLookAngles(observer, { x: s.x, y: s.y, z: s.z });
      const elevDeg = look.elevation * (180 / Math.PI);
      if (elevDeg > 0) {
        offNadir = offNadirFromElevation(elevDeg, s.altKm);
        inView = offNadir <= maxOffNadir;
      }
    }

    if (inView) {
      if (openStart === null) openStart = t;
      if (offNadir < bestOffNadir) {
        bestOffNadir = offNadir;
        bestMin = t;

      }
    } else {
      closeWindow(t - stepMin);
    }
  }
  closeWindow(toMin);

  return windows;
}

/** A stretch of time during which one asset cannot accept work. */
export interface Unavailability {
  assetId: number;
  fromMin: number;
  toMin: number;
  reason: string;
}

export interface PlanInputs {
  assets: Asset[];
  propagators: Map<number, Propagator>;
  targets: Target[];
  /** Assets that must not be tasked at all, and why. */
  grounded?: Map<number, string>;
  /**
   * Windows in which specific assets cannot be tasked.
   *
   * This is how a manoeuvre reaches the imaging plan. It is deliberately a
   * time window rather than a blanket ban, because a burn does not disable a
   * satellite - it makes it unavailable while its attitude is committed to
   * thrusting and, more importantly, while its new orbit is being determined.
   */
  unavailable?: Unavailability[];
  /**
   * Access windows computed by an earlier call, reused verbatim.
   *
   * The coupled layer evaluates many candidate burn times against the same
   * fleet, and recomputing every window each time would be both slow and a
   * tacit claim that the burn moves them. It does not: a manoeuvre of this size
   * shifts the best moment of a collect a day later by under a second and its
   * off-nadir angle by a fraction of a degree (measured in the stage 8 probe).
   * Passing the windows through makes that reuse explicit rather than implied.
   */
  precomputedWindows?: AccessWindow[];
  opts?: AccessSearchOptions;
}

export interface PlanResult extends Schedule {
  /** Every window found, whether used or not. Lets the UI show what was passed over. */
  allWindows: AccessWindow[];
  buildMs: number;
}

/**
 * Build an imaging plan.
 *
 * Greedy by priority: the most valuable target gets first claim on the earliest
 * window that satisfies every constraint, then the next, and so on. Greedy is
 * the right call here and not merely the easy one — the objective is to get the
 * urgent picture SOONEST, and an optimiser that improved total throughput by
 * delaying the flood collect would be solving the wrong problem.
 *
 * Where it can lose is in contention: a high-priority target may consume the
 * only window a lower-priority one had. That is a real limitation, it is
 * reported rather than hidden, and every target that fails to place comes back
 * with the constraint that defeated it.
 */
export function planImaging(input: PlanInputs): PlanResult {
  const t0 = performance.now();
  const grounded = input.grounded ?? new Map<number, string>();
  const unavailable = input.unavailable ?? [];

  let allWindows: AccessWindow[];
  if (input.precomputedWindows) {
    allWindows = input.precomputedWindows;
  } else {
    allWindows = [];
    for (const asset of input.assets) {
      const prop = input.propagators.get(asset.noradId);
      if (!prop) continue;
      for (const target of input.targets) {
        allWindows.push(...accessWindows(asset, prop, target, input.opts));
      }
    }
  }

  const byPriority = [...input.targets].sort((a, b) => b.priority - a.priority);
  const assignments: Assignment[] = [];
  const unassigned: UnassignedTarget[] = [];
  /** Committed collect times per asset, to enforce slew separation. */
  const busy = new Map<number, number[]>();

  for (const target of byPriority) {
    const blocked = (w: AccessWindow): Unavailability | undefined =>
      unavailable.find((u) => u.assetId === w.assetId && w.bestMin >= u.fromMin && w.bestMin <= u.toMin);

    const candidates = allWindows
      .filter((w) => w.targetId === target.id && !grounded.has(w.assetId) && !blocked(w))
      .sort((a, b) => a.bestMin - b.bestMin);

    if (candidates.length === 0) {
      const lostToGrounding = allWindows.some((w) => w.targetId === target.id && grounded.has(w.assetId));
      const lostToBurn = allWindows.find((w) => w.targetId === target.id && blocked(w));
      unassigned.push({
        targetId: target.id,
        reason: lostToBurn
          ? `its only passes fall inside ${blocked(lostToBurn)!.reason}`
          : lostToGrounding
            ? "the only viable satellites are withheld from tasking"
            : `no pass inside the horizon meets the ${MIN_SUN_ELEVATION_DEG} deg lighting and slew limits`,
      });
      continue;
    }

    const free = candidates.find((w) => {
      const taken = busy.get(w.assetId) ?? [];
      return taken.every((t) => Math.abs(t - w.bestMin) >= SLEW_SETTLE_MIN);
    });

    if (!free) {
      unassigned.push({
        targetId: target.id,
        reason: `every pass collides with a higher-priority collect already committed on the same satellite`,
      });
      continue;
    }

    assignments.push({ targetId: target.id, assetId: free.assetId, window: free });
    busy.set(free.assetId, [...(busy.get(free.assetId) ?? []), free.bestMin]);
  }

  assignments.sort((a, b) => a.window.bestMin - b.window.bestMin);
  return { assignments, unassigned, allWindows, buildMs: performance.now() - t0 };
}
