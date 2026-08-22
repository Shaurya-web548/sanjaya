# सञ्जय · Sanjaya — the seer that watches the orbit and explains the call

Space debris prediction and satellite collision avoidance, closed into one loop with Earth-imaging tasking.

> In the Mahabharata, Sanjaya is given sight of a battlefield he is not standing on, and his job is not to fight
> it — it is to narrate it, accurately, to someone who has to decide. That is the whole design brief here.

**The satellite that has to survive is the same satellite that owes someone a photograph.** Conjunction assessment
and imaging tasking are built as two separate systems, and the link between them is a human noticing. This is the
pipeline that closes it: real orbital elements in, a ranked collision-risk board and an optimised imaging schedule
out, and one decision layer that prices a manoeuvre in both propellant and photographs — and says which it spent.

## Run

```bash
npm install
npm run dev -- --port 3021
```

Open <http://localhost:3021>. It runs fully offline: the element snapshot is committed, and `Date.now`,
`Math.random` and bare `new Date()` are banned project-wide by ESLint, so the same elements always produce the same
conjunctions, the same probabilities and the same schedule. Every number below is reproducible by rerunning it.

```bash
npm run probe
```

Runs all eleven engine stages headlessly with their assertions — 151 checks. Each stage also runs alone —
`npm run s4`, and so on.

### Watch it monitor

The console is not only a report. It monitors: it re-assesses on a rolling window, remembers what it already told
you, and reports what changed.

```bash
npm run monitor -- --fresh --every 1500
```

Walks the scenario clock forward, one assessment per tick, appending to `var/runs.jsonl`. Leave the dashboard open
while it runs — section **07 / MEMORY** advances on its own, the indicator lights, and the decision feed fills from
the top. Scenario time is compressed against wall time; the compression is presentation only, since a run depends on
its epoch and nothing else.

```bash
npm run replay
```

Rebuilds the whole log offline in about three seconds. Every run is a pure function of its epoch, so the committed
log is a **verifiable cache, not opaque generated data** — regenerate it and diff.

> **Do not run `npm run build` while `npm run dev` is up.** Both write to the same `.next` directory, and a
> production build landing underneath a running dev server leaves it listening on the port but hanging on every
> request — it looks like the machine is wedged rather than like a mistake. If that happens: stop the dev server,
> `rm -rf .next`, and start it again. Nothing in the source is affected.

## What it does

| | |
|---|---|
| **Catalogue** | 2 645 real tracked fragments from three real break-ups — Fengyun-1C (2007 ASAT test), Cosmos-2251 and Iridium-33 (2009 collision) — plus 12 real Planet SkySat-C imaging satellites, pulled from CelesTrak. Element epochs span 2026-07-23 to 2026-08-22. |
| **Screening** | 31 752 pairs across a 72 h horizon. A radial sieve removes **95.1 %** before any propagation; survivors are swept on a cached grid and each candidate minimum refined by ternary search. **27 close approaches** inside 25 km, in **964 ms** — 22 between real objects, 5 involving the labelled scenario fragment. |
| **Probability** | Foster's 2D method in the encounter plane, with a covariance modelled from what a TLE actually reveals. Checked against seeded Monte Carlo and two analytic limits. |
| **Risk** | Ranked by Pc × consequence; banded on Pc alone. Consequence combines mission value, debris persistence at the collision altitude, and impact energy. Board comes out **1 critical / 4 warning / 14 advisory**. |
| **Manoeuvre** | Clohessy-Wiltshire in-track burn planning. Bisects for the cheapest burn that clears the threshold. |
| **Tasking** | Access windows from off-nadir geometry, gated on solar elevation, greedily assigned by priority across 13 disaster and monitoring targets. |
| **Coupling** | 24 candidate burn times, each priced in propellant *and* in imaging given up, then re-planned. |
| **Memory** | 97 assessments on a rolling 24 h lookahead. States (NEW / WATCHING / ESCALATING / ACTIONABLE / STOOD DOWN / MITIGATED / RESOLVED) are **derived by diffing consecutive runs**, never stored as flags, so no label can drift from the numbers behind it. |
| **Burn lifecycle** | Proposed → committed → executed, or cancelled if the event stands down before the commit deadline. The counterfactual probability is kept alongside, so the log shows whether the burn was actually needed. |

## The demo script

