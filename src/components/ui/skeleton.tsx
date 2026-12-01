import * as React from "react";
import { cn } from "@/lib/utils";

function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="skeleton"
      className={cn(
        "animate-pulse rounded-[var(--radius-sm)] bg-[var(--surface-elevated)]",
        className
      )}
      {...props}
    />
  );
}

export { Skeleton };
