import * as React from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export interface CodePreviewProps {
  code: string;
  title?: string;
  language?: string;
  maxHeightClassName?: string;
  className?: string;
  copyable?: boolean;
  wrap?: boolean;
}

export function CodePreview({
  code,
  title,
  language,
  maxHeightClassName = "max-h-72",
  className,
  copyable = true,
  wrap = true,
}: CodePreviewProps) {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  }, [code]);

  return (
    <div
      data-slot="code-preview"
      className={cn(
        "relative overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-code)]",
        className
      )}
    >
      {(title || language || copyable) && (
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]/70 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            {title && (
              <span className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
                {title}
              </span>
            )}
            {language && (
              <span className="rounded bg-[var(--surface-elevated)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                {language}
              </span>
            )}
          </div>
          {copyable && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={handleCopy}
              className="text-[var(--text-secondary)]"
            >
              {copied ? (
                <>
                  <Check className="size-3 text-[var(--status-success-text)]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="size-3" />
                  <span>Copy</span>
                </>
              )}
            </Button>
          )}
        </div>
      )}
      <pre
        className={cn(
          "overflow-auto p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)]",
          wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre",
          maxHeightClassName
        )}
      >
        {code}
      </pre>
    </div>
  );
}
