"use client";

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { VizStyle } from "./viz-style";

export type Series = { key: string; label: string; color: 1 | 2 | 3 };

function TooltipBox({ active, payload, label, series }: { active?: boolean; payload?: readonly { dataKey?: unknown; value?: unknown }[]; label?: unknown; series: Series[] }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-pop">
      <p className="mb-1 font-medium text-fg">{String(label ?? "")}</p>
      {series.map((s) => {
        const p = payload.find((x) => x.dataKey === s.key);
        return (
          <p key={s.key} className="flex items-center gap-2 text-fg-muted">
            <span className="h-2 w-2 rounded-full" style={{ background: `var(--series-${s.color})` }} aria-hidden />
            {s.label}
            <span className="tnum ml-auto pl-4 font-medium text-fg">{String(p?.value ?? 0)}</span>
          </p>
        );
      })}
    </div>
  );
}

export function TrendChart({ data, series, height = 220 }: { data: Record<string, string | number>[]; series: Series[]; height?: number }) {
  return (
    <div className="viz-root">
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
      <div style={{ height }} role="img" aria-label={`Trend: ${series.map((s) => s.label).join(", ")}`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
            <CartesianGrid vertical={false} stroke="var(--viz-grid)" strokeDasharray="0" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--viz-axis)", fontSize: 11 }} interval="preserveStartEnd" minTickGap={16} />
            <YAxis tickLine={false} axisLine={false} tick={{ fill: "var(--viz-axis)", fontSize: 11 }} allowDecimals={false} width={44} />
            <Tooltip content={(p) => <TooltipBox active={p.active} payload={p.payload as never} label={p.label} series={series} />} cursor={{ stroke: "var(--border-strong)", strokeWidth: 1 }} />
            {series.map((s) => (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={`var(--series-${s.color})`}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--viz-surface)" }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
