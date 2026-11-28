import { describe, expect, it } from "vitest";
import { redact } from "../redact";
import { describeAudit, parseMeta } from "../audit-text";
import { fallbackCoach, fallbackDataSummary, fallbackObjection, fallbackScript, fillSpoken, type CardInfo } from "../ai-fallbacks";

describe("redact (privacy before AI)", () => {
  it.each([
    ["call on 987 654 3210 tomorrow"],
    ["9876-543-210 is his number"],
    ["+91 98765 43210"],
    ["09876543210"],
    ["(98765) 43210"],
  ])("removes phone written as %s", (t) => {
    const out = redact(t);
    expect(out).toMatch(/\[(PHONE|ID)\]/);
    expect(out.replace(/\D/g, "").length).toBeLessThan(6);
  });
  it("removes Aadhaar with separators and long ids", () => {
    expect(redact("aadhaar 1234-5678-9012 ok")).toBe("aadhaar [ID] ok");
    expect(redact("account 123456789012345")).not.toMatch(/\d{6}/);
  });
  it("removes PAN and email", () => {
    const out = redact("pan abcde1234f mail a.b@x.co.in");
    expect(out).toContain("[PAN]");
    expect(out).toContain("[EMAIL]");
  });
  it("removes the customer's name when it is supplied", () => {
    const out = redact("Rakesh said call rakesh gupta's wife after 6", ["Rakesh Gupta"]);
    expect(out.toLowerCase()).not.toContain("rakesh");
    expect(out.toLowerCase()).not.toContain("gupta");
    expect(out).toContain("[NAME]");
  });
  it("removes names after an honorific", () => {
    expect(redact("Spoke to Mr Anil Kumar today")).not.toContain("Anil");
  });
  it("keeps useful numbers", () => {
    expect(redact("income 45000 cibil 750 age 30")).toBe("income 45000 cibil 750 age 30");
  });
});

const paid: CardInfo = { name: "Regalia", bank: "HDFC Bank", annualFee: 2500, joiningFee: 2500, ltf: false };
const free: CardInfo = { name: "Amazon Pay", bank: "ICICI Bank", annualFee: 0, joiningFee: 0, ltf: true };

describe("built-in AI answers", () => {
  it("fee objection quotes the selected card's real fee", () => {
    const r = fallbackObjection("fee is too high", { card: paid }).reply;
    expect(r).toContain("HDFC Bank Regalia");
    expect(r).toContain("₹2,500");
    expect(r).not.toMatch(/waived/i);
  });
  it("fee objection on a lifetime free card says it is free", () => {
    expect(fallbackObjection("bahut mehenga hai", { card: free }).reply).toMatch(/lifetime free/i);
  });
  it("respects the language", () => {
    expect(fallbackObjection("call me later", { language: "Hinglish" }).reply).toMatch(/kab call karun/i);
    expect(fallbackObjection("call me later", { language: "Hindi" }).reply).toMatch(/[ऀ-ॿ]/);
    expect(fallbackScript(null, { language: "Hindi" }).opening).toMatch(/[ऀ-ॿ]/);
  });
  it("matches whole words only", () => {
    // "company" must not be read as the PAN/documents objection, "score" not inside "scored"
    expect(fallbackObjection("my company is new").tips[0]).toBe("Ask an open question");
  });
  it("never leaves placeholders or nonsense in the script", () => {
    for (const card of [null, paid, free]) {
      for (const language of ["English", "Hinglish", "Hindi"]) {
        const s = fallbackScript(card, { language, agentName: "Ravi Kumar", agency: "Star Cards" });
        const all = [s.opening, ...s.discovery, s.pitch, s.close, ...s.objections.map((o) => o.reply)].join(" ");
        expect(all).not.toMatch(/[{}]/);
        expect(all).not.toMatch(/is the best fit/);
        expect(s.opening).toContain("Ravi");
      }
    }
    expect(fallbackScript(paid).pitch).toContain("₹2,500");
    expect(fallbackScript(paid).pitch).toMatch(/bank takes the final decision/);
  });
  it("fillSpoken replaces placeholders the AI leaves behind", () => {
    expect(fillSpoken("Hello {name}, this is {agent}.", "Ravi Kumar")).toBe("Hello Sir/Ma'am, this is Ravi.");
    expect(fillSpoken("Namaste {name} ji, main {agent}", "Ravi", "Hinglish")).toBe("Namaste ji, main Ravi");
    expect(fillSpoken("Apply here {link}", "Ravi")).not.toMatch(/[{}]/);
  });
});

