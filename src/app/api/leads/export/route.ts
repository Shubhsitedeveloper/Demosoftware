import { NextResponse, type NextRequest } from "next/server";
import { exportGate } from "@/lib/export-gate";
import { db } from "@/lib/db";
import { leadPhone } from "@/lib/leads";
import { audit } from "@/lib/audit";
import { csvLine } from "@/lib/csv";
import { LEAD_STATUS_LABEL, type LeadStatus } from "@/lib/constants";
import { buildLeadWhere } from "@/app/(app)/leads/_list/where";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PAGE = 2000;
/** Safety ceiling. If it is ever hit the file says so in its last row; nothing is cut silently. */
const MAX_ROWS = 500_000;

const HEADER = ["Name", "Phone", "City", "Monthly income", "Employment", "CIBIL", "Age", "Existing cards", "Source", "Status", "Score", "Score label", "Agent", "Next follow-up", "Do not call", "Consent", "Consent date", "Consent source", "Created"];

export async function GET(req: NextRequest) {
  // Step-up and quota (src/lib/export-gate.ts): every full phone number is in this file, so a
  // session alone is not enough. Without a password confirmation in the last 10 minutes the browser
  // is sent to "Confirm it's you", which comes back here.
  const gate = await exportGate(req, "Only an admin can export leads");
  if ("response" in gate) return gate.response;
  const { user } = gate;

  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const where = buildLeadWhere(sp);
  const total = await db.lead.count({ where });
  // Written before the first byte leaves, so an export is on record even if the download is cancelled.
  await audit(user.id, "lead.export", "lead", undefined, { count: Math.min(total, MAX_ROWS), total, filters: Object.keys(sp) });

  const enc = new TextEncoder();
  let cursor: string | undefined;
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(enc.encode("﻿" + HEADER.join(",") + "\r\n"));
    },
    // Streams page by page (stable order by id), so memory stays flat for any number of leads.
    async pull(controller) {
      try {
        const leads = await db.lead.findMany({
          where,
          orderBy: { id: "asc" },
          take: PAGE,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          select: {
            id: true, name: true, phoneEnc: true, phoneLast4: true, city: true, monthlyIncome: true, employment: true, cibil: true, age: true,
            existingCards: true, source: true, status: true, score: true, scoreLabel: true, nextFollowUpAt: true, dnc: true,
            consent: true, consentAt: true, consentSource: true, createdAt: true, assignedTo: { select: { name: true } },
          },
        });
        let out = "";
        for (const l of leads) {
          if (sent >= MAX_ROWS) break;
          let phone: string;
          try { phone = leadPhone(l); } catch { phone = `XXXXXX${l.phoneLast4} (unreadable)`; }
          out += csvLine([
            l.name, phone, l.city, l.monthlyIncome, l.employment, l.cibil, l.age, l.existingCards, l.source,
            LEAD_STATUS_LABEL[l.status as LeadStatus] ?? l.status, l.score, l.scoreLabel, l.assignedTo?.name,
            l.nextFollowUpAt?.toISOString(), l.dnc ? "Yes" : "No", l.consent ? "Yes" : "No", l.consentAt?.toISOString(), l.consentSource, l.createdAt.toISOString(),
          ]) + "\r\n";
          sent++;
        }
        if (out) controller.enqueue(enc.encode(out));
        const done = leads.length < PAGE || sent >= MAX_ROWS;
        if (done) {
          if (sent >= MAX_ROWS && total > sent) {
            controller.enqueue(enc.encode(csvLine([`NOTE: this file stops at ${MAX_ROWS} rows. ${total - sent} more leads match. Filter the list and export again.`]) + "\r\n"));
          }
          controller.close();
        } else cursor = leads[leads.length - 1].id;
      } catch (e) {
        console.error("lead export failed", e);
        controller.enqueue(enc.encode(csvLine(["ERROR: the export stopped early and this file is incomplete. Please export again."]) + "\r\n"));
        controller.close();
      }
    },
  });

  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${date}.csv"`,
      "Cache-Control": "no-store, private",
      "X-Total-Rows": String(Math.min(total, MAX_ROWS)),
    },
  });
}
