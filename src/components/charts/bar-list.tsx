import { VizStyle } from "./viz-style";

/** Accessible horizontal bar list (HTML) — label, bar, value. Single series, no legend needed. */
export function BarList({
  items,
  format = (n) => String(n),
  sub,
}: {
  items: { name: string; value: number; sub?: string }[];
  format?: (n: number) => string;
  sub?: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="viz-root">
      <VizStyle />
      <ul className="space-y-3">
        {items.map((i) => (
          <li key={i.name} title={`${i.name}: ${format(i.value)}${i.sub ? ` · ${i.sub}` : ""}`}>
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[13px]">
              <span className="min-w-0 break-words text-fg">{i.name}</span>
              <span className="tnum ml-auto font-medium text-fg">
                {format(i.value)}
                {i.sub && <span className="ml-1.5 font-normal text-fg-muted">{i.sub}</span>}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-surface-2">
              <div className="h-full rounded-full" style={{ width: `${Math.max(2, (i.value / max) * 100)}%`, background: "var(--series-1)" }} />
            </div>
          </li>
        ))}
      </ul>
      {sub && <p className="mt-3 text-xs text-fg-muted">{sub}</p>}
    </div>
  );
}