| Beat | What to say | Where |
|---|---|---|
| 1 | 31 752 pairs, 95 % removed by a sieve that cannot hide anything — two objects whose orbital shells never overlap cannot collide. 27 approaches in under a second. | Header |
| 2 | **The second rank column.** Rows 5, 6 and 9 sit at distance-ranks 20, 22 and 24. They are *further away* and rank *higher*, because the fragments involved are barely tracked. Sorting by distance buries them. This is why alert fatigue exists. | 01 / Screening |
| 3 | **The two ellipses.** Same two objects, same instant, same 488 m miss. Precision radar: 1.06 × 0.20 km, Pc 4.7 × 10⁻⁵ — act. Public elements: 10.19 × 1.91 km, Pc 1.0 × 10⁻⁵ — don't. Distance did not decide this. Data quality did. | 02 / The alert |
| 4 | **The burn is tiny.** 9.9 mm/s, 0.07 % of budget, moves the orbit 23 m. Pc falls 47×. Avoidance is a timing change, not a sidestep — you spend lead time, not fuel. | 03 / The decision |
| 5 | **What actually couples them.** Not the ground track — measured, that moves under 2° of look angle against a 30° limit. It is the 12-hour tasking freeze while the post-burn orbit is re-determined. You do not commit a sub-metre pointing collect on an ephemeris you have not re-fitted. | 04 / The consequence |
| 6 | **Why the layer earns its place.** With 12 satellites, 10 of 24 burn slots cost nothing. With 3, only 3 do, and the worst delays the flood collect by 16.9 h. The system picks a free slot every time; a human picking by hand would need luck. | 05 / Fleet size |
| 7 | **It remembers.** Start the monitor and let it tick. The board advances, events arrive, the feed fills. Then the trend chart: every line is one conjunction watched across every run that saw it. **Most lines fall.** That is alert fatigue, measured — 11 of 13 conjunctions refine away as tracking improves, and a system with no memory cannot tell you which alarms went away. | 07 / Memory |
| 8 | **The two columns that matter.** SKY-8's burn was committed at Pc 4.63 × 10⁻⁵ — four times the action threshold, clearly justified. Had it not flown, the same conjunction now reads **3.57 × 10⁻²⁷**. Correct at the deadline, unnecessary in hindsight. Both are shown, because a tool that only ever displays the world in which its own advice was right is not decision support. | 07 / Per satellite |
| 9 | **The honesty panel.** Say what is modelled and what is injected before anyone asks. | 08 / Real and not |

The page reads top to bottom as one argument — catalogue, screening, probability, decision, consequence, memory. A
live demo does not: the sticky nav addresses every section, so open wherever the room needs opening (the imaging
plan in **04** is the cleanest single visual to start on) and jump back for the evidence.

## The numbers that matter

```
screening        31 752 pairs -> 1 540 after sieve (95.1% removed) -> 27 approaches, 964 ms
                 of those 27: 22 between real objects, 5 involving the scenario fragment
worst real event Pc 3.1e-6  — nothing genuine crosses the action threshold in 72 h
the alert        SKY-8 vs a precision-tracked fragment, 488 m at 4.35 km/s, Pc 4.67e-5
same geometry    Pc 9.97e-6 on public elements — 4.7x lower, and on the other side of the threshold
the burn         9.9 mm/s prograde, 0.07% of budget, altitude +23 m, Pc -> 1.0e-6 (47x)
lead time cost   clearing the same conjunction costs 21 mm/s at 48 h and 586 mm/s at 2 h — 27x for waiting
the freeze       30 min attitude prep + 12 h orbit re-determination
imaging          13 targets placed before, 13 after, 1 collect displaced by 4 minutes
fleet of 3       only 3 of 24 burn slots are free; the worst delays a flood collect 16.9 h
```

## What is real, what is modelled, what is injected

**Real.** The elements, the objects, the orbits, SGP4, the probability method, and 22 of the 27 close approaches.
None of those 22 are scripted — they are what the committed elements actually do. The closest is SKY-2 against a
Cosmos-2251 fragment at 2.43 km and 11.25 km/s.

**Modelled, and it matters.** *A two-line element set carries no covariance.* Real conjunction assessment attaches
one from the orbit determination that produced it, derived from tracking residuals that are not public. Nothing
built on public TLEs can reproduce that. So uncertainty here is modelled from what a TLE *does* reveal — in-track
dominance, growth with element age, and growth scaled by the fitted B\* drag term — and the resulting probabilities
are indicative, not operational. The hard-body radius (20 m combined), the per-satellite fuel states, and the
150-priority-points-per-m/s exchange rate are stated assumptions, not measurements.

**Injected, and labelled everywhere.** Over these three days nothing real threatens this fleet hard enough to
justify a burn — the worst genuine event sits at Pc 3.1 × 10⁻⁶. That is the honest finding, and it is exactly why
the alerting and re-tasking paths need a manufactured event to fire at all. The scenario object is Cosmos-2251
debris #35602, a real fragment, slid 52.2° along the orbit it already occupies. Its inclination, altitude,
eccentricity and drag are untouched. Unmodified it passes SKY-8 at 49.4 km; as injected it passes at 488 m. The
orbits always crossed — only the arrival time changed. It runs through the identical code as every real object and
is labelled `SCENARIO` in every view.

