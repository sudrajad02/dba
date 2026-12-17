import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface CellCoord {
  row: number;
  col: number;
}

export interface SelectionBounds {
  rMin: number;
  rMax: number;
  cMin: number;
  cMax: number;
}

export interface SelectionStats {
  cellCount: number;
  rowCount: number;
  colCount: number;
  nonNullCount: number;
  numericCount: number;
  sum: number;
  avg: number;
  min: number;
  max: number;
  truncated: boolean;
}

export interface UseTableRangeSelectionOptions {
  rowCount: number;
  colCount: number;
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  onScrollToCell?: (row: number, col: number) => void;
  onActiveCellChange?: (coord: CellCoord | null) => void;
}

type DragMode =
  | { kind: "none" }
  | { kind: "cell"; anchorRow: number; anchorCol: number }
  | { kind: "row"; anchorRow: number }
  | { kind: "col"; anchorCol: number };

const AUTO_SCROLL_THRESHOLD = 32;
const MAX_AUTO_SCROLL_SPEED = 18;
const MAX_STATS_CELLS = 50_000;

function parseNumericValue(val: unknown): number | null {
  if (val === null || val === undefined || typeof val === "boolean") return null;
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

export function formatSelectionNumber(n: number, maxFractionDigits = 2): string {
  if (!Number.isFinite(n)) return "0";
  if (Number.isInteger(n)) return n.toLocaleString();
  return n.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFractionDigits,
  });
}

