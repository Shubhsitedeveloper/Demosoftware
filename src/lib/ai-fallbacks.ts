/**
 * Built-in answers used when no AI key is set or the AI call fails.
 * Pure functions: honest, specific to the selected card, and in the language
 * the agent picked. They never contain raw placeholders like {name}.
 */

export type Lang = "English" | "Hinglish" | "Hindi";
export type CardInfo = { name: string; bank: string; annualFee: number; joiningFee: number; ltf: boolean };
export type Funnel = { calls: number; connected: number; linksSent: number; applied: number; approved: number; rejected: number; earning: number };

const L = <T,>(lang: Lang | string | undefined, en: T, hinglish: T, hindi: T): T => (lang === "Hinglish" ? hinglish : lang === "Hindi" ? hindi : en);
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const cardName = (c: CardInfo) => `${c.bank} ${c.name}`;

type Objection = { key: string; match: RegExp; reply: (lang: Lang, card?: CardInfo | null) => string; tips: string[] };

function feeReply(lang: Lang, card?: CardInfo | null): string {
  if (card && (card.ltf || (card.annualFee === 0 && card.joiningFee === 0))) {
    return L(
      lang,
      `Good news: the ${cardName(card)} is lifetime free. There is no joining fee and no annual fee, so you only gain from the benefits.`,
      `Achhi baat yeh hai ki ${cardName(card)} lifetime free hai. Na joining fee hai, na annual fee, to aapko sirf fayda hi milega.`,
      `अच्छी बात यह है कि ${cardName(card)} लाइफटाइम फ्री है। न जॉइनिंग फीस है, न सालाना फीस, तो आपको सिर्फ फायदा ही मिलेगा।`,
    );
  }
  if (card) {
    const j = card.joiningFee ? inr(card.joiningFee) : null;
    const a = inr(card.annualFee);
    return L(
      lang,
      `I understand. The ${cardName(card)} has ${j ? `a joining fee of ${j} and ` : ""}an annual fee of ${a}. Let me tell you what you get back for it, and if you would rather pay no fee at all, I can suggest a lifetime free card instead.`,
      `Main samajhta hoon. ${cardName(card)} mein ${j ? `joining fee ${j} aur ` : ""}annual fee ${a} hai. Main bata deta hoon ki iske badle aapko kya milta hai, aur agar aap bilkul fee nahi dena chahte to main lifetime free card bhi suggest kar sakta hoon.`,
      `मैं समझता हूँ। ${cardName(card)} में ${j ? `जॉइनिंग फीस ${j} और ` : ""}सालाना फीस ${a} है। मैं बता देता हूँ कि इसके बदले आपको क्या मिलता है, और अगर आप बिल्कुल फीस नहीं देना चाहते तो मैं लाइफटाइम फ्री कार्ड भी बता सकता हूँ।`,
    );
  }
  return L(
    lang,
    "I understand, nobody likes paying fees. Let me check the exact fee for the card with you, and if you prefer, I can suggest a lifetime free card with no joining or annual fee.",
    "Main samajhta hoon, fee dena kisi ko pasand nahi. Main card ki exact fee aapko bata deta hoon, aur aap chahein to lifetime free card suggest kar sakta hoon jisme na joining fee hai na annual fee.",
    "मैं समझता हूँ, फीस देना किसी को पसंद नहीं। मैं कार्ड की सही फीस आपको बता देता हूँ, और आप चाहें तो लाइफटाइम फ्री कार्ड बता सकता हूँ जिसमें न जॉइनिंग फीस है न सालाना फीस।",
  );
}

