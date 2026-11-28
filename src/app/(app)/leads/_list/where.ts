import "server-only";
import type { Prisma } from "@prisma/client";
import { LEAD_SOURCES, LEAD_STATUSES, SCORE_LABELS } from "@/lib/constants";
import { phoneHash } from "@/lib/leads";
import { normalizePhone } from "@/lib/phone";

export type LeadSearch = { q?: string; status?: string; score?: string; agent?: string; source?: string; sort?: string; page?: string };

export function buildLeadWhere(sp: LeadSearch): Prisma.LeadWhereInput {
  const and: Prisma.LeadWhereInput[] = [];
  const q = sp.q?.trim().slice(0, 60);
  if (q) {
    const digits = q.replace(/\D/g, "");
    const looksLikeNumber = /^[\d\s+\-()]+$/.test(q);
    const full = looksLikeNumber && digits.length >= 10 ? normalizePhone(q) : null;
    if (full) {
      // A complete mobile number: exact match through the keyed hash (numbers are stored encrypted).
      and.push({ phoneHash: phoneHash(full) });
    } else {
      const or: Prisma.LeadWhereInput[] = [];
      if (!looksLikeNumber) {
        or.push({ name: { contains: q, mode: "insensitive" } }, { city: { contains: q, mode: "insensitive" } });
        // GroMo application reference
        if (q.length >= 4) or.push({ sales: { some: { reference: { contains: q.replace(/\s+/g, ""), mode: "insensitive" } } } });
      }
      if (digits.length === 4) or.push({ phoneLast4: digits });
      else if (digits.length === 3) or.push({ phoneLast4: { endsWith: digits } });
      else if (digits.length > 4) or.push({ phoneLast4: digits.slice(-4) });
      // Nothing searchable (e.g. "+"): match nothing rather than everything.
      and.push(or.length ? { OR: or } : { id: "__none__" });
    }
  }
  if (sp.status && (LEAD_STATUSES as readonly string[]).includes(sp.status)) and.push({ status: sp.status });
  if (sp.score && (SCORE_LABELS as readonly string[]).includes(sp.score)) and.push({ scoreLabel: sp.score });
  if (sp.source && (LEAD_SOURCES as readonly string[]).includes(sp.source)) and.push({ source: sp.source });
  if (sp.agent === "none") and.push({ assignedToId: null });
  else if (sp.agent) and.push({ assignedToId: sp.agent.slice(0, 40) });
  return { AND: and };
}
