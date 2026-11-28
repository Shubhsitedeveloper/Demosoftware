/** Links from dashboard rows to the pages that explain them. Pure, so they can be unit tested. */

/** One agent's leads, overdue follow-ups first: where "calls, links, overdue" can be acted on. */
export function agentLeadsHref(agentId: string) {
  return `/leads?${new URLSearchParams({ agent: agentId, sort: "followup" })}`;
}

/** One agent's earnings sheet for the current month. */
export function agentEarningsHref(agentId: string) {
  return `/earnings?${new URLSearchParams({ agent: agentId })}`;
}

/** Spoken summary of a "Team today" row, for the link's accessible name. */
export function teamTodayLabel(r: { name: string; calls: number; target: number | null; connected: number; links: number; overdue: number }) {
  const n = (v: number, one: string, many = `${one}s`) => `${v} ${v === 1 ? one : many}`;
  const calls = r.target ? `${r.calls} of ${r.target} calls` : n(r.calls, "call");
  return `${r.name}: ${calls}, ${r.connected} connected, ${n(r.links, "link")}, ${n(r.overdue, "overdue follow-up")}. Open their leads`;
}
