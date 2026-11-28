const OFF = 330 * 60000;

/** Date at a given IST wall-clock hour, `dayOffset` days from today (IST). */
export function istAt(dayOffset: number, hour: number, minute = 0): Date {
  const ist = new Date(Date.now() + OFF);
  const d = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + dayOffset, hour, minute);
  return new Date(d - OFF);
}

/** Parse a datetime-local value ("YYYY-MM-DDTHH:mm") as IST. */
export function parseIstLocal(v: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - OFF);
}

export function toIstLocal(d: Date): string {
  const ist = new Date(d.getTime() + OFF);
  return ist.toISOString().slice(0, 16);
}

export function followUpPresets(): { label: string; at: Date }[] {
  const now = Date.now();
  const list = [
    { label: "In 1 hour", at: new Date(now + 3600000) },
    { label: "Today 6 PM", at: istAt(0, 18) },
    { label: "Tomorrow 11 AM", at: istAt(1, 11) },
    { label: "Tomorrow 4 PM", at: istAt(1, 16) },
  ];
  return list.filter((p) => p.at.getTime() > now);
}
