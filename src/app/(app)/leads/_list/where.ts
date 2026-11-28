import type { Prisma } from "@prisma/client";
import { LEAD_SOURCES, LEAD_STATUSES, SCORE_LABELS } from "@/lib/constants";

export type LeadSearch = { q?: string; status?: string; score?: string; agent?: string; source?: string; sort?: string; page?: string };

export function buildLeadWhere(sp: LeadSearch): Prisma.LeadWhereInput {
  const and: Prisma.LeadWhereInput[] = [];
  const q = sp.q?.trim().slice(0, 60);
  if (q) {
    const or: Prisma.LeadWhereInput[] = [{ name: { contains: q } }, { city: { contains: q } }];
    const digits = q.replace(/\D/g, "");
    if (digits.length >= 3 && digits.length <= 4) or.push({ phoneLast4: { endsWith: digits } });
    and.push({ OR: or });
  }
  if (sp.status && (LEAD_STATUSES as readonly string[]).includes(sp.status)) and.push({ status: sp.status });
  if (sp.score && (SCORE_LABELS as readonly string[]).includes(sp.score)) and.push({ scoreLabel: sp.score });
  if (sp.source && (LEAD_SOURCES as readonly string[]).includes(sp.source)) and.push({ source: sp.source });
  if (sp.agent === "none") and.push({ assignedToId: null });
  else if (sp.agent) and.push({ assignedToId: sp.agent.slice(0, 40) });
  return { AND: and };
}

