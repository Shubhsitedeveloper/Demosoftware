/** Chart palette (validated reference categorical slots 1-3) as CSS vars, light + dark. */
export function VizStyle() {
  return (
    <style>{`
.viz-root{--series-1:#257de0;--series-2:#f47230;--series-3:#00b894;--viz-grid:var(--border);--viz-axis:var(--fg-subtle);--viz-text:var(--fg);--viz-surface:var(--surface)}
.dark .viz-root{--series-1:#338ced;--series-2:#e76624;--series-3:#00a888}
`}</style>
  );
}
