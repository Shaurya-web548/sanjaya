/** Stage 1 check: the committed snapshot loads and types out cleanly. */
import { ASSETS, DEBRIS, CATALOG, SNAPSHOT_META, displayName, CLOUD_OF } from "../../data/catalog.ts";

console.log("source      :", SNAPSHOT_META.source);
console.log("epochs      :", SNAPSHOT_META.earliestEpoch, "..", SNAPSHOT_META.latestEpoch);
console.log("assets      :", ASSETS.length);
console.log("debris      :", DEBRIS.length);
console.log("catalogue   :", CATALOG.length);
console.log("pairs to screen:", ASSETS.length * DEBRIS.length);

console.log("\nfleet:");
for (const a of ASSETS) {
  console.log(`  ${a.callSign.padEnd(7)} #${a.noradId}  fuel ${String(a.fuelMps).padStart(5)} m/s  slew +-${a.maxOffNadirDeg}deg  gsd ${a.gsdM} m`);
}

const clouds = new Map<string, number>();
for (const d of DEBRIS) {
  const c = CLOUD_OF[d.noradId] ?? "unattributed";
  clouds.set(c, (clouds.get(c) ?? 0) + 1);
}
console.log("\ndebris by break-up:");
for (const [c, n] of clouds) console.log(`  ${String(n).padStart(5)}  ${c}`);

console.log("\nnaming:", displayName(ASSETS[0].noradId), "|", displayName(DEBRIS[0].noradId));

const bad = CATALOG.filter((o) => !o.tle1.startsWith("1 ") || !o.tle2.startsWith("2 ") || o.tle1.length < 69);
console.log("\nmalformed TLEs:", bad.length);
if (bad.length) { console.error("FAIL"); process.exit(1); }
console.log("STAGE 1 OK");
