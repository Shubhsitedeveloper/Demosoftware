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
            <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
              <span className="truncate text-fg">{i.name}</span>
              <span className="tnum shrink-0 font-medium text-fg">
                {format(i.value)}
                {i.sub && <span className="ml-1.5 font-normal text-fg-subtle">{i.sub}</span>}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-surface-2">
              <div className="h-full rounded-full" style={{ width: `${Math.max(2, (i.value / max) * 100)}%`, background: "var(--series-1)" }} />
            </div>
          </li>
        ))}
      </ul>
      {sub && <p className="mt-3 text-xs text-fg-subtle">{sub}</p>}
    </div>
  );
}
