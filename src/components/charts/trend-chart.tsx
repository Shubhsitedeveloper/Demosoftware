"use client";

import dynamic from "next/dynamic";
import { VizStyle } from "./viz-style";

export type Series = { key: string; label: string; color: 1 | 2 | 3 };

// The chart library is large, so it is loaded only when a chart is on screen (never in the first page bundle).
const Impl = dynamic(() => import("./trend-chart-impl"), {
  ssr: false,
  loading: () => <div className="skeleton h-full w-full rounded-xl" aria-hidden />,
});

export function TrendChart({ data, series, height = 220 }: { data: Record<string, string | number>[]; series: Series[]; height?: number }) {
  const totals = series.map((s) => `${s.label}: ${data.reduce((n, d) => n + (Number(d[s.key]) || 0), 0)} in total`).join(", ");
  return (
    <div className="viz-root min-w-0">
      <VizStyle />
      {series.length > 1 && (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted" aria-label="Legend">
          {series.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span className="h-0.5 w-3 rounded-full" style={{ background: `var(--series-${s.color})` }} aria-hidden />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      {/* fixed height reserves the space, so nothing jumps when the chart arrives */}
      <div style={{ height }} role="img" aria-label={`Trend over ${data.length} days. ${totals}.`}>
        <Impl data={data} series={series} />
      </div>
      <table className="sr-only">
        <caption>{series.map((s) => s.label).join(" and ")} by day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            {series.map((s) => <th key={s.key} scope="col">{s.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={String(d.label)}>
              <th scope="row">{String(d.label)}</th>
              {series.map((s) => <td key={s.key}>{String(d[s.key] ?? 0)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
