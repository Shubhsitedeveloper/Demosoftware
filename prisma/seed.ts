/* Demo data. Run: npm run db:seed   (wipes existing data!) */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { encrypt, blindIndex } from "../src/lib/crypto-core";
import { scoreLead } from "../src/lib/scoring";
import { DEFAULT_TEMPLATES } from "../src/lib/templates";

const db = new PrismaClient();
const DEMO_PASSWORD = process.env.SEED_PASSWORD || "Demo@12345";

let seed = 42;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T,>(a: readonly T[]) => a[Math.floor(rand() * a.length)];
const between = (a: number, b: number) => Math.round(a + rand() * (b - a));
const daysAgo = (d: number, h = between(9, 19)) => {
  const t = new Date(Date.now() - d * 86400000);
  t.setUTCHours(h - 5, between(0, 59), 0, 0);
  return t;
};

const CARDS = [
  { name: "SimplyCLICK", bank: "SBI Card", joiningFee: 499, annualFee: 499, minIncome: 20000, minCibil: 700, ltf: false, commission: 1600, highlights: "10X reward points on online shopping\n₹500 Amazon voucher on joining\nAnnual fee waived on ₹1L spend" },
  { name: "Millennia", bank: "HDFC Bank", joiningFee: 1000, annualFee: 1000, minIncome: 35000, minCibil: 720, ltf: false, commission: 2200, highlights: "5% cashback on Amazon, Flipkart, Swiggy & more\n1% cashback on other spends\nLounge access" },
  { name: "Amazon Pay", bank: "ICICI Bank", joiningFee: 0, annualFee: 0, minIncome: 25000, minCibil: 700, ltf: true, commission: 1100, highlights: "Lifetime free\n5% back on Amazon for Prime members\n1% back everywhere else" },
  { name: "FIRST Millennia", bank: "IDFC FIRST Bank", joiningFee: 0, annualFee: 0, minIncome: 25000, minCibil: 700, ltf: true, commission: 1300, highlights: "Lifetime free\n10X rewards on spends above ₹20,000\nNever-expiring reward points" },
  { name: "LIT", bank: "AU Small Finance Bank", joiningFee: 0, annualFee: 0, minIncome: 15000, minCibil: 680, ltf: true, commission: 900, highlights: "Lifetime free, customisable features\nChoose only the benefits you want" },
  { name: "Neo", bank: "Axis Bank", joiningFee: 250, annualFee: 250, minIncome: 25000, minCibil: 700, ltf: false, commission: 1500, highlights: "Discounts on Zomato, Myntra, Blinkit\n10% off on utility bill payments" },
  { name: "Tata Neu Plus", bank: "HDFC Bank", joiningFee: 499, annualFee: 499, minIncome: 30000, minCibil: 720, ltf: false, commission: 2000, highlights: "2% NeuCoins on Tata Neu & partner brands\n1% on other spends\nRuPay UPI enabled" },
  { name: "Platinum RuPay", bank: "IndusInd Bank", joiningFee: 0, annualFee: 0, minIncome: 20000, minCibil: 690, ltf: true, commission: 1000, highlights: "Lifetime free RuPay card\nUPI payments with credit card" },
  { name: "Live+", bank: "HSBC", joiningFee: 999, annualFee: 999, minIncome: 50000, minCibil: 750, ltf: false, commission: 2800, highlights: "10% cashback on dining & groceries\n1.5% unlimited cashback on other spends", cities: "Mumbai,Delhi,Bengaluru,Chennai,Hyderabad,Pune,Kolkata,Gurugram,Noida,Ahmedabad" },
  { name: "811 Dream Different", bank: "Kotak Mahindra Bank", joiningFee: 0, annualFee: 0, minIncome: 0, minCibil: 0, ltf: true, commission: 700, highlights: "Secured card against FD\nNo income proof needed\nBuild CIBIL from scratch", employment: "SALARIED,SELF_EMPLOYED,BUSINESS,STUDENT,OTHER" },
  { name: "Easy", bank: "Bank of Baroda", joiningFee: 0, annualFee: 0, minIncome: 15000, minCibil: 680, ltf: true, commission: 850, highlights: "Lifetime free\n5X rewards on groceries & movies" },
  { name: "Regalia Gold", bank: "HDFC Bank", joiningFee: 2500, annualFee: 2500, minIncome: 100000, minCibil: 770, ltf: false, commission: 3500, highlights: "12 domestic + 6 international lounge visits\n5X rewards on Myntra, Nykaa, Marks & Spencer" },
];

