import type { Funnel } from "./_stats";

export const OBJECTIONS: { key: string; match: RegExp; reply: string; tips: string[] }[] = [
  {
    key: "Annual fee zyada hai",
    match: /fee|charge|paisa|mehenga|costly|annual/i,
    reply: "Bilkul samajh sakta hoon. Is card ki annual fee aapke ek saal ke spend par waive ho sakti hai, aur cashback/rewards se fee se zyada wapas mil jaata hai. Agar aap fee bilkul nahi chahte, to main aapko ek lifetime free card bhi bata sakta hoon.",
    tips: ["Fee waiver ki spend limit saaf batayein", "LTF option ready rakhein", "Kabhi 'free' bolkar fee na chhupayein"],
  },
  {
    key: "CIBIL kam hai",
    match: /cibil|score|credit score|loan default/i,
    reply: "Koi baat nahi. CIBIL kam ho to bhi FD ke against secured card mil jaata hai, jo time par bill bharne se aapka CIBIL 6-12 mahine mein sudhaar deta hai. Uske baad aap bade card ke liye eligible ho jaayenge.",
    tips: ["Secured / FD card suggest karein", "Approval ka promise na karein", "Pehle ke rejection ke baare mein poochhein"],
  },
  {
    key: "Pehle se card hai",
    match: /pehle se|already|existing|ek card/i,
    reply: "Bahut badhiya, iska matlab aapki credit history achhi hai. Ek doosra card alag category mein zyada benefit deta hai, jaise online shopping ya fuel par, aur aapki credit limit badhne se CIBIL bhi improve hota hai.",
    tips: ["Unke current card ka use poochhein", "Jo benefit missing hai wo highlight karein"],
  },
  {
    key: "Baad mein call karo",
    match: /baad|later|busy|abhi nahi|time nahi/i,
    reply: "Zaroor. Bas 30 second mein bata deta hoon ki ye aapke liye kyun faydemand hai, phir aap batayein kab call karoon. Kal shaam 6 baje theek rahega?",
    tips: ["Specific time lock karein", "Follow-up turant set karein", "Link WhatsApp par bhejne ki permission lein"],
  },
  {
    key: "Online fraud ka darr",
    match: /fraud|scam|safe|darr|trust|bharosa/i,
    reply: "Aapka darr bilkul sahi hai. Ye application seedha bank ke official partner GroMo ke secure link se hota hai. Main aapse kabhi OTP, CVV ya PIN nahi maangunga, aur aap bank ki website par bhi card details check kar sakte hain.",
    tips: ["Kabhi OTP/CVV na maangein", "Bank ka naam aur official page batayein", "Customer ko khud apply karne dein"],
  },
  {
    key: "Documents nahi hain",
    match: /document|kyc|pan|aadhaar|salary slip|papers/i,
    reply: "Zyada documents nahi chahiye. Zyaadatar cards mein sirf PAN aur Aadhaar se video KYC ho jaata hai, wo bhi phone par 5 minute mein. Salary slip kai cards mein zaroori nahi hoti.",
    tips: ["PAN + Aadhaar ready rakhne ko bolein", "Video KYC process samjhayein"],
  },
];

export function fallbackObjection(text: string) {
  const hit = OBJECTIONS.find((o) => o.match.test(text));
  return hit
    ? { reply: hit.reply, tips: hit.tips }
    : {
        reply: "Main aapki baat samajh raha hoon. Kya aap thoda batayenge ki aapko sabse zyada kis baat ki chinta hai? Uske hisaab se main aapko sahi option bataunga, koi zabardasti nahi hai.",
        tips: ["Open question poochhein", "Customer ki baat dohraakar confirm karein", "Honest rahein, approval promise na karein"],
      };
}

export function fallbackScript(card: string) {
  const c = card || "aapke liye sahi credit card";
  return {
    opening: `Namaste {name} ji, main {agent} bol raha hoon. Aapne credit card mein interest dikhaya tha, kya 2 minute baat kar sakte hain?`,
    discovery: [
      "Aap salaried hain ya apna business karte hain?",
      "Aapki monthly income lagbhag kitni hai?",
      "Kya aapke paas pehle se koi credit card hai?",
      "Aap zyada kharcha kahan karte hain — online shopping, fuel, travel ya groceries?",
    ],
    pitch: `Aapke profile ke hisaab se ${c} aapko best rahega. Iske benefits aur fees main abhi WhatsApp par link ke saath bhej deta hoon, apply karne mein 5 minute lagte hain.`,
    close: "Main link bhej raha hoon. Kya aap abhi apply kar lenge ya main shaam ko ek baar yaad dila doon?",
    objections: OBJECTIONS.slice(0, 4).map((o) => ({ objection: o.key, reply: o.reply })),
  };
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

export function fallbackCoach(me: Funnel, avg: Funnel) {
  const strengths: string[] = [];
  const improve: { issue: string; action: string }[] = [];
  if (me.calls >= avg.calls) strengths.push(`Calls team average se zyada hain (${me.calls} vs ${avg.calls})`);
  else improve.push({ issue: `Calls kam hain (${me.calls} vs team ${avg.calls})`, action: "Roz subah 10-1 aur shaam 5-8 calling block rakho, Calling page ka queue use karo." });
  const connect = pct(me.connected, me.calls), aConnect = pct(avg.connected, avg.calls);
  if (connect >= aConnect) strengths.push(`Connect rate achha hai (${connect}%)`);
  else improve.push({ issue: `Connect rate ${connect}% hai (team ${aConnect}%)`, action: "No-answer leads ko alag time par dobara call karo aur pehle WhatsApp intro bhejo." });
  const link = pct(me.linksSent, me.connected), aLink = pct(avg.linksSent, avg.connected);
  if (link < aLink) improve.push({ issue: `Connected calls se link kam bhejte ho (${link}% vs ${aLink}%)`, action: "Har interested customer ko call par hi GroMo link bhejo, AI card suggest use karo." });
  else strengths.push(`Links bhejne mein tez ho (${link}%)`);
  const appr = pct(me.approved, me.linksSent), aAppr = pct(avg.approved, avg.linksSent);
  if (appr < aAppr) improve.push({ issue: `Link se approval kam (${appr}% vs ${aAppr}%)`, action: "Link bhejne ke 24 ghante mein follow-up karo, aur eligibility checker se sahi card chuno." });
  else if (me.approved) strengths.push(`Approval rate badhiya (${appr}%)`);
  return {
    headline: improve.length ? `Sabse bada mauka: ${improve[0].issue.split(" (")[0].toLowerCase()}` : "Shandaar kaam! Isi raftaar ko banaye rakho.",
    strengths: strengths.slice(0, 3),
    improve: improve.slice(0, 3),
  };
}