// `match` also covers common Hinglish phrasings, because agents often type what the customer said.
export const OBJECTIONS: Objection[] = [
  {
    key: "Annual fee is too high",
    match: /\b(fees?|charges?|paisa|paise|mehe?nga|costly|expensive|annual)\b/i,
    reply: feeReply,
    tips: ["State the exact joining and annual fee", "Keep a lifetime free option ready", "Never call a paid card free"],
  },
  {
    key: "My CIBIL is low",
    match: /\b(cibil|credit score|score|default(ed)?)\b/i,
    reply: (lang) =>
      L(
        lang,
        "Thank you for telling me. With a low CIBIL score, a regular card may be rejected, and a rejection lowers the score further. A secured card against a fixed deposit is the safer start. Paying its bill on time helps the score improve over the next several months.",
        "Batane ke liye shukriya. Kam CIBIL score par normal card reject ho sakta hai, aur rejection se score aur girta hai. Fixed deposit ke against secured card se shuru karna zyada safe hai. Uska bill time par bharne se agle kuch mahino mein score sudharta hai.",
        "बताने के लिए धन्यवाद। कम CIBIL स्कोर पर सामान्य कार्ड रिजेक्ट हो सकता है, और रिजेक्शन से स्कोर और गिरता है। फिक्स्ड डिपॉज़िट पर मिलने वाले सिक्योर्ड कार्ड से शुरू करना ज़्यादा सुरक्षित है। उसका बिल समय पर भरने से अगले कुछ महीनों में स्कोर सुधरता है।",
      ),
    tips: ["Suggest a secured (FD-backed) card", "Do not promise approval", "Ask about earlier rejections"],
  },
  {
    key: "I already have a card",
    match: /\b(pehle se|already|existing|ek card|have a card|card hai)\b/i,
    reply: (lang) =>
      L(
        lang,
        "That's good, it means you already have a credit history. May I ask what you use your current card for most? A second card can cover what it misses, such as fuel, online shopping or travel.",
        "Yeh to achhi baat hai, matlab aapki credit history ban chuki hai. Aap apna card sabse zyada kis cheez ke liye use karte hain? Doosra card wahan fayda de sakta hai jahan pehla nahi deta, jaise fuel, online shopping ya travel.",
        "यह तो अच्छी बात है, मतलब आपकी क्रेडिट हिस्ट्री बन चुकी है। आप अपना कार्ड सबसे ज़्यादा किस चीज़ के लिए इस्तेमाल करते हैं? दूसरा कार्ड वहाँ फायदा दे सकता है जहाँ पहला नहीं देता, जैसे फ्यूल, ऑनलाइन शॉपिंग या ट्रैवल।",
      ),
    tips: ["Ask how they use their current card", "Pitch only the benefit they are missing"],
  },
  {
    key: "Call me later",
    match: /\b(baad|later|busy|abhi nahi|time nahi|no time)\b/i,
    reply: (lang) =>
      L(
        lang,
        "Of course, I won't take your time now. When should I call back: today evening or tomorrow morning? I can also send the details on WhatsApp so you can read them when you are free.",
        "Bilkul, abhi main aapka time nahi lunga. Kab call karun: aaj shaam ya kal subah? Main details WhatsApp par bhi bhej sakta hoon, aap free hokar dekh lijiye.",
        "बिल्कुल, अभी मैं आपका समय नहीं लूँगा। कब कॉल करूँ: आज शाम या कल सुबह? मैं जानकारी WhatsApp पर भी भेज सकता हूँ, आप फुर्सत में देख लीजिए।",
      ),
    tips: ["Agree on a specific time", "Set the follow-up right away", "Ask permission before sending the link on WhatsApp"],
  },
  {
    key: "Worried about online fraud",
    match: /\b(fraud|scam|safe|darr?|trust|bharosa|worried|fake)\b/i,
    reply: (lang) =>
      L(
        lang,
        "You are right to be careful. You fill in the application yourself on a secure GroMo link, and the bank does its own verification. I will never ask you for an OTP, CVV or PIN. You can also check the card on the bank's own website.",
        "Aapka savdhan rehna bilkul sahi hai. Application aap khud secure GroMo link par bharte hain, aur bank apni verification khud karta hai. Main aapse kabhi OTP, CVV ya PIN nahi maangunga. Aap card ko bank ki apni website par bhi check kar sakte hain.",
        "आपका सावधान रहना बिल्कुल सही है। आवेदन आप खुद सुरक्षित GroMo लिंक पर भरते हैं, और बैंक अपनी जाँच खुद करता है। मैं आपसे कभी OTP, CVV या PIN नहीं माँगूँगा। आप कार्ड को बैंक की अपनी वेबसाइट पर भी देख सकते हैं।",
      ),
    tips: ["Never ask for an OTP, CVV or PIN", "Name the bank and its official page", "Let the customer fill in the application themselves"],
  },
  {
    key: "I don't have documents",
    match: /\b(documents?|kyc|pan|aadha?ar|salary slip|papers?|kagaz)\b/i,
    reply: (lang) =>
      L(
        lang,
        "The bank decides which documents are needed. PAN and Aadhaar are usually asked for, and some cards also need income proof. Keep PAN and Aadhaar ready, and the application will show exactly what else is required.",
        "Kaun se documents chahiye, yeh bank tay karta hai. Aam taur par PAN aur Aadhaar maange jaate hain, aur kuch cards mein income proof bhi lagta hai. PAN aur Aadhaar ready rakhiye, application mein dikh jayega ki aur kya chahiye.",
        "कौन से दस्तावेज़ चाहिए, यह बैंक तय करता है। आम तौर पर PAN और आधार माँगे जाते हैं, और कुछ कार्डों में आय का प्रमाण भी लगता है। PAN और आधार तैयार रखिए, आवेदन में दिख जाएगा कि और क्या चाहिए।",
      ),
    tips: ["Ask them to keep PAN and Aadhaar ready", "Do not promise that income proof is not needed"],
  },
];