export function useTableRangeSelection({
  rowCount,
  colCount,
  scrollContainerRef,
  onScrollToCell,
  onActiveCellChange,
}: UseTableRangeSelectionOptions) {
  const [anchor, setAnchor] = useState<CellCoord | null>(null);
  const [focus, setFocus] = useState<CellCoord | null>(null);
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [rowAnchor, setRowAnchor] = useState<number | null>(null);
  const [selectedCols, setSelectedCols] = useState<Set<number>>(new Set());
  const [colAnchor, setColAnchor] = useState<number | null>(null);
  const [isAllSelected, setIsAllSelected] = useState(false);

  const dragRef = useRef<DragMode>({ kind: "none" });
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const rafRef = useRef<number | null>(null);

  // Keep latest callbacks & bounds in refs for rAF auto-scroll without re-binding listeners
  const rowCountRef = useRef(rowCount);
  const colCountRef = useRef(colCount);
  rowCountRef.current = rowCount;
  colCountRef.current = colCount;

  const onActiveCellChangeRef = useRef(onActiveCellChange);
  onActiveCellChangeRef.current = onActiveCellChange;

  const onScrollToCellRef = useRef(onScrollToCell);
  onScrollToCellRef.current = onScrollToCell;

  const scrollCellIntoView = useCallback(
    (row: number, col: number) => {
      onScrollToCellRef.current?.(row, col);
      const container = scrollContainerRef?.current;
      if (!container) return;
      requestAnimationFrame(() => {
        if (col === 0 && container.scrollLeft > 0) {
          container.scrollLeft = 0;
        }
        const cellEl = container.querySelector(
          `[data-grid-cell][data-row="${row}"][data-col="${col}"]`
        ) as HTMLElement | null;
        if (cellEl) {
          cellEl.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      });
    },
    [scrollContainerRef]
  );

  // Clamp selection if grid shrinks or empties
  useEffect(() => {
    if (rowCount === 0 || colCount === 0) {
      setAnchor(null);
      setFocus(null);
      setSelectedRows(new Set());
      setSelectedCols(new Set());
      setRowAnchor(null);
      setColAnchor(null);
      return;
    }
    setAnchor((prev) =>
      prev
        ? {
            row: Math.min(prev.row, rowCount - 1),
            col: Math.min(prev.col, colCount - 1),
          }
        : null
    );
    setFocus((prev) =>
      prev
        ? {
            row: Math.min(prev.row, rowCount - 1),
            col: Math.min(prev.col, colCount - 1),
          }
        : null
    );
    setSelectedRows((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<number>();
      for (const r of prev) {
        if (r >= 0 && r < rowCount) next.add(r);
        else changed = true;
      }
      return changed ? next : prev;
    });
    setSelectedCols((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<number>();
      for (const c of prev) {
        if (c >= 0 && c < colCount) next.add(c);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [rowCount, colCount]);

  // Global mouseup & mousemove auto-scroll loop during drag
  useEffect(() => {
    const stopDrag = () => {
      if (dragRef.current.kind !== "none") {
        dragRef.current = { kind: "none" };
      }
      pointerRef.current = null;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };

    const updateSelectionFromPoint = (clientX: number, clientY: number) => {
      const drag = dragRef.current;
      if (drag.kind === "none") return;
      const container = scrollContainerRef?.current;
      let probeX = clientX;
      let probeY = clientY;
      if (container) {
        const rect = container.getBoundingClientRect();
        probeX = Math.max(rect.left + 2, Math.min(rect.right - 2, clientX));
        probeY = Math.max(rect.top + 2, Math.min(rect.bottom - 2, clientY));
      }
      const el = document.elementFromPoint(probeX, probeY) as HTMLElement | null;
      if (!el) return;

      if (drag.kind === "cell") {
        const cellEl = el.closest("[data-grid-cell]") as HTMLElement | null;
        if (cellEl) {
          const r = Number(cellEl.dataset.row);
          const c = Number(cellEl.dataset.col);
          if (
            Number.isFinite(r) &&
            Number.isFinite(c) &&
            r >= 0 &&
            r < rowCountRef.current &&
            c >= 0 &&
            c < colCountRef.current
          ) {
            setFocus((prev) =>
              prev && prev.row === r && prev.col === c ? prev : { row: r, col: c }
            );
          }
        }
      } else if (drag.kind === "row") {
        const rowEl = el.closest("[data-grid-row-header], [data-grid-cell]") as HTMLElement | null;
        if (rowEl && rowEl.dataset.row !== undefined) {
          const r = Number(rowEl.dataset.row);
          if (Number.isFinite(r) && r >= 0 && r < rowCountRef.current) {
            const min = Math.min(drag.anchorRow, r);
            const max = Math.max(drag.anchorRow, r);
            const next = new Set<number>();
            for (let i = min; i <= max; i++) next.add(i);
            setSelectedRows(next);
            setFocus({ row: r, col: 0 });
          }
        }
      } else if (drag.kind === "col") {
        const colEl = el.closest("[data-grid-col-header], [data-grid-cell]") as HTMLElement | null;
        if (colEl && colEl.dataset.col !== undefined) {
          const c = Number(colEl.dataset.col);
          if (Number.isFinite(c) && c >= 0 && c < colCountRef.current) {
            const min = Math.min(drag.anchorCol, c);
            const max = Math.max(drag.anchorCol, c);
            const next = new Set<number>();
            for (let i = min; i <= max; i++) next.add(i);
            setSelectedCols(next);
          }
        }
      }
    };

    const tickAutoScroll = () => {
      if (dragRef.current.kind === "none" || !pointerRef.current) {
        rafRef.current = null;
        return;
      }
      const container = scrollContainerRef?.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        const { x, y } = pointerRef.current;
        let dx = 0;
        let dy = 0;

        if (y < rect.top + AUTO_SCROLL_THRESHOLD) {
          const dist = rect.top + AUTO_SCROLL_THRESHOLD - y;
          dy = -Math.min(MAX_AUTO_SCROLL_SPEED, Math.max(3, dist * 0.45));
        } else if (y > rect.bottom - AUTO_SCROLL_THRESHOLD) {
          const dist = y - (rect.bottom - AUTO_SCROLL_THRESHOLD);
          dy = Math.min(MAX_AUTO_SCROLL_SPEED, Math.max(3, dist * 0.45));
        }

        if (x < rect.left + AUTO_SCROLL_THRESHOLD) {
          const dist = rect.left + AUTO_SCROLL_THRESHOLD - x;
          dx = -Math.min(MAX_AUTO_SCROLL_SPEED, Math.max(3, dist * 0.45));
        } else if (x > rect.right - AUTO_SCROLL_THRESHOLD) {
          const dist = x - (rect.right - AUTO_SCROLL_THRESHOLD);
          dx = Math.min(MAX_AUTO_SCROLL_SPEED, Math.max(3, dist * 0.45));
        }

        if (dx !== 0 || dy !== 0) {
          container.scrollLeft += dx;
          container.scrollTop += dy;
          updateSelectionFromPoint(x, y);
        }
      }
      rafRef.current = requestAnimationFrame(tickAutoScroll);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (dragRef.current.kind === "none") return;
      pointerRef.current = { x: e.clientX, y: e.clientY };
      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(tickAutoScroll);
      }
    };

    window.addEventListener("mouseup", stopDrag);
    window.addEventListener("blur", stopDrag);
    window.addEventListener("mousemove", onMouseMove);
    return () => {
      window.removeEventListener("mouseup", stopDrag);
      window.removeEventListener("blur", stopDrag);
      window.removeEventListener("mousemove", onMouseMove);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [scrollContainerRef]);

  // Normalized 2D bounds for cell-range mode
  const cellBounds = useMemo<SelectionBounds | null>(() => {
    if (selectedCols.size > 0 || selectedRows.size > 0) return null;
    if (!anchor || !focus) return null;
    return {
      rMin: Math.max(0, Math.min(anchor.row, focus.row)),
      rMax: Math.min(rowCount - 1, Math.max(anchor.row, focus.row)),
      cMin: Math.max(0, Math.min(anchor.col, focus.col)),
      cMax: Math.min(colCount - 1, Math.max(anchor.col, focus.col)),
    };
  }, [anchor, focus, selectedCols.size, selectedRows.size, rowCount, colCount]);

  // Effective sorted row & col indices
  const selectedIndices = useMemo(() => {
    if (rowCount === 0 || colCount === 0) {
      return { rowIndices: [] as number[], colIndices: [] as number[] };
    }
    if (selectedCols.size > 0) {
      const colIndices = Array.from(selectedCols)
        .filter((c) => c >= 0 && c < colCount)
        .sort((a, b) => a - b);
      const rowIndices: number[] = [];
      for (let r = 0; r < rowCount; r++) rowIndices.push(r);
      return { rowIndices, colIndices };
    }
    if (selectedRows.size > 0) {
      const rowIndices = Array.from(selectedRows)
        .filter((r) => r >= 0 && r < rowCount)
        .sort((a, b) => a - b);
      const colIndices: number[] = [];
      for (let c = 0; c < colCount; c++) colIndices.push(c);
      return { rowIndices, colIndices };
    }
    if (cellBounds) {
      const rowIndices: number[] = [];
      for (let r = cellBounds.rMin; r <= cellBounds.rMax; r++) rowIndices.push(r);
      const colIndices: number[] = [];
      for (let c = cellBounds.cMin; c <= cellBounds.cMax; c++) colIndices.push(c);
      return { rowIndices, colIndices };
    }
    return { rowIndices: [] as number[], colIndices: [] as number[] };
  }, [rowCount, colCount, selectedCols, selectedRows, cellBounds]);

  const selectedCellCount =
    selectedIndices.rowIndices.length * selectedIndices.colIndices.length;
  const hasMultiSelection = selectedCellCount > 1;

  const isCellSelected = useCallback(
    (row: number, col: number): boolean => {
      if (selectedCols.size > 0) return selectedCols.has(col);
      if (selectedRows.size > 0) return selectedRows.has(row);
      if (cellBounds) {
        return (
          row >= cellBounds.rMin &&
          row <= cellBounds.rMax &&
          col >= cellBounds.cMin &&
          col <= cellBounds.cMax
        );
      }
      return false;
    },
    [selectedCols, selectedRows, cellBounds]
  );

  const isCellFocus = useCallback(
    (row: number, col: number): boolean => {
      if (selectedCols.size > 0 || selectedRows.size > 0) return false;
      return focus !== null && focus.row === row && focus.col === col;
    },
    [focus, selectedCols.size, selectedRows.size]
  );

  const isRowHighlighted = useCallback(
    (row: number): boolean => {
      if (selectedRows.size > 0) return selectedRows.has(row);
      if (selectedCols.size > 0) return row >= 0 && row < rowCount;
      if (cellBounds) return row >= cellBounds.rMin && row <= cellBounds.rMax;
      return false;
    },
    [selectedRows, selectedCols.size, rowCount, cellBounds]
  );

  const isColHighlighted = useCallback(
    (col: number): boolean => {
      if (selectedCols.size > 0) return selectedCols.has(col);
      if (selectedRows.size > 0) return col >= 0 && col < colCount;
      if (cellBounds) return col >= cellBounds.cMin && col <= cellBounds.cMax;
      return false;
    },
    [selectedCols, selectedRows.size, colCount, cellBounds]
  );

  const getCellEdgeClasses = useCallback(
    (row: number, col: number): string => {
      if (!hasMultiSelection || !isCellSelected(row, col)) return "";
      const classes: string[] = [];
      if (cellBounds) {
        if (row === cellBounds.rMin) classes.push("border-t border-t-indigo-500/80");
        if (row === cellBounds.rMax) classes.push("border-b border-b-indigo-500/80");
        if (col === cellBounds.cMin) classes.push("border-l border-l-indigo-500/80");
        if (col === cellBounds.cMax) classes.push("border-r border-r-indigo-500/80");
      } else if (selectedRows.size > 0) {
        if (!selectedRows.has(row - 1)) classes.push("border-t border-t-indigo-500/80");
        if (!selectedRows.has(row + 1)) classes.push("border-b border-b-indigo-500/80");
        if (col === 0) classes.push("border-l border-l-indigo-500/80");
        if (col === colCount - 1) classes.push("border-r border-r-indigo-500/80");
      } else if (selectedCols.size > 0) {
        if (row === 0) classes.push("border-t border-t-indigo-500/80");
        if (row === rowCount - 1) classes.push("border-b border-b-indigo-500/80");
        if (!selectedCols.has(col - 1)) classes.push("border-l border-l-indigo-500/80");
        if (!selectedCols.has(col + 1)) classes.push("border-r border-r-indigo-500/80");
      }
      return classes.join(" ");
    },
    [hasMultiSelection, isCellSelected, cellBounds, selectedRows, selectedCols, rowCount, colCount]
  );

  const setSingleCell = useCallback(
    (row: number, col: number, scroll = false) => {
      if (rowCount === 0 || colCount === 0) return;
      const r = Math.max(0, Math.min(rowCount - 1, row));
      const c = Math.max(0, Math.min(colCount - 1, col));
      const coord = { row: r, col: c };
      setSelectedCols(new Set());
      setSelectedRows(new Set());
      setIsAllSelected(false);
      setAnchor(coord);
      setFocus(coord);
      onActiveCellChangeRef.current?.(coord);
      if (scroll) scrollCellIntoView(r, c);
    },
    [rowCount, colCount, scrollCellIntoView]
  );

  const clearSelection = useCallback(() => {
    setSelectedCols(new Set());
    setSelectedRows(new Set());
    setIsAllSelected(false);
    setAnchor(null);
    setFocus(null);
    setRowAnchor(null);
    setColAnchor(null);
    onActiveCellChangeRef.current?.(null);
  }, []);

  const selectAll = useCallback(() => {
    if (rowCount === 0 || colCount === 0) return;
    setSelectedCols(new Set());
    setSelectedRows(new Set());
    setIsAllSelected(true);
    setAnchor({ row: 0, col: 0 });
    setFocus({ row: rowCount - 1, col: colCount - 1 });
  }, [rowCount, colCount]);

  // Cell mouse handlers
  const handleCellMouseDown = useCallback(
    (e: React.MouseEvent, row: number, col: number) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, button, label, a, [data-no-cell-select]")) {
        return;
      }
      // Prevent native browser text-selection hijack during 2D drag
      e.preventDefault();

      setSelectedCols(new Set());
      setSelectedRows(new Set());
      setIsAllSelected(false);

      if (e.shiftKey && anchor) {
        const nextFocus = { row, col };
        setFocus(nextFocus);
        onActiveCellChangeRef.current?.(nextFocus);
      } else {
        const coord = { row, col };
        setAnchor(coord);
        setFocus(coord);
        onActiveCellChangeRef.current?.(coord);
        dragRef.current = { kind: "cell", anchorRow: row, anchorCol: col };
      }
    },
    [anchor]
  );

  const handleCellMouseEnter = useCallback((row: number, col: number) => {
    if (dragRef.current.kind !== "cell") return;
    setFocus((prev) =>
      prev && prev.row === row && prev.col === col ? prev : { row, col }
    );
  }, []);

  const handleCellContextMenu = useCallback(
    (row: number, col: number) => {
      if (!isCellSelected(row, col)) {
        setSingleCell(row, col, false);
      }
    },
    [isCellSelected, setSingleCell]
  );

  // Row gutter (#) mouse handlers
  const handleRowHeaderMouseDown = useCallback(
    (e: React.MouseEvent, row: number) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, input, a")) return;
      e.preventDefault();

      setSelectedCols(new Set());
      setIsAllSelected(false);
      setAnchor({ row, col: 0 });
      setFocus({ row, col: Math.max(0, colCount - 1) });
      onActiveCellChangeRef.current?.({ row, col: 0 });

      if (e.ctrlKey || e.metaKey) {
        setSelectedRows((prev) => {
          const next = new Set(prev);
          if (next.has(row)) next.delete(row);
          else next.add(row);
          return next;
        });
        setRowAnchor(row);
      } else if (e.shiftKey && rowAnchor !== null) {
        const min = Math.min(rowAnchor, row);
        const max = Math.max(rowAnchor, row);
        const next = new Set<number>();
        for (let i = min; i <= max; i++) next.add(i);
        setSelectedRows(next);
      } else {
        setSelectedRows(new Set([row]));
        setRowAnchor(row);
        dragRef.current = { kind: "row", anchorRow: row };
      }
    },
    [colCount, rowAnchor]
  );

  const handleRowHeaderMouseEnter = useCallback((row: number) => {
    if (dragRef.current.kind !== "row") return;
    const min = Math.min(dragRef.current.anchorRow, row);
    const max = Math.max(dragRef.current.anchorRow, row);
    const next = new Set<number>();
    for (let i = min; i <= max; i++) next.add(i);
    setSelectedRows(next);
    setFocus({ row, col: 0 });
  }, []);

  // Column header mouse handlers
  const handleColHeaderMouseDown = useCallback(
    (e: React.MouseEvent, col: number) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, input, [data-col-resize]")) return;
      e.preventDefault();

      setSelectedRows(new Set());
      setIsAllSelected(false);
      setAnchor(null);
      setFocus(null);

      if (e.ctrlKey || e.metaKey) {
        setSelectedCols((prev) => {
          const next = new Set(prev);
          if (next.has(col)) next.delete(col);
          else next.add(col);
          return next;
        });
        setColAnchor(col);
      } else if (e.shiftKey && colAnchor !== null) {
        const min = Math.min(colAnchor, col);
        const max = Math.max(colAnchor, col);
        const next = new Set<number>();
        for (let i = min; i <= max; i++) next.add(i);
        setSelectedCols(next);
      } else {
        setSelectedCols(new Set([col]));
        setColAnchor(col);
        dragRef.current = { kind: "col", anchorCol: col };
      }
    },
    [colAnchor]
  );

  const handleColHeaderMouseEnter = useCallback((col: number) => {
    if (dragRef.current.kind !== "col") return;
    const min = Math.min(dragRef.current.anchorCol, col);
    const max = Math.max(dragRef.current.anchorCol, col);
    const next = new Set<number>();
    for (let i = min; i <= max; i++) next.add(i);
    setSelectedCols(next);
  }, []);

  const handleColHeaderContextMenu = useCallback(
    (col: number) => {
      if (!selectedCols.has(col)) {
        setSelectedRows(new Set());
        setAnchor(null);
        setFocus(null);
        setSelectedCols(new Set([col]));
        setColAnchor(col);
      }
    },
    [selectedCols]
  );

  // Keyboard navigation & 2D range selection
  const handleGridKeyDown = useCallback(
    (e: KeyboardEvent | React.KeyboardEvent): boolean => {
      if (rowCount === 0 || colCount === 0) return false;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;

      // Ctrl+A -> Select all cells
      if (mod && !e.shiftKey && key.toLowerCase() === "a") {
        e.preventDefault();
        selectAll();
        return true;
      }

      // Escape -> Collapse multi-selection back to anchor cell
      if (key === "Escape") {
        if (hasMultiSelection || selectedRows.size > 0 || selectedCols.size > 0) {
          e.preventDefault();
          const target = anchor ?? focus ?? { row: 0, col: 0 };
          setSingleCell(target.row, target.col, false);
          return true;
        }
        return false;
      }

      const isArrow =
        key === "ArrowUp" ||
        key === "ArrowDown" ||
        key === "ArrowLeft" ||
        key === "ArrowRight";

      if (isArrow) {
        e.preventDefault();
        const curAnchor = anchor ?? focus ?? { row: 0, col: 0 };
        const curFocus = focus ?? curAnchor;

        let nextRow = curFocus.row;
        let nextCol = curFocus.col;

        if (mod && e.shiftKey) {
          // Ctrl+Shift+Arrow -> jump focus to grid edge while keeping anchor
          if (key === "ArrowUp") nextRow = 0;
          else if (key === "ArrowDown") nextRow = rowCount - 1;
          else if (key === "ArrowLeft") nextCol = 0;
          else if (key === "ArrowRight") nextCol = colCount - 1;
        } else {
          if (key === "ArrowUp") nextRow = Math.max(0, curFocus.row - 1);
          else if (key === "ArrowDown") nextRow = Math.min(rowCount - 1, curFocus.row + 1);
          else if (key === "ArrowLeft") nextCol = Math.max(0, curFocus.col - 1);
          else if (key === "ArrowRight") nextCol = Math.min(colCount - 1, curFocus.col + 1);
        }

        const nextCoord = { row: nextRow, col: nextCol };
        setSelectedCols(new Set());
        setSelectedRows(new Set());
        setIsAllSelected(false);

        if (e.shiftKey) {
          setAnchor(curAnchor);
          setFocus(nextCoord);
          onActiveCellChangeRef.current?.(nextCoord);
        } else {
          setAnchor(nextCoord);
          setFocus(nextCoord);
          onActiveCellChangeRef.current?.(nextCoord);
        }
        scrollCellIntoView(nextRow, nextCol);
        return true;
      }

      return false;
    },
    [
      rowCount,
      colCount,
      selectAll,
      hasMultiSelection,
      selectedRows.size,
      selectedCols.size,
      anchor,
      focus,
      setSingleCell,
      scrollCellIntoView,
    ]
  );

  // Compute summary stats for the selected block (Count, Non-Null, Sum, Avg, Min, Max)
  const computeSelectionStats = useCallback(
    (getValue: (row: number, col: number) => unknown): SelectionStats | null => {
      const { rowIndices, colIndices } = selectedIndices;
      const total = rowIndices.length * colIndices.length;
      if (total <= 1) return null;

      let nonNullCount = 0;
      let numericCount = 0;
      let sum = 0;
      let min = Infinity;
      let max = -Infinity;
      let visited = 0;
      let truncated = false;

      outer: for (const r of rowIndices) {
        for (const c of colIndices) {
          if (visited >= MAX_STATS_CELLS) {
            truncated = true;
            break outer;
          }
          visited++;
          const val = getValue(r, c);
          if (val !== null && val !== undefined) {
            nonNullCount++;
            const num = parseNumericValue(val);
            if (num !== null) {
              numericCount++;
              sum += num;
              if (num < min) min = num;
              if (num > max) max = num;
            }
          }
        }
      }

      return {
        cellCount: total,
        rowCount: rowIndices.length,
        colCount: colIndices.length,
        nonNullCount,
        numericCount,
        sum,
        avg: numericCount > 0 ? sum / numericCount : 0,
        min: numericCount > 0 ? min : 0,
        max: numericCount > 0 ? max : 0,
        truncated,
      };
    },
    [selectedIndices]
  );

  return {
    anchor,
    focus,
    selectedRows,
    selectedCols,
    cellBounds,
    selectedIndices,
    selectedCellCount,
    hasMultiSelection,
    includesColHeaders: selectedCols.size > 0 || isAllSelected,
    isCellSelected,
    isCellFocus,
    isRowHighlighted,
    isColHighlighted,
    getCellEdgeClasses,
    setSingleCell,
    clearSelection,
    selectAll,
    handleCellMouseDown,
    handleCellMouseEnter,
    handleCellContextMenu,
    handleRowHeaderMouseDown,
    handleRowHeaderMouseEnter,
    handleColHeaderMouseDown,
    handleColHeaderMouseEnter,
    handleColHeaderContextMenu,
    handleGridKeyDown,
    computeSelectionStats,
  };
}
