"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "./button";
import { X } from "lucide-react";
import { cn } from "./cn";

export function Dialog({ open, onClose, title, description, children, className, footer }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // Start on the first field (or the first action) instead of the Close button.
      const first = d.querySelector<HTMLElement>("[data-autofocus], [data-dialog-body] input:not([type=hidden]):not([disabled]), [data-dialog-body] select, [data-dialog-body] textarea, [data-dialog-footer] button:last-of-type");
      first?.focus({ preventScroll: true });
    }
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className={cn(
        "m-0 mt-auto w-full max-w-none rounded-t-3xl border border-border bg-surface p-0 text-fg shadow-pop backdrop:bg-black/50",
        "sm:m-auto sm:max-w-lg sm:rounded-2xl",
        "max-h-[92dvh] open:animate-in",
        className,
      )}
    >
      {open && (
        <div className="flex max-h-[92dvh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-semibold tracking-tight">{title}</h2>
              {description && <p className="mt-0.5 text-[13px] text-fg-muted">{description}</p>}
            </div>
            <button type="button" onClick={onClose} className="-mt-1 -mr-2.5 grid h-11 w-11 shrink-0 cursor-pointer place-items-center rounded-lg text-fg-muted hover:bg-surface-2" aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div data-dialog-body className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div data-dialog-footer className="flex flex-wrap justify-end gap-2 border-t border-border px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

/** Replacement for window.confirm(): same look as every other dialog. */
export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel = "Confirm", danger, loading }: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      className="sm:max-w-md"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={loading} {...(danger ? { "data-autofocus": true } : {})}>Cancel</Button>
          <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} loading={loading}>{confirmLabel}</Button>
        </>
      }
    >
      <p className="text-sm text-fg-muted">{description}</p>
    </Dialog>
  );
}
