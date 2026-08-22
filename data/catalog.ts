import type { Asset, CatalogObject } from "../lib/types.ts";
import { ASSET_ROWS, DEBRIS_ROWS, SNAPSHOT_META, type SnapshotRow } from "./tle-snapshot.ts";

/**
 * The catalogue: real objects, typed.
 *
 * Assets are Planet's SkySat-C block. Everything here that describes the
 * payload is public spec, rounded: the C-block images at roughly 0.72 m native
 * panchromatic resolution and the bus is agile enough to slew well off nadir,
 * which is what makes it *taskable* rather than merely a camera that happens to
 * fly over things.
 */

/** Off-nadir slew the bus will accept for a tasked collect, degrees. */
const MAX_OFF_NADIR_DEG = 30;

/** Native panchromatic ground sample distance at nadir, metres. */
const NADIR_GSD_M = 0.72;

/**
 * Remaining manoeuvre budget per tail, m/s.
 *
 * Real per-satellite fuel state is operator-private, so these are stated
 * plausible values, not measurements — a SkySat-class bus carries a small
 * budget and an avoidance burn spends a slice of it. They are hard-coded
 * rather than drawn randomly so the fleet reads the same in every run.
 */
const FUEL_MPS: Record<string, number> = {
  "SKYSAT-C1": 9.4,
  "SKYSAT-C2": 12.1,
  "SKYSAT-C3": 4.6,
  "SKYSAT-C4": 15.8,
  "SKYSAT-C5": 7.2,
  "SKYSAT-C6": 11.0,
  "SKYSAT-C7": 2.3,
  "SKYSAT-C8": 13.6,
  "SKYSAT-C9": 8.5,
  "SKYSAT-C10": 10.7,
  "SKYSAT-C11": 6.1,
  "SKYSAT-C12": 14.2,
};

/** "SKYSAT-C7" -> "SKY-7". Short enough for a table column and a globe label. */
function callSignOf(name: string): string {
  const m = name.match(/^SKYSAT-C(\d+)$/);
  return m ? `SKY-${m[1]}` : name;
}

function toAsset(row: SnapshotRow): Asset {
  return {
    noradId: row.noradId,
    name: row.name,
    kind: "asset",
    tle1: row.tle1,
    tle2: row.tle2,
    callSign: callSignOf(row.name),
    maxOffNadirDeg: MAX_OFF_NADIR_DEG,
    gsdM: NADIR_GSD_M,
    fuelMps: FUEL_MPS[row.name] ?? 8,
  };
}

function toDebris(row: SnapshotRow): CatalogObject {
  return {
    noradId: row.noradId,
    name: row.name,
    kind: "debris",
    tle1: row.tle1,
    tle2: row.tle2,
  };
}

export const ASSETS: Asset[] = ASSET_ROWS.map(toAsset);
export const DEBRIS: CatalogObject[] = DEBRIS_ROWS.map(toDebris);
export const CATALOG: CatalogObject[] = [...ASSETS, ...DEBRIS];

/** Which break-up each fragment came from, for the alert text. */
export const CLOUD_OF: Record<number, string> = Object.fromEntries(
  DEBRIS_ROWS.filter((r) => r.cloud).map((r) => [r.noradId, r.cloud as string]),
);

const BY_ID = new Map<number, CatalogObject>(CATALOG.map((o) => [o.noradId, o]));

export function objectById(noradId: number): CatalogObject | undefined {
  return BY_ID.get(noradId);
}

/** Display name: call sign for our own, catalogue name + number for debris. */
export function displayName(noradId: number): string {
  const o = BY_ID.get(noradId);
  if (!o) return `#${noradId}`;
  if (o.kind === "asset") return (o as Asset).callSign;
  return `${o.name} #${noradId}`;
}

export { SNAPSHOT_META };
