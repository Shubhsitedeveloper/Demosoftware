export function renderTemplate(body: string, vars: Record<string, string | undefined>): string {
  return body.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);
}

export const DEFAULT_TEMPLATES = [
  {
    name: "Card link",
    body: "Hi {name},\n\nBased on your profile, the *{bank} {card}* is a great fit for you.\n\nApply securely here: {link}\n\nIt takes about 5 minutes. Reply here if you have any questions.\n- {agent}",
  },
  {
    name: "Follow-up reminder",
    body: "Hi {name}, we spoke about the {bank} {card} recently. Were you able to apply? Here is the link again: {link}\n\nHappy to help if you got stuck anywhere.\n- {agent}",
  },
  {
    name: "Application received",
    body: "Hi {name}, thank you for applying for the {bank} {card}. The bank will review your application and I will keep you updated.\n- {agent}",
  },
  {
    name: "Card approved",
    body: "Congratulations {name}! Your {bank} {card} has been approved. The card will reach your address soon. Thank you!\n- {agent}",
  },
  {
    name: "Card link (Hinglish)",
    body: "Namaste {name} ji,\n\nAapke profile ke hisaab se *{bank} {card}* aapke liye best rahega.\n\nApply karne ka secure link: {link}\n\nSirf 5 minute lagenge. Koi sawal ho to isi number par message karein.\n- {agent}",
  },
];
