import { ASSETS, DEBRIS } from "./data/catalog.ts";
import { makePropagator, radialShell } from "./lib/propagate.ts";

const aShells = ASSETS.map(a => ({ a, s: radialShell(makePropagator(a)!) }));
const aPer = Math.min(...aShells.map(x => x.s.perigeeKm));
const aApo = Math.max(...aShells.map(x => x.s.apogeeKm));
console.log(`fleet radial band: ${aPer.toFixed(1)} .. ${aApo.toFixed(1)} km  (alt ${(aPer-6378).toFixed(0)}..${(aApo-6378).toFixed(0)} km)`);
for (const {a,s} of aShells) console.log(`  ${a.name.padEnd(11)} ${(s.perigeeKm-6378).toFixed(1)} .. ${(s.apogeeKm-6378).toFixed(1)} km alt`);

const dShells = DEBRIS.map(d => ({ d, s: radialShell(makePropagator(d)!) }));
for (const margin of [0, 25, 50, 100]) {
  const overlap = dShells.filter(({s}) => !(s.perigeeKm > aApo + margin || aPer > s.apogeeKm + margin));
  console.log(`margin ${String(margin).padStart(4)} km -> ${overlap.length} of ${DEBRIS.length} debris shells overlap the fleet band`);
}
const hist = new Map<number,number>();
for (const {s} of dShells) { const b = Math.floor((s.perigeeKm-6378)/100)*100; hist.set(b,(hist.get(b)??0)+1); }
console.log("\ndebris perigee altitude histogram (100 km bins):");
[...hist.entries()].sort((a,b)=>a[0]-b[0]).forEach(([b,n])=>console.log(`  ${String(b).padStart(5)}-${b+100} km : ${"#".repeat(Math.ceil(n/20)).padEnd(20)} ${n}`));
