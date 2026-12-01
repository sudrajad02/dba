import * as React from "react";
import { cn } from "@/lib/utils";

const Card = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="card"
    className={cn(
      "rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] text-[var(--text-primary)]",
      className
    )}
    {...props}
  />
));
Card.displayName = "Card";

const CardHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="card-header"
    className={cn(
      "flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-2.5",
      className
    )}
    {...props}
  />
));
CardHeader.displayName = "CardHeader";

const CardTitle = React.forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h3
    ref={ref}
    data-slot="card-title"
    className={cn(
      "text-xs font-semibold tracking-tight text-[var(--text-primary)]",
      className
    )}
    {...props}
  />
));
CardTitle.displayName = "CardTitle";

const CardDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    data-slot="card-description"
    className={cn("text-xs text-[var(--text-secondary)]", className)}
    {...props}
  />
));
CardDescription.displayName = "CardDescription";

const CardContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} data-slot="card-content" className={cn("p-4", className)} {...props} />
));
CardContent.displayName = "CardContent";

const CardFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="card-footer"
    className={cn(
      "flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2.5",
      className
    )}
    {...props}
  />
));
CardFooter.displayName = "CardFooter";

export interface SectionPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  title?: string;
  description?: string;
  actions?: React.ReactNode;
  bodyClassName?: string;
}

const SectionPanel = React.forwardRef<HTMLDivElement, SectionPanelProps>(
  (
    { title, description, actions, className, bodyClassName, children, ...props },
    ref
  ) => (
    <Card ref={ref} className={cn("overflow-hidden", className)} {...props}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]/60 px-3.5 py-2">
          <div className="min-w-0">
            {title && (
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                {title}
              </div>
            )}
            {description && (
              <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                {description}
              </div>
            )}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
        </div>
      )}
      <div className={cn("p-3.5", bodyClassName)}>{children}</div>
    </Card>
  )
);
SectionPanel.displayName = "SectionPanel";

export {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
  SectionPanel,
};
