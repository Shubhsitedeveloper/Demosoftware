"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { CalendarDays } from "lucide-react";
import { Select } from "@/components/ui/input";
import { monthLabel } from "@/lib/format";

export function MonthSelect({ months, value }: { months: string[]; value: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  return (
    <div className="relative" aria-busy={pending}>
      <CalendarDays className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
      <Select
        aria-label="Mahina chunein"
        value={value}
        className="w-48 pl-9"
        onChange={(e) => {
          const p = new URLSearchParams(sp.toString());
          p.set("month", e.target.value);
          start(() => router.replace(`${pathname}?${p.toString()}`, { scroll: false }));
        }}
      >
        {months.map((m) => (
          <option key={m} value={m}>{monthLabel(m)}</option>
        ))}
      </Select>
    </div>
  );
}