const FIRST = ["Rahul", "Priya", "Amit", "Neha", "Vikas", "Pooja", "Sandeep", "Anjali", "Rohit", "Kavita", "Manish", "Sneha", "Arjun", "Divya", "Sunil", "Ritu", "Deepak", "Meena", "Ajay", "Shalini", "Karan", "Nisha", "Harsh", "Swati", "Gaurav", "Komal", "Yash", "Tanvi", "Nikhil", "Isha"];
const LAST = ["Sharma", "Verma", "Gupta", "Singh", "Kumar", "Yadav", "Patel", "Jain", "Mishra", "Agarwal", "Reddy", "Nair", "Chauhan", "Pandey", "Mehta", "Joshi"];
const CITIES = ["Delhi", "Noida", "Gurugram", "Lucknow", "Jaipur", "Mumbai", "Pune", "Indore", "Bhopal", "Kanpur", "Bengaluru", "Hyderabad", "Patna", "Ahmedabad"];
const SOURCES = ["CSV", "Facebook", "Website", "Referral", "Walk-in"];
const EMP = ["SALARIED", "SALARIED", "SALARIED", "SELF_EMPLOYED", "BUSINESS", "STUDENT"];
const NOTES = [
  "Customer is interested, salary 45K. Asked to call tomorrow evening.",
  "Had doubts about the annual fee, suggested a lifetime-free card.",
  "Already has 2 cards, wants a cashback card.",
  "Was busy, will talk on the weekend.",
  "Sent the link on WhatsApp, will apply today.",
  "Not sure about his CIBIL score.",
  "Will discuss with family and confirm.",
];