## Three claims this project refuses to make

1. **"The manoeuvre moves the ground track, so the satellite can't image the target."** Measured and false. The burn
   moves SKY-8 a few kilometres along its own track, worth under 2° of look angle on the furthest collect against a
   30° slew limit, and 1.7 % of ground sample distance. No access window is destroyed. What costs pictures is the
   tasking freeze, not the geometry.
2. **"We compute operational collision probabilities."** We compute indicative ones, on modelled covariance, and the
   dashboard says so on the page rather than in a footnote.
3. **"We screen the full 10 000-object catalogue live."** We screen 2 646 objects against 12 assets. The sieve
   generalises; the demo is scoped, and the scoping is reported rather than implied.

## Map

| Layer | Files |
|---|---|
| Frozen clock, domain vocabulary, vector and RIC frame maths | `lib/time.ts`, `lib/types.ts`, `lib/vec.ts` |
| Committed element snapshot and typed catalogue | `data/tle-snapshot.ts`, `data/catalog.ts`, `scripts/refresh-tle.mjs` |
| SGP4 propagation, orbit descriptors | `lib/propagate.ts` |
| Three-pass conjunction screening | `lib/screen.ts` |
| Uncertainty model and the probability integral | `lib/covariance.ts`, `lib/pc.ts` |
| Risk scoring, consequence, alert bands | `lib/risk.ts` |
| Scenario injection (TLE surgery, disclosed) | `lib/inject.ts` |
| Avoidance burn planning | `lib/maneuver.ts` |
| Solar geometry, access windows, imaging plan | `lib/sun.ts`, `lib/tasking.ts` |
| **The coupled decision layer** | `lib/coupled.ts` |
| Pipeline composition and memoisation | `lib/scenario.ts`, `lib/view.ts` |
| Imaging order book | `data/targets.ts` |
| **Observation epochs — why a second look differs** | `lib/observation.ts` |
| One assessment at one epoch | `lib/runner.ts` |
| Run log (append-only JSONL) | `lib/store.ts`, `scripts/replay.mts` |
| Derived state machine | `lib/lifecycle.ts` |
| Burn lifecycle and the counterfactual | `lib/maneuver-status.ts` |
| One tick: assess, diff, advance, record | `lib/monitor.ts`, `scripts/monitor.mts` |
| History shaped for reading | `lib/history-view.ts` |
| Console | `app/page.tsx`, `components/*` |
| Live tick | `components/LiveTicker.tsx`, `app/api/runs/route.ts` |
| Per-stage verification | `scripts/probe/s1..s11` |

## Verification

Each stage carries a probe that asserts physics, not the absence of crashes — LEO altitude and speed bands, orbital
period, ground-track continuity, that the screening sieve provably loses nothing when re-run wider, that halving the
sweep grid surfaces no missed approach, that the probability integral matches seeded Monte Carlo and its analytic
small-disc and large-disc limits, that in-track drift matches 3·Δv·t, that the midnight-sun boundary matches solar
declination, and that every result is byte-identical on a second run.

Several probes caught real defects, and the commit history records them: a probability that could exceed 1 when the
hard body was large against sigma; a coarse-grid guard sized below the fastest closing speed in the catalogue; an
uncertainty model that made a 450 km SkySat less well known than a fragment because it derived our own satellites'
covariance from their TLEs; and a units mislabel that understated every burn by a factor of a thousand.

Four probe *assertions* also turned out to be wrong rather than the code — asserting midnight sun a degree too far
south, asserting that the highest-priority target would be imaged first when lighting decides that, measuring a
ground-track shift that was exactly the sampling interval, and assuming small fleets would suffer more from a burn
the layer had already routed around. Each was replaced with a check that states the physics it is testing.

The later stages kept finding them. Stage 9 caught the probability integral returning **1.0063** at an extreme axis
ratio, which is not a probability — the fix replaced the whole integration method. Stage 10 caught the first cut of
the refinement model sliding every conjunction monotonically to zero, so nothing could ever escalate. Watching the
monitor run caught a flown avoidance burn sitting next to a row still reporting ACTIONABLE at the pre-burn
probability, run after run — the system announcing it had solved the problem and then continuing to report the
problem. And the decision layer, not told which epoch was asking, proposed a burn scheduled *before* the run that
requested it.

Two probe assertions in stage 10 were also wrong rather than the code: one assumed the alert would be present at
epoch 0 when its closest approach is 26.8 h out against a 24 h lookahead, and one demanded that no two consecutive
runs ever agree — when two runs taken between tracking updates genuinely should agree, and pretending otherwise
would be the model inventing motion it does not have.

## Why runs differ

A monitor that recomputes a frozen scenario returns the same answer every time, and a log of twenty identical rows
is a screenshot taken twenty times. The honest thing that changes between runs is not the geometry — it is what is
**known** about the geometry.

