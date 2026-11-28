import { describe, expect, it, beforeAll } from "vitest";
import { randomBytes } from "node:crypto";
import { normalizePhone, maskPhone, formatPhone } from "@/lib/phone";
import { scoreLead } from "@/lib/scoring";
import { matchCards, type CardRule } from "@/lib/eligibility";
import { renderTemplate } from "@/lib/templates";

beforeAll(() => {
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.HASH_KEY = randomBytes(32).toString("base64");
});

describe("phone", () => {
  it("normalises Indian formats", () => {
    expect(normalizePhone("+91 98765 43210")).toBe("9876543210");
    expect(normalizePhone("919876543210")).toBe("9876543210");
    expect(normalizePhone("09876543210")).toBe("9876543210");
    expect(normalizePhone("98765-43210")).toBe("9876543210");
  });
  it("rejects invalid numbers", () => {
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("5876543210")).toBeNull();
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone(null)).toBeNull();
    expect(normalizePhone("98765432101")).toBeNull();
  });
  it("masks and formats", () => {
    expect(maskPhone("3210")).toBe("XXXXXX3210");
    expect(formatPhone("9876543210")).toBe("+91 98765 43210");
  });
});

describe("scoreLead", () => {
  it("rates a strong salaried lead HOT", () => {
    const r = scoreLead({ monthlyIncome: 120000, cibil: 790, employment: "SALARIED", status: "INTERESTED" });
    expect(r.label).toBe("HOT");
    expect(r.score).toBeGreaterThanOrEqual(70);
    expect(r.reasons.length).toBeGreaterThan(0);
    expect(r.reasons.length).toBeLessThanOrEqual(4);
  });
  it("rates a weak lead COLD and clamps to 0-100", () => {
    const r = scoreLead({ monthlyIncome: 8000, cibil: 600, employment: "STUDENT", status: "NOT_INTERESTED", lastOutcome: "WRONG_NUMBER" });
    expect(r.label).toBe("COLD");
    expect(r.score).toBe(0);
  });
  it("is WARM for an average lead", () => {
    const r = scoreLead({ monthlyIncome: 30000, cibil: 710 });
    expect(r.label).toBe("WARM");
  });
});

const card = (over: Partial<CardRule>): CardRule => ({
  id: "c", name: "Card", bank: "Bank", joiningFee: 0, annualFee: 0, minIncome: 25000, minCibil: 700,
  minAge: 21, maxAge: 60, employment: "SALARIED,SELF_EMPLOYED", cities: "ALL", ltf: false, commission: 1000, highlights: "", ...over,
});

describe("matchCards", () => {
  const cards = [
    card({ id: "premium", minIncome: 100000, minCibil: 770, commission: 3500 }),
    card({ id: "ltf", ltf: true, commission: 1100 }),
    card({ id: "metro", cities: "Mumbai,Delhi", commission: 2800 }),
  ];
  it("ranks eligible cards first and lists blockers", () => {
    const res = matchCards({ monthlyIncome: 40000, cibil: 730, employment: "SALARIED", age: 30, city: "Lucknow" }, cards);
    expect(res[0].eligible).toBe(true);
    expect(res[0].card.id).toBe("ltf");
    const premium = res.find((m) => m.card.id === "premium")!;
    expect(premium.eligible).toBe(false);
    expect(premium.blockers.some((b) => b.includes("Income"))).toBe(true);
    expect(premium.blockers.some((b) => b.includes("CIBIL"))).toBe(true);
    const metro = res.find((m) => m.card.id === "metro")!;
    expect(metro.blockers.some((b) => b.includes("Lucknow"))).toBe(true);
  });
  it("blocks wrong employment and age", () => {
    const [m] = matchCards({ employment: "STUDENT", age: 19 }, [card({})]);
    expect(m.eligible).toBe(false);
    expect(m.blockers).toHaveLength(2);
  });
  it("keeps fit within 0-100", () => {
    for (const m of matchCards({ monthlyIncome: 10_000_000, cibil: 900 }, cards)) {
      expect(m.fit).toBeGreaterThanOrEqual(0);
      expect(m.fit).toBeLessThanOrEqual(100);
    }
  });
});

describe("renderTemplate", () => {
  it("fills known placeholders and keeps unknown ones", () => {
    expect(renderTemplate("Hi {name}, {card} {link} {x}", { name: "Rahul", card: "Neo", link: "L" })).toBe("Hi Rahul, Neo L {x}");
  });
});

describe("crypto-core", () => {
  it("round-trips encryption with random IVs", async () => {
    const { encrypt, decrypt, blindIndex } = await import("@/lib/crypto-core");
    const a = encrypt("9876543210");
    const b = encrypt("9876543210");
    expect(a).not.toBe(b);
    expect(a).not.toContain("9876543210");
    expect(decrypt(a)).toBe("9876543210");
    expect(blindIndex("x")).toBe(blindIndex("x"));
    expect(blindIndex("x")).not.toBe(blindIndex("y"));
    expect(blindIndex("x")).toMatch(/^[0-9a-f]{64}$/);
  });
  it("detects tampering", async () => {
    const { encrypt, decrypt } = await import("@/lib/crypto-core");
    const buf = Buffer.from(encrypt("secret"), "base64");
    buf[buf.length - 1] ^= 1;
    expect(() => decrypt(buf.toString("base64"))).toThrow();
  });
});

describe("redact", () => {
  it("removes phone, PAN, Aadhaar and email before AI", async () => {
    const { redact } = await import("@/lib/ai");
    const out = redact("Call 9876543210 or +91 98765 43210, PAN ABCDE1234F, aadhaar 1234 5678 9012, mail a.b@x.com, salary 45000");
    expect(out).not.toMatch(/9876543210|98765 43210|ABCDE1234F|1234 5678 9012|a\.b@x\.com/);
    expect(out).toContain("[PHONE]");
    expect(out).toContain("[PAN]");
    expect(out).toContain("[ID]");
    expect(out).not.toMatch(/\d{10}/);
    expect(out).toContain("[EMAIL]");
    expect(out).toContain("45000");
  });
});
