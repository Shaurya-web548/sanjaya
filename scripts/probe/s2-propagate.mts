/** Stage 2 check: SGP4 runs, and the numbers it produces are physically sane. */
import { ASSETS, DEBRIS, CATALOG } from "../../data/catalog.ts";
import { makePropagator, makePropagators, geodeticAt, periodMin, radialShell } from "../../lib/propagate.ts";
import { norm } from "../../lib/vec.ts";
import { HORIZON_MIN, clockLabel } from "../../lib/time.ts";

let fail = 0;
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name.padEnd(34)} ${detail}`);
  if (!ok) fail++;
};

console.log("=== initialise ===");
const t0 = performance.now();
const { props, rejected } = makePropagators(CATALOG);
console.log(`  ${props.length} propagators, ${rejected.length} rejected, ${(performance.now() - t0).toFixed(0)} ms`);

console.log("\n=== SKY-1 state at T0 ===");
const sky1 = makePropagator(ASSETS[0])!;
const s = sky1.at(0)!;
const g = geodeticAt(s);
const alt = norm(s.r) - 6378.137;
const spd = norm(s.v);
console.log(`  r = [${s.r.map((x) => x.toFixed(1)).join(", ")}] km   |r| = ${norm(s.r).toFixed(1)} km`);
console.log(`  v = [${s.v.map((x) => x.toFixed(3)).join(", ")}] km/s`);
console.log(`  lat ${g.latDeg.toFixed(3)}  lon ${g.lonDeg.toFixed(3)}  alt ${g.altKm.toFixed(1)} km`);
console.log(`  period ${periodMin(sky1).toFixed(2)} min   element age ${sky1.elementAgeDays.toFixed(2)} d`);

// LEO physics the numbers have to obey.
check("altitude in LEO band", alt > 300 && alt < 900, `${alt.toFixed(1)} km`);
check("orbital speed ~7.6 km/s", spd > 7.0 && spd < 8.0, `${spd.toFixed(3)} km/s`);
check("period 88-105 min", periodMin(sky1) > 88 && periodMin(sky1) < 105, `${periodMin(sky1).toFixed(2)} min`);
check("geodetic alt matches |r|", Math.abs(g.altKm - alt) < 25, `${g.altKm.toFixed(1)} vs ${alt.toFixed(1)} km`);

// Energy check: over one full orbit the semi-major axis must not drift.
const sh = radialShell(sky1);
const P = periodMin(sky1);
let rMin = Infinity, rMax = -Infinity;
for (let t = 0; t <= P; t += 0.5) {
  const st = sky1.at(t);
  if (st) { const r = norm(st.r); rMin = Math.min(rMin, r); rMax = Math.max(rMax, r); }
}
console.log(`\n=== one orbit sweep ===`);
console.log(`  swept radius  ${rMin.toFixed(1)} .. ${rMax.toFixed(1)} km`);
console.log(`  element shell ${sh.perigeeKm.toFixed(1)} .. ${sh.apogeeKm.toFixed(1)} km`);
check("swept radius inside element shell", rMin > sh.perigeeKm - 30 && rMax < sh.apogeeKm + 30,
  `slack ${(rMin - sh.perigeeKm).toFixed(1)} / ${(sh.apogeeKm - rMax).toFixed(1)} km`);

// The satellite must come back to nearly the same place after one period.
const a0 = sky1.at(0)!, a1 = sky1.at(P)!;
const closure = norm([a1.r[0] - a0.r[0], a1.r[1] - a0.r[1], a1.r[2] - a0.r[2]] as const);
check("closes on itself after 1 period", closure < 60, `${closure.toFixed(1)} km drift`);

// Ground track must be continuous — no teleporting between samples.
console.log(`\n=== ground track continuity (SKY-1, 1 orbit @ 1 min) ===`);
let maxJump = 0;
let prev = geodeticAt(sky1.at(0)!);
for (let t = 1; t <= P; t += 1) {
  const cur = geodeticAt(sky1.at(t)!);
  const dLat = Math.abs(cur.latDeg - prev.latDeg);
  maxJump = Math.max(maxJump, dLat);
  prev = cur;
}
check("no latitude teleports", maxJump < 6, `max ${maxJump.toFixed(2)} deg/min`);

// Every object must survive the whole horizon, or be dropped cleanly.
console.log(`\n=== full-catalogue propagation over ${HORIZON_MIN / 60} h ===`);
const t1 = performance.now();
let ok = 0, dead = 0;
for (const p of props) {
  const a = p.at(0), b = p.at(HORIZON_MIN);
  if (a && b) ok++; else dead++;
}
console.log(`  ${ok} propagate end-to-end, ${dead} break down inside the window`);
console.log(`  ${(performance.now() - t1).toFixed(0)} ms for ${props.length * 2} evaluations`);
check("most of the catalogue survives", ok / props.length > 0.9, `${((ok / props.length) * 100).toFixed(1)}%`);

console.log(`\n=== element age spread (drives stage 4 uncertainty) ===`);
const ages = props.map((p) => p.elementAgeDays).sort((a, b) => a - b);
const q = (f: number) => ages[Math.floor(f * (ages.length - 1))].toFixed(2);
console.log(`  min ${q(0)} d | p25 ${q(0.25)} d | median ${q(0.5)} d | p75 ${q(0.75)} d | max ${q(1)} d`);
check("elements are not from the future", ages[0] > -0.1, `min age ${q(0)} d`);

console.log(`\nhorizon ends ${clockLabel(HORIZON_MIN)}`);
console.log(fail === 0 ? "\nSTAGE 2 OK" : `\nSTAGE 2 FAILED (${fail})`);
process.exit(fail === 0 ? 0 : 1);
