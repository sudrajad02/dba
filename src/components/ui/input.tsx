import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const inputVariants = cva(
  "flex w-full bg-[var(--surface-input)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] border border-[var(--border-strong)] transition-colors duration-150 file:border-0 file:bg-transparent file:text-xs file:font-medium focus-visible:outline-none focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--ring-focus)] disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      inputSize: {
        xs: "h-6 px-2 text-[11px] rounded-[var(--radius-xs)]",
        sm: "h-7 px-2.5 text-xs rounded-[var(--radius-sm)]",
        md: "h-8 px-2.5 text-xs rounded-[var(--radius-sm)]",
      },
    },
    defaultVariants: {
      inputSize: "md",
    },
  }
);

export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size">,
    VariantProps<typeof inputVariants> {
  mono?: boolean;
  invalid?: boolean;
  leftIcon?: React.ReactNode;
  rightAddon?: React.ReactNode;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      type,
      inputSize = "md",
      mono = false,
      invalid = false,
      leftIcon,
      rightAddon,
      ...props
    },
    ref
  ) => {
    const invalidClasses = invalid
      ? "border-[var(--status-danger)] focus-visible:border-[var(--status-danger)]"
      : "";

    if (leftIcon || rightAddon) {
      return (
        <div className="relative flex w-full items-center">
          {leftIcon && (
            <span className="pointer-events-none absolute left-2.5 flex items-center text-[var(--text-muted)] [&_svg]:size-3.5">
              {leftIcon}
            </span>
          )}
          <input
            ref={ref}
            type={type}
            data-slot="input"
            aria-invalid={invalid || undefined}
            className={cn(
              inputVariants({ inputSize }),
              mono && "font-mono",
              leftIcon && "pl-8",
              rightAddon && "pr-8",
              invalidClasses,
              className
            )}
            {...props}
          />
          {rightAddon && (
            <span className="absolute right-2 flex items-center text-[var(--text-muted)]">
              {rightAddon}
            </span>
          )}
        </div>
      );
    }

    return (
      <input
        ref={ref}
        type={type}
        data-slot="input"
        aria-invalid={invalid || undefined}
        className={cn(
          inputVariants({ inputSize }),
          mono && "font-mono",
          invalidClasses,
          className
        )}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export { Input, inputVariants };
