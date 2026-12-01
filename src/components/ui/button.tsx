import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium select-none transition-colors duration-150 cursor-pointer disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--ring-focus)] [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-[var(--accent)] text-[var(--text-on-accent)] hover:bg-[var(--accent-hover)] shadow-xs",
        secondary:
          "bg-[var(--surface-elevated)] text-[var(--text-primary)] border border-[var(--border-default)] hover:bg-[var(--surface-hover)]",
        outline:
          "bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-strong)] hover:bg-[var(--surface-hover)]",
        ghost:
          "bg-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]",
        destructive:
          "bg-[var(--status-danger)] text-white hover:opacity-90 shadow-xs",
        "destructive-outline":
          "bg-transparent text-[var(--status-danger-text)] border border-[var(--status-danger)]/40 hover:bg-[var(--status-danger-subtle)]",
        link: "bg-transparent text-[var(--accent-text)] underline-offset-4 hover:underline",
      },
      size: {
        xs: "h-6 px-2 text-[11px] rounded-[var(--radius-xs)] [&_svg]:size-3",
        sm: "h-7 px-2.5 text-xs rounded-[var(--radius-sm)] [&_svg]:size-3.5",
        md: "h-8 px-3 text-xs rounded-[var(--radius-sm)] [&_svg]:size-3.5",
        lg: "h-9 px-4 text-sm rounded-[var(--radius-md)] [&_svg]:size-4",
        icon: "h-8 w-8 rounded-[var(--radius-sm)] [&_svg]:size-4",
        "icon-sm": "h-7 w-7 rounded-[var(--radius-sm)] [&_svg]:size-3.5",
        "icon-xs": "h-6 w-6 rounded-[var(--radius-xs)] [&_svg]:size-3",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "md",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      asChild = false,
      loading = false,
      disabled,
      children,
      ...props
    },
    ref
  ) => {
    if (asChild) {
      return (
        <Slot
          ref={ref}
          data-slot="button"
          className={cn(buttonVariants({ variant, size, className }))}
          {...props}
        >
          {children}
        </Slot>
      );
    }

    return (
      <button
        ref={ref}
        data-slot="button"
        disabled={disabled || loading}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      >
        {loading && <Loader2 className="animate-spin" aria-hidden="true" />}
        {children}
      </button>
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
