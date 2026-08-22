import { gstime } from "satellite.js";
import { minutesToDate } from "./time.ts";

/**
 * Where the Sun is.
 *
 * An optical imaging satellite is a camera, and a camera in the dark returns
 * nothing. Roughly half of every orbit is spent over the night side, so a
 * tasking engine that ignores lighting will confidently promise collects that
 * come back black. Worse, the useful constraint is not merely "daylight": at
 * low sun elevation the shadows are long and the atmospheric path is thick, so
 * a flood-extent product taken at 8 degrees of sun elevation is far less usable
 * than the same frame at 40.
 *
 * This is the low-precision solar position from the Astronomical Almanac,
 * good to about 0.01 degrees over this century. That is roughly three orders of
 * magnitude better than the constraint needs — the difference between a 20 and
 * a 21 degree sun-elevation floor matters far more than the difference between
 * this and a full JPL ephemeris.
 */

const DEG = Math.PI / 180;
const JD_UNIX_EPOCH = 2440587.5;
const MS_PER_DAY = 86_400_000;

export interface SunPosition {
  /** Right ascension, radians. */
  raRad: number;
  /** Declination, radians. */
  decRad: number;
}

/** Geocentric apparent position of the Sun at a scenario time. */
export function sunPosition(minutes: number): SunPosition {
  const jd = JD_UNIX_EPOCH + minutesToDate(minutes).getTime() / MS_PER_DAY;
  const n = jd - 2451545.0;

  const meanLongitude = (280.46 + 0.9856474 * n) * DEG;
  const meanAnomaly = (357.528 + 0.9856003 * n) * DEG;
  const eclipticLongitude =
    meanLongitude + 1.915 * DEG * Math.sin(meanAnomaly) + 0.02 * DEG * Math.sin(2 * meanAnomaly);
  const obliquity = (23.439 - 0.0000004 * n) * DEG;

  return {
    raRad: Math.atan2(Math.cos(obliquity) * Math.sin(eclipticLongitude), Math.cos(eclipticLongitude)),
    decRad: Math.asin(Math.sin(obliquity) * Math.sin(eclipticLongitude)),
  };
}

/**
 * Solar elevation above the horizon at a point on the ground, degrees.
 *
 * Negative means the Sun is down. Civil twilight is about -6; useful optical
 * imaging needs considerably more than zero.
 */
export function sunElevationDeg(minutes: number, latDeg: number, lonDeg: number): number {
  const { raRad, decRad } = sunPosition(minutes);
  const gmst = gstime(minutesToDate(minutes));
  // Local hour angle: how far the observer's meridian has rotated past the Sun.
  const hourAngle = gmst + lonDeg * DEG - raRad;
  const lat = latDeg * DEG;
  const sinElev =
    Math.sin(lat) * Math.sin(decRad) + Math.cos(lat) * Math.cos(decRad) * Math.cos(hourAngle);
  return Math.asin(Math.max(-1, Math.min(1, sinElev))) / DEG;
}
