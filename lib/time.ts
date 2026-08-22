/**
 * The scenario clock.
 *
 * Every time value in Sanjaya is a number of minutes since T0. T0 is frozen,
 * so the same scenario produces byte-identical conjunctions, probabilities and
 * imaging schedules on every run and on every machine. Nothing in lib/ or
 * components/ is allowed to read the wall clock (enforced by ESLint).
 *
 * T0 is chosen to sit just after the epoch of the committed TLE snapshot
 * (data/tle-snapshot.ts). SGP4 is a fitted model, not a truth source: its
 * error grows roughly 1-3 km/day away from epoch, so a scenario that starts
 * within a day of epoch and runs for three days stays inside the regime the
 * model was fitted for.
 */

/** Scenario start. Frozen. */
export const T0 = new Date("2026-08-23T00:00:00.000Z");

/** How far ahead the scenario looks, in minutes. 72 h. */
export const HORIZON_MIN = 72 * 60;

/** Seconds in a minute, spelled out so call sites read as physics not arithmetic. */
export const SEC_PER_MIN = 60;

/** Convert minutes-since-T0 into the Date that satellite.js needs. */
export function minutesToDate(minutes: number): Date {
  return new Date(T0.getTime() + minutes * 60_000);
}

/** Convert a Date back onto the scenario clock. */
export function dateToMinutes(d: Date): number {
  return (d.getTime() - T0.getTime()) / 60_000;
}

/** ISO timestamp for a scenario time. Used for labels and logs. */
export function isoAt(minutes: number): string {
  return minutesToDate(minutes).toISOString().replace(".000", "");
}

/** "Day 1 · 04:12 UTC" — the human form used across the dashboard. */
export function clockLabel(minutes: number): string {
  const d = minutesToDate(minutes);
  const dayIndex = Math.floor(minutes / (24 * 60)) + 1;
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `Day ${dayIndex} · ${hh}:${mm} UTC`;
}

/** "in 6 h 12 m" — lead time from `now` to `then`, both minutes-since-T0. */
export function leadTimeLabel(nowMin: number, thenMin: number): string {
  const delta = thenMin - nowMin;
  if (delta < 0) return "elapsed";
  const h = Math.floor(delta / 60);
  const m = Math.round(delta % 60);
  if (h === 0) return `in ${m} m`;
  return `in ${h} h ${String(m).padStart(2, "0")} m`;
}