export function fallbackObjection(text: string, opts: { card?: CardInfo | null; language?: Lang | string } = {}) {
  const lang = (opts.language as Lang) || "English";
  const hit = OBJECTIONS.find((o) => o.match.test(text));
  if (hit) return { reply: hit.reply(lang, opts.card), tips: hit.tips };
  return {
    reply: L(
      lang,
      "I understand. Could you tell me a little more about what concerns you most? There is no pressure to apply, I only want to suggest what actually suits you.",
      "Main samajhta hoon. Aapko sabse zyada kis baat ki chinta hai, thoda bataiye? Apply karne ka koi pressure nahi hai, main wahi suggest karunga jo aapke liye sahi ho.",
      "मैं समझता हूँ। आपको सबसे ज़्यादा किस बात की चिंता है, थोड़ा बताइए? आवेदन करने का कोई दबाव नहीं है, मैं वही सुझाऊँगा जो आपके लिए सही हो।",
    ),
    tips: ["Ask an open question", "Repeat the customer's point to confirm it", "Stay honest and do not promise approval"],
  };
}

export function fallbackScript(card: CardInfo | null | undefined, opts: { language?: Lang | string; agentName?: string; agency?: string } = {}) {
  const lang = (opts.language as Lang) || "English";
  const me = (opts.agentName || "").trim().split(/\s+/)[0] || "";
  const from = opts.agency ? L(lang, ` from ${opts.agency}`, ` ${opts.agency} se`, ` ${opts.agency} से`) : "";
  const opening = L(
    lang,
    `Hello, this is ${me || "your card advisor"}${from}. You had shown interest in a credit card. Is this a good time to talk for 2 minutes?`,
    `Namaste, main ${me || "aapka card advisor"}${from} bol raha hoon. Aapne credit card mein interest dikhaya tha. Kya abhi 2 minute baat kar sakte hain?`,
    `नमस्ते, मैं ${me || "आपका कार्ड सलाहकार"}${from} बोल रहा हूँ। आपने क्रेडिट कार्ड में रुचि दिखाई थी। क्या अभी 2 मिनट बात कर सकते हैं?`,
  );
  const discovery = L(
    lang,
    [
      "Are you salaried, or do you run your own business?",
      "What is your approximate monthly income?",
      "Do you already have a credit card?",
      "Where do you spend the most: online shopping, fuel, travel or groceries?",
    ],
    [
      "Aap job karte hain ya apna business hai?",
      "Aapki monthly income lagbhag kitni hai?",
      "Kya aapke paas pehle se koi credit card hai?",
      "Aapka sabse zyada kharcha kahan hota hai: online shopping, fuel, travel ya grocery?",
    ],
    [
      "आप नौकरी करते हैं या अपना व्यवसाय है?",
      "आपकी मासिक आय लगभग कितनी है?",
      "क्या आपके पास पहले से कोई क्रेडिट कार्ड है?",
      "आपका सबसे ज़्यादा खर्च कहाँ होता है: ऑनलाइन शॉपिंग, फ्यूल, ट्रैवल या किराना?",
    ],
  );
  let pitch: string;
  if (card) {
    const free = card.ltf || (card.annualFee === 0 && card.joiningFee === 0);
    const fee = free
      ? L(lang, "It is lifetime free, with no joining or annual fee.", "Yeh lifetime free hai, na joining fee na annual fee.", "यह लाइफटाइम फ्री है, न जॉइनिंग फीस न सालाना फीस।")
      : L(
          lang,
          `The joining fee is ${inr(card.joiningFee)} and the annual fee is ${inr(card.annualFee)}.`,
          `Joining fee ${inr(card.joiningFee)} aur annual fee ${inr(card.annualFee)} hai.`,
          `जॉइनिंग फीस ${inr(card.joiningFee)} और सालाना फीस ${inr(card.annualFee)} है।`,
        );
    pitch = L(
      lang,
      `From what you have told me, the ${cardName(card)} looks suitable. ${fee} I will send its benefits and the application link on WhatsApp. The bank takes the final decision on approval.`,
      `Aapne jo bataya uske hisaab se ${cardName(card)} aapke liye theek lag raha hai. ${fee} Main iske benefits aur application link WhatsApp par bhej deta hoon. Approval ka final decision bank ka hota hai.`,
      `आपने जो बताया उसके हिसाब से ${cardName(card)} आपके लिए ठीक लग रहा है। ${fee} मैं इसके फायदे और आवेदन का लिंक WhatsApp पर भेज देता हूँ। मंज़ूरी का अंतिम फैसला बैंक का होता है।`,
    );
  } else {
    pitch = L(
      lang,
      "Based on your answers I will suggest one or two cards that match your income and spending, and tell you their fees clearly. Then I will send the details and the application link on WhatsApp.",
      "Aapke jawab ke hisaab se main ek-do card suggest karunga jo aapki income aur kharche se match karein, aur unki fees saaf bata dunga. Phir details aur application link WhatsApp par bhej dunga.",
      "आपके जवाबों के हिसाब से मैं एक-दो कार्ड सुझाऊँगा जो आपकी आय और खर्च से मेल खाएँ, और उनकी फीस साफ बता दूँगा। फिर जानकारी और आवेदन का लिंक WhatsApp पर भेज दूँगा।",
    );
  }
  const close = L(
    lang,
    "Shall I send the link now? You can fill it in yourself in a few minutes, and I can call back this evening in case you get stuck.",
    "Kya main link abhi bhej dun? Aap khud kuch minute mein bhar sakte hain, aur kahin atak jayein to main shaam ko call kar lunga.",
    "क्या मैं लिंक अभी भेज दूँ? आप खुद कुछ मिनट में भर सकते हैं, और कहीं अटक जाएँ तो मैं शाम को कॉल कर लूँगा।",
  );
  return {
    opening,
    discovery,
    pitch,
    close,
    objections: OBJECTIONS.slice(0, 4).map((o) => ({ objection: o.key, reply: o.reply(lang, card) })),
  };
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

/** Coaching from numbers only. A number is praised only when it beats the team AND is healthy on its own. */
export function fallbackCoach(me: Funnel, avg: Funnel) {
  const strengths: string[] = [];
  const improve: { issue: string; action: string }[] = [];
  if (me.calls === 0) {
    return {
      headline: "No calls logged in the last 30 days",
      strengths: [],
      improve: [{ issue: "There is no calling activity to review yet", action: "Open the Calling page and work through the queue. Log every call so that coaching has numbers to work with." }],
    };
  }
  if (me.calls >= avg.calls && me.calls >= 100) strengths.push(`Calls are above the team average (${me.calls} vs ${avg.calls})`);
  else if (me.calls < avg.calls) improve.push({ issue: `Calls are low (${me.calls} vs team ${avg.calls})`, action: "Block 10 AM to 1 PM and 5 PM to 8 PM for calling every day, and work through the queue on the Calling page." });

  const connect = pct(me.connected, me.calls), aConnect = pct(avg.connected, avg.calls);
  if (connect + 5 <= aConnect || connect < 25) improve.push({ issue: `Connect rate is ${connect}% (team ${aConnect}%)`, action: "Call no-answer leads again at a different time of day, and try evenings for salaried customers." });
  else strengths.push(`Connect rate is good (${connect}% vs team ${aConnect}%)`);

  if (me.connected >= 5) {
    const link = pct(me.linksSent, me.connected), aLink = pct(avg.linksSent, avg.connected);
    if (link + 5 <= aLink || link < 15) improve.push({ issue: `Few links sent from connected calls (${link}%${link < aLink ? ` vs team ${aLink}%` : ""})`, action: "When a customer is interested, send the GroMo link while still on the call. Use the card suggestion to pick the card." });
    else strengths.push(`Links go out to ${link}% of connected calls (team ${aLink}%)`);
  }
  if (me.linksSent >= 5) {
    const appr = pct(me.approved, me.linksSent), aAppr = pct(avg.approved, avg.linksSent);
    if (appr + 5 <= aAppr || appr < 10) improve.push({ issue: `Low approval rate from links (${appr}%${appr < aAppr ? ` vs team ${aAppr}%` : ""})`, action: "Follow up within 24 hours of sending a link, and check eligibility before pitching so fewer applications are rejected." });
    else strengths.push(`Approval rate is strong (${appr}% vs team ${aAppr}%)`);
  }
  return {
    headline: improve.length ? `Biggest opportunity: ${improve[0].issue.split(" (")[0].toLowerCase()}` : "Numbers are ahead of the team. Keep this pace.",
    strengths: strengths.slice(0, 3),
    improve: improve.slice(0, 3),
  };
}

type Stats = {
  total: Funnel;
  agents: ({ agent: string } & Funnel)[];
  cards: { card: string; linksSent: number; approved: number; rejected: number; earning: number }[];
  sources: { source: string; linksSent: number; approved: number }[];
};

/** Plain summary of the numbers when AI cannot answer the question. Facts only. */
export function fallbackDataSummary(stats: Stats, role: string): string {
  const t = stats.total;
  const lines: string[] = [];
  if (t.calls === 0 && t.linksSent === 0) return "There is no activity in the last 30 days yet.";
  lines.push(`Last 30 days: ${t.calls.toLocaleString("en-IN")} calls, ${t.linksSent} links sent, ${t.approved} approved, ${inr(t.earning)} earned.`);
  if (t.linksSent) lines.push(`Approval rate from links: ${pct(t.approved, t.linksSent)}%.`);
  if (role !== "AGENT" && stats.agents.length > 1) {
    const top = [...stats.agents].sort((a, b) => b.earning - a.earning)[0];
    if (top && top.earning > 0) lines.push(`Top earner: ${top.agent} (${inr(top.earning)}, ${top.approved} approved).`);
  }
  const card = [...stats.cards].sort((a, b) => b.approved - a.approved)[0];
  if (card && card.approved > 0) lines.push(`Most approved card: ${card.card} (${card.approved}).`);
  const src = stats.sources.filter((s) => s.linksSent >= 3).sort((a, b) => pct(b.approved, b.linksSent) - pct(a.approved, a.linksSent))[0];
  if (src && src.approved > 0) lines.push(`Best lead source: ${src.source} (${pct(src.approved, src.linksSent)}% of links approved).`);
  return lines.join("\n");
}

/** Replace placeholders the AI may leave in spoken text, so agents never read "{name}" aloud. */
export function fillSpoken(text: string, agentName?: string, lang?: Lang | string): string {
  const me = (agentName || "").trim().split(/\s+/)[0] || "";
  return text
    .replace(/\{agent\}/gi, me || L(lang, "your advisor", "aapka advisor", "आपका सलाहकार"))
    .replace(/\s*\{name\}\s*(ji)?/gi, (_m, ji) => (ji ? " ji" : L(lang, " Sir/Ma'am", " Sir/Ma'am", " सर/मैडम")))
    .replace(/\{(link|card|bank)\}/gi, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .trim();
}
