import type { FeedEntry, AssetHistory } from "@/lib/history-view";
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

/**
 * What changed, newest first.
 *
 * Deliberately not the board. The board answers "what is out there", which is
 * the question an operator has already answered by the second time they look
 * at it. This answers "what is different since I last looked", which is the
 * only question that scales — a fleet operator cannot re-read forty rows every
 * half hour, and a system that makes them is one they will stop reading.
 *
 * WATCHING never appears here. A conjunction that is still doing what it was
 * doing is not news, and letting it in would turn the feed back into a reprint
 * of the board on every tick.
 */
export function DecisionFeed({ entries }: { entries: FeedEntry[] }) {
  if (entries.length === 0) {
    return <p className="text-sm text-ink-faint">Nothing has changed yet.</p>;
  }

  return (
    <ol className="divide-y divide-edge rounded-lg border border-edge">
      {entries.map((e, i) => (
        <li key={`${e.runId}-${e.conjunctionId}-${i}`} className="flex gap-4 px-4 py-3">
          <div className="num w-32 shrink-0 text-[11px] leading-5 text-ink-faint">
            {e.epochLabel}
          </div>
          <div
            className="num w-24 shrink-0 text-[10px] font-medium leading-5 tracking-wider"
            style={{ color: STATE_COLOR[e.to] }}
          >
            {e.label}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] leading-5 text-ink-dim">
              <span className="text-ink">{e.primary}</span>
              <span className="text-ink-faint"> vs </span>
              <span className={e.injected ? "text-ink-faint italic" : "text-ink-dim"}>{e.secondary}</span>
            </div>
            <div className="mt-0.5 text-[12px] leading-5 text-ink-faint">{e.note}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

/**
 * What each satellite has been through.
 *
 * A fleet operator's question is rarely "is this conjunction dangerous" — it is
 * "which of my satellites keeps getting disturbed, and what has it cost me".
 * That is a question about accumulated history and it cannot be answered from
 * a single assessment at all.
 *
 * The counterfactual column is the one that earns its place. A burn shown only
 * with the probability that justified it always looks correct. Shown next to
 * what the same conjunction reads now, with the benefit of the tracking that
 * arrived after the commit deadline, it shows the real cost of deciding under
 * uncertainty — which is the thing an operator is actually managing.
 */
export function AssetHistoryTable({ assets }: { assets: AssetHistory[] }) {
  const withHistory = assets.filter((a) => a.conjunctionCount > 0);
  if (withHistory.length === 0) {
    return <p className="text-sm text-ink-faint">No satellite has carried a conjunction yet.</p>;
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-edge">
      <table className="w-full min-w-[780px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-edge bg-panel text-left text-xs uppercase tracking-wider text-ink-faint">
            <th className="px-3 py-2 font-medium">satellite</th>
            <th className="px-3 py-2 text-right font-medium">conjunctions</th>
            <th className="px-3 py-2 text-right font-medium">reached action</th>
            <th className="px-3 py-2 font-medium">burn</th>
            <th className="px-3 py-2 text-right font-medium">Pc at commit</th>
            <th className="px-3 py-2 text-right font-medium">would read now</th>
          </tr>
        </thead>
        <tbody>
          {withHistory.map((a) => {
            const m = a.maneuvers[0];
            return [
              <tr key={a.noradId} className="border-b border-edge/60 last:border-0">
                <td className="num px-3 py-2 text-ink">{a.callSign}</td>
                <td className="num px-3 py-2 text-right text-ink-dim">{a.conjunctionCount}</td>
                <td
                  className="num px-3 py-2 text-right"
                  style={{ color: a.actionableCount > 0 ? "var(--color-critical)" : "var(--color-ink-faint)" }}
                >
                  {a.actionableCount}
                </td>
                <td className="num px-3 py-2 text-[12px]">
                  {m ? (
                    <span>
                      <span style={{ color: "var(--color-beam)" }}>{m.statusLabel}</span>
                      <span className="text-ink-faint"> · {m.dvMmps.toFixed(0)} mm/s · {m.burnLabel}</span>
                    </span>
                  ) : (
                    <span className="text-ink-faint">—</span>
                  )}
                </td>
                <td className="num px-3 py-2 text-right text-ink-dim">
                  {m?.pcAtCommit != null ? m.pcAtCommit.toExponential(2) : "—"}
                </td>
                <td
                  className="num px-3 py-2 text-right"
                  style={{ color: m?.counterfactualPc != null ? "var(--color-nominal)" : "var(--color-ink-faint)" }}
                >
                  {m?.counterfactualPc != null ? m.counterfactualPc.toExponential(2) : "—"}
                </td>
              </tr>,
              /*
                The imaging work the burn actually moved, listed under the row
                that caused it.

                A mission-loss scalar answers "how much" and an operator is
                asking "which". A fleet is a set of promises to people waiting
                on pictures, and a burn renegotiates them — so the useful thing
                to show is the flood zone that slipped and the satellite that
                picked it up, named.
              */
              m && m.reassignments.length > 0 ? (
                <tr key={`${a.noradId}-reassign`} className="border-b border-edge/60 last:border-0">
                  <td />
                  <td colSpan={5} className="px-3 pb-3">
                    <div className="text-[10px] uppercase tracking-wider text-ink-faint">
                      imaging displaced by this burn
                    </div>
                    <ul className="mt-1.5 space-y-1">
                      {m.reassignments.map((r) => (
                        <li key={r.targetName} className="num text-[12px] leading-5">
                          <span className="text-ink-dim">{r.targetName}</span>
                          <span className="text-ink-faint"> · p{r.priority} · </span>
                          {r.lost ? (
                            <span style={{ color: "var(--color-critical)" }}>dropped, no viable pass remained</span>
                          ) : (
                            <span className="text-ink-faint">
                              {r.delayHours >= 0 ? "+" : ""}
                              {r.delayHours.toFixed(1)} h
                              {r.fromCallSign && r.toCallSign && r.fromCallSign !== r.toCallSign
                                ? `, reassigned ${r.fromCallSign} to ${r.toCallSign}`
                                : ", same satellite"}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ) : null,
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}
