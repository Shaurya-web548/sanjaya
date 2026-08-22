import type { ConjunctionTrack } from "@/lib/history-view";
import type { ConjunctionState } from "@/lib/lifecycle";

const STATE_COLOR: Record<ConjunctionState, string> = {
  new: "var(--color-advisory)",
  watching: "var(--color-ink-faint)",
  escalating: "var(--color-warning)",
  actionable: "var(--color-critical)",
  "stood-down": "var(--color-nominal)",
  mitigated: "var(--color-beam)",
  resolved: "var(--color-ink-faint)",
};

const W = 900;
const H = 320;
const PAD = { l: 56, r: 118, t: 16, b: 30 };

/** Probability spans twenty orders of magnitude. Only a log axis is readable. */
const PC_FLOOR = 1e-12;

function yOf(pc: number, lo: number, hi: number): number {
  const v = Math.max(pc, PC_FLOOR);
  const t = (Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo));
  return PAD.t + (1 - Math.min(1, Math.max(0, t))) * (H - PAD.t - PAD.b);
}

function xOf(epochMin: number, first: number, last: number): number {
  const t = last === first ? 0 : (epochMin - first) / (last - first);
  return PAD.l + t * (W - PAD.l - PAD.r);
}

/**
 * Probability against observation epoch, one line per conjunction.
 *
 * This is the chart the whole run log exists to make possible, and it is the
 * one thing a single-shot assessment cannot draw at all. A conjunction is not
 * a number, it is a trajectory — and which way that trajectory is heading is
 * what decides whether to spend fuel.
 *
 * Log scale, because these span twenty orders of magnitude and a linear axis
 * would render every line except the alert as flat against the floor.
 *
 * The two horizontal rules are the decision. Above the upper one a burn is
 * justified; below the lower one the event is not worth watching. Everything
 * interesting happens between them, and drawing them as the backdrop rather
 * than as annotations is the point — a track is read by where it sits relative
 * to the thresholds, not by its absolute height.
 */
export function PcTrend({
  tracks,
  actionThreshold,
  watchThreshold,
  firstEpochMin,
  lastEpochMin,
}: {
  tracks: ConjunctionTrack[];
  actionThreshold: number;
  watchThreshold: number;
  firstEpochMin: number;
  lastEpochMin: number;
}) {
  const shown = tracks.filter((t) => t.points.length > 1).slice(0, 8);
  if (shown.length === 0) {
    return <p className="text-sm text-ink-faint">No conjunction has been seen twice yet.</p>;
  }

  const hi = Math.max(actionThreshold * 10, ...shown.map((t) => t.peakPc));
  const lo = PC_FLOOR;

  const decades: number[] = [];
  for (let e = Math.ceil(Math.log10(hi)); e >= Math.floor(Math.log10(lo)); e -= 3) {
    decades.push(10 ** e);
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-edge bg-panel">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full min-w-[720px]" role="img"
        aria-label="Collision probability against observation epoch, one line per conjunction">
        {/* decade gridlines */}
        {decades.map((d) => (
          <g key={d}>
            <line
              x1={PAD.l} x2={W - PAD.r} y1={yOf(d, lo, hi)} y2={yOf(d, lo, hi)}
              stroke="var(--color-edge)" strokeWidth={0.5} opacity={0.5}
            />
            <text
              x={PAD.l - 8} y={yOf(d, lo, hi) + 3} textAnchor="end"
              fontSize={9} fill="var(--color-ink-faint)" fontFamily="var(--font-mono)"
            >
              {d.toExponential(0)}
            </text>
          </g>
        ))}

        {/* the decision bands */}
        {[
          { v: actionThreshold, c: "var(--color-critical)", label: "act" },
          { v: watchThreshold, c: "var(--color-warning)", label: "watch" },
        ].map((b) => (
          <g key={b.label}>
            <line
              x1={PAD.l} x2={W - PAD.r} y1={yOf(b.v, lo, hi)} y2={yOf(b.v, lo, hi)}
              stroke={b.c} strokeWidth={1} strokeDasharray="4 3" opacity={0.75}
            />
            <text
              x={W - PAD.r + 6} y={yOf(b.v, lo, hi) + 3}
              fontSize={9} fill={b.c} fontFamily="var(--font-mono)"
            >
              {b.label}
            </text>
          </g>
        ))}

        {/* tracks */}
        {shown.map((t) => {
          const d = t.points
            .map((p, i) => `${i === 0 ? "M" : "L"} ${xOf(p.epochMin, firstEpochMin, lastEpochMin).toFixed(1)} ${yOf(p.pc, lo, hi).toFixed(1)}`)
            .join(" ");
          const colour = STATE_COLOR[t.latestState];
          const emphasis = t.peakPc >= actionThreshold;
          const end = t.points[t.points.length - 1];
          return (
            <g key={t.id}>
              <path
                d={d} fill="none" stroke={colour}
                strokeWidth={emphasis ? 2 : 1}
                opacity={emphasis ? 1 : 0.55}
                strokeLinejoin="round"
              />
              {/* a dot at every run where the state changed, so the shape is legible */}
              {t.points.map((p, i) =>
                i > 0 && p.state !== t.points[i - 1].state ? (
                  <circle
                    key={i}
                    cx={xOf(p.epochMin, firstEpochMin, lastEpochMin)}
                    cy={yOf(p.pc, lo, hi)}
                    r={2.5}
                    fill={STATE_COLOR[p.state]}
                  />
                ) : null,
              )}
              {emphasis && (
                <text
                  x={xOf(end.epochMin, firstEpochMin, lastEpochMin) + 5}
                  y={yOf(end.pc, lo, hi) + 3}
                  fontSize={9} fill={colour} fontFamily="var(--font-mono)"
                >
                  {t.primary}
                </text>
              )}
            </g>
          );
        })}

        {/* epoch axis, one tick per day */}
        {Array.from({ length: Math.floor((lastEpochMin - firstEpochMin) / 1440) + 1 }, (_, i) => {
          const e = firstEpochMin + i * 1440;
          return (
            <text
              key={i}
              x={xOf(e, firstEpochMin, lastEpochMin)} y={H - 10}
              textAnchor="middle" fontSize={9}
              fill="var(--color-ink-faint)" fontFamily="var(--font-mono)"
            >
              day {i + 1}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