Uncertainty is governed by how far a prediction has been propagated since the last orbit determination. Modelled
cadences: our own satellites every 3 h (onboard GNSS), a paid radar campaign every 6 h, the public catalogue every
12 h. As updates arrive the ellipse tightens and the probability moves.

Refinement moves the **estimate** too, not just the ellipse around it. Shrinking sigma around a fixed miss is
certainty about an unchanged answer, and its outcome is predetermined — the first cut slid the scenario event from
4.7 × 10⁻⁵ to 1 × 10⁻²⁶ in a straight line, and nothing could ever escalate. A covariance says the truth lies within
about one sigma of the estimate, which says equally that the estimate lies within one sigma of the truth, so the
estimate walks toward truth as the ellipse tightens.

Epoch 0 is unchanged by construction — no refresh has landed, no walk applied — so every previously committed number
survives, drift **0.00 × 10⁰** across all 27 conjunctions. Screening is not repeated, only scoring, which keeps a tick
at **4.5 ms** and keeps the full 2 657-object catalogue rather than cutting to a few dozen to make a rescreen fit.

## Decisions worth stating

| Question | Call | Why |
|---|---|---|
| **Library** | `satellite.js`, one TypeScript stack | No Python service, no process boundary, no second runtime to install on demo night. |
| **Object set** | Full 2 657-object catalogue, not a 20–50 sample | Screening is expensive but epoch-independent, so it runs **once** and every tick reuses it. Cutting the catalogue to make a per-tick rescreen fit would trade away the coverage that makes the risk picture credible, to solve a problem that separating the two steps removes entirely. |
| **Store** | JSON Lines, not SQLite | An append-only sequence of immutable records, read whole, never updated in place, never joined. A native module failing to build on Windows before a demo is a real risk with nothing gained. Diffable and reviewable, which for an audit record beats query planning. |
| **Pc validation** | Exact closed form, not a published benchmark | See below. |

## Validating the probability

Stage 4 checks the integral against a seeded Monte Carlo and the small-disc limit. Both are approximations, and
neither touches the frame transforms underneath — the rotation of each RIC covariance into inertial, their
summation, and the projection onto the encounter plane, where a transposed basis produces a plausible number that
is wrong.

Stage 9 adds two independent checks:

- **An exact answer.** For a circular projected covariance the integral has a closed form — the miss distance is
  Rice-distributed and its CDF is the Marcum Q-function. Evaluated cancellation-free, it agrees with the integrator
  to **3.4 × 10⁻⁹** across eight cases spanning four orders of magnitude in disc-to-sigma ratio.
- **Invariances.** Pc is a physical scalar: rotating the whole encounter, relabelling which object is primary, or
  measuring every length in feet must not change it. Confirmed to **6 × 10⁻¹⁴** on a real encounter geometry. A
  transposed rotation matrix passes a Monte Carlo check — it draws from the same wrong covariance — but cannot pass
  this.

**It found a real bug.** The original 2D polar midpoint rule integrated total mass to 1.000167 on a 5 000 × 120 m
ellipse and returned **1.0063** at an extreme axis ratio. A quantity above one is not a probability. The cause was
the node ceiling: resolving a narrow minor axis across a wide disc needed more radial nodes than the cap allowed.
Replaced with a line integral over the disc whose inner dimension is exact — the chord mass is a difference of error
functions — with the square-root cusp at the disc edge removed by a sine substitution. Worst error fell from
6.7 × 10⁻⁵ to 3.4 × 10⁻⁹, total mass is now 1.000000000, and it is roughly three orders of magnitude cheaper.

On published benchmarks: the field's reference set is Alfano's 2009 Monte Carlo study (AAS 09-233). Its inputs are
not reproduced here, because a reference Pc quoted without the covariance, miss and hard-body radius that produced
it cannot validate anything, and reconstructing the cases from memory would be inventing them. The closed form is a
stronger check in any case — it is exact where a Monte Carlo benchmark carries its own sampling error.

## Roadmap

Ground-station contact windows as a constraint on burn timing; asset-versus-asset screening within the constellation;
covariance ingestion from a real CDM feed so the probabilities become operational rather than indicative; and a
non-greedy scheduler for the contended case, where a high-priority target consumes the only window a lower-priority
one had.

One known limitation worth naming: the coupled layer prices a burn in propellant and in imaging given up, but not in
**option value**. Burning early is cheaper in both, so it picks early — while real practice is to decide at the last
responsible moment, precisely because tracking keeps improving. That is why the scenario's burn commits immediately
rather than sitting proposed while the evidence develops. The cancel path is implemented and tested directly in
stage 11 with constructed inputs, since the scenario itself never reaches it.

---

Built for a hackathon. Design principle, and the reason for the honesty panel: **a demo that hides its own
scaffolding is just a lie with a progress bar.**
