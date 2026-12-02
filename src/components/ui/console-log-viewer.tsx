import * as React from "react";
import {
  ArrowDown,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Moon,
  Search,
  Sun,
  Terminal,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/tabs";

export type ConsoleLogLevel = "info" | "warn" | "error" | "success";

export interface ConsoleLogEntry {
  id: string | number;
  timestamp?: string;
  level: ConsoleLogLevel;
  message: string;
  lineNumber?: number | null;
  snippet?: string | null;
}

export interface ConsoleLogViewerProps {
  entries: ConsoleLogEntry[];
  title?: string;
  emptyMessage?: string;
  onClear?: () => void;
  className?: string;
  searchable?: boolean;
  defaultDarkTerminal?: boolean;
  headerExtra?: React.ReactNode;
}

const levelBadgeClass = (level: ConsoleLogLevel, forcedDark: boolean) => {
  if (forcedDark) {
    switch (level) {
      case "error":
        return "bg-red-500/15 text-red-400 border-red-500/30";
      case "warn":
        return "bg-amber-500/15 text-amber-300 border-amber-500/30";
      case "success":
        return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
      default:
        return "bg-blue-500/15 text-blue-300 border-blue-500/30";
    }
  }
  switch (level) {
    case "error":
      return "bg-[var(--status-danger-subtle)] text-[var(--status-danger-text)] border-[var(--status-danger)]/30";
    case "warn":
      return "bg-[var(--status-warning-subtle)] text-[var(--status-warning-text)] border-[var(--status-warning)]/30";
    case "success":
      return "bg-[var(--status-success-subtle)] text-[var(--status-success-text)] border-[var(--status-success)]/30";
    default:
      return "bg-[var(--status-info-subtle)] text-[var(--status-info-text)] border-[var(--status-info)]/30";
  }
};

export function ConsoleLogViewer({
  entries,
  title = "Live Console Log",
  emptyMessage = "No log entries yet.",
  onClear,
  className,
  searchable = true,
  defaultDarkTerminal = false,
  headerExtra,
}: ConsoleLogViewerProps) {
  const [filter, setFilter] = React.useState<"all" | "errors">("all");
  const [search, setSearch] = React.useState("");
  const [darkTerminal, setDarkTerminal] = React.useState(defaultDarkTerminal);
  const [autoScroll, setAutoScroll] = React.useState(true);
  const [copied, setCopied] = React.useState(false);
  const [expandedIds, setExpandedIds] = React.useState<Set<string | number>>(
    () => new Set()
  );
  const scrollRef = React.useRef<HTMLDivElement | null>(null);

  const errorCount = React.useMemo(
    () => entries.filter((e) => e.level === "error").length,
    [entries]
  );

  const filteredEntries = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (filter === "errors" && entry.level !== "error") return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        (entry.snippet?.toLowerCase().includes(q) ?? false) ||
        (entry.lineNumber !== undefined &&
          entry.lineNumber !== null &&
          `l${entry.lineNumber}`.includes(q))
      );
    });
  }, [entries, filter, search]);

  React.useEffect(() => {
    if (!autoScroll || !scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [filteredEntries.length, autoScroll]);

  const handleScroll = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAutoScroll(distanceFromBottom < 28);
  }, []);

  const handleCopy = React.useCallback(async () => {
    const text = filteredEntries
      .map((e) => {
        const parts = [
          e.timestamp ?? "",
          e.lineNumber ? `[Line ${e.lineNumber}]` : "",
          `[${e.level.toUpperCase()}]`,
          e.message,
        ].filter(Boolean);
        return e.snippet ? `${parts.join(" ")}\n  ${e.snippet}` : parts.join(" ");
      })
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  }, [filteredEntries]);

  const toggleExpand = (id: string | number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div
      data-slot="console-log-viewer"
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)]",
        className
      )}
    >
      {/* Sticky Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-2">
        <div className="flex items-center gap-2">
          <Terminal className="size-3.5 text-[var(--text-secondary)]" />
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            {title}
          </span>
          <SegmentedControl
            size="xs"
            value={filter}
            onValueChange={setFilter}
            options={[
              { value: "all", label: "All", badge: entries.length },
              { value: "errors", label: "Errors", badge: errorCount },
            ]}
          />
          {headerExtra}
        </div>

        <div className="flex items-center gap-1.5">
          {searchable && (
            <div className="w-40 sm:w-48">
              <Input
                inputSize="xs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter log..."
                leftIcon={<Search className="size-3" />}
              />
            </div>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => setDarkTerminal((v) => !v)}
            title={
              darkTerminal
                ? "Switch to adaptive console theme"
                : "Switch to dark terminal surface"
            }
            aria-label="Toggle dark terminal surface"
          >
            {darkTerminal ? (
              <Sun className="size-3.5" />
            ) : (
              <Moon className="size-3.5" />
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={handleCopy}
            disabled={filteredEntries.length === 0}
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
          {onClear && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onClear}
              disabled={entries.length === 0}
            >
              <Trash2 className="size-3" />
              <span>Clear</span>
            </Button>
          )}
        </div>
      </div>

      {/* Log Stream Body */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className={cn(
            "flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px] leading-snug",
            darkTerminal
              ? "bg-[#121316] text-zinc-200"
              : "bg-[var(--surface-code)] text-[var(--text-primary)]"
          )}
        >
          {filteredEntries.length === 0 ? (
            <div
              className={cn(
                "flex h-full min-h-[120px] items-center justify-center text-xs",
                darkTerminal ? "text-zinc-500" : "text-[var(--text-muted)]"
              )}
            >
              {emptyMessage}
            </div>
          ) : (
            <div className="space-y-0.5">
              {filteredEntries.map((entry) => {
                const isExpanded = expandedIds.has(entry.id);
                const hasSnippet = Boolean(entry.snippet?.trim());
                return (
                  <div
                    key={entry.id}
                    className={cn(
                      "rounded-[var(--radius-xs)] px-1.5 py-0.5 transition-colors",
                      darkTerminal
                        ? "hover:bg-white/[0.04]"
                        : "hover:bg-[var(--surface-hover)]/60"
                    )}
                  >
                    <div className="flex items-start gap-2">
                      {entry.timestamp && (
                        <span
                          className={cn(
                            "shrink-0 tabular-nums text-[11px]",
                            darkTerminal
                              ? "text-zinc-500"
                              : "text-[var(--text-muted)]"
                          )}
                        >
                          {entry.timestamp}
                        </span>
                      )}
                      {entry.lineNumber !== undefined &&
                        entry.lineNumber !== null && (
                          <span
                            className={cn(
                              "shrink-0 rounded px-1 py-0.25 text-[10px] font-medium tabular-nums",
                              darkTerminal
                                ? "bg-zinc-800 text-zinc-400"
                                : "bg-[var(--surface-elevated)] text-[var(--text-secondary)]"
                            )}
                          >
                            L{entry.lineNumber}
                          </span>
                        )}
                      <span
                        className={cn(
                          "shrink-0 rounded border px-1 py-0.25 text-[10px] font-semibold uppercase tracking-wide",
                          levelBadgeClass(entry.level, darkTerminal)
                        )}
                      >
                        {entry.level}
                      </span>
                      <div className="min-w-0 flex-1 break-words">
                        <span
                          className={cn(
                            entry.level === "error" &&
                              (darkTerminal
                                ? "text-red-300"
                                : "text-[var(--status-danger-text)]")
                          )}
                        >
                          {entry.message}
                        </span>
                        {hasSnippet && (
                          <button
                            type="button"
                            onClick={() => toggleExpand(entry.id)}
                            className={cn(
                              "ml-2 inline-flex items-center gap-0.5 rounded px-1 text-[10px] font-sans font-medium cursor-pointer",
                              darkTerminal
                                ? "text-indigo-300 hover:bg-indigo-500/15"
                                : "text-[var(--accent-text)] hover:bg-[var(--accent-subtle)]"
                            )}
                          >
                            {isExpanded ? (
                              <ChevronDown className="size-3" />
                            ) : (
                              <ChevronRight className="size-3" />
                            )}
                            <span>SQL</span>
                          </button>
                        )}
                      </div>
                    </div>
                    {hasSnippet && isExpanded && (
                      <pre
                        className={cn(
                          "mt-1 ml-16 overflow-x-auto rounded-[var(--radius-xs)] border p-2 text-[11px] whitespace-pre-wrap break-words",
                          darkTerminal
                            ? "border-zinc-800 bg-zinc-950/80 text-zinc-300"
                            : "border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-secondary)]"
                        )}
                      >
                        {entry.snippet}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Auto-scroll Resume Pill */}
        {!autoScroll && filteredEntries.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setAutoScroll(true);
              if (scrollRef.current) {
                scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
              }
            }}
            className="absolute bottom-3 right-4 inline-flex items-center gap-1 rounded-full border border-[var(--border-default)] bg-[var(--surface-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] shadow-[var(--shadow-popover)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <ArrowDown className="size-3 text-[var(--accent-text)]" />
            <span>Resume auto-scroll</span>
          </button>
        )}
      </div>
    </div>
  );
}
