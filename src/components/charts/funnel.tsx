import { VizStyle } from "./viz-style";

export function Funnel({ stages }: { stages: { stage: string; value: number }[] }) {
  const top = Math.max(1, stages[0]?.value ?? 1);
  return (
    <div className="viz-root">
      <VizStyle />
      <ol className="space-y-2">
        {stages.map((s, i) => {
          const pct = Math.round((s.value / top) * 100);
          const prev = i > 0 ? stages[i - 1].value : null;
          const step = prev ? Math.round((s.value / prev) * 100) : null;
          return (
            <li key={s.stage} className="grid grid-cols-[76px_minmax(0,1fr)_auto] items-center gap-2 text-[13px] sm:grid-cols-[88px_minmax(0,1fr)_auto] sm:gap-3">
              <span className="text-fg-muted">{s.stage}</span>
              <div className="h-7 rounded-lg bg-surface-2">
                <div className="flex h-full items-center rounded-lg px-2" style={{ width: `${Math.max(3, pct)}%`, background: "color-mix(in oklab, var(--series-1) 85%, transparent)" }} />
              </div>
              <span className="tnum w-[4.5rem] text-right sm:w-20">
                <span className="font-medium text-fg">{s.value.toLocaleString("en-IN")}</span>
                {step != null && <span className="ml-1 text-xs text-fg-muted">{step}%</span>}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-xs text-fg-muted">The % shows how many leads moved on from the stage above.</p>
    </div>
  );
}
