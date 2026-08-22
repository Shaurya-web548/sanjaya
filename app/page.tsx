import { getViewModel } from "@/lib/view";
import { getHistoryView } from "@/lib/history-view";
import { PcTrend } from "@/components/PcTrend";
import { DecisionFeed, AssetHistoryTable } from "@/components/DecisionFeed";
import { LiveTicker } from "@/components/LiveTicker";
import { EncounterPlane } from "@/components/EncounterPlane";
import { BurnSlots } from "@/components/BurnSlots";
import { WorldMap } from "@/components/WorldMap";
import { RiskBoard } from "@/components/RiskBoard";
import { Schedule } from "@/components/Schedule";

/**
 * The console.
 *
 * A server component: the whole pipeline runs here, once, and only the numbers
 * cross to the browser. It is deliberately one scrolling narrative rather than a
 * grid of panels, because the thing being demonstrated is a chain of reasoning —
 * catalogue, screening, probability, decision, consequence — and a dashboard
 * that lets you read those in any order lets you read them in the wrong one.
 */

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] uppercase tracking-[0.18em] text-ink-faint">{label}</div>
      <div className="num mt-1 text-xl text-ink">{value}</div>
      {sub && <div className="num mt-0.5 text-[11px] text-ink-faint">{sub}</div>}
    </div>
  );
}

