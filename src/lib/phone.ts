/** Normalise an Indian mobile number to 10 digits. Returns null when invalid. */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let d = String(input).replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (!/^[6-9]\d{9}$/.test(d)) return null;
  return d;
}

export function maskPhone(last4: string): string {
  return `XXXXXX${last4}`;
}

export function formatPhone(d: string): string {
  return `+91 ${d.slice(0, 5)} ${d.slice(5)}`;
}
