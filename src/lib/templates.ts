export function renderTemplate(body: string, vars: Record<string, string | undefined>): string {
  return body.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);
}

export const DEFAULT_TEMPLATES = [
  {
    name: "Card link (Hindi)",
    body: "Namaste {name} ji 🙏\n\nAapke profile ke hisaab se *{bank} {card}* aapke liye best rahega.\n\nApply karne ka secure link: {link}\n\nSirf 5 minute lagenge. Koi sawal ho to isi number par message karein.\n— {agent}",
  },
  {
    name: "Card link (English)",
    body: "Hi {name},\n\nBased on your profile, the *{bank} {card}* is a great fit for you.\n\nApply securely here: {link}\n\nIt takes about 5 minutes. Reply here if you have any questions.\n— {agent}",
  },
  {
    name: "Follow-up reminder",
    body: "Namaste {name} ji, kal humne {card} ke baare mein baat ki thi. Kya aapne apply kar liya? Link dobara: {link}\nKoi dikkat ho to batayein, main madad karunga. — {agent}",
  },
  {
    name: "Approved 🎉",
    body: "Badhai ho {name} ji! 🎉 Aapka {bank} {card} approve ho gaya hai. Card jald hi aapke ghar pahunchega. Dhanyavaad! — {agent}",
  },
];