function Section({
  n,
  title,
  lede,
  children,
}: {
  n: string;
  title: string;
  lede?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={`s${n.slice(0, 2)}`} className="scroll-mt-16 border-t border-edge py-12">
      <div className="mb-6">
        <div className="num text-[11px] tracking-[0.3em] text-ink-faint">{n}</div>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight">{title}</h2>
        {lede && <p className="mt-2 max-w-3xl leading-relaxed text-ink-dim">{lede}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * Never cached. The run log is appended to by a separate process, so a cached
 * render would show a monitor that had visibly stopped.
 */
export const dynamic = "force-dynamic";

export default function Page() {
  const v = getViewModel();
  const h = getHistoryView();

  return (
    <main className="mx-auto max-w-6xl px-6 pb-24">
      {/*
        The page is one argument, read top to bottom. A live demo is not — a
        presenter opens where the room needs opening and jumps back for the
        evidence. Keeping the narrative order and adding addresses serves both,
        where reordering the sections would serve neither.
      */}
      <nav className="sticky top-0 z-10 -mx-6 mb-0 flex gap-1 overflow-x-auto border-b border-edge bg-void/90 px-6 py-2 backdrop-blur">
        {[
          ["01", "risk"],
          ["02", "encounter"],
          ["03", "burn"],
          ["04", "tasking"],
          ["05", "fleet"],
          ["06", "geometry"],
          ["07", "memory"],
          ["08", "honesty"],
        ].map(([n, label]) => (
          <a
            key={n}
            href={`#s${n}`}
            className="num shrink-0 rounded px-2 py-1 text-[10px] uppercase tracking-[0.18em] text-ink-faint transition-colors hover:bg-panel hover:text-ink"
          >
            {n} {label}
          </a>
        ))}
      </nav>
      {/* ---------------------------------------------------------------- */}
      <header className="py-16">
        <div className="num text-[11px] tracking-[0.3em] text-ink-faint">SANJAYA</div>
        <h1 className="mt-4 max-w-4xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
          The satellite that has to survive is the same satellite that owes someone a photograph.
        </h1>
        <p className="mt-5 max-w-2xl leading-relaxed text-ink-dim">
          Collision avoidance and Earth-imaging tasking are run as two separate systems, and the link between them is a
          human noticing. This closes the loop: real orbital elements in, a ranked collision risk board and an optimised
          imaging schedule out, and one decision layer that prices a manoeuvre in both propellant and photographs.
        </p>

        <div className="mt-10 grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-5">
          <Stat label="tracked objects" value={v.meta.debrisCount.toLocaleString()} sub={`+ ${v.meta.assetCount} owned`} />
          <Stat label="pairs screened" value={v.screening.pairsTotal.toLocaleString()} sub={`${v.screening.sievedPct.toFixed(1)}% sieved out`} />
          <Stat label="close approaches" value={String(v.screening.found)} sub={`in ${v.screening.totalMs.toFixed(0)} ms`} />
          <Stat label="critical" value={String(v.bands.critical)} sub={`${v.bands.warning} warning · ${v.bands.advisory} advisory`} />
          <Stat label="imaging targets" value={String(v.meta.targetCount)} sub={`${v.baselineCollects.length} placed`} />
        </div>

        <p className="num mt-8 text-[11px] leading-relaxed text-ink-faint">
          Elements: {v.meta.source} · epochs {v.meta.earliestEpoch.slice(0, 10)} to {v.meta.latestEpoch.slice(0, 10)} ·
          scenario T0 {v.meta.t0Iso} · horizon {v.meta.horizonHours} h · built in {v.buildMs.toFixed(0)} ms
        </p>
      </header>

      {/* ---------------------------------------------------------------- */}
      <Section
        n="01 / SCREENING"
        title="Ranked by probability, not by proximity"
        lede={`Every asset is screened against every fragment across ${v.meta.horizonHours} hours. A radial sieve removes ${v.screening.sievedPct.toFixed(0)}% of the ${v.screening.pairsTotal.toLocaleString()} pairs before any propagation, because two objects whose orbital shells never overlap cannot collide. The survivors are swept on a shared grid and each candidate minimum refined to sub-second precision.`}
      >
        <p className="mb-5 max-w-3xl text-sm leading-relaxed text-ink-dim">
          The second column is the rank this row would have if the board were sorted by miss distance, which is how most
          operators read one. Where an arrow appears, probability and distance disagree — the object is further away but
          less well known, and the uncertainty is what makes it dangerous.
        </p>
        <RiskBoard rows={v.conjunctions} actionThreshold={v.thresholds.action} />
      </Section>

      {/* ---------------------------------------------------------------- */}
      {v.alert && v.encounter && (
        <Section
          n="02 / THE ALERT"
          title={`${v.alert.primary} against ${v.alert.secondary}`}
          lede={`Closest approach ${v.alert.tcaLabel}, ${v.alert.leadLabel}. The two pass ${(v.alert.missKm * 1000).toFixed(0)} metres apart at ${v.alert.relSpeedKmS.toFixed(1)} km/s — a closing speed at which neither object would survive contact.`}
        >
          <EncounterPlane e={v.encounter} actionThreshold={v.thresholds.action} />
        </Section>
      )}

      {/* ---------------------------------------------------------------- */}
      {v.decision && (
        <Section
          n="03 / THE DECISION"
          title="Priced in propellant and in photographs"
          lede="The operator chooses when to burn, and that choice is a trade. Burning early is cheap in fuel but the tasking freeze lands while most of the imaging plan is still ahead. Burning late costs more propellant and protects more collects. Every candidate slot is priced on both."
        >
          <BurnSlots slots={v.decision.slots} />

          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="burn" value={`${v.decision.dvMmps.toFixed(1)} mm/s`} sub={`${v.decision.fuelPct.toFixed(2)}% of budget · ${v.decision.burnLabel}`} />
            <Stat label="probability" value={`${v.decision.beforePc.toExponential(1)} → ${v.decision.afterPc.toExponential(1)}`} sub={`${(v.decision.beforePc / v.decision.afterPc).toFixed(0)}× reduction`} />
            <Stat label="miss distance" value={`${(v.decision.beforeMissKm * 1000).toFixed(0)} m → ${v.decision.afterMissKm.toFixed(1)} km`} sub={`${v.decision.inTrackKm.toFixed(1)} km of in-track drift`} />
            <Stat label="orbit change" value={`${v.decision.altitudeChangeM.toFixed(0)} m`} sub="altitude — the geometry barely moves" />
          </div>

          <div className="mt-10 rounded-lg border border-edge bg-panel p-6">
            <h3 className="mb-4 text-xs uppercase tracking-wider text-ink-faint">What the operator reads</h3>
            <ul className="space-y-3">
              {v.decision.explanation.map((line, i) => (
                <li key={i} className="flex gap-3 text-sm leading-relaxed">
                  <span className="num mt-0.5 shrink-0 text-ink-faint">{String(i + 1).padStart(2, "0")}</span>
                  <span className={line.startsWith("  —") ? "text-ink-faint" : "text-ink-dim"}>{line.replace(/^\s+—\s*/, "— ")}</span>
                </li>
              ))}
            </ul>
          </div>
        </Section>
      )}

      {/* ---------------------------------------------------------------- */}
      <Section
        n="04 / THE CONSEQUENCE"
        title="What the burn costs the imaging plan"
        lede={
          v.decision
            ? `Tasking freezes from ${v.decision.freezeFromLabel} to ${v.decision.freezeToLabel} — ${v.decision.prepMin} minutes of attitude preparation, then ${v.decision.freezeHours} hours while the post-burn orbit is re-determined. You do not commit a sub-metre pointing collect on an ephemeris you have not re-fitted. That freeze is what costs pictures, not the geometry.`
            : undefined
        }
      >
        <Schedule before={v.baselineCollects} after={v.revisedCollects} />
      </Section>

      {/* ---------------------------------------------------------------- */}
      {v.fleetSizes.length > 0 && (
        <Section
          n="05 / WHY THIS LAYER EARNS ITS PLACE"
          title="A big fleet hides collision risk. A small one cannot."
          lede="Lose one satellite for twelve hours out of twelve and someone else takes the picture. Out of three, there may be nobody. The table is the same alert, the same burn, against fleets of different sizes — and what shrinks is not whether a safe burn slot exists, but how many of them do."
        >
          <div className="overflow-x-auto rounded-lg border border-edge">
            <table className="w-full min-w-[560px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-edge bg-panel text-left text-xs uppercase tracking-wider text-ink-faint">
                  <th className="px-4 py-2 font-medium">fleet size</th>
                  <th className="px-4 py-2 font-medium">burn slots that cost nothing</th>
                  <th className="px-4 py-2 text-right font-medium">worst slot</th>
                  <th className="px-4 py-2 font-medium">what the worst slot would have cost</th>
                </tr>
              </thead>
              <tbody>
                {v.fleetSizes.map((f) => {
                  const pct = (f.safeSlots / f.totalSlots) * 100;
                  return (
                    <tr key={f.fleet} className="border-b border-edge/60 last:border-0">
                      <td className="num px-4 py-2">{f.fleet}</td>
                      <td className="px-4 py-2">
                        <div className="flex items-center gap-3">
                          <div className="h-1.5 w-28 overflow-hidden rounded-full bg-edge">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${pct}%`, background: pct > 30 ? "var(--color-nominal)" : "var(--color-warning)" }}
                            />
                          </div>
                          <span className="num text-ink-dim">
                            {f.safeSlots}/{f.totalSlots}
                          </span>
                        </div>
                      </td>
                      <td className="num px-4 py-2 text-right text-ink-dim">{f.worstLoss.toFixed(1)}</td>
                      <td className="px-4 py-2 text-ink-dim">{f.worstCasualty}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-4 max-w-3xl text-sm leading-relaxed text-ink-dim">
            The system picks a free slot every time. An operator picking a burn time by hand, at the smallest fleet size,
            would have to be lucky.
          </p>
        </Section>
      )}

      {/* ---------------------------------------------------------------- */}
      <Section
        n="06 / GEOMETRY"
        title="Where all this is happening"
        lede="One orbit either side of the encounter. The fleet's tracks converge toward the poles, which is why a target at 64° north gets many more looks than one on the equator — and why the flood zone at 26° north is the hardest thing on the order book to photograph."
      >
        <WorldMap tracks={v.tracks} debrisTrack={v.debrisTrack} targets={v.targets} />
      </Section>

      {/* ---------------------------------------------------------------- */}
      {h.present && (
        <Section
          n="07 / MEMORY"
          title="What changed since the last look"
          lede={`${h.runCount} assessments across ${(h.lastEpochMin / 60).toFixed(0)} hours, each looking ${h.lookaheadHours} h ahead. The board is not recomputed from nothing every time — the system remembers what it already told you, so it can tell you what is different.`}
        >
          <div className="mb-8"><LiveTicker initialRunCount={h.runCount} /></div>

          <div className="grid grid-cols-2 gap-6 sm:grid-cols-4 lg:grid-cols-6">
            <Stat label="runs" value={String(h.runCount)} sub={`every ${h.stepMin} min`} />
            <Stat label="new" value={String(h.totals.new)} sub="first sightings" />
            <Stat label="actionable" value={String(h.totals.actionable)} sub="crossed the threshold" />
            <Stat label="stood down" value={String(h.totals["stood-down"])} sub="refined clear" />
            <Stat label="mitigated" value={String(h.totals.mitigated)} sub="burn flew" />
            <Stat label="closed" value={String(h.totals.resolved)} sub="approach passed" />
          </div>

          <h3 className="mt-10 mb-3 text-xs uppercase tracking-wider text-ink-faint">
            Probability against observation epoch
          </h3>
          <PcTrend
            tracks={h.tracks}
            actionThreshold={h.thresholds.action}
            watchThreshold={h.thresholds.watch}
            firstEpochMin={h.firstEpochMin}
            lastEpochMin={h.lastEpochMin}
          />
          <p className="num mt-3 max-w-3xl text-[11px] leading-relaxed text-ink-faint">
            Each line is one conjunction watched across every run that saw it. Probability moves because the error
            ellipse moves: every tracking update shortens the span the prediction has been propagated over, and the
            estimate walks toward the truth as the ellipse tightens around it. Most tracks fall — which is precisely
            why operators stop trusting alerts, and precisely what a system with no memory cannot tell you.
          </p>

          <h3 className="mt-12 mb-3 text-xs uppercase tracking-wider text-ink-faint">
            Decision feed — newest first
          </h3>
          <DecisionFeed entries={h.feed} />

          <h3 className="mt-12 mb-3 text-xs uppercase tracking-wider text-ink-faint">
            Per satellite
          </h3>
          <AssetHistoryTable assets={h.assets} />
          <p className="num mt-3 max-w-3xl text-[11px] leading-relaxed text-ink-faint">
            The last two columns are the honest ones. <span className="text-ink-dim">Pc at commit</span> is what
            justified the burn at the moment the decision had to be locked. <span className="text-ink-dim">Would read
            now</span> is what the same conjunction reports with the tracking that arrived afterwards — the burn the
            system recommended was correct on what was known, and unnecessary in hindsight. Both are kept, because a
            tool that only ever shows the world in which its own advice was right is not decision support.
          </p>
        </Section>
      )}

      {/* ---------------------------------------------------------------- */}
      <Section
        n="08 / WHAT IS REAL AND WHAT IS NOT"
        title="The honesty panel"
        lede="Everything a judge would reasonably want to interrogate, stated before being asked."
      >
        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-lg border border-edge bg-panel p-5">
            <h3 className="mb-3 text-xs uppercase tracking-wider" style={{ color: "var(--color-nominal)" }}>
              Real
            </h3>
            <ul className="space-y-2 text-sm leading-relaxed text-ink-dim">
              <li>{v.meta.debrisCount.toLocaleString()} element sets pulled from CelesTrak — the Fengyun-1C, Cosmos-2251 and Iridium-33 break-ups.</li>
              <li>The fleet is Planet&rsquo;s SkySat-C block, {v.meta.assetCount} real satellites at their real orbits.</li>
              <li>SGP4 propagation, the model these elements were fitted to.</li>
              <li>Foster&rsquo;s 2D method for collision probability, checked against Monte Carlo and analytic limits.</li>
              <li>{v.screening.found} genuine close approaches inside 25 km, none of them scripted.</li>
            </ul>
          </div>

          <div className="rounded-lg border border-edge bg-panel p-5">
            <h3 className="mb-3 text-xs uppercase tracking-wider" style={{ color: "var(--color-warning)" }}>
              Modelled
            </h3>
            <ul className="space-y-2 text-sm leading-relaxed text-ink-dim">
              <li>
                <strong className="text-ink">Covariance.</strong> Two-line elements carry none. Real conjunction
                assessment uses tracking data that is not public, so uncertainty here is modelled from what a TLE does
                reveal: in-track dominance, growth with element age, and growth scaled by the fitted B* drag term.
                Indicative, not operational.
              </li>
              <li>
                <strong className="text-ink">Hard-body radius.</strong> {v.thresholds.hbrM} m combined, the conservative
                default for a fragment of unpublished size.
              </li>
              <li>
                <strong className="text-ink">Fuel state and the {v.thresholds.fuelPricePerMps} priority-points per m/s
                exchange rate.</strong> Both are policy, not physics, and both belong to whoever owns the fleet.
              </li>
            </ul>
          </div>

          <div className="rounded-lg border border-edge bg-panel p-5">
            <h3 className="mb-3 text-xs uppercase tracking-wider" style={{ color: "var(--color-critical)" }}>
              Injected
            </h3>
            {v.injection ? (
              <ul className="space-y-2 text-sm leading-relaxed text-ink-dim">
                <li>
                  Over these three days nothing real threatens this fleet hard enough to justify a burn — the worst
                  genuine event sits near Pc 3&times;10⁻⁶. That is the honest finding, and it is why the alerting and
                  re-tasking paths need a manufactured event to fire at all.
                </li>
                <li>
                  The scenario object is {v.injection.baseName} #{v.injection.baseNorad}, a real fragment, slid{" "}
                  <span className="num">{Math.abs(v.injection.deltaMeanAnomalyDeg).toFixed(1)}°</span> along the orbit it
                  already occupies. Inclination, altitude, eccentricity and drag are untouched.
                </li>
                <li>
                  Unmodified it passes at <span className="num">{v.injection.originalMissKm.toFixed(1)} km</span>. As
                  injected it passes at <span className="num">{v.injection.achievedMissM.toFixed(0)} m</span>. The orbits
                  always crossed; only the arrival time changed.
                </li>
                <li>It is labelled SCENARIO everywhere it appears, and it runs through the identical code as every real object.</li>
              </ul>
            ) : (
              <p className="text-sm text-ink-dim">No scenario object in this run.</p>
            )}
          </div>
        </div>

        <p className="mt-6 max-w-3xl text-sm leading-relaxed text-ink-faint">
          Nothing in this system reads a clock or draws an unseeded random number — both are banned by ESLint — so the
          same elements always produce the same conjunctions, the same probabilities and the same schedule. Rerun it and
          every number on this page is identical.
        </p>
      </Section>
    </main>
  );
}
