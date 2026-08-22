import type { CollectView } from "@/lib/view";

/**
 * The imaging plan, before and after the burn is folded in.
 *
 * Shown as two columns rather than one annotated list, because the question the
 * operator is actually asking is "what changed", and a diff answers that faster
 * than a table with a status column.
 */
function Row({ c }: { c: CollectView }) {
  const tone =
    c.change === "dropped"
      ? "var(--color-critical)"
      : c.change === "moved"
        ? "var(--color-warning)"
        : "var(--color-edge)";
  return (
    <li
      className="border-l-2 py-2 pl-3"
      style={{ borderColor: tone, opacity: c.change === "dropped" ? 0.6 : 1 }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="num text-xs text-ink-faint">{c.whenLabel}</span>
        <span className="num text-xs text-ink-dim">{c.assetCallSign}</span>
      </div>
      <div className="mt-0.5 text-sm">
        <span className={c.change === "dropped" ? "line-through" : ""}>{c.targetName}</span>
        <span className="num ml-2 text-[11px] text-ink-faint">p{c.priority}</span>
      </div>
      <div className="num mt-0.5 text-[11px] text-ink-faint">
        {c.offNadirDeg.toFixed(1)}° off-nadir · sun {c.sunElevDeg.toFixed(0)}° · {c.gsdM.toFixed(2)} m
      </div>
      {c.changeNote && (
        <div className="num mt-1 text-[11px]" style={{ color: tone }}>
          {c.change === "dropped" ? "dropped — " : ""}
          {c.changeNote}
        </div>
      )}
    </li>
  );
}

export function Schedule({ before, after }: { before: CollectView[]; after: CollectView[] }) {
  const changed = after.filter((c) => c.change !== "unchanged").length;
  return (
    <div className="grid gap-8 md:grid-cols-2">
      <div>
        <h3 className="mb-3 text-xs uppercase tracking-wider text-ink-faint">
          Plan before the alert · {before.length} collects
        </h3>
        <ul className="space-y-1">
          {before.map((c) => (
            <Row key={c.targetId} c={{ ...c, change: "unchanged", changeNote: undefined }} />
          ))}
        </ul>
      </div>
      <div>
        <h3 className="mb-3 text-xs uppercase tracking-wider text-ink-faint">
          Plan after the burn · {after.filter((c) => c.change !== "dropped").length} collects
          {changed > 0 && <span className="ml-2 text-warning">{changed} changed</span>}
          {changed === 0 && <span className="ml-2 text-nominal">nothing displaced</span>}
        </h3>
        <ul className="space-y-1">
          {after.map((c) => (
            <Row key={c.targetId} c={c} />
          ))}
        </ul>
      </div>
    </div>
  );
}