async function main() {
  // The seed wipes every table. Refuse to run on a database that already has users unless told to.
  if ((await db.user.count()) > 0 && process.env.SEED_FORCE !== "1") {
    console.error("This database already has data. The demo seed deletes everything.\nRun with SEED_FORCE=1 only if you really want to reset it.");
    process.exit(1);
  }
  console.log("Seeding…");
  await db.$transaction([
    db.auditLog.deleteMany(), db.payout.deleteMany(), db.target.deleteMany(), db.sale.deleteMany(),
    db.activity.deleteMany(), db.productLink.deleteMany(), db.lead.deleteMany(), db.product.deleteMany(),
    db.session.deleteMany(), db.template.deleteMany(), db.setting.deleteMany(),
  ]);
  await db.user.updateMany({ data: { leaderId: null } });
  await db.user.deleteMany();

  const hash = await bcrypt.hash(DEMO_PASSWORD, 12);
  // Demo users keep the shared demo password (no forced change), so the public demo stays usable.
  const demoPw = { passwordHash: hash, mustChangePassword: false, passwordChangedAt: new Date() };
  const admin = await db.user.create({ data: { name: "Uddeshya", email: "admin@agency.in", ...demoPw, role: "ADMIN", payoutShare: 100 } });
  const tl = await db.user.create({ data: { name: "Sonal Kapoor", email: "tl@agency.in", ...demoPw, role: "TEAM_LEADER", payoutShare: 75 } });
  const agentNames = ["Ravi Tiwari", "Aarti Saxena", "Imran Khan", "Megha Rawat", "Vivek Dubey"];
  const agents = [];
  for (const [i, name] of agentNames.entries()) {
    agents.push(
      await db.user.create({
        data: {
          name,
          email: i === 0 ? "agent@agency.in" : `${name.split(" ")[0].toLowerCase()}@agency.in`,
          ...demoPw,
          role: "AGENT",
          leaderId: i < 3 ? tl.id : null,
          payoutShare: 70,
          gromoId: `GM${between(100000, 999999)}`,
        },
      }),
    );
  }

  const products = [];
  for (const c of CARDS) {
    products.push(
      await db.product.create({
        data: { ...c, defaultLink: `https://gromo.in/apply/${c.bank.split(" ")[0].toLowerCase()}-${c.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` },
      }),
    );
  }
  for (const a of agents)
    for (const p of products.slice(0, 6))
      await db.productLink.create({ data: { userId: a.id, productId: p.id, url: `${p.defaultLink}?ref=${a.gromoId}` } });

  for (const t of DEFAULT_TEMPLATES) await db.template.create({ data: t });
  await db.setting.createMany({ data: [{ key: "agencyName", value: "Shubh Card Point" }, { key: "defaultShare", value: "70" }, { key: "aiLanguage", value: "English" }] });

  const month = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
  for (const a of [...agents, tl]) await db.target.create({ data: { userId: a.id, month, callsPerDay: 60, sales: between(15, 25), earning: 30000 } });

  const used = new Set<string>();
  let n = 0;
  for (let i = 0; i < 160; i++) {
    let phone = "";
    do phone = `${pick(["9", "8", "7", "6"])}${String(between(100000000, 999999999))}`;
    while (used.has(phone));
    used.add(phone);
    const agent = i < 150 ? agents[i % agents.length] : null;
    const created = between(0, 55);
    const emp = pick(EMP);
    const income = emp === "STUDENT" ? between(0, 12000) : between(15, 140) * 1000;
    const cibil = rand() < 0.15 ? null : between(620, 830);
    const statusRoll = rand();
    const status =
      created < 2 && statusRoll < 0.6 ? "NEW"
      : statusRoll < 0.18 ? "NEW" : statusRoll < 0.34 ? "CALLED" : statusRoll < 0.48 ? "INTERESTED" : statusRoll < 0.62 ? "LINK_SENT"
      : statusRoll < 0.72 ? "APPLIED" : statusRoll < 0.86 ? "APPROVED" : statusRoll < 0.93 ? "REJECTED" : "NOT_INTERESTED";
    const s = scoreLead({ monthlyIncome: income, cibil, employment: emp, status, createdAt: daysAgo(created) });
    const followUp = ["CALLED", "INTERESTED", "LINK_SENT"].includes(status) ? new Date(Date.now() + between(-30, 48) * 3600000) : null;
    const lead = await db.lead.create({
      data: {
        name: `${pick(FIRST)} ${pick(LAST)}`,
        phoneEnc: encrypt(phone),
        phoneHash: blindIndex(`phone:${phone}`),
        phoneLast4: phone.slice(-4),
        city: pick(CITIES),
        monthlyIncome: income,
        employment: emp,
        cibil,
        age: between(22, 55),
        existingCards: between(0, 3),
        source: pick(SOURCES),
        status,
        assignedToId: agent?.id ?? null,
        score: s.score,
        scoreLabel: s.label,
        scoreReason: s.reasons.join(" · "),
        consent: rand() > 0.1,
        consentAt: daysAgo(created),
        nextFollowUpAt: followUp,
        lastContactAt: status === "NEW" ? null : daysAgo(Math.max(0, created - between(0, 3))),
        callAttempts: status === "NEW" ? 0 : between(1, 4),
        createdById: admin.id,
        createdAt: daysAgo(created),
      },
    });
    if (!agent) continue;
    if (status !== "NEW") {
      const calls = between(1, 3);
      for (let c = 0; c < calls; c++) {
        const d = Math.max(0, created - c - between(0, 2));
        await db.activity.create({
          data: { leadId: lead.id, userId: agent.id, type: "CALL", outcome: c === 0 ? "CONNECTED" : pick(["NO_ANSWER", "BUSY", "CONNECTED", "CALLBACK"]), note: rand() < 0.6 ? pick(NOTES) : null, createdAt: daysAgo(d) },
        });
      }
    }
    if (["LINK_SENT", "APPLIED", "APPROVED", "REJECTED"].includes(status)) {
      const prod = pick(products.filter((p) => p.minIncome <= income) .concat(products[9]));
      const sentDay = Math.max(0, created - between(0, 3));
      const saleStatus = status;
      const earning = saleStatus === "APPROVED" ? prod.commission : 0;
      await db.sale.create({
        data: {
          leadId: lead.id, productId: prod.id, userId: agent.id, status: saleStatus, channel: "WHATSAPP",
          earning, agentPayout: Math.round((earning * agent.payoutShare) / 100),
          sentAt: daysAgo(sentDay),
          appliedAt: ["APPLIED", "APPROVED", "REJECTED"].includes(saleStatus) ? daysAgo(Math.max(0, sentDay - 1)) : null,
          decidedAt: ["APPROVED", "REJECTED"].includes(saleStatus) ? daysAgo(Math.max(0, sentDay - between(1, 5))) : null,
          reference: `GRM${between(1000000, 9999999)}`,
        },
      });
      await db.activity.create({ data: { leadId: lead.id, userId: agent.id, type: "LINK", note: `Sent GroMo link for ${prod.bank} ${prod.name}`, createdAt: daysAgo(sentDay) } });
    }
    n++;
  }
  // realistic call history for the last 13 days
  const pool = await db.lead.findMany({ where: { assignedToId: { not: null } }, select: { id: true, assignedToId: true } });
  for (let d = 1; d <= 13; d++) {
    const calls = between(150, 260);
    const rows = Array.from({ length: calls }, () => {
      const l = pick(pool);
      return { leadId: l.id, userId: l.assignedToId!, type: "CALL", outcome: pick(["CONNECTED", "NO_ANSWER", "BUSY", "CONNECTED", "CALLBACK", "SWITCHED_OFF"]), createdAt: daysAgo(d) };
    });
    await db.activity.createMany({ data: rows });
  }
  // today's calls for a lively dashboard
  const todays = await db.lead.findMany({ where: { assignedToId: { not: null } }, take: 140 });
  for (const l of todays)
    await db.activity.create({ data: { leadId: l.id, userId: l.assignedToId!, type: "CALL", outcome: pick(["CONNECTED", "NO_ANSWER", "BUSY", "CONNECTED", "CALLBACK"]), createdAt: new Date(Date.now() - between(5, 300) * 60000) } });

  console.log(`Done: ${n} assigned leads, ${products.length} cards, ${agents.length} agents.`);
  console.log(`Logins (password: ${DEMO_PASSWORD}): admin@agency.in, tl@agency.in, agent@agency.in`);
}

main().finally(() => db.$disconnect());
