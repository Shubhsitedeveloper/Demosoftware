"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Check } from "lucide-react";
import { SALE_STATUSES, SALE_STATUS_LABEL, type SaleStatus } from "@/lib/constants";
import { Select, Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { updateSaleStatus } from "./actions";

export function SaleStatusControl({
  saleId,
  status,
  earning,
  commission,
  canEditEarning,
  canDecide = canEditEarning,
}: {
  saleId: string;
  status: SaleStatus;
  earning: number;
  commission: number;
  canEditEarning: boolean;
  canDecide?: boolean;
}) {
  const [value, setValue] = useState<SaleStatus>(status);
  const [amount, setAmount] = useState(String(earning || commission));
  const [pending, start] = useTransition();
  const dirty = value !== status || (canEditEarning && value === "APPROVED" && Number(amount) !== earning);

  const save = () =>
    start(async () => {
      const res = await updateSaleStatus({
        saleId,
        status: value,
        earning: canEditEarning && value === "APPROVED" ? Math.max(0, Math.round(Number(amount) || 0)) : undefined,
      });
      if (res.ok) toast.success(res.message ?? "Status updated");
      else {
        toast.error(res.error);
        setValue(status);
      }
    });

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        aria-label="Sale status"
        value={value}
        onChange={(e) => setValue(e.target.value as SaleStatus)}
        className="h-10 w-[132px] text-[13px]"
        disabled={pending || (!canDecide && (status === "APPROVED" || status === "REJECTED"))}
        title={!canDecide ? "Approval and rejection are set by a team leader or the GroMo report" : undefined}
      >
        {SALE_STATUSES.filter((s) => canDecide || s === status || s === "LINK_SENT" || s === "APPLIED").map((s) => (
          <option key={s} value={s}>
            {SALE_STATUS_LABEL[s]}
          </option>
        ))}
      </Select>
      {canEditEarning && value === "APPROVED" && (
        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs text-fg-subtle">₹</span>
          <Input
            aria-label="GroMo payout"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))}
            className="tnum h-10 w-24 pl-6 text-[13px]"
          />
        </div>
      )}
      {dirty && (
        <Button size="md" onClick={save} loading={pending} aria-label="Save status">
          {!pending && <Check className="h-3.5 w-3.5" aria-hidden />} Save
        </Button>
      )}
    </div>
  );
}
