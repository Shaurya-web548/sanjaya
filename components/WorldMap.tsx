import type { TrackPoint } from "@/lib/view";

/**
 * Ground tracks and targets on an equirectangular world.
 *
 * No basemap tiles — a graticule and a coastline-free frame are enough to read
 * the geometry, and it keeps the page self-contained. The point of this panel is
 * not cartography, it is the two facts you can only see spatially: that the
 * fleet's tracks converge near the poles, which is why a high-latitude target
 * gets many more looks than an equatorial one, and that the fragment crosses
 * those tracks at a steep angle rather than running alongside them.
 */

const W = 720;
const H = 360;

const px = (lonDeg: number) => ((lonDeg + 180) / 360) * W;
const py = (latDeg: number) => ((90 - latDeg) / 180) * H;

/** Split a track wherever it wraps the antimeridian, so no line streaks across. */
function segments(points: TrackPoint[]): TrackPoint[][] {
  const out: TrackPoint[][] = [];
  let cur: TrackPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    if (i > 0 && Math.abs(points[i].lonDeg - points[i - 1].lonDeg) > 180) {
      if (cur.length > 1) out.push(cur);
      cur = [];
    }
    cur.push(points[i]);
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

const path = (seg: TrackPoint[]) =>
  seg.map((p, i) => `${i === 0 ? "M" : "L"} ${px(p.lonDeg).toFixed(1)} ${py(p.latDeg).toFixed(1)}`).join(" ");

export function WorldMap({
  tracks,
  debrisTrack,
  targets,
}: {
  tracks: { callSign: string; points: TrackPoint[]; highlighted: boolean }[];
  debrisTrack: TrackPoint[];
  targets: { id: string; name: string; latDeg: number; lonDeg: number; priority: number }[];
}) {
  return (
    <div className="overflow-x-auto">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full min-w-[560px] rounded-lg border border-edge bg-panel"
        role="img"
        aria-label="World map showing satellite ground tracks, the debris fragment track, and imaging targets"
      >
        {/* graticule */}
        {[-60, -30, 0, 30, 60].map((lat) => (
          <line key={lat} x1={0} y1={py(lat)} x2={W} y2={py(lat)} stroke="var(--color-edge)" strokeOpacity={lat === 0 ? 0.8 : 0.35} />
        ))}
        {[-120, -60, 0, 60, 120].map((lon) => (
          <line key={lon} x1={px(lon)} y1={0} x2={px(lon)} y2={H} stroke="var(--color-edge)" strokeOpacity={lon === 0 ? 0.8 : 0.35} />
        ))}

        {/* fleet */}
        {tracks
          .filter((t) => !t.highlighted)
          .flatMap((t) =>
            segments(t.points).map((seg, i) => (
              <path key={`${t.callSign}-${i}`} d={path(seg)} fill="none" stroke="var(--color-ink-faint)" strokeOpacity="0.45" strokeWidth="1" />
            )),
          )}

        {/* the fragment */}
        {segments(debrisTrack).map((seg, i) => (
          <path key={`deb-${i}`} d={path(seg)} fill="none" stroke="var(--color-critical)" strokeWidth="1.6" strokeDasharray="4 3" />
        ))}

        {/* the satellite that has to move */}
        {tracks
          .filter((t) => t.highlighted)
          .flatMap((t) =>
            segments(t.points).map((seg, i) => (
              <path key={`hi-${t.callSign}-${i}`} d={path(seg)} fill="none" stroke="var(--color-nominal)" strokeWidth="2.2" />
            )),
          )}

        {/* targets */}
        {targets.map((t) => (
          <g key={t.id}>
            <circle
              cx={px(t.lonDeg)}
              cy={py(t.latDeg)}
              r={3 + (t.priority / 100) * 3}
              fill="var(--color-beam)"
              fillOpacity="0.85"
            />
            <text
              x={px(t.lonDeg) + 7}
              y={py(t.latDeg) + 3}
              fontSize="8"
              fill="var(--color-ink-dim)"
              className="num"
            >
              {t.name.split(",")[0]}
            </text>
          </g>
        ))}
      </svg>

      <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs text-ink-dim">
        <span className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-5" style={{ background: "var(--color-nominal)" }} /> the satellite that
          must move
        </span>
        <span className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-5 border-t border-dashed" style={{ borderColor: "var(--color-critical)" }} />{" "}
          the fragment
        </span>
        <span className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-5" style={{ background: "var(--color-ink-faint)" }} /> rest of the fleet
        </span>
        <span className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: "var(--color-beam)" }} /> imaging
          targets, sized by priority
        </span>
      </div>
    </div>
  );
}