const f = (o: Partial<Record<"calls" | "connected" | "linksSent" | "applied" | "approved" | "rejected" | "earning", number>>) => ({ calls: 0, connected: 0, linksSent: 0, applied: 0, approved: 0, rejected: 0, earning: 0, ...o });

describe("fallbackCoach", () => {
  it("does not praise a weak number just because the team is weaker", () => {
    const r = fallbackCoach(f({ calls: 200, connected: 100, linksSent: 4, approved: 0 }), f({ calls: 150, connected: 60, linksSent: 1 }));
    expect(r.strengths.join(" ")).not.toMatch(/link/i);
    expect(r.improve.map((i) => i.issue).join(" ")).toMatch(/Few links sent/);
  });
  it("handles an agent with no calls", () => {
    const r = fallbackCoach(f({}), f({ calls: 100 }));
    expect(r.headline).toMatch(/No calls/);
    expect(r.strengths).toEqual([]);
  });
  it("praises numbers that are really good", () => {
    const r = fallbackCoach(f({ calls: 300, connected: 150, linksSent: 60, approved: 15 }), f({ calls: 200, connected: 80, linksSent: 20, approved: 3 }));
    expect(r.improve).toEqual([]);
    expect(r.strengths.length).toBe(3);
  });
});

describe("fallbackDataSummary", () => {
  it("reports facts from the numbers", () => {
    const s = fallbackDataSummary(
      {
        total: f({ calls: 1200, linksSent: 100, approved: 20, earning: 40000 }),
        agents: [{ agent: "Ravi", ...f({ earning: 30000, approved: 15 }) }, { agent: "Asha", ...f({ earning: 10000, approved: 5 }) }],
        cards: [{ card: "HDFC Bank Millennia", linksSent: 50, approved: 12, rejected: 3, earning: 24000 }],
        sources: [{ source: "Facebook", linksSent: 40, approved: 4 }, { source: "Referral", linksSent: 10, approved: 5 }],
      },
      "ADMIN",
    );
    expect(s).toContain("1,200 calls");
    expect(s).toContain("20%");
    expect(s).toContain("Top earner: Ravi");
    expect(s).toContain("Best lead source: Referral (50%");
  });
  it("says so when there is no activity", () => {
    expect(fallbackDataSummary({ total: f({}), agents: [], cards: [], sources: [] }, "AGENT")).toMatch(/no activity/);
  });
});

describe("audit log sentences", () => {
  it("writes a sale change as a sentence with the lead name", () => {
    const t = describeAudit({ action: "sale.status", entity: "sale", entityId: "s1", meta: JSON.stringify({ to: "APPROVED", earning: 2000 }) }, { actor: "Ravi", lead: "Anil K." });
    expect(t.sentence).toBe("Ravi marked a sale Approved for lead Anil K.");
    expect(t.label).toBe("Sale status changed");
    expect(t.details).toContain("Earning: ₹2,000");
  });
  it("links lead entries to the lead", () => {
    const t = describeAudit({ action: "lead.call_logged", entity: "lead", entityId: "l1", meta: JSON.stringify({ outcome: "NO_ANSWER" }) }, { actor: "Asha", lead: "Meena" });
    expect(t.sentence).toBe("Asha logged a call with lead Meena (no answer).");
    expect(t.href).toBe("/leads/l1");
  });
  it("never prints null, undefined or raw JSON", () => {
    const rows = [
      { action: "lead.status", entity: "lead", entityId: "x", meta: null },
      { action: "payout.create", entity: "payout", entityId: "p", meta: JSON.stringify({ amount: 1400, month: "2026-11", note: null }) },
      { action: "something.brand_new", entity: null, entityId: null, meta: "not json" },
      { action: "user.deactivate", entity: "user", entityId: "u", meta: JSON.stringify({ name: "Sunil", leadsMoved: 12, movedTo: "Asha" }) },
    ];
    for (const r of rows) {
      const t = describeAudit(r, {});
      const all = [t.label, t.sentence, ...t.details].join(" ");
      expect(all).not.toMatch(/null|undefined|[{}]/);
      expect(t.sentence.endsWith(".")).toBe(true);
    }
    expect(describeAudit(rows[3], { actor: "Owner" }).sentence).toBe("Owner deactivated Sunil and moved 12 open leads to Asha.");
  });
  it("parseMeta tolerates bad input", () => {
    expect(parseMeta("[1,2]")).toEqual({});
    expect(parseMeta("{oops")).toEqual({});
  });
});
