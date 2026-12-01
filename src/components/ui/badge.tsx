import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-[var(--radius-xs)] border px-1.5 py-0.5 text-[11px] font-medium leading-tight whitespace-nowrap select-none",
  {
    variants: {
      variant: {
        neutral:
          "border-[var(--border-default)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]",
        accent:
          "border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]",
        success:
          "border-[var(--status-success)]/30 bg-[var(--status-success-subtle)] text-[var(--status-success-text)]",
        warning:
          "border-[var(--status-warning)]/30 bg-[var(--status-warning-subtle)] text-[var(--status-warning-text)]",
        destructive:
          "border-[var(--status-danger)]/30 bg-[var(--status-danger-subtle)] text-[var(--status-danger-text)]",
        info: "border-[var(--status-info)]/30 bg-[var(--status-info-subtle)] text-[var(--status-info-text)]",
        outline:
          "border-[var(--border-strong)] bg-transparent text-[var(--text-secondary)]",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export interface StatusPillProps extends BadgeProps {
  pulse?: boolean;
}

const dotColorMap: Record<NonNullable<BadgeProps["variant"]>, string> = {
  neutral: "bg-[var(--text-muted)]",
  accent: "bg-[var(--accent)]",
  success: "bg-[var(--status-success)]",
  warning: "bg-[var(--status-warning)]",
  destructive: "bg-[var(--status-danger)]",
  info: "bg-[var(--status-info)]",
  outline: "bg-[var(--text-muted)]",
};

function StatusPill({
  variant = "neutral",
  pulse = false,
  className,
  children,
  ...props
}: StatusPillProps) {
  const dotColor = dotColorMap[variant ?? "neutral"];
  return (
    <Badge
      variant={variant}
      className={cn("rounded-full px-2 py-0.5", className)}
      {...props}
    >
      <span className="relative flex size-1.5 shrink-0">
        {pulse && (
          <span
            className={cn(
              "absolute inline-flex h-full w-full animate-ping rounded-full opacity-75",
              dotColor
            )}
          />
        )}
        <span
          className={cn("relative inline-flex size-1.5 rounded-full", dotColor)}
        />
      </span>
      {children}
    </Badge>
  );
}

export { Badge, StatusPill, badgeVariants };
