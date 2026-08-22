import type { ConjunctionRow } from "@/lib/view";
import type { Severity } from "@/lib/types";

const SEV_COLOR: Record<Severity, string> = {
  critical: "var(--color-critical)",
  warning: "var(--color-warning)",
  advisory: "var(--color-advisory)",
  cleared: "var(--color-ink-faint)",
};

/**
 * The ranked conjunction board.
 *
 * Sorted by risk — probability times consequence — and deliberately NOT by miss
 * distance, which is the column an operator's eye goes to first and the one that
 * misleads. Both are shown so the disagreement between them is visible: rows
 * near the top with large miss distances are there because the object involved
 * is barely tracked, and that is the whole argument for scoring this way.
 */
export function RiskBoard({ rows, actionThreshold }: { rows: ConjunctionRow[]; actionThreshold: number }) {
  const byDistance = [...rows].sort((a, b) => a.missKm - b.missKm).map((r) => r.id);

  return (
    <div className="overflow-x-auto rounded-lg border border-edge">
      <table className="w-full min-w-[860px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-edge bg-panel text-left text-xs uppercase tracking-wider text-ink-faint">
            <th className="px-3 py-2 font-medium">#</th>
            <th className="px-3 py-2 font-medium">by distance</th>
            <th className="px-3 py-2 font-medium">conjunction</th>
            <th className="px-3 py-2 font-medium">closest approach</th>
            <th className="px-3 py-2 text-right font-medium">miss</th>
            <th className="px-3 py-2 text-right font-medium">σ</th>
            <th className="px-3 py-2 text-right font-medium">Pc</th>
            <th className="px-3 py-2 text-right font-medium">conseq.</th>
            <th className="px-3 py-2 text-right font-medium">risk</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const distRank = byDistance.indexOf(r.id) + 1;
            const inverted = distRank > i + 3;
            return (
              <tr
                key={r.id}
                className="border-b border-edge/60 last:border-0"
                style={{ background: r.severity === "critical" ? "color-mix(in srgb, var(--color-critical) 8%, transparent)" : undefined }}
              >
                <td className="num px-3 py-2 text-ink-faint">{i + 1}</td>
                <td className="num px-3 py-2">
                  <span className={inverted ? "text-warning" : "text-ink-faint"}>{distRank}</span>
                  {inverted && <span className="ml-1 text-[10px] text-warning">↑</span>}
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: SEV_COLOR[r.severity] }} />
                    <span className="num">{r.primary}</span>
                    <span className="text-ink-faint">vs</span>
                    <span className={r.injected ? "num text-critical" : "num text-ink-dim"}>{r.secondary}</span>
                  </div>
                  <div className="mt-0.5 pl-4 text-[11px] text-ink-faint">{r.provenance}</div>
                </td>
                <td className="px-3 py-2">
                  <div className="num text-ink-dim">{r.tcaLabel}</div>
                  <div className="num text-[11px] text-ink-faint">{r.leadLabel}</div>
                </td>
                <td className="num px-3 py-2 text-right">
                  {r.missKm < 1 ? `${(r.missKm * 1000).toFixed(0)} m` : `${r.missKm.toFixed(2)} km`}
                  <div className="text-[11px] text-ink-faint">{r.relSpeedKmS.toFixed(1)} km/s</div>
                </td>
                <td className="num px-3 py-2 text-right text-ink-dim">{r.nSigma.toFixed(2)}</td>
                <td className="num px-3 py-2 text-right" style={{ color: r.pc >= actionThreshold ? "var(--color-critical)" : undefined }}>
                  {r.pc.toExponential(1)}
                </td>
                <td className="num px-3 py-2 text-right text-ink-dim">{r.consequence.toFixed(2)}</td>
                <td className="num px-3 py-2 text-right">{r.risk.toExponential(1)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
