import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "./cn";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "success" | "outline";
type Size = "sm" | "md" | "lg" | "icon";

const variants: Record<Variant, string> = {
  primary: "bg-primary text-on-primary hover:bg-primary-hover shadow-card",
  secondary: "bg-surface-2 text-fg hover:bg-border",
  outline: "border border-border-strong bg-surface text-fg hover:bg-surface-2",
  ghost: "text-fg-muted hover:bg-surface-2 hover:text-fg",
  danger: "bg-danger-solid text-on-solid hover:opacity-90",
  success: "bg-success-solid text-on-solid hover:opacity-90",
};
const sizes: Record<Size, string> = {
  // Phones get the 44px minimum touch target; desktop keeps the compact size. Heights are minimums so a
  // label can wrap onto a second line at large text sizes instead of running off the screen.
  sm: "min-h-11 px-3 py-1 text-[13px] gap-1.5 rounded-lg md:min-h-8",
  md: "min-h-11 px-4 py-1.5 text-sm gap-2 rounded-xl md:min-h-10",
  lg: "min-h-12 px-5 py-2 text-[15px] gap-2 rounded-xl",
  icon: "h-11 w-11 rounded-xl md:h-10 md:w-10",
};

export function buttonClass(variant: Variant = "primary", size: Size = "md", className?: string) {
  return cn(
    "inline-flex max-w-full items-center justify-center text-center leading-snug font-medium select-none cursor-pointer",
    "transition-[background-color,color,transform,opacity] duration-150 active:scale-[0.97]",
    "disabled:opacity-50 disabled:pointer-events-none",
    variants[variant],
    sizes[size],
    className,
  );
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, className, loading, children, disabled, ...props },
  ref,
) {
  return (
    <button ref={ref} className={buttonClass(variant, size, className)} disabled={disabled || loading} {...props}>
      {loading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden />}
      {children}
    </button>
  );
});
