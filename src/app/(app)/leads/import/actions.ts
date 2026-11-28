"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { actionUser } from "@/lib/auth";
import { run } from "@/lib/action";
import { createLead } from "@/lib/leads";
import { audit } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";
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

const schema = z.object({
  rows: z.array(row).min(1).max(500),
  mode: z.enum(["auto", "agent", "none"]),
  agentId: z.string().max(40).optional().default(""),
  consent: z.literal(true, { error: "Consent confirm karna zaroori hai" }),
});

export type ImportRow = z.input<typeof row>;
export type ImportChunkResult = { created: number; duplicates: number[]; invalid: number[] };

function toInt(v: string, min: number, max: number): number | null {
  if (!v) return null;
  let s = v.toLowerCase().replace(/[,₹\s]/g, "");
  let mult = 1;
  if (/(k)$/.test(s)) { mult = 1000; s = s.slice(0, -1); }
  else if (/(l|lakh|lac)$/.test(s)) { mult = 100000; s = s.replace(/(lakh|lac|l)$/, ""); }
  const n = Math.round(parseFloat(s) * mult);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

function toEmployment(v: string): string | null {
  const s = v.toLowerCase();
  if (!s) return null;
  if (/salar|job|service|private|govt|naukri/.test(s)) return "SALARIED";
  if (/business|owner|shop|vyapar/.test(s)) return "BUSINESS";
  if (/self|freelanc|professional|doctor|ca\b/.test(s)) return "SELF_EMPLOYED";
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
    const rl = rateLimit(`import:${user.id}`, 40, 10 * 60_000);
    if (!rl.ok) throw new Error("Bahut zyada import, thodi der baad try karein");
    const d = schema.parse(input);

    let mode = d.mode;
    let assignedToId: string | null = null;
    if (user.role === "AGENT") { mode = "agent"; assignedToId = user.id; }
    else if (mode === "agent") {
      if (!d.agentId || !(await canAssignTo(user, d.agentId))) throw new Error("Agent select karein");
      assignedToId = d.agentId;
    }

    const out: ImportChunkResult = { created: 0, duplicates: [], invalid: [] };
    for (const r of d.rows) {
      const name = r.name.trim() || "Customer";
      const res = await createLead(
        {
          name,
          phone: r.phone,
          city: r.city.trim() || null,
          monthlyIncome: toInt(r.income, 0, 10_000_000),
          cibil: toInt(r.cibil, 300, 900),
          age: toInt(r.age, 18, 100),
          employment: toEmployment(r.employment),
          source: r.source ? toSource(r.source) : "CSV",
          consent: true,
          assignedToId,
        },
        user,
        mode === "auto",
      );
      if (res.ok) out.created++;
      else if (res.reason === "duplicate") out.duplicates.push(r.row);
      else out.invalid.push(r.row);
    }
    await audit(user.id, "lead.import", "lead", undefined, {
      rows: d.rows.length, created: out.created, duplicates: out.duplicates.length, invalid: out.invalid.length, mode,
    });
    if (out.created) revalidatePath("/leads");
    return out;
  });
}
