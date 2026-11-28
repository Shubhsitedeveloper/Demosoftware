const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const num = new Intl.NumberFormat("en-IN");

export const formatINR = (n: number | null | undefined) => inr.format(n ?? 0);
export const formatNum = (n: number | null | undefined) => num.format(n ?? 0);

export function formatCompactINR(n: number): string {
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(n >= 1e8 ? 0 : 1)}Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(n >= 1e6 ? 0 : 1)}L`;
  if (n >= 1e3) return `₹${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K`;
  return `₹${n}`;
}

export const TZ = "Asia/Kolkata";

export function formatDate(d: Date | string | null | undefined, withTime = false): string {
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: TZ,
    day: "numeric",
    month: "short",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(new Date(d));
}

export function formatTime(d: Date | string): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(d));
}

export function relativeTime(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const diff = new Date(d).getTime() - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("en-IN", { numeric: "auto" });
  const mins = Math.round(diff / 60000);
  if (abs < 3600000) return rtf.format(mins, "minute");
  const hrs = Math.round(diff / 3600000);
  if (abs < 86400000) return rtf.format(hrs, "hour");
  return rtf.format(Math.round(diff / 86400000), "day");
}

/** Start of day / month in IST, returned as UTC Date. */
export function istStartOfDay(date = new Date()): Date {
  const ist = new Date(date.getTime() + 330 * 60000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 330 * 60000);
}
export function istStartOfMonth(date = new Date()): Date {
  const ist = new Date(date.getTime() + 330 * 60000);
  ist.setUTCDate(1);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 330 * 60000);
}
export function monthKey(date = new Date()): string {
  const ist = new Date(date.getTime() + 330 * 60000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`;
}
export function monthRange(key: string): { start: Date; end: Date } {
  const [y, m] = key.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1) - 330 * 60000);
  const end = new Date(Date.UTC(y, m, 1) - 330 * 60000);
  return { start, end };
}
export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** "1 lead", "3 leads". Pass `many` for irregular plurals. */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
}
