import React, { useSyncExternalStore } from "react";
import { Check, ChevronDown } from "lucide-react";
import {
  formatSelectionNumber,
  type SelectionStats,
} from "../hooks/useTableRangeSelection";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { cn } from "@/lib/utils";

type StatMetricKey =
  | "sum"
  | "avg"
  | "min"
  | "max"
  | "selected"
  | "nonNull"
  | "numeric";

const STORAGE_KEY = "dba.selectionStats.metric";
const VALID_METRICS: ReadonlySet<StatMetricKey> = new Set([
  "sum",
  "avg",
  "min",
  "max",
  "selected",
  "nonNull",
  "numeric",
]);

function readInitialMetric(): StatMetricKey {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY) as StatMetricKey | null;
    if (saved && VALID_METRICS.has(saved)) return saved;
  } catch {
    // Ignore storage access errors
  }
  return "sum";
}

let preferredMetric: StatMetricKey =
  typeof window !== "undefined" ? readInitialMetric() : "sum";
const listeners = new Set<() => void>();

function subscribePreferredMetric(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getPreferredMetric() {
  return preferredMetric;
}

function setPreferredMetric(next: StatMetricKey) {
  if (preferredMetric === next) return;
  preferredMetric = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Ignore storage access errors
  }
  listeners.forEach((cb) => cb());
}

interface StatMenuItem {
  key: StatMetricKey;
  label: string;
  value: string;
  pillValue?: string;
}

interface SelectionStatsPillProps {
  stats: SelectionStats | null;
}

export const SelectionStatsPill: React.FC<SelectionStatsPillProps> = ({ stats }) => {
  const selectedMetric = useSyncExternalStore(
    subscribePreferredMetric,
    getPreferredMetric,
    () => "sum" as StatMetricKey
  );

  if (!stats || stats.cellCount <= 1) return null;

  const hasNumeric = stats.numericCount > 0;

  const numericItems: StatMenuItem[] = hasNumeric
    ? [
        { key: "sum", label: "Sum", value: formatSelectionNumber(stats.sum) },
        { key: "avg", label: "Avg", value: formatSelectionNumber(stats.avg) },
        { key: "min", label: "Min", value: formatSelectionNumber(stats.min) },
        { key: "max", label: "Max", value: formatSelectionNumber(stats.max) },
      ]
    : [];

  const countItems: StatMenuItem[] = [
    {
      key: "selected",
      label: "Selected",
      value: `${stats.cellCount.toLocaleString()} (${stats.rowCount}×${stats.colCount})`,
      pillValue: `${stats.cellCount.toLocaleString()} cells (${stats.rowCount}×${stats.colCount})`,
    },
    {
      key: "nonNull",
      label: "Non-Null",
      value: stats.nonNullCount.toLocaleString(),
    },
    {
      key: "numeric",
      label: "Numeric",
      value: stats.numericCount.toLocaleString(),
    },
  ];

  const allItems = [...numericItems, ...countItems];
  const activeItem =
    allItems.find((item) => item.key === selectedMetric) ??
    (hasNumeric ? numericItems[0] : countItems[0]);

  const renderItem = (item: StatMenuItem) => {
    const isActive = item.key === activeItem.key;
    return (
      <DropdownMenuItem
        key={item.key}
        onSelect={() => setPreferredMetric(item.key)}
        className={cn(
          "flex items-center justify-between gap-4 px-2 py-1.5 text-[0.75rem] font-mono tabular-nums",
          isActive &&
            "bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium focus:bg-[var(--accent-subtle)]"
        )}
      >
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-flex w-3.5 items-center justify-center shrink-0">
            {isActive && <Check className="size-3 text-[var(--accent-text)]" />}
          </span>
          <span>{item.label}</span>
        </span>
        <span className={cn("text-right", !isActive && "text-[var(--text-secondary)]")}>
          {item.value}
        </span>
      </DropdownMenuItem>
    );
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title={
            stats.truncated
              ? "Statistics computed on first 50,000 selected cells — click for all stats"
              : `${stats.rowCount} rows × ${stats.colCount} columns — click for all stats`
          }
          className="group inline-flex items-center gap-1 whitespace-nowrap px-2 py-0.5 rounded-[var(--radius-xs)] border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)] text-[0.72rem] font-mono tabular-nums hover:brightness-95 dark:hover:brightness-110 transition-all cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
        >
          <span>
            {activeItem.label}: <strong>{activeItem.pillValue ?? activeItem.value}</strong>
          </span>
          <ChevronDown className="size-3 opacity-70 transition-transform duration-150 group-data-[state=open]:rotate-180" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={6}
        className="min-w-[13.5rem] p-1"
      >
        {numericItems.map(renderItem)}
        {hasNumeric && <DropdownMenuSeparator />}
        {countItems.map(renderItem)}
        {stats.truncated && (
          <>
            <DropdownMenuSeparator />
            <div className="px-2 py-1 text-[0.65rem] text-[var(--text-muted)]">
              Computed on first 50,000 cells
            </div>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
