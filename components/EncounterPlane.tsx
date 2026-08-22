import type { EncounterView } from "@/lib/view";

/**
 * The encounter plane, drawn to scale.
 *
 * This is the picture the whole probability argument rests on, and it is worth
 * drawing because the numbers alone do not convey it. The hard body — both
 * objects collapsed into one circle twenty metres across — sits at the centre.
 * The uncertainty is the ellipse. Collision probability is the fraction of that
 * ellipse's mass that falls inside the circle.
 *
 * Drawn side by side for the same encounter on precision tracking and on public
 * elements, it makes the argument visually: the miss distance is identical, the
 * ellipse is not, and that is the entire difference between acting and not.
 */

function Panel({
  label,
  sigmaMajorM,
  sigmaMinorM,
  missMajorM,
  missMinorM,
  hbrM,
  pc,
  actionThreshold,
  accent,
}: {
  label: string;
  sigmaMajorM: number;
  sigmaMinorM: number;
  missMajorM: number;
  missMinorM: number;
  hbrM: number;
  pc: number;
  actionThreshold: number;
  accent: string;
}) {
  // Frame the view on three sigma of the larger axis, or the miss, whichever
  // is further out — so the hard body never falls off the edge.
  const extent = Math.max(sigmaMajorM * 3, Math.hypot(missMajorM, missMinorM) * 1.6, hbrM * 4);
  const W = 320;
  const H = 220;
  const cx = W / 2;
  const cy = H / 2;
  const scale = Math.min(W, H) / 2 / extent;

  // The ellipse is axis-aligned in its own principal frame; the miss vector is
  // already resolved onto those axes, so no rotation is needed here.
  const rx = sigmaMajorM * scale;
  const ry = sigmaMinorM * scale;
  const mx = cx + missMajorM * scale;
  const my = cy - missMinorM * scale;
  const hbrR = Math.max(1.5, hbrM * scale);
  const actionable = pc >= actionThreshold;

  return (
    <figure className="min-w-0 flex-1">
      <figcaption className="mb-2 flex items-baseline justify-between gap-3">
        <span className="text-xs font-medium tracking-wide text-ink-dim">{label}</span>
        <span className="num text-xs" style={{ color: accent }}>
          {(sigmaMajorM / 1000).toFixed(2)} × {(sigmaMinorM / 1000).toFixed(2)} km
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full rounded-lg border border-edge bg-panel"
        role="img"
        aria-label={`${label}: error ellipse ${(sigmaMajorM / 1000).toFixed(2)} by ${(sigmaMinorM / 1000).toFixed(2)} kilometres, collision probability ${pc.toExponential(2)}`}
      >
        <defs>
          <radialGradient id={`g-${label.replace(/\W/g, "")}`}>
            <stop offset="0%" stopColor={accent} stopOpacity="0.35" />
            <stop offset="70%" stopColor={accent} stopOpacity="0.10" />
            <stop offset="100%" stopColor={accent} stopOpacity="0.02" />
          </radialGradient>
        </defs>

        {/* one, two and three sigma */}
        {[3, 2, 1].map((k) => (
          <ellipse
            key={k}
            cx={mx}
            cy={my}
            rx={rx * k}
            ry={ry * k}
            fill={k === 1 ? `url(#g-${label.replace(/\W/g, "")})` : "none"}
            stroke={accent}
            strokeOpacity={k === 1 ? 0.8 : 0.28}
            strokeWidth={k === 1 ? 1.4 : 0.8}
            strokeDasharray={k === 1 ? undefined : "3 3"}
          />
        ))}

        {/* the miss vector, from our satellite to the centre of the uncertainty */}
        <line x1={cx} y1={cy} x2={mx} y2={my} stroke="var(--color-ink-faint)" strokeWidth="1" strokeDasharray="2 2" />

        {/* the hard body: both objects, collapsed to one circle */}
        <circle cx={cx} cy={cy} r={hbrR} fill="var(--color-critical)" fillOpacity="0.9" />
        <circle cx={cx} cy={cy} r={hbrR + 3} fill="none" stroke="var(--color-critical)" strokeOpacity="0.5" strokeWidth="0.8" />

        <text x={8} y={H - 8} className="num" fontSize="9" fill="var(--color-ink-faint)">
          {(extent / 1000).toFixed(1)} km half-width
        </text>
      </svg>
      <p className="num mt-2 text-sm">
        <span style={{ color: actionable ? "var(--color-critical)" : "var(--color-ink-dim)" }}>
          Pc {pc.toExponential(2)}
        </span>{" "}
        <span className="text-ink-faint">
          {actionable ? "— above the action threshold" : "— below the action threshold"}
        </span>
      </p>
    </figure>
  );
}

export function EncounterPlane({ e, actionThreshold }: { e: EncounterView; actionThreshold: number }) {
  const ratio = e.pc / e.tlePc;
  return (
    <div>
      <div className="flex flex-col gap-6 sm:flex-row">
        <Panel
          label="As tracked by precision radar"
          sigmaMajorM={e.sigmaMajorM}
          sigmaMinorM={e.sigmaMinorM}
          missMajorM={e.missMajorM}
          missMinorM={e.missMinorM}
          hbrM={e.hbrM}
          pc={e.pc}
          actionThreshold={actionThreshold}
          accent="var(--color-critical)"
        />
        <Panel
          label="As tracked by public elements"
          sigmaMajorM={e.tleSigmaMajorM}
          sigmaMinorM={e.tleSigmaMinorM}
          missMajorM={e.missMajorM}
          missMinorM={e.missMinorM}
          hbrM={e.hbrM}
          pc={e.tlePc}
          actionThreshold={actionThreshold}
          accent="var(--color-advisory)"
        />
      </div>
      <p className="mt-4 max-w-3xl text-sm leading-relaxed text-ink-dim">
        Same two objects, same instant, same {(Math.hypot(e.missMajorM, e.missMinorM) / 1).toFixed(0)} m miss
        distance. The only thing that changes between these two panels is how well the fragment&rsquo;s position is
        known — and the probability moves by a factor of {ratio.toFixed(1)}, from one side of the action threshold to
        the other. Distance did not decide this. Data quality did.
      </p>
    </div>
  );
}
