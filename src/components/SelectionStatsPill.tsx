import React from "react";
import {
  formatSelectionNumber,
  type SelectionStats,
} from "../hooks/useTableRangeSelection";

interface SelectionStatsPillProps {
  stats: SelectionStats | null;
}

export const SelectionStatsPill: React.FC<SelectionStatsPillProps> = ({ stats }) => {
  if (!stats || stats.cellCount <= 1) return null;

  return (
    <span
      title={
        stats.truncated
          ? "Statistics computed on first 50,000 selected cells"
          : `${stats.rowCount} rows × ${stats.colCount} columns`
      }
      className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 max-w-full px-2 py-0.5 rounded-[var(--radius-xs)] border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)] text-[0.72rem] font-mono tabular-nums"
    >
      <span className="whitespace-nowrap">
        Selected: <strong>{stats.cellCount.toLocaleString()}</strong> cells (
        {stats.rowCount}×{stats.colCount})
      </span>
      <span className="opacity-50" aria-hidden="true">•</span>
      <span className="whitespace-nowrap">Non-Null: {stats.nonNullCount.toLocaleString()}</span>
      {stats.numericCount > 0 && (
        <>
          <span className="opacity-50" aria-hidden="true">•</span>
          <span className="whitespace-nowrap">Sum: {formatSelectionNumber(stats.sum)}</span>
          <span className="opacity-50" aria-hidden="true">•</span>
          <span className="whitespace-nowrap">Avg: {formatSelectionNumber(stats.avg)}</span>
          <span className="opacity-50" aria-hidden="true">•</span>
          <span className="whitespace-nowrap">Min: {formatSelectionNumber(stats.min)}</span>
          <span className="opacity-50" aria-hidden="true">•</span>
          <span className="whitespace-nowrap">Max: {formatSelectionNumber(stats.max)}</span>
        </>
      )}
    </span>
  );
};
