import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@lms/lib/shared/cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "dark" | "danger";
export type ButtonSize = "md" | "sm";

const base =
  "inline-flex items-center justify-center gap-1.5 rounded-control border font-bold whitespace-nowrap select-none transition-colors disabled:cursor-not-allowed disabled:opacity-55";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-brand border-brand text-white hover:bg-brand-hover hover:border-brand-hover",
  secondary: "bg-card border-line text-ink hover:bg-hover",
  ghost: "bg-transparent border-transparent text-ink-2 hover:bg-line-2",
  dark: "bg-ink border-ink text-white hover:bg-ink-2",
  danger: "bg-card border-bad-line text-bad-ink hover:bg-bad-bg",
};

const sizes: Record<ButtonSize, string> = {
  md: "h-8 px-3 text-btn",
  sm: "h-[27px] px-2.5 text-[11.8px]",
};

/** Classes for links that should look like buttons. */
export function buttonClasses(
  variant: ButtonVariant = "secondary",
  size: ButtonSize = "md",
  className?: string,
) {
  return cn(base, variants[variant], sizes[size], className);
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
};

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  icon,
  className,
  children,
  disabled,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClasses(variant, size, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? (
        <Loader2 aria-hidden size={14} strokeWidth={1.9} className="animate-spin" />
      ) : (
        icon
      )}
      {children}
    </button>
  );
}
