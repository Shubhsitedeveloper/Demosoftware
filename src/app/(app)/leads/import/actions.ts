"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { db } from "@/lib/db";
import { agentLoad, phoneHash, takeLeastLoaded } from "@/lib/leads";
import { encrypt } from "@/lib/crypto";
import { normalizePhone } from "@/lib/phone";
import { scoreLead } from "@/lib/scoring";
import { audit } from "@/lib/audit";
import { spendQuota } from "@/lib/quota";
import { EMPLOYMENT, LEAD_SOURCES } from "@/lib/constants";
import { canAssignTo } from "../_list/queries";

const row = z.object({
  row: z.number().int(),
  name: z.string().max(200).optional().default(""),
  phone: z.string().max(40).optional().default(""),
  city: z.string().max(80).optional().default(""),
  income: z.string().max(30).optional().default(""),
  cibil: z.string().max(10).optional().default(""),
  employment: z.string().max(40).optional().default(""),
  age: z.string().max(10).optional().default(""),
  source: z.string().max(40).optional().default(""),
});

const schema = z
  .object({
    rows: z.array(row).min(1).max(500),
    mode: z.enum(["auto", "agent", "none"]),
    agentId: z.string().max(40).optional().default(""),
    /** True only when the uploader ticked "these contacts gave consent". Never assumed. */
    consent: z.boolean(),
    consentSource: z.string().trim().max(120).optional().default(""),
  })
  .refine((d) => !d.consent || d.consentSource.length >= 3, { error: "Say how consent was collected (for example: Facebook lead form, June campaign)", path: ["consentSource"] });

export type ImportRow = z.input<typeof row>;
export type ImportChunkResult = { created: number; duplicates: number[]; invalid: number[]; doNotCall: number[] };

/** Rows one person may import per hour. */
const ROWS_PER_HOUR = 20_000;

function toInt(v: string, min: number, max: number): number | null {
  if (!v) return null;
  let s = v.toLowerCase().replace(/[,₹\s]/g, "").replace(/^rs\.?/, "");
  let mult = 1;
  if (/(k)$/.test(s)) { mult = 1000; s = s.slice(0, -1); }
  else if (/(l|lakh|lac)$/.test(s)) { mult = 100000; s = s.replace(/(lakh|lac|l)$/, ""); }
  const n = Math.round(parseFloat(s) * mult);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

function toEmployment(v: string): string | null {
  const s = v.toLowerCase();
  if (!s) return null;
  if (/self|freelanc|professional|doctor|\bca\b/.test(s)) return "SELF_EMPLOYED";
  if (/salar|\bjob\b|service|private|govt|naukri/.test(s)) return "SALARIED";
  if (/business|owner|shop|vyapar/.test(s)) return "BUSINESS";
  if (/student/.test(s)) return "STUDENT";
  const up = v.toUpperCase().replace(/[\s-]+/g, "_");
  return (EMPLOYMENT as readonly string[]).includes(up) ? up : "OTHER";
}

function toSource(v: string): string {
  const hit = LEAD_SOURCES.find((s) => s.toLowerCase() === v.trim().toLowerCase());
  return hit ?? "CSV";
}

export async function importChunk(input: z.input<typeof schema>) {
  return run<ImportChunkResult>(async () => {
    const user = await actionUser();
    const d = schema.parse(input);
    const quota = await spendQuota(`import:${user.id}`, d.rows.length, ROWS_PER_HOUR, 60 * 60_000);
    if (!quota.ok) throw new Error(`Import limit reached (${ROWS_PER_HOUR.toLocaleString("en-IN")} rows per hour). Please try again later.`);

    let mode = d.mode;
    let fixedAgent: string | null = null;
    if (user.role === "AGENT") { mode = "agent"; fixedAgent = user.id; }
    else if (mode === "agent") {
      if (!d.agentId || !(await canAssignTo(user, d.agentId))) throw new Error("Select an agent");
      fixedAgent = d.agentId;
    }

    const out: ImportChunkResult = { created: 0, duplicates: [], invalid: [], doNotCall: [] };

    // 1. Validate and hash every number; drop repeats inside the file.
    const seen = new Set<string>();
    const valid: { r: z.infer<typeof row>; phone: string; hash: string }[] = [];
    for (const r of d.rows) {
      const phone = normalizePhone(r.phone);
      if (!phone) { out.invalid.push(r.row); continue; }
      const hash = phoneHash(phone);
      if (seen.has(hash)) { out.duplicates.push(r.row); continue; }
      seen.add(hash);
      valid.push({ r, phone, hash });
    }

    if (valid.length) {
      // 2. One query each for existing leads and the permanent do-not-call list.
      const hashes = valid.map((v) => v.hash);
      const [existing, suppressed, load] = await Promise.all([
        db.lead.findMany({ where: { phoneHash: { in: hashes } }, select: { phoneHash: true } }),
        db.suppression.findMany({ where: { phoneHash: { in: hashes } }, select: { phoneHash: true } }),
        mode === "auto"
          ? agentLoad(
              user.role === "TEAM_LEADER"
                ? (await db.user.findMany({ where: { leaderId: user.id }, select: { id: true } })).map((u) => u.id)
                : undefined,
            )
          : Promise.resolve(new Map<string, number>()),
      ]);
      const have = new Set(existing.map((e) => e.phoneHash));
      const blocked = new Set(suppressed.map((e) => e.phoneHash));

      // 3. Build all rows in memory, balancing agents without re-counting per row.
      const now = new Date();
      const data = [];
      for (const { r, phone, hash } of valid) {
        // Agents are not told which numbers are on the do-not-call list; for them it is just "already exists".
        if (blocked.has(hash)) { (user.role === "AGENT" ? out.duplicates : out.doNotCall).push(r.row); continue; }
        if (have.has(hash)) { out.duplicates.push(r.row); continue; }
        const profile = {
          monthlyIncome: toInt(r.income, 0, 10_000_000),
          cibil: toInt(r.cibil, 300, 900),
          age: toInt(r.age, 18, 100),
          employment: toEmployment(r.employment),
          city: r.city.trim().slice(0, 60) || null,
          source: r.source ? toSource(r.source) : "CSV",
        };
        const s = scoreLead({ ...profile, status: "NEW", createdAt: now });
        data.push({
          name: (r.name.trim() || "Customer").slice(0, 120),
          phoneEnc: encrypt(phone),
          phoneHash: hash,
          phoneLast4: phone.slice(-4),
          ...profile,
          consent: d.consent,
          consentAt: d.consent ? now : null,
          consentSource: d.consent ? d.consentSource : null,
          assignedToId: mode === "auto" ? takeLeastLoaded(load) : fixedAgent,
          createdById: user.id,
          score: s.score,
          scoreLabel: s.label,
          scoreReason: s.reasons.join(" · "),
        });
      }

      // 4. One insert. skipDuplicates covers a second upload racing this one.
      if (data.length) {
        const res = await db.lead.createMany({ data, skipDuplicates: true });
        out.created = res.count;
      }
    }

    await audit(user.id, "lead.import", "lead", undefined, {
      rows: d.rows.length, created: out.created, duplicates: out.duplicates.length, invalid: out.invalid.length,
      doNotCall: out.doNotCall.length, mode, consent: d.consent, consentSource: d.consent ? d.consentSource : null,
    });
    if (out.created) revalidatePath("/leads");
    return out;
  });
}
