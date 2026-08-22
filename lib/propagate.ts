import { twoline2satrec, sgp4, gstime, eciToGeodetic, degreesLat, degreesLong, type SatRec } from "satellite.js";
import type { CatalogObject, GeoPoint, StateVector, Vec3 } from "./types.ts";
import { T0, minutesToDate } from "./time.ts";

/**
 * SGP4 propagation.
 *
 * SGP4 is not a truth model. It is the analytic model the two-line elements
 * were *fitted to*, which is why you must propagate TLEs with SGP4 and nothing
 * else — feeding a TLE to a high-fidelity numerical integrator produces a
 * confidently wrong answer. Its accuracy is roughly a kilometre at epoch and
 * degrades by a few km per day either side. Stage 4 turns that decay into the
 * covariance the probability model uses.
 *
 * The frame out of SGP4 is TEME. We keep everything in TEME for the conjunction
 * maths (differences between two TEME positions at the same instant are exactly
 * what we want, and the frame cancels) and only convert to geodetic for ground
 * tracks and imaging geometry.
 */

/** Unix epoch as a Julian date, so we can turn scenario minutes into JD cheaply. */
const JD_UNIX_EPOCH = 2440587.5;
const MS_PER_DAY = 86_400_000;

/** Julian date of T0 + `minutes`. */
export function julianAt(minutes: number): number {
  return JD_UNIX_EPOCH + (T0.getTime() + minutes * 60_000) / MS_PER_DAY;
}

export interface Propagator {
  noradId: number;
  name: string;
  satrec: SatRec;
  /** Days between the element epoch and T0. Uncertainty grows with this. */
  elementAgeDays: number;
  /** State at `minutes` since T0, or null if SGP4 reports the model has broken down. */
  at(minutes: number): StateVector | null;
}

/** Build a propagator. Returns null when the element set will not initialise. */
export function makePropagator(obj: CatalogObject): Propagator | null {
  const satrec = twoline2satrec(obj.tle1, obj.tle2);
  if (satrec.error) return null;

  const epochJd = satrec.jdsatepoch;
  const elementAgeDays = julianAt(0) - epochJd;

  return {
    noradId: obj.noradId,
    name: obj.name,
    satrec,
    elementAgeDays,
    at(minutes: number): StateVector | null {
      // sgp4() wants minutes since the *element* epoch, not since T0.
      const sinceEpochMin = (julianAt(minutes) - epochJd) * 1440;
      const pv = sgp4(satrec, sinceEpochMin);
      if (typeof pv.position === "boolean" || typeof pv.velocity === "boolean") return null;
      const p = pv.position;
      const v = pv.velocity;
      // A propagation that returns a position inside the Earth is a decayed or
      // mis-fitted object, not a satellite. Drop it rather than screen it.
      const rMag = Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z);
      if (!Number.isFinite(rMag) || rMag < 6_500) return null;
      return { t: minutes, r: [p.x, p.y, p.z] as Vec3, v: [v.x, v.y, v.z] as Vec3 };
    },
  };
}

/** Build propagators for a catalogue, silently dropping objects SGP4 rejects. */
export function makePropagators(objs: CatalogObject[]): {
  props: Propagator[];
  rejected: CatalogObject[];
} {
  const props: Propagator[] = [];
  const rejected: CatalogObject[] = [];
  for (const o of objs) {
    const p = makePropagator(o);
    if (p) props.push(p);
    else rejected.push(o);
  }
  return { props, rejected };
}

/** Sub-satellite point and altitude. Converts TEME -> geodetic via Greenwich sidereal time. */
export function geodeticAt(state: StateVector): GeoPoint {
  const gmst = gstime(minutesToDate(state.t));
  const g = eciToGeodetic({ x: state.r[0], y: state.r[1], z: state.r[2] }, gmst);
  return {
    t: state.t,
    latDeg: degreesLat(g.latitude),
    lonDeg: degreesLong(g.longitude),
    altKm: g.height,
  };
}

/** Ground track between two scenario times. */
export function groundTrack(p: Propagator, fromMin: number, toMin: number, stepMin: number): GeoPoint[] {
  const out: GeoPoint[] = [];
  for (let t = fromMin; t <= toMin; t += stepMin) {
    const s = p.at(t);
    if (s) out.push(geodeticAt(s));
  }
  return out;
}

// -------------------------------------------------------- orbit descriptors

/** Orbital period in minutes, from the mean motion in the elements. */
export function periodMin(p: Propagator): number {
  return (2 * Math.PI) / p.satrec.no;
}

/**
 * Perigee and apogee radius in km, from the fitted elements.
 *
 * These drive the cheap screening sieve: two objects whose radial shells never
 * overlap cannot conjunct, and that single test removes most of the catalogue
 * before any propagation happens.
 */
export function radialShell(p: Propagator): { perigeeKm: number; apogeeKm: number } {
  const mu = 398_600.4418; // km^3/s^2
  const nRadPerSec = p.satrec.no / 60;
  const a = Math.cbrt(mu / (nRadPerSec * nRadPerSec));
  const e = p.satrec.ecco;
  return { perigeeKm: a * (1 - e), apogeeKm: a * (1 + e) };
}
