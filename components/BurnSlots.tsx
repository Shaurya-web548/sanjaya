import type { BurnSlotView } from "@/lib/view";

/**
 * The burn-slot trade-off.
 *
 * Every candidate burn time, priced twice: what it costs in propellant and what
 * it costs in photographs. The two curves run in opposite directions — burn
 * early and fuel is cheap but the tasking freeze lands while most of the plan is
 * still ahead of you; burn late and the reverse. The chosen slot is wherever
 * their sum bottoms out.
 *
 * This is the chart that shows the decision is a decision, rather than a
 * notification with a recommendation stapled to it.
 */
export function BurnSlots({ slots }: { slots: BurnSlotView[] }) {
  const W = 720;
  const H = 200;
  const padL = 44;
  const padR = 12;
  const padT = 14;
  const padB = 34;

  const maxCost = Math.max(...slots.map((s) => s.cost), 1);
  const x = (i: number) => padL + (i * (W - padL - padR)) / Math.max(1, slots.length - 1);
  const y = (v: number) => H - padB - (v / maxCost) * (H - padT - padB);

  const line = (get: (s: BurnSlotView) => number) =>
    slots.map((s, i) => `${i === 0 ? "M" : "L"} ${x(i).toFixed(1)} ${y(get(s)).toFixed(1)}`).join(" ");

  const chosenIdx = slots.findIndex((s) => s.chosen);

  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[560px]" role="img" aria-label="Cost of each candidate burn time, split into propellant and imaging given up">
        {/* axis */}
        <line x1={padL} y1={H - padB} x2={W - padR} y2={H - padB} stroke="var(--color-edge)" />
        <line x1={padL} y1={padT} x2={padL} y2={H - padB} stroke="var(--color-edge)" />
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={padL} y1={y(maxCost * f)} x2={W - padR} y2={y(maxCost * f)} stroke="var(--color-edge)" strokeOpacity="0.4" strokeDasharray="2 4" />
            <text x={padL - 6} y={y(maxCost * f) + 3} textAnchor="end" fontSize="9" className="num" fill="var(--color-ink-faint)">
              {(maxCost * f).toFixed(0)}
            </text>
          </g>
        ))}

        {/* chosen slot marker */}
        {chosenIdx >= 0 && (
          <>
            <line x1={x(chosenIdx)} y1={padT} x2={x(chosenIdx)} y2={H - padB} stroke="var(--color-nominal)" strokeOpacity="0.5" strokeWidth="1.5" />
            <circle cx={x(chosenIdx)} cy={y(slots[chosenIdx].cost)} r="4" fill="var(--color-nominal)" />
          </>
        )}

        <path d={line((s) => s.fuelPoints)} fill="none" stroke="var(--color-advisory)" strokeWidth="1.6" />
        <path d={line((s) => s.missionLoss)} fill="none" stroke="var(--color-warning)" strokeWidth="1.6" />
        <path d={line((s) => s.cost)} fill="none" stroke="var(--color-ink)" strokeWidth="2" />

        {slots.map((s, i) =>
          i % 4 === 0 || s.chosen ? (
            <text key={s.burnMin} x={x(i)} y={H - padB + 14} textAnchor="middle" fontSize="8" className="num" fill="var(--color-ink-faint)">
              {s.burnLabel.replace("Day ", "D").replace(" · ", " ").replace(" UTC", "")}
            </text>
          ) : null,
        )}
      </svg>

      <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs text-ink-dim">
        <span className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-5" style={{ background: "var(--color-advisory)" }} /> propellant, priced in
          priority-points
        </span>
        <span className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-5" style={{ background: "var(--color-warning)" }} /> imaging given up
        </span>
        <span className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-5" style={{ background: "var(--color-ink)" }} /> total
        </span>
        <span className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: "var(--color-nominal)" }} /> chosen
        </span>
      </div>
    </div>
  );
}
