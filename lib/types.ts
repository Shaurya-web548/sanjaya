/** Shared vocabulary. Everything downstream speaks these. */

/** Cartesian triple, km or km/s depending on context. */
export type Vec3 = readonly [number, number, number];

// ---------------------------------------------------------------- catalogue

/**
 * `asset`  — a satellite we operate: it can manoeuvre and it can image.
 * `debris` — an uncontrolled object. It cannot be asked to move.
 */
export type ObjectKind = "asset" | "debris";

/**
 * How well an object's position is actually known.
 *
 * This is not a detail. The same 500 m predicted miss is an ignorable event
 * against public elements and an emergency against a precision radar track,
 * because probability depends on the size of the error ellipse and these
 * sources differ by two orders of magnitude. See lib/covariance.ts.
 *
 *  - "tle"       public two-line elements. Kilometres of uncertainty.
 *  - "precision" a commercial or government radar campaign. Hundreds of metres.
 *  - "owner"     our own satellite, onboard GNSS. Tens of metres.
 */
export type TrackingSource = "tle" | "precision" | "owner";

export interface CatalogObject {
  noradId: number;
  name: string;
  kind: ObjectKind;
  /** Line 1 and line 2 of the two-line element set, verbatim from CelesTrak. */
  tle1: string;
  tle2: string;
  /** Defaults to "tle" — the public catalogue — when not stated. */
  tracking?: TrackingSource;
}

/** An asset carries an imaging payload and a finite fuel budget. */
export interface Asset extends CatalogObject {
  kind: "asset";
  /** Short call sign used across the dashboard, e.g. "SKY-3". */
  callSign: string;
  /** Max off-nadir slew the payload can point, degrees. */
  maxOffNadirDeg: number;
  /** Ground sample distance at nadir, metres. */
  gsdM: number;
  /** Remaining manoeuvre budget, m/s. */
  fuelMps: number;
}

// -------------------------------------------------------------- propagation

/** A propagated state in the TEME frame SGP4 natively produces. km, km/s. */
export interface StateVector {
  /** Minutes since T0. */
  t: number;
  r: Vec3;
  v: Vec3;
}

/** Sub-satellite point plus altitude. */
export interface GeoPoint {
  t: number;
  latDeg: number;
  lonDeg: number;
  altKm: number;
}

// -------------------------------------------------------------- conjunction

/** A screened close approach between two catalogue objects. */
export interface Conjunction {
  /** Stable id: `${primaryId}-${secondaryId}-${roundedTca}`. */
  id: string;
  primaryId: number;
  secondaryId: number;
  /** Time of closest approach, minutes since T0. */
  tcaMin: number;
  /** Separation at TCA, km. */
  missKm: number;
  /** Relative speed at TCA, km/s. Drives how much of a hit is survivable. */
  relSpeedKmS: number;
  /** Miss vector resolved in the primary's radial / along-track / cross-track frame, km. */
  missRtnKm: Vec3;
}

/** A conjunction that has been through the probability and consequence model. */
export interface ScoredConjunction extends Conjunction {
  /** Collision probability, dimensionless. */
  pc: number;
  /** Combined hard-body radius used, m. */
  hbrM: number;
  /** 1-sigma position uncertainty of the pair, projected into the encounter plane, m. */
  sigmaM: { major: number; minor: number };
  /** Consequence weight — what is lost if this one connects. */
  consequence: number;
  /** pc x consequence, the number the table sorts on. */
  risk: number;
  severity: Severity;
}

export type Severity = "critical" | "warning" | "advisory" | "cleared";

// ---------------------------------------------------------------- manoeuvre

/** A proposed avoidance burn. Along-track only — see lib/maneuver.ts. */
export interface Maneuver {
  assetId: number;
  /** Burn time, minutes since T0. */
  burnMin: number;
  /** Along-track delta-v, m/s. Signed: + raises, - lowers. */
  dvMps: number;
  /** What the conjunction looked like before and after. */
  beforeMissKm: number;
  afterMissKm: number;
  beforePc: number;
  afterPc: number;
  conjunctionId: string;
}

// ------------------------------------------------------------------ tasking

/** A place on Earth someone wants imaged. */
export interface Target {
  id: string;
  name: string;
  latDeg: number;
  lonDeg: number;
  /** Why it matters. Drives which target wins a contested pass. */
  priority: number;
  /** Short reason string shown in the schedule, e.g. "flood extent". */
  rationale: string;
}

/** A geometric opportunity for one asset to image one target. */
export interface AccessWindow {
  assetId: number;
  targetId: string;
  /** Minutes since T0. */
  startMin: number;
  endMin: number;
  /** Best moment inside the window — smallest off-nadir angle. */
  bestMin: number;
  /** Off-nadir angle at `bestMin`, degrees. */
  offNadirDeg: number;
  /** Solar elevation at the target at `bestMin`, degrees. */
  sunElevDeg: number;
  /** Ground sample distance achieved at that slew, metres. */
  gsdM: number;
}

/** One line of the imaging plan. */
export interface Assignment {
  targetId: string;
  assetId: number;
  window: AccessWindow;
}

/** A target the plan could not place, and why. */
export interface UnassignedTarget {
  targetId: string;
  reason: string;
}

export interface Schedule {
  assignments: Assignment[];
  unassigned: UnassignedTarget[];
}
