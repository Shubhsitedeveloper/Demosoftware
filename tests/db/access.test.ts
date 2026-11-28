/** Lead access scoping against the database: agent, team leader and admin. */
import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { canAccessLead, leadScope, saleScope } from "@/lib/access";
import { scopedLead } from "@/components/lead/data";
import { GET as searchLeads } from "@/app/api/leads/search/route";
import { asCurrent, makeProduct, makeUser, signInAs, uid, freshPhone } from "./fixtures";
import { createLead } from "@/lib/leads";

type U = Awaited<ReturnType<typeof makeUser>>;
let admin: U, leader: U, member: U, outsider: U;
const tag = `scope${uid()}`;
const leads: Record<"member" | "leader" | "outsider" | "unassigned", string> = { member: "", leader: "", outsider: "", unassigned: "" };
const refs: Record<"member" | "outsider", string> = { member: "", outsider: "" };

beforeAll(async () => {
  admin = await makeUser("ADMIN");
  leader = await makeUser("TEAM_LEADER");
  member = await makeUser("AGENT", { leaderId: leader.id });
  outsider = await makeUser("AGENT");
  const by = asCurrent(admin);
  const owners = { member: member.id, leader: leader.id, outsider: outsider.id, unassigned: null } as const;
  for (const [k, owner] of Object.entries(owners) as [keyof typeof owners, string | null][]) {
    const r = await createLead({ name: `${tag} ${k}`, phone: freshPhone(), assignedToId: owner }, by, false);
    if (!r.ok) throw new Error(r.reason);
    leads[k] = r.id;
  }
  const card = await makeProduct();
  for (const k of ["member", "outsider"] as const) {
    refs[k] = `REF${uid()}`.toUpperCase();
    await db.sale.create({ data: { leadId: leads[k], productId: card.id, userId: owners[k]!, reference: refs[k] } });
  }
});

async function visible(user: U) {
  const scope = await leadScope(asCurrent(user));
  const rows = await db.lead.findMany({ where: { AND: [scope, { name: { startsWith: tag } }] }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

async function search(user: U, q: string) {
  await signInAs(user.id);
  const res = await searchLeads(new NextRequest(`http://localhost/api/leads/search?q=${encodeURIComponent(q)}`));
  expect(res.status).toBe(200);
  const body = (await res.json()) as { results: { id: string; phone: string }[] };
  return body.results;
}

describe("lead access scoping", () => {
  it("an agent sees only their own leads", async () => {
    expect(await visible(member)).toEqual(new Set([leads.member]));
    expect(await canAccessLead(asCurrent(member), leads.member)).toBe(true);
    for (const k of ["leader", "outsider", "unassigned"] as const) {
      expect(await canAccessLead(asCurrent(member), leads[k])).toBe(false);
      expect(await scopedLead(asCurrent(member), leads[k])).toBeNull();
    }
    expect(await db.sale.count({ where: { AND: [await saleScope(asCurrent(member)), { reference: { in: Object.values(refs) } }] } })).toBe(1);
  });

  it("a team leader sees their own, their team's and unassigned leads, not another team's", async () => {
    expect(await visible(leader)).toEqual(new Set([leads.leader, leads.member, leads.unassigned]));
    expect(await canAccessLead(asCurrent(leader), leads.outsider)).toBe(false);
  });

  it("an admin sees every lead", async () => {
    expect(await visible(admin)).toEqual(new Set(Object.values(leads)));
    expect(await canAccessLead(asCurrent(admin), leads.outsider)).toBe(true);
  });

  it("the search API applies the same scope, by name and by sale reference, with numbers masked", async () => {
    const byName = await search(member, tag);
    expect(byName.map((r) => r.id)).toEqual([leads.member]);
    expect(byName[0].phone).toMatch(/^X{6}\d{4}$/);
    expect(await search(member, refs.outsider)).toEqual([]);
    expect((await search(leader, tag)).map((r) => r.id).sort()).toEqual([leads.leader, leads.member, leads.unassigned].sort());
    expect((await search(admin, refs.outsider)).map((r) => r.id)).toEqual([leads.outsider]);
  });
});
