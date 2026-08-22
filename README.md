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

Runs all eight engine stages headlessly with their assertions. Each stage also runs alone — `npm run s4`, and so on.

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

## The demo script

| Beat | What to say | Where |
|---|---|---|
| 1 | 31 752 pairs, 95 % removed by a sieve that cannot hide anything — two objects whose orbital shells never overlap cannot collide. 27 approaches in under a second. | Header |
| 2 | **The second rank column.** Rows 5, 6 and 9 sit at distance-ranks 20, 22 and 24. They are *further away* and rank *higher*, because the fragments involved are barely tracked. Sorting by distance buries them. This is why alert fatigue exists. | 01 / Screening |
| 3 | **The two ellipses.** Same two objects, same instant, same 488 m miss. Precision radar: 1.06 × 0.20 km, Pc 4.7 × 10⁻⁵ — act. Public elements: 10.19 × 1.91 km, Pc 1.0 × 10⁻⁵ — don't. Distance did not decide this. Data quality did. | 02 / The alert |
| 4 | **The burn is tiny.** 9.9 mm/s, 0.07 % of budget, moves the orbit 23 m. Pc falls 47×. Avoidance is a timing change, not a sidestep — you spend lead time, not fuel. | 03 / The decision |
| 5 | **What actually couples them.** Not the ground track — measured, that moves under 2° of look angle against a 30° limit. It is the 12-hour tasking freeze while the post-burn orbit is re-determined. You do not commit a sub-metre pointing collect on an ephemeris you have not re-fitted. | 04 / The consequence |
| 6 | **Why the layer earns its place.** With 12 satellites, 10 of 24 burn slots cost nothing. With 3, only 3 do, and the worst delays the flood collect by 16.9 h. The system picks a free slot every time; a human picking by hand would need luck. | 05 / Fleet size |
| 7 | **The honesty panel.** Say what is modelled and what is injected before anyone asks. | 07 / Real and not |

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
| Console | `app/page.tsx`, `components/*` |
| Per-stage verification | `scripts/probe/s1..s8` |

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

## Roadmap

Ground-station contact windows as a constraint on burn timing; asset-versus-asset screening within the constellation;
covariance ingestion from a real CDM feed so the probabilities become operational rather than indicative; and a
non-greedy scheduler for the contended case, where a high-priority target consumes the only window a lower-priority
one had.

---

Built for a hackathon. Design principle, and the reason for the honesty panel: **a demo that hides its own
scaffolding is just a lie with a progress bar.**
