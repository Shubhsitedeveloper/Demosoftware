import type { Funnel } from "./_stats";

// `match` also covers common Hinglish phrasings, because agents often type what the customer said.
export const OBJECTIONS: { key: string; match: RegExp; reply: string; tips: string[] }[] = [
  {
    key: "Annual fee is too high",
    match: /fee|charge|paisa|mehenga|costly|expensive|annual/i,
    reply: "I understand. The annual fee on this card can be waived once you reach the yearly spend limit, and the cashback and rewards usually return more than the fee. If you would rather pay no fee at all, I can suggest a lifetime free card instead.",
    tips: ["State the fee waiver spend limit clearly", "Keep a lifetime free option ready", "Never hide a fee by calling the card free"],
  },
  {
    key: "My CIBIL is low",
    match: /cibil|score|credit score|loan default/i,
    reply: "That's fine. With a low CIBIL score you can still get a secured card against a fixed deposit. Paying its bill on time improves your score in 6 to 12 months, and after that you can qualify for a bigger card.",
    tips: ["Suggest a secured (FD-backed) card", "Do not promise approval", "Ask about earlier rejections"],
  },
  {
    key: "I already have a card",
    match: /pehle se|already|existing|ek card|have a card/i,
    reply: "That's good news, it means you already have a credit history. A second card gives you more benefits in a different category, such as online shopping or fuel, and a higher total credit limit also helps your CIBIL score.",
    tips: ["Ask how they use their current card", "Highlight the benefit they are missing"],
  },
  {
    key: "Call me later",
    match: /baad|later|busy|abhi nahi|time nahi|no time/i,
    reply: "Of course. Let me take 30 seconds to explain why this is useful for you, and then you can tell me when to call back. Would tomorrow at 6 PM work?",
    tips: ["Agree on a specific time", "Set the follow-up right away", "Ask permission to send the link on WhatsApp"],
  },
  {
    key: "Worried about online fraud",
    match: /fraud|scam|safe|darr|trust|bharosa|worried/i,
    reply: "You are right to be careful. The application goes through a secure link from GroMo, an official partner of the bank. I will never ask you for an OTP, CVV or PIN, and you can check the card details on the bank's own website as well.",
    tips: ["Never ask for an OTP or CVV", "Name the bank and its official page", "Let the customer fill in the application themselves"],
  },
  {
    key: "I don't have documents",
    match: /document|kyc|pan|aadhaar|salary slip|papers/i,
    reply: "You don't need many documents. For most cards, PAN and Aadhaar are enough, and the video KYC takes about 5 minutes on your phone. Many cards do not need a salary slip.",
    tips: ["Ask them to keep PAN and Aadhaar ready", "Explain the video KYC steps"],
  },
];

export function fallbackObjection(text: string) {
  const hit = OBJECTIONS.find((o) => o.match.test(text));
  return hit
    ? { reply: hit.reply, tips: hit.tips }
    : {
        reply: "I understand. Could you tell me a little more about what concerns you most? I will suggest the right option based on that, and there is no pressure to apply.",
        tips: ["Ask an open question", "Repeat the customer's point to confirm it", "Stay honest and do not promise approval"],
      };
}

export function fallbackScript(card: string) {
  const c = card || "the right credit card for you";
  return {
    opening: `Hello {name}, this is {agent}. You showed interest in a credit card. Do you have 2 minutes to talk?`,
    discovery: [
      "Are you salaried, or do you run your own business?",
      "What is your approximate monthly income?",
      "Do you already have a credit card?",
      "Where do you spend the most: online shopping, fuel, travel or groceries?",
    ],
    pitch: `Based on your profile, ${c} is the best fit. I will send its benefits and fees on WhatsApp with the application link. Applying takes about 5 minutes.`,
    close: "I am sending the link now. Will you apply right away, or shall I remind you this evening?",
    objections: OBJECTIONS.slice(0, 4).map((o) => ({ objection: o.key, reply: o.reply })),
  };
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

export function fallbackCoach(me: Funnel, avg: Funnel) {
  const strengths: string[] = [];
  const improve: { issue: string; action: string }[] = [];
  if (me.calls >= avg.calls) strengths.push(`Calls are above the team average (${me.calls} vs ${avg.calls})`);
  else improve.push({ issue: `Calls are low (${me.calls} vs team ${avg.calls})`, action: "Block 10 AM to 1 PM and 5 PM to 8 PM for calling every day, and work through the queue on the Calling page." });
  const connect = pct(me.connected, me.calls), aConnect = pct(avg.connected, avg.calls);
  if (connect >= aConnect) strengths.push(`Connect rate is good (${connect}%)`);
  else improve.push({ issue: `Connect rate is ${connect}% (team ${aConnect}%)`, action: "Call no-answer leads again at a different time of day, and send a WhatsApp intro first." });
  const link = pct(me.linksSent, me.connected), aLink = pct(avg.linksSent, avg.connected);
  if (link < aLink) improve.push({ issue: `Few links sent from connected calls (${link}% vs ${aLink}%)`, action: "Send the GroMo link to every interested customer while still on the call, and use the AI card suggestion." });
  else strengths.push(`Links go out quickly after calls (${link}%)`);
  const appr = pct(me.approved, me.linksSent), aAppr = pct(avg.approved, avg.linksSent);
  if (appr < aAppr) improve.push({ issue: `Low approval rate from links (${appr}% vs ${aAppr}%)`, action: "Follow up within 24 hours of sending a link, and pick the card with the eligibility checker." });
  else if (me.approved) strengths.push(`Approval rate is strong (${appr}%)`);
  return {
    headline: improve.length ? `Biggest opportunity: ${improve[0].issue.split(" (")[0].toLowerCase()}` : "Great work. Keep up this pace.",
    strengths: strengths.slice(0, 3),
    improve: improve.slice(0, 3),
  };
}
