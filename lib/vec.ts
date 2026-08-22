import type { Vec3 } from "./types.ts";

/** Small 3-vector helpers. Everything is plain tuples — no allocation surprises. */

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export const norm = (a: Vec3): number => Math.sqrt(dot(a, a));

export function unit(a: Vec3): Vec3 {
  const n = norm(a);
  return n === 0 ? [0, 0, 0] : [a[0] / n, a[1] / n, a[2] / n];
}

export const distance = (a: Vec3, b: Vec3): number => norm(sub(a, b));

/**
 * The RIC (radial / in-track / cross-track) basis of an orbiting body.
 *
 * Conjunction geometry is unreadable in inertial coordinates and very readable
 * here: almost all of a close-approach miss distance, and almost all of the
 * position uncertainty, lies in-track. Splitting the miss vector into these
 * three tells you immediately whether you are early, low, or genuinely on top
 * of the other object.
 */
export function ricBasis(r: Vec3, v: Vec3): { radial: Vec3; inTrack: Vec3; crossTrack: Vec3 } {
  const radial = unit(r);
  const crossTrack = unit(cross(r, v));
  const inTrack = cross(crossTrack, radial);
  return { radial, inTrack, crossTrack };
}

/** Resolve an inertial vector into the RIC components of the given orbit state. */
export function toRic(vec: Vec3, r: Vec3, v: Vec3): Vec3 {
  const { radial, inTrack, crossTrack } = ricBasis(r, v);
  return [dot(vec, radial), dot(vec, inTrack), dot(vec, crossTrack)];
}
