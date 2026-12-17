import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ClipboardPaste,
  Code2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  Filter,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  formatCellValue,
  formatCsv,
  formatInsertSql,
  formatJson,
  formatRawClipboardValue,
  formatTsv,
  parseClipboardMatrix,
} from "../lib/gridFormatters";
import { isShortcutHandled, markShortcutHandled } from "../lib/keyboardShortcuts";
import {
  Badge,
  Button,
  Checkbox,
  CodePreview,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui";
import { api, formatApiError } from "../lib/tauri";
import { useTableRangeSelection } from "../hooks/useTableRangeSelection";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import { ContextMenu } from "./ContextMenu";
import { SelectionStatsPill } from "./SelectionStatsPill";
import type {
  FilterCondition,
  QueryResultSet,
  ResultColumn,
  SortSpec,
  StagedChange,
} from "../types/dba";

const FILTER_OPS = [
  "=",
  "!=",
  ">",
  "<",
  ">=",
  "<=",
  "LIKE",
  "ILIKE",
  "IN",
  "BETWEEN",
  "IS NULL",
  "IS NOT NULL",
];

function formatDataType(raw: string): string {
  const s = raw.replace(/^MYSQL_TYPE_/i, "").toLowerCase();
  const map: Record<string, string> = {
    var_string: "varchar",
    string: "char",
    long: "int",
    longlong: "bigint",
    short: "smallint",
    tiny: "tinyint",
    int24: "mediumint",
    newdecimal: "decimal",
    datetime2: "datetime",
    timestamp2: "timestamp",
    time2: "time",
    tiny_blob: "tinyblob",
    medium_blob: "mediumblob",
    long_blob: "longblob",
  };
  return map[s] ?? s;
}

function isNumericDataType(raw: string): boolean {
  const t = formatDataType(raw);
  return /^(int|int2|int4|int8|integer|bigint|smallint|tinyint|mediumint|decimal|numeric|float|float4|float8|double|real|money|smallmoney|serial|bigserial|smallserial|oid)\b/.test(
    t
  );
}

function isBooleanDataType(raw: string): boolean {
  const t = formatDataType(raw);
  return /^(bool|boolean|bit)\b/.test(t);
}

function parseInputValue(raw: string, original: unknown): unknown {
  if (raw === "" && original === null) return null;
  if (raw.toUpperCase() === "NULL") return null;
  if (typeof original === "boolean") {
    if (raw.toLowerCase() === "true") return true;
    if (raw.toLowerCase() === "false") return false;
  }
  if (typeof original === "number" && raw.trim() !== "" && !Number.isNaN(Number(raw))) {
    return Number(raw);
  }
  return raw;
}

interface ActiveCell {
  isInsert: boolean;
  row: number;
  colIdx: number; // index into visibleCols
}

export const DataViewer: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
  const {
    connections,
    connectedIds,
    databasesByConn,
    schemasByConnDb,
    objectsByKey,
    activeTabId,
    inspectedTableMeta,
    connectTo,
    loadDatabases,
    loadSchemas,
    loadObjects,
    updateTab,
    setInspectedCell,
    setInspectedTableMeta,
    openTab,
    openSafetyModal,
    addLog,
    runActivity,
  } = useWorkbenchStore();

  const sqlConnections = useMemo(
    () => connections.filter((c) => c.engine !== "mongodb" && c.engine !== "redis"),
    [connections]
  );
  const conn = connections.find((c) => c.id === tab.connectionId);
  const isProd = conn?.environment === "production";
  const isReadOnly = conn?.readOnly ?? false;
  const supportsSchemas = conn?.engine === "postgres" || conn?.engine === "mssql";

  const dbs = tab.connectionId ? databasesByConn[tab.connectionId] ?? [] : [];
  const activeDb = tab.database ?? conn?.database ?? "";
  const schemas =
    tab.connectionId && activeDb
      ? schemasByConnDb[`${tab.connectionId}::${activeDb}`] ?? []
      : [];
  const availableTables = useMemo(() => {
    if (!tab.connectionId || !activeDb) return [];
    const schemaKey = supportsSchemas ? tab.schema ?? "" : activeDb;
    const objs =
      objectsByKey[`${tab.connectionId}::${activeDb}::${schemaKey}`] ??
      objectsByKey[`${tab.connectionId}::${activeDb}::`] ??
      [];
    return objs.filter(
      (o) => o.kind === "table" || o.kind === "view" || o.kind === "materialized_view"
    );
  }, [objectsByKey, tab.connectionId, activeDb, supportsSchemas, tab.schema]);

  const [switchingDb, setSwitchingDb] = useState(false);
  const [data, setData] = useState<QueryResultSet | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [sortingColumn, setSortingColumn] = useState<string | null>(null);
  const [loadingLabel, setLoadingLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [pageSize, setPageSize] = useState(100);

  useEffect(() => {
    setPageInput(String(page));
  }, [page]);
  const [draftFilters, setDraftFilters] = useState<FilterCondition[]>(tab.initialFilters ?? []);
  const [appliedFilters, setAppliedFilters] = useState<FilterCondition[]>(tab.initialFilters ?? []);
  const [showFilters, setShowFilters] = useState((tab.initialFilters?.length ?? 0) > 0);
  const [sorts, setSorts] = useState<SortSpec[]>([]);
  const [viewMode, setViewMode] = useState<"grid" | "form">("grid");
  const [selectedRowIdx, setSelectedRowIdx] = useState(0);

  // Hybrid Edit Mode: default Staged Changes, optional Instant Row-Commit (non-Prod)
  const [instantCommit, setInstantCommit] = useState(false);
  const [stagedUpdates, setStagedUpdates] = useState<Record<number, Record<string, unknown>>>({});
  const [stagedDeletes, setStagedDeletes] = useState<Set<number>>(new Set());
  const [stagedInserts, setStagedInserts] = useState<Record<string, unknown>[]>([]);
  const [editingCell, setEditingCell] = useState<{
    row: number;
    col: string;
    isInsert?: boolean;
  } | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [previewSqlModal, setPreviewSqlModal] = useState<string[] | null>(null);

  // Column visibility, active cell & context menus
  const [hiddenColumns, setHiddenColumns] = useState<Set<string>>(new Set());
  const [activeCell, setActiveCell] = useState<ActiveCell | null>(null);

  const [headerMenu, setHeaderMenu] = useState<{
    x: number;
    y: number;
    vColIdx: number;
  } | null>(null);
  const [cellMenu, setCellMenu] = useState<{
    x: number;
    y: number;
    rowIdx: number;
    vColIdx: number;
    isInsert: boolean;
  } | null>(null);

  const [colWidths, setColWidths] = useState<Record<string, number>>({});

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const prevActiveRowRef = useRef<number>(-1);
  const skipBlurCommitRef = useRef(false);
  const applyingRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const fetchActionRef = useRef<{
    kind: "sort";
    column: string;
    direction: "ASC" | "DESC" | null;
  } | null>(null);

  const fetchData = useCallback(
    async (opts?: { silentActivity?: boolean }) => {
      if (!tab.connectionId || !tab.table) return;
      const seq = ++fetchSeqRef.current;
      const pendingAction = fetchActionRef.current;
      const activityLabel =
        !opts?.silentActivity && pendingAction?.kind === "sort"
          ? pendingAction.direction
            ? `Sorting ${tab.table} by ${pendingAction.column} ${pendingAction.direction}...`
            : `Clearing sort on ${tab.table}...`
          : null;

      setLoading(true);
      setError(null);

      const runFetch = async () => {
        const res = await api.fetchTableData({
          connectionId: tab.connectionId!,
          database: tab.database ?? null,
          schema: tab.schema ?? null,
          table: tab.table!,
          page,
          pageSize,
          filters: appliedFilters,
          sorts,
        });
        if (seq !== fetchSeqRef.current) return;
        setData(res);
        setStagedUpdates({});
        setStagedDeletes(new Set());
        setStagedInserts([]);
        setSelectedRowIdx(0);
        setActiveCell((prev) => {
          if (res.rows.length === 0 || res.columns.length === 0) return null;
          if (!prev) return { isInsert: false, row: 0, colIdx: 0 };
          return {
            isInsert: false,
            row: Math.min(prev.row, res.rows.length - 1),
            colIdx: Math.min(prev.colIdx, res.columns.length - 1),
          };
        });
      };

      try {
        if (activityLabel) {
          await runActivity(activityLabel, runFetch);
        } else {
          await runFetch();
        }
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        const msg = formatApiError(err);
        setError(msg);
        addLog("error", `Fetch ${tab.table} failed: ${msg}`);
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
          setSortingColumn(null);
          setLoadingLabel(null);
          fetchActionRef.current = null;
        }
      }
    },
    [
      tab.connectionId,
      tab.database,
      tab.schema,
      tab.table,
      page,
      pageSize,
      appliedFilters,
      sorts,
      addLog,
      runActivity,
    ]
  );

  const applyDraftFilters = useCallback(() => {
    setPage(1);
    setAppliedFilters(draftFilters.map((f) => ({ ...f })));
  }, [draftFilters]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (!tab.connectionId || !tab.table) return;
    api
      .getTableMetadata(tab.connectionId, tab.table, tab.database, tab.schema)
      .then((m) => setInspectedTableMeta(m))
      .catch(() => {});
  }, [tab.connectionId, tab.database, tab.schema, tab.table, setInspectedTableMeta]);

  // Auto-load databases & schemas for switcher dropdowns
  useEffect(() => {
    if (!tab.connectionId || !connectedIds.has(tab.connectionId)) return;
    if (!databasesByConn[tab.connectionId]) {
      loadDatabases(tab.connectionId);
    }
    if (supportsSchemas && activeDb && !schemasByConnDb[`${tab.connectionId}::${activeDb}`]) {
      loadSchemas(tab.connectionId, activeDb);
    }
  }, [
    tab.connectionId,
    activeDb,
    supportsSchemas,
    connectedIds,
    databasesByConn,
    schemasByConnDb,
    loadDatabases,
    loadSchemas,
  ]);

  // Load fallback table list when table fails to load (e.g., table not found in switched DB)
  useEffect(() => {
    if (!error || !tab.connectionId || !activeDb || !connectedIds.has(tab.connectionId)) return;
    if (availableTables.length === 0) {
      loadObjects(tab.connectionId, activeDb, supportsSchemas ? tab.schema : activeDb);
    }
  }, [
    error,
    tab.connectionId,
    activeDb,
    tab.schema,
    supportsSchemas,
    connectedIds,
    availableTables.length,
    loadObjects,
  ]);

  const rows = data?.rows ?? [];
  const columns = data?.columns ?? [];
  const visibleCols = useMemo(
    () =>
      columns
        .map((col, origIdx) => ({ col, origIdx }))
        .filter(({ col }) => !hiddenColumns.has(col.name)),
    [columns, hiddenColumns]
  );
  const pkCols = useMemo(() => columns.filter((c) => c.isPrimaryKey), [columns]);

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 26,
    overscan: 6,
  });

  const rangeSel = useTableRangeSelection({
    rowCount: rows.length,
    colCount: visibleCols.length,
    scrollContainerRef,
    onScrollToCell: (row) => {
      if (rows.length > 0) {
        rowVirtualizer.scrollToIndex(row, { align: "auto" });
      }
    },
    onActiveCellChange: (coord) => {
      if (coord) {
        setActiveCell({ isInsert: false, row: coord.row, colIdx: coord.col });
        setSelectedRowIdx(coord.row);
      }
    },
  });

  // Reset multi-range when data set changes (page/filter/sort/table)
  useEffect(() => {
    if (rows.length > 0 && visibleCols.length > 0) {
      rangeSel.setSingleCell(0, 0, false);
    } else {
      rangeSel.clearSelection();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const startColumnResize = (e: React.PointerEvent<HTMLDivElement>, colName: string) => {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.currentTarget as HTMLElement).parentElement;
    const startX = e.clientX;
    const startW = colWidths[colName] ?? th?.getBoundingClientRect().width ?? 140;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: PointerEvent) => {
      const nextW = Math.max(60, Math.min(720, Math.round(startW + (ev.clientX - startX))));
      setColWidths((prev) => ({ ...prev, [colName]: nextW }));
    };
    const onUp = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const autoFitColumn = (colName: string, origIdx: number, dataType: string) => {
    let maxLen = colName.length + formatDataType(dataType).length + 4;
    const sample = rows.slice(0, 100);
    for (const r of sample) {
      const val = r[origIdx];
      const str =
        val === null || val === undefined
          ? "NULL"
          : typeof val === "object"
          ? JSON.stringify(val)
          : String(val);
      if (str.length > maxLen) maxLen = str.length;
    }
    const fitted = Math.max(76, Math.min(480, Math.round(maxLen * 7.5 + 32)));
    setColWidths((prev) => ({ ...prev, [colName]: fitted }));
  };

  // Helper to get effective cell value (staged patch or original)
  const getEffectiveValue = useCallback(
    (rowIdx: number, col: ResultColumn, origColIdx: number): unknown => {
      const rowPatch = stagedUpdates[rowIdx];
      if (rowPatch && col.name in rowPatch) return rowPatch[col.name];
      return rows[rowIdx]?.[origColIdx];
    },
    [rows, stagedUpdates]
  );

  // Sync RightInspector (debounced so fast arrow-key repeats stay smooth) & auto-scroll when activeCell changes
  useEffect(() => {
    if (!activeCell || viewMode !== "grid") return;
    if (!activeCell.isInsert && rows[activeCell.row]) {
      setSelectedRowIdx((prev) => (prev === activeCell.row ? prev : activeCell.row));
    }

    if (!activeCell.isInsert && rows.length > 0 && prevActiveRowRef.current !== activeCell.row) {
      rowVirtualizer.scrollToIndex(activeCell.row, { align: "auto" });
    }
    prevActiveRowRef.current = activeCell.isInsert ? -1 : activeCell.row;

    const cellKey = `${activeCell.isInsert ? "ins" : "row"}-${activeCell.row}-${activeCell.colIdx}`;
    const raf = window.requestAnimationFrame(() => {
      const container = scrollContainerRef.current;
      if (!container) return;
      if (activeCell.colIdx === 0 && container.scrollLeft > 0) {
        container.scrollLeft = 0;
      }
      const el = container.querySelector<HTMLElement>(`[data-cell-key="${cellKey}"]`);
      el?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });

    const inspectTimer = window.setTimeout(() => {
      const vCol = visibleCols[activeCell.colIdx];
      if (!vCol) return;
      if (activeCell.isInsert) {
        const ins = stagedInserts[activeCell.row];
        if (ins) {
          setInspectedCell({
            column: vCol.col.name,
            dataType: vCol.col.dataType,
            value: ins[vCol.col.name] ?? null,
          });
        }
      } else if (rows[activeCell.row]) {
        setInspectedCell({
          column: vCol.col.name,
          dataType: vCol.col.dataType,
          value: getEffectiveValue(activeCell.row, vCol.col, vCol.origIdx),
        });
      }
    }, 60);

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(inspectTimer);
    };
  }, [
    activeCell,
    viewMode,
    visibleCols,
    rows,
    stagedInserts,
    getEffectiveValue,
    setInspectedCell,
    rowVirtualizer,
  ]);

  const buildStagedPayloadWith = useCallback(
    (
      insertsArg: Record<string, unknown>[],
      updatesArg: Record<number, Record<string, unknown>>,
      deletesArg: Set<number>
    ): StagedChange[] => {
      const changes: StagedChange[] = [];
      for (const ins of insertsArg) {
        if (Object.keys(ins).length > 0) {
          changes.push({ kind: "insert", values: ins });
        }
      }
      for (const [rowIdxStr, patch] of Object.entries(updatesArg)) {
        const rowIdx = Number(rowIdxStr);
        if (deletesArg.has(rowIdx)) continue;
        if (Object.keys(patch).length === 0) continue;
        const row = rows[rowIdx];
        if (!row) continue;
        const primary_keys: Record<string, unknown> = {};
        const keyCols = pkCols.length > 0 ? pkCols : columns;
        keyCols.forEach((c) => {
          const ci = columns.findIndex((x) => x.name === c.name);
          if (ci >= 0) primary_keys[c.name] = row[ci];
        });
        changes.push({ kind: "update", primary_keys, changes: patch });
      }
      for (const rowIdx of deletesArg) {
        const row = rows[rowIdx];
        if (!row) continue;
        const primary_keys: Record<string, unknown> = {};
        const keyCols = pkCols.length > 0 ? pkCols : columns;
        keyCols.forEach((c) => {
          const ci = columns.findIndex((x) => x.name === c.name);
          if (ci >= 0) primary_keys[c.name] = row[ci];
        });
        changes.push({ kind: "delete", primary_keys });
      }
      return changes;
    },
    [rows, pkCols, columns]
  );

  const buildStagedPayload = useCallback(
    () => buildStagedPayloadWith(stagedInserts, stagedUpdates, stagedDeletes),
    [buildStagedPayloadWith, stagedInserts, stagedUpdates, stagedDeletes]
  );

  const totalStagedCount =
    stagedInserts.length + Object.keys(stagedUpdates).length + stagedDeletes.size;

  const runApplyRequest = useCallback(
    async (changes: StagedChange[], confirmedProduction: boolean) => {
      const affected = await api.applyStagedChanges({
        connectionId: tab.connectionId!,
        database: tab.database ?? null,
        schema: tab.schema ?? null,
        table: tab.table!,
        changes,
        confirmedProduction,
      });
      addLog(
        "success",
        `Applied ${changes.length} change(s) to ${tab.table} (${affected} rows affected)`,
        undefined,
        true
      );
      await fetchData({ silentActivity: true });
    },
    [tab.connectionId, tab.database, tab.schema, tab.table, addLog, fetchData]
  );

  const executeApply = useCallback(
    async (changes: StagedChange[], confirmedProduction = false) => {
      if (!tab.connectionId || !tab.table || changes.length === 0 || applyingRef.current) return;
      applyingRef.current = true;
      setApplying(true);
      setError(null);
      const label = `Applying ${changes.length} change${changes.length === 1 ? "" : "s"} to ${tab.table}...`;
      try {
        await runActivity(label, () => runApplyRequest(changes, confirmedProduction));
      } catch (err) {
        addLog("error", `Apply changes failed: ${formatApiError(err)}`);
        setError(formatApiError(err));
      } finally {
        applyingRef.current = false;
        setApplying(false);
      }
    },
    [tab.connectionId, tab.table, runActivity, runApplyRequest, addLog]
  );

  const applyChangesPayload = useCallback(
    async (changes: StagedChange[]) => {
      if (!tab.connectionId || !tab.table || changes.length === 0 || applyingRef.current) return;
      applyingRef.current = true;
      setApplying(true);
      setError(null);
      const label = `Applying ${changes.length} change${changes.length === 1 ? "" : "s"} to ${tab.table}...`;
      let pendingConfirm: { safetyWarnings: string[]; statements: string[] } | null = null;
      try {
        pendingConfirm = await runActivity(label, async () => {
          const preview = await api.previewStagedChanges({
            connectionId: tab.connectionId!,
            database: tab.database ?? null,
            schema: tab.schema ?? null,
            table: tab.table!,
            changes,
            confirmedProduction: false,
          });
          if (preview.requiresConfirmation) {
            return {
              safetyWarnings: preview.safetyWarnings,
              statements: preview.statements,
            };
          }
          await runApplyRequest(changes, false);
          return null;
        });
      } catch (err) {
        addLog("error", `Apply changes failed: ${formatApiError(err)}`);
        setError(formatApiError(err));
      } finally {
        applyingRef.current = false;
        setApplying(false);
      }
      if (pendingConfirm) {
        const { safetyWarnings, statements } = pendingConfirm;
        openSafetyModal({
          title: `Apply ${changes.length} Change(s) to ${tab.table}`,
          warnings: safetyWarnings,
          sqlPreview: statements.join("\n"),
          onConfirm: () => executeApply(changes, true),
        });
      }
    },
    [
      tab.connectionId,
      tab.database,
      tab.schema,
      tab.table,
      runActivity,
      runApplyRequest,
      addLog,
      openSafetyModal,
      executeApply,
    ]
  );

  const handleApplyChanges = useCallback(async () => {
    const changes = buildStagedPayload();
    if (changes.length === 0) return;
    await applyChangesPayload(changes);
  }, [buildStagedPayload, applyChangesPayload]);

  // Sync dirty status for Unsaved Changes Guard
  useEffect(() => {
    const isDirty = totalStagedCount > 0;
    if (Boolean(tab.dirty) !== isDirty) {
      updateTab(tab.id, { dirty: isDirty });
    }
  }, [totalStagedCount, tab.dirty, tab.id, updateTab]);

  const openCurrentObjectStructure = useCallback(async () => {
    if (!tab.connectionId || !tab.table) return;
    const currentObj = availableTables.find((o) => o.name === tab.table);
    if (currentObj && (currentObj.kind === "view" || currentObj.kind === "materialized_view")) {
      try {
        const ddl = await api.getObjectDdl(
          tab.connectionId,
          currentObj.name,
          currentObj.kind,
          activeDb || undefined,
          tab.schema ?? undefined
        );
        openTab({
          kind: "object_designer",
          title: `Design: ${currentObj.name}`,
          connectionId: tab.connectionId,
          database: activeDb || undefined,
          schema: tab.schema ?? undefined,
          objectKind: currentObj.kind,
          objectName: currentObj.name,
          sql: ddl,
        });
      } catch (err) {
        addLog("error", `Failed to load SQL for ${currentObj.name}: ${formatApiError(err)}`);
      }
      return;
    }
    openTab({
      kind: "designer",
      title: `Design: ${tab.table}`,
      connectionId: tab.connectionId,
      database: activeDb || undefined,
      schema: tab.schema ?? undefined,
      table: tab.table,
      isNewTable: false,
    });
  }, [tab.connectionId, tab.table, tab.schema, activeDb, availableTables, openTab, addLog]);

  // Manual refresh (F5 / Ctrl+R), Ctrl+D Design Table, Ctrl+N Add Record, Ctrl+F Filter focus & File -> Save menu action when this tab is active
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  const addBlankRowRef = useRef<() => void>(() => {});
  const toggleDeleteSelectedRowsRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (activeTabId !== tab.id) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isShortcutHandled(e)) return;
      const mod = e.ctrlKey || e.metaKey;
      const lowerKey = e.key.toLowerCase();

      if (mod && !e.shiftKey && !e.altKey && lowerKey === "f") {
        markShortcutHandled(e);
        setShowFilters(true);
        if (draftFilters.length === 0 && columns.length > 0) {
          setDraftFilters([{ column: columns[0].name, operator: "=", value: "" }]);
        }
        window.requestAnimationFrame(() => {
          filterInputRef.current?.focus();
          filterInputRef.current?.select();
        });
        return;
      }
      if (viewMode === "form" && mod && !e.shiftKey && !e.altKey && lowerKey === "s") {
        if (totalStagedCount > 0) {
          markShortcutHandled(e);
          handleApplyChanges();
        }
        return;
      }
      if (
        !editingCell &&
        (e.key === "F5" || (mod && !e.shiftKey && !e.altKey && lowerKey === "r"))
      ) {
        markShortcutHandled(e);
        fetchData();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      // Navicat-style Ctrl+D -> Open Table / View Structure (Designer)
      if (mod && !e.shiftKey && !e.altKey && lowerKey === "d" && tab.table) {
        markShortcutHandled(e);
        void openCurrentObjectStructure();
        return;
      }

      // Navicat-style Ctrl+N -> Add New Record
      if (mod && !e.shiftKey && !e.altKey && lowerKey === "n" && !isReadOnly) {
        markShortcutHandled(e);
        addBlankRowRef.current();
        return;
      }

      // Navicat-style Ctrl+Delete -> Stage / Undo Delete Active Row
      if (mod && !e.shiftKey && !e.altKey && e.key === "Delete" && !isReadOnly && rows.length > 0) {
        markShortcutHandled(e);
        toggleDeleteSelectedRowsRef.current();
        return;
      }
    };
    const onMenuAction = (e: Event) => {
      const action = (e as CustomEvent<{ action?: string }>).detail?.action;
      if (action === "save" && totalStagedCount > 0) {
        handleApplyChanges();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("dba:menu-action", onMenuAction);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("dba:menu-action", onMenuAction);
    };
  }, [
    activeTabId,
    tab.id,
    tab.table,
    viewMode,
    editingCell,
    isReadOnly,
    rows.length,
    fetchData,
    totalStagedCount,
    handleApplyChanges,
    openCurrentObjectStructure,
    draftFilters.length,
    columns,
  ]);

  const handlePreviewSql = async () => {
    if (!tab.connectionId || !tab.table) return;
    const changes = buildStagedPayload();
    if (changes.length === 0) return;
    try {
      const preview = await api.previewStagedChanges({
        connectionId: tab.connectionId,
        database: tab.database ?? null,
        schema: tab.schema ?? null,
        table: tab.table,
        changes,
        confirmedProduction: false,
      });
      setPreviewSqlModal(preview.statements);
    } catch (err) {
      setError(formatApiError(err));
    }
  };

  // Reset grid state when switching table from error banner
  const resetStateForSwitch = () => {
    setStagedUpdates({});
    setStagedDeletes(new Set());
    setStagedInserts([]);
    setEditingCell(null);
    rangeSel.clearSelection();
    setActiveCell(null);
    setHiddenColumns(new Set());
    setPage(1);
  };

  // Single-cell value mutation (supports NULL and "" explicitly)
  const setCellExplicitValue = useCallback(
    async (rowIdx: number, colName: string, value: unknown, isInsert = false) => {
      if (isReadOnly) return;
      if (isInsert) {
        setStagedInserts((prev) =>
          prev.map((r, i) => (i === rowIdx ? { ...r, [colName]: value } : r))
        );
        return;
      }
      if (stagedDeletes.has(rowIdx)) return;
      const colIdx = columns.findIndex((c) => c.name === colName);
      const original = rows[rowIdx]?.[colIdx];
      if (value === original) {
        // Remove patch if reverting to original
        setStagedUpdates((prev) => {
          const rowPatch = prev[rowIdx];
          if (!rowPatch || !(colName in rowPatch)) return prev;
          const nextRow = { ...rowPatch };
          delete nextRow[colName];
          const next = { ...prev };
          if (Object.keys(nextRow).length === 0) delete next[rowIdx];
          else next[rowIdx] = nextRow;
          return next;
        });
        return;
      }
      if (instantCommit && !isProd) {
        const row = rows[rowIdx];
        if (!row) return;
        const primary_keys: Record<string, unknown> = {};
        const keyCols = pkCols.length > 0 ? pkCols : columns;
        keyCols.forEach((c) => {
          const ci = columns.findIndex((x) => x.name === c.name);
          if (ci >= 0) primary_keys[c.name] = row[ci];
        });
        await executeApply([{ kind: "update", primary_keys, changes: { [colName]: value } }], false);
      } else {
        setStagedUpdates((prev) => ({
          ...prev,
          [rowIdx]: { ...(prev[rowIdx] ?? {}), [colName]: value },
        }));
      }
    },
    [isReadOnly, stagedDeletes, columns, rows, instantCommit, isProd, pkCols, executeApply]
  );

  // Batch set value (NULL or "") on multiple rows & columns
  const batchSetSelectedValue = useCallback(
    (rowIndices: number[], colIndices: number[], value: unknown) => {
      if (isReadOnly || rowIndices.length === 0 || colIndices.length === 0) return;
      setStagedUpdates((prev) => {
        const next = { ...prev };
        for (const rIdx of rowIndices) {
          if (stagedDeletes.has(rIdx) || !rows[rIdx]) continue;
          const existing = { ...(next[rIdx] ?? {}) };
          for (const vColIdx of colIndices) {
            const vCol = visibleCols[vColIdx];
            if (!vCol) continue;
            existing[vCol.col.name] = value;
          }
          next[rIdx] = existing;
        }
        return next;
      });
    },
    [isReadOnly, stagedDeletes, rows, visibleCols]
  );

  const commitCellEdit = useCallback(
    async (
      rowIdx: number,
      colName: string,
      isInsert?: boolean,
      draftOverride?: string
    ) => {
      const draft = draftOverride !== undefined ? draftOverride : editDraft;
      setEditingCell(null);
      if (isInsert) {
        const parsedInsert = draft.toUpperCase() === "NULL" ? null : draft;
        setStagedInserts((prev) =>
          prev.map((r, i) => (i === rowIdx ? { ...r, [colName]: parsedInsert } : r))
        );
        return;
      }

      const colIdx = columns.findIndex((c) => c.name === colName);
      const original = rows[rowIdx]?.[colIdx];
      const parsed = parseInputValue(draft, original);
      if (parsed === original) return;

      await setCellExplicitValue(rowIdx, colName, parsed, false);
    },
    [editDraft, columns, rows, setCellExplicitValue]
  );

  // Atomic commit of currently edited cell + immediate apply to DB (Ctrl+Enter / Ctrl+S in edit mode)
  const commitAndApplyAtomically = useCallback(
    async (rowIdx: number, colName: string, isInsert?: boolean) => {
      if (applyingRef.current) return;
      skipBlurCommitRef.current = true;
      setEditingCell(null);

      let nextInserts = stagedInserts;
      let nextUpdates = stagedUpdates;

      if (isInsert) {
        const parsedInsert = editDraft.toUpperCase() === "NULL" ? null : editDraft;
        nextInserts = stagedInserts.map((r, i) =>
          i === rowIdx ? { ...r, [colName]: parsedInsert } : r
        );
        setStagedInserts(nextInserts);
      } else {
        const colIdx = columns.findIndex((c) => c.name === colName);
        const original = rows[rowIdx]?.[colIdx];
        const parsed = parseInputValue(editDraft, original);
        if (parsed !== original) {
          nextUpdates = {
            ...stagedUpdates,
            [rowIdx]: { ...(stagedUpdates[rowIdx] ?? {}), [colName]: parsed },
          };
          setStagedUpdates(nextUpdates);
        }
      }

      const changes = buildStagedPayloadWith(nextInserts, nextUpdates, stagedDeletes);
      if (changes.length > 0) {
        await applyChangesPayload(changes);
      }
    },
    [
      stagedInserts,
      stagedUpdates,
      stagedDeletes,
      editDraft,
      columns,
      rows,
      buildStagedPayloadWith,
      applyChangesPayload,
    ]
  );

  // Selection helpers (backed by unified useTableRangeSelection)
  const getEffectiveSelection = useCallback((): {
    rowIndices: number[];
    colIndices: number[];
  } => {
    if (rangeSel.selectedIndices.rowIndices.length > 0 && rangeSel.selectedIndices.colIndices.length > 0) {
      return rangeSel.selectedIndices;
    }
    if (activeCell && !activeCell.isInsert && rows[activeCell.row] && visibleCols[activeCell.colIdx]) {
      return { rowIndices: [activeCell.row], colIndices: [activeCell.colIdx] };
    }
    return { rowIndices: [], colIndices: [] };
  }, [rangeSel.selectedIndices, activeCell, rows, visibleCols]);

  const isCellSelected = rangeSel.isCellSelected;
  const hasMultiSelection = rangeSel.hasMultiSelection;

  const selectionStats = useMemo(
    () =>
      rangeSel.computeSelectionStats((r, c) => {
        const vCol = visibleCols[c];
        if (!vCol) return null;
        return getEffectiveValue(r, vCol.col, vCol.origIdx);
      }),
    [rangeSel.computeSelectionStats, visibleCols, getEffectiveValue]
  );

  // Clipboard helpers
  const copyToClipboard = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        addLog("info", `Copied ${label} to clipboard`);
      } catch (err) {
        addLog("error", `Clipboard copy failed: ${String(err)}`);
      }
    },
    [addLog]
  );

  const extractMatrix = useCallback(
    (rowIndices: number[], colIndices: number[]) => {
      const colNames = colIndices
        .map((i) => visibleCols[i]?.col.name)
        .filter((n): n is string => Boolean(n));
      const matrix = rowIndices.map((rIdx) =>
        colIndices.map((vColIdx) => {
          const vCol = visibleCols[vColIdx];
          if (!vCol) return null;
          return getEffectiveValue(rIdx, vCol.col, vCol.origIdx);
        })
      );
      return { colNames, matrix };
    },
    [visibleCols, getEffectiveValue]
  );

  const copySelectionFormatted = useCallback(
    (
      format: "tsv" | "tsv_headers" | "csv" | "json" | "insert_sql",
      overrideRows?: number[],
      overrideCols?: number[]
    ) => {
      const sel =
        overrideRows && overrideCols
          ? { rowIndices: overrideRows, colIndices: overrideCols }
          : getEffectiveSelection();
      if (sel.rowIndices.length === 0 || sel.colIndices.length === 0) return;
      const { colNames, matrix } = extractMatrix(sel.rowIndices, sel.colIndices);
      if (format === "tsv") {
        copyToClipboard(formatTsv(matrix, colNames, false), "selection");
      } else if (format === "tsv_headers") {
        copyToClipboard(formatTsv(matrix, colNames, true), "selection with headers");
      } else if (format === "csv") {
        copyToClipboard(formatCsv(matrix, colNames, true), "selection (CSV)");
      } else if (format === "json") {
        copyToClipboard(formatJson(matrix, colNames), "selection (JSON)");
      } else if (format === "insert_sql") {
        copyToClipboard(
          formatInsertSql(tab.table ?? "table", tab.schema, conn?.engine, matrix, colNames),
          "selection (INSERT SQL)"
        );
      }
    },
    [getEffectiveSelection, extractMatrix, copyToClipboard, tab.table, tab.schema, conn?.engine]
  );

  const pasteClipboardText = useCallback(
    (rawText: string) => {
      if (isReadOnly) {
        addLog("warn", "Table is in Read-Only mode — paste blocked");
        return;
      }
      const matrix = parseClipboardMatrix(rawText);
      if (matrix.length === 0) return;

      const isSingleClipboardVal = matrix.length === 1 && matrix[0].length === 1;

      // Case 1: Active cell is in staged +NEW insert rows
      if (activeCell?.isInsert) {
        const startRow = activeCell.row;
        const startCol = activeCell.colIdx;
        let pastedCount = 0;
        for (let dr = 0; dr < matrix.length; dr++) {
          for (let dc = 0; dc < matrix[dr].length; dc++) {
            if (visibleCols[startCol + dc]) pastedCount++;
          }
        }
        if (pastedCount === 0) return;

        setStagedInserts((prev) => {
          const next = prev.map((r) => ({ ...r }));
          while (next.length < startRow + matrix.length) {
            const blank: Record<string, unknown> = {};
            columns.forEach((c) => {
              if (!c.isPrimaryKey) blank[c.name] = null;
            });
            next.push(blank);
          }
          for (let dr = 0; dr < matrix.length; dr++) {
            const targetRow = next[startRow + dr];
            if (!targetRow) continue;
            const rowVals = matrix[dr];
            for (let dc = 0; dc < rowVals.length; dc++) {
              const vCol = visibleCols[startCol + dc];
              if (!vCol) continue;
              const raw = rowVals[dc];
              targetRow[vCol.col.name] = raw.toUpperCase() === "NULL" ? null : raw;
            }
          }
          return next;
        });

        addLog(
          "info",
          `Pasted ${pastedCount} cell${pastedCount === 1 ? "" : "s"} into new row(s) — press Ctrl+S to apply`,
          undefined,
          true
        );
        return;
      }

      // Case 2: Pasting into existing data rows
      const sel = getEffectiveSelection();
      const startRow =
        sel.rowIndices.length > 0 ? sel.rowIndices[0] : activeCell?.row ?? -1;
      const startCol =
        sel.colIndices.length > 0 ? sel.colIndices[0] : activeCell?.colIdx ?? -1;
      if (startRow < 0 || startCol < 0) return;

      const targets: Array<{ rIdx: number; vColIdx: number; raw: string }> = [];
      if (
        isSingleClipboardVal &&
        (sel.rowIndices.length > 1 || sel.colIndices.length > 1)
      ) {
        const raw = matrix[0][0];
        for (const rIdx of sel.rowIndices) {
          if (rIdx < 0 || rIdx >= rows.length || stagedDeletes.has(rIdx)) continue;
          for (const vColIdx of sel.colIndices) {
            if (!visibleCols[vColIdx]) continue;
            targets.push({ rIdx, vColIdx, raw });
          }
        }
      } else {
        for (let dr = 0; dr < matrix.length; dr++) {
          const rIdx = startRow + dr;
          if (rIdx < 0 || rIdx >= rows.length || stagedDeletes.has(rIdx)) continue;
          const rowVals = matrix[dr];
          for (let dc = 0; dc < rowVals.length; dc++) {
            const vColIdx = startCol + dc;
            if (!visibleCols[vColIdx]) continue;
            targets.push({ rIdx, vColIdx, raw: rowVals[dc] });
          }
        }
      }

      if (targets.length === 0) return;

      setStagedUpdates((prev) => {
        const next = { ...prev };
        for (const { rIdx, vColIdx, raw } of targets) {
          const vCol = visibleCols[vColIdx];
          if (!vCol) continue;
          const original = rows[rIdx]?.[vCol.origIdx];
          const parsed = parseInputValue(raw, original);
          const existing = { ...(next[rIdx] ?? {}) };
          if (parsed === original) {
            delete existing[vCol.col.name];
            if (Object.keys(existing).length === 0) delete next[rIdx];
            else next[rIdx] = existing;
          } else {
            existing[vCol.col.name] = parsed;
            next[rIdx] = existing;
          }
        }
        return next;
      });

      addLog(
        "info",
        `Pasted ${targets.length} cell${targets.length === 1 ? "" : "s"} (staged — press Ctrl+S to apply)`,
        undefined,
        true
      );
    },
    [
      isReadOnly,
      addLog,
      activeCell,
      columns,
      visibleCols,
      getEffectiveSelection,
      rows,
      stagedDeletes,
    ]
  );

  const pasteFromSystemClipboard = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) pasteClipboardText(text);
    } catch (err) {
      addLog("warn", `Clipboard paste failed: ${String(err)}`);
    }
  }, [pasteClipboardText, addLog]);

  // Add / Duplicate Row helpers
  const addBlankRow = useCallback(() => {
    if (isReadOnly) return;
    const blank: Record<string, unknown> = {};
    columns.forEach((c) => {
      if (!c.isPrimaryKey) blank[c.name] = null;
    });
    const nextIdx = stagedInserts.length;
    setStagedInserts((prev) => [...prev, blank]);
    if (visibleCols.length > 0) {
      setActiveCell({ isInsert: true, row: nextIdx, colIdx: 0 });
    }
  }, [isReadOnly, columns, stagedInserts.length, visibleCols.length]);
  addBlankRowRef.current = addBlankRow;
  toggleDeleteSelectedRowsRef.current = () => {
    if (isReadOnly || rows.length === 0) return;
    const sel = getEffectiveSelection();
    const targetRows =
      sel.rowIndices.length > 0 ? sel.rowIndices : [selectedRowIdx];
    setStagedDeletes((prev) => {
      const next = new Set(prev);
      const allMarked = targetRows.every((r) => next.has(r));
      for (const r of targetRows) {
        if (allMarked) next.delete(r);
        else next.add(r);
      }
      return next;
    });
  };

  const duplicateRow = useCallback(
    (rowIdx: number, isInsert: boolean) => {
      if (isReadOnly) return;
      const autoIncSet = new Set(
        (inspectedTableMeta?.columns ?? [])
          .filter((c) => c.isAutoIncrement)
          .map((c) => c.name)
      );
      const copy: Record<string, unknown> = {};
      if (isInsert) {
        const src = stagedInserts[rowIdx];
        if (!src) return;
        columns.forEach((c) => {
          copy[c.name] = c.isPrimaryKey || autoIncSet.has(c.name) ? null : src[c.name] ?? null;
        });
      } else {
        columns.forEach((c, origIdx) => {
          if (c.isPrimaryKey || autoIncSet.has(c.name)) {
            copy[c.name] = null;
          } else {
            copy[c.name] = getEffectiveValue(rowIdx, c, origIdx);
          }
        });
      }
      const nextIdx = stagedInserts.length;
      setStagedInserts((prev) => [...prev, copy]);
      setActiveCell({ isInsert: true, row: nextIdx, colIdx: 0 });
    },
    [isReadOnly, inspectedTableMeta, stagedInserts, columns, getEffectiveValue]
  );

  // Quick Filter helper
  const applyQuickFilter = useCallback(
    (colName: string, val: unknown, exclude: boolean) => {
      const cond: FilterCondition =
        val === null || val === undefined
          ? { column: colName, operator: exclude ? "IS NOT NULL" : "IS NULL", value: "" }
          : {
              column: colName,
              operator: exclude ? "!=" : "=",
              value: formatRawClipboardValue(val),
            };
      const nextFilters = [...appliedFilters, cond];
      setDraftFilters(nextFilters);
      setAppliedFilters(nextFilters);
      setShowFilters(true);
      setPage(1);
    },
    [appliedFilters]
  );

  // Keyboard Grid Movement (Unified across +NEW insert rows and data rows)
  const moveActiveCell = useCallback(
    (dRow: number, dCol: number, wrapCol = false) => {
      const totalCols = visibleCols.length;
      const insertCount = stagedInserts.length;
      const totalRows = insertCount + rows.length;
      if (totalCols === 0 || totalRows === 0) return;

      const curUnifiedRow = activeCell
        ? activeCell.isInsert
          ? activeCell.row
          : insertCount + activeCell.row
        : insertCount > 0
        ? 0
        : insertCount;
      const curCol = activeCell ? activeCell.colIdx : 0;

      let nextRow = curUnifiedRow + dRow;
      let nextCol = curCol + dCol;

      if (wrapCol) {
        if (nextCol >= totalCols) {
          nextCol = 0;
          nextRow += 1;
        } else if (nextCol < 0) {
          nextCol = totalCols - 1;
          nextRow -= 1;
        }
      }

      nextRow = Math.max(0, Math.min(totalRows - 1, nextRow));
      nextCol = Math.max(0, Math.min(totalCols - 1, nextCol));

      if (nextRow < insertCount) {
        rangeSel.clearSelection();
        setActiveCell({ isInsert: true, row: nextRow, colIdx: nextCol });
      } else {
        const dataRow = nextRow - insertCount;
        rangeSel.setSingleCell(dataRow, nextCol, true);
      }
    },
    [visibleCols.length, stagedInserts.length, rows.length, activeCell, rangeSel]
  );

  const startEditingCell = useCallback(
    (target: ActiveCell, initialText?: string) => {
      if (isReadOnly) return;
      if (!target.isInsert && stagedDeletes.has(target.row)) return;
      const vCol = visibleCols[target.colIdx];
      if (!vCol) return;
      skipBlurCommitRef.current = false;
      setEditingCell({ row: target.row, col: vCol.col.name, isInsert: target.isInsert });
      if (initialText !== undefined) {
        setEditDraft(initialText);
      } else if (target.isInsert) {
        const val = stagedInserts[target.row]?.[vCol.col.name];
        setEditDraft(val == null ? "" : String(val));
      } else {
        const val = getEffectiveValue(target.row, vCol.col, vCol.origIdx);
        setEditDraft(val == null ? "" : formatCellValue(val));
      }
    },
    [isReadOnly, stagedDeletes, visibleCols, stagedInserts, getEffectiveValue]
  );

  // Navigation Mode Global Keyboard Listener (scoped strictly to active tab & grid mode)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isShortcutHandled(e)) return;
      if (activeTabId !== tab.id || viewMode !== "grid") return;
      if (previewSqlModal || headerMenu || cellMenu) return;

      const targetEl = e.target as HTMLElement | null;
      const isInInput =
        targetEl &&
        (targetEl.tagName === "INPUT" ||
          targetEl.tagName === "TEXTAREA" ||
          targetEl.tagName === "SELECT" ||
          targetEl.isContentEditable);

      // While editing cell, input's own onKeyDown handles everything
      if (editingCell || isInInput) return;

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;

      // Ctrl+S or Ctrl+Enter -> Apply staged changes
      if (mod && (key.toLowerCase() === "s" || key === "Enter")) {
        if (totalStagedCount > 0) {
          e.preventDefault();
          handleApplyChanges();
        }
        return;
      }

      // Ctrl+C -> Copy raw single cell value or selection block as TSV
      if (mod && key.toLowerCase() === "c") {
        if (activeCell?.isInsert) {
          const vCol = visibleCols[activeCell.colIdx];
          if (vCol) {
            e.preventDefault();
            const val = stagedInserts[activeCell.row]?.[vCol.col.name] ?? null;
            copyToClipboard(formatRawClipboardValue(val), "cell value");
          }
          return;
        }
        const sel = getEffectiveSelection();
        if (sel.rowIndices.length > 0 && sel.colIndices.length > 0) {
          markShortcutHandled(e);
          const withHeaders = e.shiftKey || rangeSel.includesColHeaders;
          if (!withHeaders && sel.rowIndices.length === 1 && sel.colIndices.length === 1) {
            const vCol = visibleCols[sel.colIndices[0]];
            if (vCol) {
              const val = getEffectiveValue(sel.rowIndices[0], vCol.col, vCol.origIdx);
              copyToClipboard(formatRawClipboardValue(val), "cell value");
            }
          } else {
            copySelectionFormatted(
              withHeaders ? "tsv_headers" : "tsv",
              sel.rowIndices,
              sel.colIndices
            );
          }
        }
        return;
      }

      // Ctrl+V -> Paste single value or multi-cell TSV block into grid
      if (mod && !e.shiftKey && !e.altKey && key.toLowerCase() === "v") {
        if (!isReadOnly && (activeCell || rangeSel.selectedCellCount > 0)) {
          e.preventDefault();
          void pasteFromSystemClipboard();
        }
        return;
      }

      // Ctrl+A -> Select all cells in current page
      if (mod && !e.shiftKey && key.toLowerCase() === "a") {
        if (rangeSel.handleGridKeyDown(e)) return;
      }

      // Escape -> Collapse multi-cell block back to anchor cell
      if (key === "Escape") {
        if (rangeSel.handleGridKeyDown(e)) return;
      }

      // Delete / Backspace -> Stage selected cell(s) to NULL (non-read-only)
      if ((key === "Delete" || key === "Backspace") && !mod && !e.altKey) {
        if (!isReadOnly) {
          if (activeCell?.isInsert) {
            const vCol = visibleCols[activeCell.colIdx];
            if (vCol) {
              e.preventDefault();
              setCellExplicitValue(activeCell.row, vCol.col.name, null, true);
            }
            return;
          }
          const sel = getEffectiveSelection();
          if (sel.rowIndices.length > 0 && sel.colIndices.length > 0) {
            e.preventDefault();
            if (sel.rowIndices.length === 1 && sel.colIndices.length === 1) {
              const vCol = visibleCols[sel.colIndices[0]];
              if (vCol && !stagedDeletes.has(sel.rowIndices[0])) {
                setCellExplicitValue(sel.rowIndices[0], vCol.col.name, null, false);
              }
            } else {
              batchSetSelectedValue(sel.rowIndices, sel.colIndices, null);
            }
          }
        }
        return;
      }

      // Ctrl+Shift+D -> Duplicate active row
      if (mod && e.shiftKey && !e.altKey && key.toLowerCase() === "d") {
        if (!isReadOnly && activeCell) {
          e.preventDefault();
          duplicateRow(activeCell.row, activeCell.isInsert);
        }
        return;
      }

      // Ctrl+Shift+N -> Set active cell or selected range to NULL
      if (mod && e.shiftKey && key.toLowerCase() === "n") {
        if (!isReadOnly) {
          const sel = getEffectiveSelection();
          if (hasMultiSelection && sel.rowIndices.length > 0 && sel.colIndices.length > 0) {
            e.preventDefault();
            batchSetSelectedValue(sel.rowIndices, sel.colIndices, null);
          } else if (activeCell) {
            const vCol = visibleCols[activeCell.colIdx];
            if (vCol) {
              e.preventDefault();
              setCellExplicitValue(activeCell.row, vCol.col.name, null, activeCell.isInsert);
            }
          }
        }
        return;
      }

      // Shift+Arrow & Ctrl+Shift+Arrow -> Expand/contract 2D range selection
      if (
        e.shiftKey &&
        !activeCell?.isInsert &&
        (key === "ArrowUp" ||
          key === "ArrowDown" ||
          key === "ArrowLeft" ||
          key === "ArrowRight")
      ) {
        if (rangeSel.handleGridKeyDown(e)) return;
      }

      if (key === "ArrowUp") {
        e.preventDefault();
        moveActiveCell(-1, 0);
        return;
      }
      if (key === "ArrowDown") {
        e.preventDefault();
        moveActiveCell(1, 0);
        return;
      }
      if (key === "ArrowLeft") {
        e.preventDefault();
        moveActiveCell(0, -1);
        return;
      }
      if (key === "ArrowRight") {
        e.preventDefault();
        moveActiveCell(0, 1);
        return;
      }
      if (key === "Tab") {
        e.preventDefault();
        moveActiveCell(0, e.shiftKey ? -1 : 1, true);
        return;
      }
      if (key === "Enter") {
        e.preventDefault();
        moveActiveCell(1, 0);
        return;
      }
      if (key === "F2") {
        if (activeCell) {
          e.preventDefault();
          startEditingCell(activeCell);
        }
        return;
      }

      // Direct printable character starts inline edit on active cell
      if (
        activeCell &&
        !mod &&
        !e.altKey &&
        key.length === 1 &&
        !isReadOnly &&
        (activeCell.isInsert || !stagedDeletes.has(activeCell.row))
      ) {
        e.preventDefault();
        startEditingCell(activeCell, key);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeTabId,
    tab.id,
    viewMode,
    previewSqlModal,
    headerMenu,
    cellMenu,
    editingCell,
    totalStagedCount,
    handleApplyChanges,
    getEffectiveSelection,
    copySelectionFormatted,
    copyToClipboard,
    getEffectiveValue,
    stagedInserts,
    batchSetSelectedValue,
    hasMultiSelection,
    rangeSel,
    activeCell,
    isReadOnly,
    visibleCols,
    setCellExplicitValue,
    duplicateRow,
    moveActiveCell,
    startEditingCell,
    stagedDeletes,
    pasteFromSystemClipboard,
  ]);

  // Native paste event listener (supports Edit -> Paste menu and non-keydown paste triggers)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (activeTabId !== tab.id || viewMode !== "grid") return;
      if (previewSqlModal || headerMenu || cellMenu || editingCell) return;

      const targetEl = e.target as HTMLElement | null;
      const isInInput =
        targetEl &&
        (targetEl.tagName === "INPUT" ||
          targetEl.tagName === "TEXTAREA" ||
          targetEl.tagName === "SELECT" ||
          targetEl.isContentEditable);
      if (isInInput) return;

      const text = e.clipboardData?.getData("text/plain");
      if (!text) return;

      e.preventDefault();
      pasteClipboardText(text);
    };

    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [
    activeTabId,
    tab.id,
    viewMode,
    previewSqlModal,
    headerMenu,
    cellMenu,
    editingCell,
    pasteClipboardText,
  ]);

  // Edit-mode input keyboard handler
  const handleEditInputKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    rowIdx: number,
    colName: string,
    isInsert: boolean
  ) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && (e.key === "Enter" || e.key.toLowerCase() === "s")) {
      e.preventDefault();
      e.stopPropagation();
      commitAndApplyAtomically(rowIdx, colName, isInsert);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      skipBlurCommitRef.current = true;
      setEditingCell(null);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      skipBlurCommitRef.current = true;
      commitCellEdit(rowIdx, colName, isInsert);
      moveActiveCell(1, 0);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      skipBlurCommitRef.current = true;
      commitCellEdit(rowIdx, colName, isInsert);
      moveActiveCell(-1, 0);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      skipBlurCommitRef.current = true;
      commitCellEdit(rowIdx, colName, isInsert);
      moveActiveCell(1, 0);
      return;
    }
    if (mod && e.key === "ArrowLeft") {
      e.preventDefault();
      e.stopPropagation();
      skipBlurCommitRef.current = true;
      commitCellEdit(rowIdx, colName, isInsert);
      moveActiveCell(0, -1);
      return;
    }
    if (mod && e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      skipBlurCommitRef.current = true;
      commitCellEdit(rowIdx, colName, isInsert);
      moveActiveCell(0, 1);
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      skipBlurCommitRef.current = true;
      commitCellEdit(rowIdx, colName, isInsert);
      moveActiveCell(0, e.shiftKey ? -1 : 1, true);
    }
  };

  const toggleSort = (colName: string) => {
    if (applyingRef.current) return;
    const existing = sorts.find((s) => s.column === colName);
    const nextDir: "ASC" | "DESC" | null = !existing
      ? "ASC"
      : existing.direction === "ASC"
      ? "DESC"
      : null;
    fetchActionRef.current = { kind: "sort", column: colName, direction: nextDir };
    setSortingColumn(colName);
    setLoadingLabel(nextDir ? `Sorting by ${colName} ${nextDir}...` : `Clearing sort on ${colName}...`);
    setSorts(nextDir ? [{ column: colName, direction: nextDir }] : []);
  };

  const setColumnSort = (colName: string, direction: "ASC" | "DESC" | null) => {
    if (applyingRef.current) return;
    if (!direction && !sorts.some((s) => s.column === colName)) return;
    if (
      direction &&
      sorts.length === 1 &&
      sorts[0].column === colName &&
      sorts[0].direction === direction
    ) {
      return;
    }
    fetchActionRef.current = { kind: "sort", column: colName, direction };
    setSortingColumn(colName);
    setLoadingLabel(direction ? `Sorting by ${colName} ${direction}...` : `Clearing sort on ${colName}...`);
    if (!direction) {
      setSorts((prev) => prev.filter((s) => s.column !== colName));
    } else {
      setSorts([{ column: colName, direction }]);
    }
  };

  // Column header mouse selection handlers
  const handleHeaderMouseDown = (e: React.MouseEvent, vColIdx: number) => {
    rangeSel.handleColHeaderMouseDown(e, vColIdx);
  };

  const handleHeaderMouseEnter = (vColIdx: number) => {
    rangeSel.handleColHeaderMouseEnter(vColIdx);
  };

  const handleHeaderContextMenu = (e: React.MouseEvent, vColIdx: number) => {
    e.preventDefault();
    setCellMenu(null);
    rangeSel.handleColHeaderContextMenu(vColIdx);
    setHeaderMenu({ x: e.clientX, y: e.clientY, vColIdx });
  };

  // Cell mouse selection & context menu handlers
  const handleCellMouseDown = (
    e: React.MouseEvent,
    rowIdx: number,
    vColIdx: number
  ) => {
    if (e.button !== 0) return;
    setSelectedRowIdx(rowIdx);
    rangeSel.handleCellMouseDown(e, rowIdx, vColIdx);
  };

  const handleCellMouseEnter = (rowIdx: number, vColIdx: number) => {
    rangeSel.handleCellMouseEnter(rowIdx, vColIdx);
  };

  const handleCellContextMenu = (
    e: React.MouseEvent,
    rowIdx: number,
    vColIdx: number,
    isInsert: boolean
  ) => {
    e.preventDefault();
    setHeaderMenu(null);
    if (isInsert) {
      rangeSel.clearSelection();
      setActiveCell({ isInsert: true, row: rowIdx, colIdx: vColIdx });
    } else {
      rangeSel.handleCellContextMenu(rowIdx, vColIdx);
      setSelectedRowIdx(rowIdx);
    }
    setCellMenu({ x: e.clientX, y: e.clientY, rowIdx, vColIdx, isInsert });
  };

  const totalPages = data?.totalCount ? Math.max(1, Math.ceil(data.totalCount / pageSize)) : 1;
  const envDotClass =
    conn?.environment === "production"
      ? "bg-red-500"
      : conn?.environment === "staging"
      ? "bg-amber-400"
      : "bg-emerald-500";

  return (
    <div className="h-full flex flex-col bg-[var(--surface-canvas)] text-xs">
      {/* Top Toolbar — View, Filter, Staged Actions & Read-Only Context */}
      <div className="h-9 px-2.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between gap-2 shrink-0 select-none">
        <div className="flex items-center gap-1.5 min-w-0">
          <Button
            type="button"
            variant={showFilters || appliedFilters.length > 0 ? "secondary" : "outline"}
            size="sm"
            onClick={() => {
              setShowFilters((prev) => {
                const next = !prev;
                if (next && draftFilters.length === 0 && columns.length > 0) {
                  setDraftFilters([{ column: columns[0].name, operator: "=", value: "" }]);
                }
                return next;
              });
            }}
            className={
              showFilters || appliedFilters.length > 0
                ? "border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                : ""
            }
          >
            <Filter className="w-3.5 h-3.5" />
            <span>Filter</span>
            {appliedFilters.length > 0 && (
              <span className="px-1 rounded-full bg-[var(--accent)] text-white text-[10px] font-semibold tabular-nums">
                {appliedFilters.length}
              </span>
            )}
          </Button>

          {/* Neutral-Modern Grid / Form SegmentedControl */}
          <SegmentedControl
            size="xs"
            value={viewMode}
            onValueChange={(v) => setViewMode(v as "grid" | "form")}
            options={[
              { value: "grid", label: "Grid", icon: <LayoutGrid className="w-3 h-3" /> },
              { value: "form", label: "Form", icon: <List className="w-3 h-3" /> },
            ]}
          />

          {/* Instant Row-Commit Toggle (Non-Prod Only) */}
          {!isReadOnly && !isProd && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setInstantCommit((v) => !v)}
              title="Toggle Instant Row-Commit Mode"
              className={
                instantCommit
                  ? "border-[var(--status-warning)]/50 bg-[var(--status-warning-subtle)] text-[var(--status-warning-text)]"
                  : "text-[var(--text-secondary)]"
              }
            >
              <Zap className="w-3 h-3" />
              {instantCommit ? "Instant Commit" : "Staged Mode"}
            </Button>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              openTab({
                kind: "import_export",
                title: `Export: ${tab.table ?? "Table"}`,
                connectionId: tab.connectionId,
                database: activeDb || undefined,
                schema: tab.schema,
                table: tab.table,
                wizardMode: "export",
              })
            }
            title="Export Table Data (CSV / JSON / SQL / Excel)"
          >
            <Download className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
            Export
          </Button>

          {hiddenColumns.size > 0 && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setHiddenColumns(new Set())}
              title="Restore all hidden columns"
              className="border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]"
            >
              <Eye className="w-3.5 h-3.5" />
              Show All ({hiddenColumns.size} hidden)
            </Button>
          )}
        </div>

        {/* Right: Staged Changes Pill + Read-Only Context Badge */}
        <div className="flex items-center gap-1.5 min-w-0 shrink-0">
          {applying && totalStagedCount === 0 && (
            <div className="inline-flex items-center gap-1.5 h-6 px-2 rounded-[var(--radius-xs)] border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)] text-[11px] font-medium">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>Saving...</span>
            </div>
          )}
          {totalStagedCount > 0 && (
            <div className="flex items-center gap-1.5 pr-1.5 border-r border-[var(--border-subtle)]">
              <Badge variant="warning" className="tabular-nums">
                {totalStagedCount} staged
              </Badge>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={applying}
                onClick={handlePreviewSql}
              >
                <Code2 className="w-3 h-3" />
                Preview SQL
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={applying}
                onClick={() => {
                  setStagedUpdates({});
                  setStagedDeletes(new Set());
                  setStagedInserts([]);
                }}
              >
                <RotateCcw className="w-3 h-3" />
                Discard
              </Button>
              <Button
                type="button"
                size="xs"
                loading={applying}
                onClick={handleApplyChanges}
              >
                {!applying && <Save className="w-3 h-3" />}
                {applying ? "Applying..." : "Apply (Ctrl+S)"}
              </Button>
            </div>
          )}

          {/* Read-Only Context Badge */}
          <div
            title={`${conn?.name ?? "Connection"}${activeDb ? ` · ${activeDb}` : ""}${
              tab.schema && tab.schema !== activeDb ? `.${tab.schema}` : ""
            }`}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-xs text-[var(--text-secondary)] max-w-[300px]"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${envDotClass}`}
              title={`Environment: ${conn?.environment ?? "local"}`}
            />
            <span className="font-medium text-[var(--text-primary)] truncate">
              {conn?.name ?? "Unknown"}
            </span>
            {activeDb && (
              <>
                <span className="text-[var(--text-muted)]">·</span>
                <span className="font-mono text-[var(--text-secondary)] truncate">
                  {activeDb}
                  {tab.schema && tab.schema !== activeDb ? `.${tab.schema}` : ""}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Visual Filter Builder (Manual Apply via Enter or Apply Button) */}
      {showFilters && (
        <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] space-y-1.5">
          {draftFilters.map((f, idx) => (
            <div key={idx} className="flex items-center gap-1.5">
              <Select
                value={f.column}
                onValueChange={(val) =>
                  setDraftFilters((prev) =>
                    prev.map((x, i) => (i === idx ? { ...x, column: val } : x))
                  )
                }
              >
                <SelectTrigger size="sm" className="w-44 font-mono">
                  <SelectValue placeholder="Column" />
                </SelectTrigger>
                <SelectContent>
                  {columns.map((c) => (
                    <SelectItem key={c.name} value={c.name}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={f.operator}
                onValueChange={(val) =>
                  setDraftFilters((prev) =>
                    prev.map((x, i) => (i === idx ? { ...x, operator: val } : x))
                  )
                }
              >
                <SelectTrigger size="sm" className="w-32 font-mono">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FILTER_OPS.map((op) => (
                    <SelectItem key={op} value={op}>
                      {op}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {f.operator !== "IS NULL" && f.operator !== "IS NOT NULL" && (
                <Input
                  ref={idx === 0 ? filterInputRef : undefined}
                  inputSize="sm"
                  mono
                  value={f.value ?? ""}
                  onChange={(e) =>
                    setDraftFilters((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x))
                    )
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      applyDraftFilters();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      e.currentTarget.blur();
                      if (appliedFilters.length === 0) {
                        setShowFilters(false);
                      }
                    }
                  }}
                  placeholder={f.operator === "IN" ? "1, 2, 3" : "Value... (Enter to apply)"}
                  className="w-52"
                />
              )}
              {f.operator === "BETWEEN" && (
                <Input
                  inputSize="sm"
                  mono
                  value={f.value2 ?? ""}
                  onChange={(e) =>
                    setDraftFilters((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, value2: e.target.value } : x))
                    )
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      applyDraftFilters();
                    }
                  }}
                  placeholder="End value..."
                  className="w-40"
                />
              )}
              <button
                type="button"
                onClick={() => setDraftFilters((prev) => prev.filter((_, i) => i !== idx))}
                aria-label="Remove condition"
                className="p-1 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--status-danger-text)] hover:bg-[var(--status-danger-subtle)] transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
          <div className="flex items-center gap-1.5 pt-0.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() =>
                setDraftFilters((prev) => [
                  ...prev,
                  { column: columns[0]?.name ?? "", operator: "=", value: "" },
                ])
              }
            >
              <Plus className="w-3 h-3" /> Add Condition
            </Button>
            <Button type="button" size="xs" onClick={applyDraftFilters}>
              <Check className="w-3 h-3" /> Apply Filter
            </Button>
            {(draftFilters.length > 0 || appliedFilters.length > 0) && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  setDraftFilters([]);
                  setAppliedFilters([]);
                  setPage(1);
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="px-3 py-2 bg-[var(--status-danger-subtle)] border-b border-[var(--status-danger)]/30 text-[var(--status-danger-text)] font-mono flex flex-wrap items-center justify-between gap-2">
          <span>{error}</span>
          {availableTables.length > 0 && (
            <div className="flex items-center gap-1.5 text-[var(--text-primary)] font-sans">
              <span className="text-[0.75rem] text-[var(--text-secondary)]">
                Switch table in {activeDb}:
              </span>
              <Select
                value=""
                onValueChange={(val) => {
                  if (!val) return;
                  resetStateForSwitch();
                  updateTab(tab.id, {
                    table: val,
                    title: val,
                  });
                }}
              >
                <SelectTrigger size="xs" className="w-44 font-mono">
                  <SelectValue placeholder="Select table..." />
                </SelectTrigger>
                <SelectContent>
                  {availableTables.map((t) => (
                    <SelectItem key={t.name} value={t.name}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      )}

      {/* Indeterminate Processing Bar (Apply / Sort / Fetch) */}
      {(applying || loading) && (
        <div
          role="progressbar"
          aria-label={
            applying
              ? "Applying staged changes"
              : loadingLabel ?? "Loading table data"
          }
          className="h-[2px] w-full overflow-hidden bg-[var(--accent-subtle)] shrink-0"
        >
          <div className="h-full bg-[var(--accent)] dba-activity-bar" />
        </div>
      )}

      {/* Main Content: Grid View or Form View */}
      {viewMode === "grid" ? (
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-auto relative select-none scroll-pl-11 scroll-pt-8 [contain:layout_style]"
        >
          <table className="w-max min-w-full border-separate border-spacing-0 text-left">
            <thead className="sticky top-0 z-20 bg-[var(--surface-elevated)]">
              <tr>
                <th
                  onClick={() => rangeSel.selectAll()}
                  title="Select all cells (Ctrl+A)"
                  className="sticky left-0 z-30 w-11 px-2 py-1.5 text-right text-[0.72rem] font-semibold text-[var(--text-muted)] bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] border-b border-b-[var(--border-default)] border-r border-[var(--border-subtle)] cursor-pointer select-none"
                >
                  #
                </th>
                {visibleCols.map(({ col, origIdx }, vColIdx) => {
                  const sort = sorts.find((s) => s.column === col.name);
                  const isColSel = rangeSel.selectedCols.has(vColIdx);
                  const isColHighlight = rangeSel.isColHighlighted(vColIdx);
                  const customW = colWidths[col.name];
                  return (
                    <th
                      key={col.name}
                      data-grid-col-header=""
                      data-col={vColIdx}
                      style={
                        customW
                          ? { width: customW, minWidth: customW, maxWidth: customW }
                          : undefined
                      }
                      onMouseDown={(e) => handleHeaderMouseDown(e, vColIdx)}
                      onMouseEnter={() => handleHeaderMouseEnter(vColIdx)}
                      onDoubleClick={() => toggleSort(col.name)}
                      onContextMenu={(e) => handleHeaderContextMenu(e, vColIdx)}
                      className={`relative px-2.5 py-1.5 font-semibold border-b border-b-[var(--border-default)] border-r border-[var(--border-subtle)] cursor-pointer whitespace-nowrap select-none ${
                        isColSel
                          ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                          : isColHighlight
                          ? "text-[var(--text-primary)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--accent)]"
                          : "text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5 pr-1">
                        <div className="flex items-center gap-1.5 min-w-0 truncate">
                          {col.isPrimaryKey && (
                            <span className="text-[0.65rem] px-1 rounded bg-[var(--status-warning-subtle)] text-[var(--status-warning-text)] font-semibold shrink-0">
                              PK
                            </span>
                          )}
                          <span className="truncate">{col.name}</span>
                          <span className="text-[0.68rem] font-normal text-[var(--text-muted)] shrink-0">
                            {formatDataType(col.dataType)}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={applying}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSort(col.name);
                          }}
                          title={
                            loading && sortingColumn === col.name
                              ? `Sorting by ${col.name}...`
                              : sort
                              ? `Sorted ${sort.direction} (click to toggle)`
                              : `Sort by ${col.name}`
                          }
                          aria-label={
                            loading && sortingColumn === col.name
                              ? `Sorting by ${col.name}`
                              : sort
                              ? `Sorted ${col.name} ${sort.direction}`
                              : `Sort by ${col.name}`
                          }
                          className={`p-0.5 rounded hover:bg-[var(--surface-active)] shrink-0 cursor-pointer transition-colors disabled:opacity-40 ${
                            loading && sortingColumn === col.name
                              ? "bg-[var(--accent-subtle)] text-[var(--accent-text)] opacity-100"
                              : sort
                              ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                              : "text-[var(--text-muted)] opacity-60 hover:opacity-100"
                          }`}
                        >
                          {loading && sortingColumn === col.name ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : sort ? (
                            sort.direction === "ASC" ? (
                              <ArrowUp className="w-3 h-3" />
                            ) : (
                              <ArrowDown className="w-3 h-3" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                      <div
                        data-col-resize=""
                        onPointerDown={(e) => startColumnResize(e, col.name)}
                        onMouseDown={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          autoFitColumn(col.name, origIdx, col.dataType);
                        }}
                        title="Drag to resize • Double-click to auto-fit"
                        className="absolute top-0 right-0 w-1.5 h-full cursor-col-resize hover:bg-indigo-500/60"
                      />
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody
              className={
                applying
                  ? "opacity-60 pointer-events-none transition-opacity"
                  : loading
                  ? "opacity-65 transition-opacity"
                  : undefined
              }
            >
              {/* Staged Inserts (Green) */}
              {stagedInserts.map((ins, iIdx) => (
                <tr
                  key={`ins-${iIdx}`}
                  className="bg-emerald-500/15 border-b border-emerald-500/30"
                >
                  <td className="sticky left-0 z-10 px-2 py-1 text-[0.72rem] text-emerald-400 bg-[var(--surface-panel)] border-r border-zinc-800/40 font-mono">
                    +NEW
                  </td>
                  {visibleCols.map(({ col }, vColIdx) => {
                    const isEditing =
                      editingCell?.isInsert &&
                      editingCell.row === iIdx &&
                      editingCell.col === col.name;
                    const isActive =
                      activeCell?.isInsert &&
                      activeCell.row === iIdx &&
                      activeCell.colIdx === vColIdx;
                    const val = ins[col.name];
                    return (
                      <td
                        key={col.name}
                        data-cell-key={`ins-${iIdx}-${vColIdx}`}
                        onClick={() => {
                          rangeSel.clearSelection();
                          setActiveCell({ isInsert: true, row: iIdx, colIdx: vColIdx });
                        }}
                        onDoubleClick={() =>
                          startEditingCell({ isInsert: true, row: iIdx, colIdx: vColIdx })
                        }
                        onContextMenu={(e) => handleCellContextMenu(e, iIdx, vColIdx, true)}
                        className={`px-2.5 py-1 border-r border-zinc-800/40 font-mono max-w-[260px] truncate ${
                          isActive ? "ring-2 ring-inset ring-emerald-500" : ""
                        }`}
                      >
                        {isEditing ? (
                          <input
                            autoFocus
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            onBlur={() => {
                              if (skipBlurCommitRef.current) {
                                skipBlurCommitRef.current = false;
                                return;
                              }
                              commitCellEdit(iIdx, col.name, true);
                            }}
                            onKeyDown={(e) => handleEditInputKeyDown(e, iIdx, col.name, true)}
                            className="w-full bg-[var(--surface-canvas)] text-zinc-900 dark:text-zinc-100 px-1 py-0.5 rounded border border-emerald-500 focus:outline-none select-text"
                          />
                        ) : (
                          <span className={val == null ? "text-zinc-500 italic" : ""}>
                            {formatCellValue(val)}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}

              {/* Virtualized Data Rows */}
              {rowVirtualizer.getVirtualItems().length > 0 && (
                <tr style={{ height: `${rowVirtualizer.getVirtualItems()[0].start}px` }} />
              )}
              {rowVirtualizer.getVirtualItems().map((vRow) => {
                const rowIdx = vRow.index;
                const row = rows[rowIdx];
                const isDeleted = stagedDeletes.has(rowIdx);
                const rowPatch = stagedUpdates[rowIdx];
                return (
                  <tr
                    key={vRow.key}
                    onClick={() => setSelectedRowIdx(rowIdx)}
                    className={`border-b border-[var(--border-subtle)] ${
                      isDeleted
                        ? "bg-[var(--status-danger-subtle)] line-through text-[var(--status-danger-text)]"
                        : rowIdx % 2 === 1
                        ? "bg-[var(--surface-panel)]/45 hover:bg-[var(--surface-hover)]/60"
                        : "hover:bg-[var(--surface-hover)]/60"
                    }`}
                  >
                    <td
                      data-grid-row-header=""
                      data-row={rowIdx}
                      onMouseDown={(e) => rangeSel.handleRowHeaderMouseDown(e, rowIdx)}
                      onMouseEnter={() => rangeSel.handleRowHeaderMouseEnter(rowIdx)}
                      className={`sticky left-0 z-10 w-11 px-2 py-0.5 h-[26px] text-right text-[0.72rem] border-b border-b-[var(--border-subtle)] border-r border-[var(--border-subtle)] font-mono tabular-nums cursor-pointer select-none ${
                        rangeSel.selectedRows.has(rowIdx)
                          ? "bg-[var(--accent-surface)] text-[var(--accent-text)] font-semibold"
                          : rangeSel.isRowHighlighted(rowIdx)
                          ? "bg-[var(--surface-elevated)] text-[var(--text-primary)] font-medium"
                          : "text-[var(--text-muted)] bg-[var(--surface-panel)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      <div className="flex items-center justify-end gap-1.5">
                        {(isDeleted || (rowPatch && Object.keys(rowPatch).length > 0)) && (
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              isDeleted
                                ? "bg-[var(--status-danger)]"
                                : "bg-[var(--status-warning)]"
                            }`}
                            title={isDeleted ? "Staged for deletion" : "Staged edit"}
                          />
                        )}
                        <span>{(page - 1) * pageSize + rowIdx + 1}</span>
                      </div>
                    </td>
                    {visibleCols.map(({ col, origIdx }, vColIdx) => {
                      const hasPatch = rowPatch && col.name in rowPatch;
                      const cellVal = hasPatch ? rowPatch[col.name] : row[origIdx];
                      const isEditing =
                        !editingCell?.isInsert &&
                        editingCell?.row === rowIdx &&
                        editingCell?.col === col.name;
                      const isActive =
                        (!activeCell?.isInsert &&
                          activeCell?.row === rowIdx &&
                          activeCell?.colIdx === vColIdx) ||
                        rangeSel.isCellFocus(rowIdx, vColIdx);
                      const inSelection = isCellSelected(rowIdx, vColIdx);
                      const edgeClasses = rangeSel.getCellEdgeClasses(rowIdx, vColIdx);
                      const isBoolCell =
                        typeof cellVal === "boolean" ||
                        (isBooleanDataType(col.dataType) &&
                          (cellVal === null ||
                            cellVal === undefined ||
                            cellVal === 0 ||
                            cellVal === 1 ||
                            cellVal === "true" ||
                            cellVal === "false"));
                      const isNumericCell =
                        !isBoolCell &&
                        cellVal !== null &&
                        cellVal !== undefined &&
                        (typeof cellVal === "number" || isNumericDataType(col.dataType));

                      const customW = colWidths[col.name];
                      return (
                        <td
                          key={col.name}
                          data-cell-key={`row-${rowIdx}-${vColIdx}`}
                          data-grid-cell=""
                          data-row={rowIdx}
                          data-col={vColIdx}
                          style={
                            customW
                              ? { width: customW, minWidth: customW, maxWidth: customW }
                              : undefined
                          }
                          onMouseDown={(e) => handleCellMouseDown(e, rowIdx, vColIdx)}
                          onMouseEnter={() => handleCellMouseEnter(rowIdx, vColIdx)}
                          onDoubleClick={() => {
                            if (isReadOnly || isDeleted) return;
                            startEditingCell({ isInsert: false, row: rowIdx, colIdx: vColIdx });
                          }}
                          onContextMenu={(e) =>
                            handleCellContextMenu(e, rowIdx, vColIdx, false)
                          }
                          className={`px-2.5 py-0.5 h-[26px] border-b border-b-[var(--border-subtle)] border-r border-[var(--border-subtle)] font-mono truncate select-none ${
                            customW ? "" : "max-w-[300px]"
                          } ${isNumericCell ? "text-right tabular-nums" : ""} ${
                            hasPatch
                              ? "bg-[var(--status-warning-subtle)] text-[var(--status-warning-text)]"
                              : inSelection
                              ? "bg-[var(--accent-subtle)]"
                              : ""
                          } ${edgeClasses} ${isActive ? "ring-[1.5px] ring-inset ring-[var(--accent)]" : ""}`}
                        >
                          {isEditing ? (
                            <input
                              autoFocus
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              onBlur={() => {
                                if (skipBlurCommitRef.current) {
                                  skipBlurCommitRef.current = false;
                                  return;
                                }
                                commitCellEdit(rowIdx, col.name, false);
                              }}
                              onKeyDown={(e) =>
                                handleEditInputKeyDown(e, rowIdx, col.name, false)
                              }
                              className="w-full bg-[var(--surface-input)] text-[var(--text-primary)] px-1 py-0.5 rounded-[var(--radius-xs)] border border-[var(--border-focus)] focus:outline-none select-text"
                            />
                          ) : isBoolCell ? (
                            <div className="flex items-center justify-between gap-1.5">
                              <label
                                onClick={(e) => e.stopPropagation()}
                                onDoubleClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1.5 cursor-pointer select-none"
                              >
                                <Checkbox
                                  disabled={isReadOnly || isDeleted}
                                  checked={cellVal === true || cellVal === 1 || cellVal === "true"}
                                  onCheckedChange={(v) => {
                                    const nextBool = v === true;
                                    const originalVal = row[origIdx];
                                    const typedVal =
                                      typeof originalVal === "number"
                                        ? nextBool
                                          ? 1
                                          : 0
                                        : nextBool;
                                    setCellExplicitValue(rowIdx, col.name, typedVal, false);
                                  }}
                                />
                                {cellVal === null || cellVal === undefined ? (
                                  <span className="px-1 rounded bg-[var(--surface-elevated)] text-[var(--text-muted)] italic text-[0.7rem]">
                                    (Null)
                                  </span>
                                ) : (
                                  <span className="text-[0.72rem] text-[var(--text-secondary)]">
                                    {cellVal === true || cellVal === 1 || cellVal === "true"
                                      ? "true"
                                      : "false"}
                                  </span>
                                )}
                              </label>
                            </div>
                          ) : (
                            <div
                              className={`flex items-center gap-1.5 ${
                                isNumericCell ? "justify-end" : "justify-between"
                              }`}
                            >
                              {cellVal === null || cellVal === undefined ? (
                                <span className="px-1 rounded bg-zinc-500/15 text-zinc-400 italic text-[0.7rem]">
                                  (Null)
                                </span>
                              ) : (
                                <span className="truncate">{formatCellValue(cellVal)}</span>
                              )}
                              {/* Foreign Key Jump */}
                              {col.fkTarget && cellVal != null && (
                                <button
                                  title={`Jump to ${col.fkTarget.table}.${col.fkTarget.column} = ${cellVal}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openTab({
                                      kind: "table",
                                      title: `${col.fkTarget!.table} (${col.fkTarget!.column}=${cellVal})`,
                                      connectionId: tab.connectionId,
                                      database: tab.database,
                                      schema: col.fkTarget!.schema ?? tab.schema,
                                      table: col.fkTarget!.table,
                                      initialFilters: [
                                        {
                                          column: col.fkTarget!.column,
                                          operator: "=",
                                          value: String(cellVal),
                                        },
                                      ],
                                    });
                                  }}
                                  className="shrink-0 text-indigo-500 dark:text-indigo-400 hover:text-indigo-400"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        /* Form View (Single Row Vertical Inspector/Editor) */
        <div className="flex-1 overflow-auto p-4 max-w-2xl">
          {rows[selectedRowIdx] ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
                <span className="font-semibold">
                  Row {(page - 1) * pageSize + selectedRowIdx + 1} of {rows.length}
                </span>
                <div className="flex gap-1">
                  <button
                    disabled={selectedRowIdx <= 0}
                    onClick={() => setSelectedRowIdx((i) => Math.max(0, i - 1))}
                    className="h-6 px-2 rounded border border-zinc-700 disabled:opacity-40"
                  >
                    Prev Row
                  </button>
                  <button
                    disabled={selectedRowIdx >= rows.length - 1}
                    onClick={() =>
                      setSelectedRowIdx((i) => Math.min(rows.length - 1, i + 1))
                    }
                    className="h-6 px-2 rounded border border-zinc-700 disabled:opacity-40"
                  >
                    Next Row
                  </button>
                </div>
              </div>
              {columns.map((col, idx) => {
                const patched = stagedUpdates[selectedRowIdx]?.[col.name];
                const val = patched !== undefined ? patched : rows[selectedRowIdx][idx];
                return (
                  <div key={col.name} className="grid grid-cols-3 gap-3 items-start">
                    <div className="pt-1.5">
                      <div className="font-medium text-zinc-800 dark:text-zinc-200">
                        {col.name}
                      </div>
                      <div className="text-[0.72rem] text-zinc-500">{col.dataType}</div>
                    </div>
                    <textarea
                      rows={String(val ?? "").length > 60 ? 3 : 1}
                      disabled={isReadOnly}
                      value={val == null ? "" : formatCellValue(val)}
                      placeholder="NULL"
                      onChange={(e) => {
                        const nextVal = parseInputValue(e.target.value, rows[selectedRowIdx][idx]);
                        setStagedUpdates((prev) => ({
                          ...prev,
                          [selectedRowIdx]: {
                            ...(prev[selectedRowIdx] ?? {}),
                            [col.name]: nextVal,
                          },
                        }));
                      }}
                      className="col-span-2 p-1.5 rounded bg-[var(--surface-panel)] border border-[var(--border-strong)] font-mono text-xs"
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-zinc-500">No rows to display</div>
          )}
        </div>
      )}

      {/* Column Header Right-Click Context Menu */}
      {headerMenu && (() => {
        const colIndices = Array.from(rangeSel.selectedCols)
          .filter((i) => i >= 0 && i < visibleCols.length)
          .sort((a, b) => a - b);
        const targetVCol = visibleCols[headerMenu.vColIdx];
        if (!targetVCol) return null;
        const selectedColNames = colIndices.map((i) => visibleCols[i].col.name);
        const allRowIndices = rows.map((_, i) => i);
        const plural = selectedColNames.length > 1;

        return (
          <ContextMenu
            x={headerMenu.x}
            y={headerMenu.y}
            onClose={() => setHeaderMenu(null)}
            className="w-60"
          >
            <button
              onClick={() => {
                copyToClipboard(selectedColNames.join(", "), "column name(s)");
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-zinc-400" />
              Copy Column Name{plural ? `s (${selectedColNames.length})` : ""}
            </button>
            <button
              onClick={() => {
                copyToClipboard(selectedColNames.join("\n"), "column name(s) (newline)");
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-zinc-400" />
              Copy Column Name{plural ? "s" : ""} (Newline)
            </button>

            <div className="my-1 border-t border-[var(--border-subtle)]" />

            <button
              onClick={() => {
                copySelectionFormatted("tsv", allRowIndices, colIndices);
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
            >
              Copy Selected
            </button>
            <button
              onClick={() => {
                copySelectionFormatted("tsv_headers", allRowIndices, colIndices);
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
            >
              Copy Selected with Headers
            </button>
            <button
              onClick={() => {
                copySelectionFormatted("csv", allRowIndices, colIndices);
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
            >
              Copy Selected as CSV
            </button>
            <button
              onClick={() => {
                copySelectionFormatted("json", allRowIndices, colIndices);
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
            >
              Copy Selected as JSON
            </button>
            <button
              onClick={() => {
                copySelectionFormatted("insert_sql", allRowIndices, colIndices);
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
            >
              Copy Selected as INSERT SQL
            </button>

            <div className="my-1 border-t border-[var(--border-subtle)]" />

            <button
              disabled={isReadOnly || rows.length === 0}
              onClick={() => {
                batchSetSelectedValue(allRowIndices, colIndices, null);
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40"
            >
              Set Selected Cells to <span className="font-mono text-zinc-400">NULL</span>
            </button>
            <button
              disabled={isReadOnly || rows.length === 0}
              onClick={() => {
                batchSetSelectedValue(allRowIndices, colIndices, "");
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40"
            >
              Set Selected Cells to Empty String <span className="font-mono text-zinc-400">("")</span>
            </button>

            <div className="my-1 border-t border-[var(--border-subtle)]" />

            <button
              onClick={() => {
                setColumnSort(targetVCol.col.name, "ASC");
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <ArrowUp className="w-3.5 h-3.5 text-zinc-400" /> Sort Ascending
            </button>
            <button
              onClick={() => {
                setColumnSort(targetVCol.col.name, "DESC");
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <ArrowDown className="w-3.5 h-3.5 text-zinc-400" /> Sort Descending
            </button>
            <button
              onClick={() => {
                setColumnSort(targetVCol.col.name, null);
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
            >
              Clear Sort
            </button>
            <button
              onClick={() => {
                setDraftFilters((prev) => [
                  ...prev,
                  { column: targetVCol.col.name, operator: "=", value: "" },
                ]);
                setShowFilters(true);
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <Filter className="w-3.5 h-3.5 text-zinc-400" /> Filter by Column
            </button>

            <div className="my-1 border-t border-[var(--border-subtle)]" />

            <button
              disabled={visibleCols.length - selectedColNames.length < 1}
              onClick={() => {
                setHiddenColumns((prev) => {
                  const next = new Set(prev);
                  selectedColNames.forEach((n) => next.add(n));
                  return next;
                });
                rangeSel.clearSelection();
                setHeaderMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 flex items-center gap-2"
            >
              <EyeOff className="w-3.5 h-3.5 text-zinc-400" />
              Hide Selected Column{plural ? "s" : ""}
            </button>
            {hiddenColumns.size > 0 && (
              <button
                onClick={() => {
                  setHiddenColumns(new Set());
                  setHeaderMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] text-indigo-400 flex items-center gap-2"
              >
                <Eye className="w-3.5 h-3.5" /> Show All Columns ({hiddenColumns.size})
              </button>
            )}
          </ContextMenu>
        );
      })()}

      {/* Cell & Row Right-Click Context Menu */}
      {cellMenu && (() => {
        const vCol = visibleCols[cellMenu.vColIdx];
        if (!vCol) return null;
        const { col, origIdx } = vCol;
        const isInsert = cellMenu.isInsert;
        const isDeleted = !isInsert && stagedDeletes.has(cellMenu.rowIdx);
        const hasPatch =
          !isInsert && Boolean(stagedUpdates[cellMenu.rowIdx] && col.name in stagedUpdates[cellMenu.rowIdx]);
        const cellVal = isInsert
          ? stagedInserts[cellMenu.rowIdx]?.[col.name] ?? null
          : getEffectiveValue(cellMenu.rowIdx, col, origIdx);
        const multiActive = !isInsert && hasMultiSelection;
        const sel = getEffectiveSelection();
        const allVisibleColIndices = visibleCols.map((_, i) => i);

        return (
          <ContextMenu
            x={cellMenu.x}
            y={cellMenu.y}
            onClose={() => setCellMenu(null)}
            className="w-60"
          >
            {/* Value Actions */}
            <button
              disabled={isReadOnly || isDeleted}
              onClick={() => {
                if (multiActive) {
                  batchSetSelectedValue(sel.rowIndices, sel.colIndices, null);
                } else {
                  setCellExplicitValue(cellMenu.rowIdx, col.name, null, isInsert);
                }
                setCellMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40"
            >
              {multiActive ? "Set Selected Cells to " : "Set to "}
              <span className="font-mono text-zinc-400">NULL</span>
            </button>
            <button
              disabled={isReadOnly || isDeleted}
              onClick={() => {
                if (multiActive) {
                  batchSetSelectedValue(sel.rowIndices, sel.colIndices, "");
                } else {
                  setCellExplicitValue(cellMenu.rowIdx, col.name, "", isInsert);
                }
                setCellMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40"
            >
              {multiActive ? "Set Selected Cells to " : "Set to Empty String "}
              <span className="font-mono text-zinc-400">("")</span>
            </button>
            <button
              disabled={isReadOnly || isDeleted}
              onClick={() => {
                startEditingCell({
                  isInsert,
                  row: cellMenu.rowIdx,
                  colIdx: cellMenu.vColIdx,
                });
                setCellMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 flex items-center gap-2"
            >
              <Edit3 className="w-3.5 h-3.5 text-zinc-400" /> Edit Cell
            </button>
            {hasPatch && (
              <button
                onClick={() => {
                  setStagedUpdates((prev) => {
                    const rowPatch = prev[cellMenu.rowIdx];
                    if (!rowPatch) return prev;
                    const nextRow = { ...rowPatch };
                    delete nextRow[col.name];
                    const next = { ...prev };
                    if (Object.keys(nextRow).length === 0) delete next[cellMenu.rowIdx];
                    else next[cellMenu.rowIdx] = nextRow;
                    return next;
                  });
                  setCellMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] text-amber-400 flex items-center gap-2"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Undo Cell Change
              </button>
            )}

            <div className="my-1 border-t border-[var(--border-subtle)]" />

            {/* Copy Actions */}
            <button
              onClick={() => {
                copyToClipboard(formatRawClipboardValue(cellVal), "cell value");
                setCellMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-zinc-400" /> Copy Cell Value
            </button>
            {!isReadOnly && (
              <button
                onClick={() => {
                  setCellMenu(null);
                  void pasteFromSystemClipboard();
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
              >
                <ClipboardPaste className="w-3.5 h-3.5 text-indigo-400" /> Paste (Ctrl+V)
              </button>
            )}
            <button
              onClick={() => {
                copyToClipboard(col.name, "column name");
                setCellMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
            >
              Copy Column Name
            </button>
            {multiActive && (
              <>
                <button
                  onClick={() => {
                    copySelectionFormatted("tsv");
                    setCellMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
                >
                  Copy Selected
                </button>
                <button
                  onClick={() => {
                    copySelectionFormatted("tsv_headers");
                    setCellMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
                >
                  Copy Selected with Headers
                </button>
                <button
                  onClick={() => {
                    copySelectionFormatted("csv");
                    setCellMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
                >
                  Copy Selected as CSV
                </button>
                <button
                  onClick={() => {
                    copySelectionFormatted("json");
                    setCellMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
                >
                  Copy Selected as JSON
                </button>
                <button
                  onClick={() => {
                    copySelectionFormatted("insert_sql");
                    setCellMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
                >
                  Copy Selected as INSERT SQL
                </button>
              </>
            )}
            {!isInsert && (
              <>
                <button
                  onClick={() => {
                    copySelectionFormatted("json", [cellMenu.rowIdx], allVisibleColIndices);
                    setCellMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
                >
                  Copy Row as JSON
                </button>
                <button
                  onClick={() => {
                    copySelectionFormatted(
                      "insert_sql",
                      [cellMenu.rowIdx],
                      allVisibleColIndices
                    );
                    setCellMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
                >
                  Copy Row as INSERT SQL
                </button>
                <button
                  onClick={() => {
                    copySelectionFormatted("tsv", [cellMenu.rowIdx], allVisibleColIndices);
                    setCellMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
                >
                  Copy Row
                </button>
              </>
            )}

            {/* Quick Filter & FK Jump */}
            {!isInsert && (
              <>
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  onClick={() => {
                    applyQuickFilter(col.name, cellVal, false);
                    setCellMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
                >
                  <Filter className="w-3.5 h-3.5 text-zinc-400" /> Filter by This Value
                </button>
                <button
                  onClick={() => {
                    applyQuickFilter(col.name, cellVal, true);
                    setCellMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)]"
                >
                  Exclude This Value
                </button>
                {col.fkTarget && cellVal != null && (
                  <button
                    onClick={() => {
                      openTab({
                        kind: "table",
                        title: `${col.fkTarget!.table} (${col.fkTarget!.column}=${cellVal})`,
                        connectionId: tab.connectionId,
                        database: tab.database,
                        schema: col.fkTarget!.schema ?? tab.schema,
                        table: col.fkTarget!.table,
                        initialFilters: [
                          {
                            column: col.fkTarget!.column,
                            operator: "=",
                            value: String(cellVal),
                          },
                        ],
                      });
                      setCellMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] text-indigo-400 flex items-center gap-2 truncate"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      Jump to {col.fkTarget.table}.{col.fkTarget.column} = {String(cellVal)}
                    </span>
                  </button>
                )}
              </>
            )}

            <div className="my-1 border-t border-[var(--border-subtle)]" />

            {/* Row Actions */}
            <button
              disabled={isReadOnly}
              onClick={() => {
                addBlankRow();
                setCellMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 flex items-center gap-2"
            >
              <Plus className="w-3.5 h-3.5 text-emerald-400" /> Add Row
            </button>
            <button
              disabled={isReadOnly}
              onClick={() => {
                duplicateRow(cellMenu.rowIdx, isInsert);
                setCellMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40"
            >
              Duplicate Row
            </button>
            {isInsert ? (
              <button
                disabled={isReadOnly}
                onClick={() => {
                  setStagedInserts((prev) => prev.filter((_, idx) => idx !== cellMenu.rowIdx));
                  setCellMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-red-500/15 text-red-400 disabled:opacity-40 flex items-center gap-2"
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove New Row
              </button>
            ) : (
              <button
                disabled={isReadOnly}
                onClick={() => {
                  setStagedDeletes((prev) => {
                    const next = new Set(prev);
                    if (next.has(cellMenu.rowIdx)) next.delete(cellMenu.rowIdx);
                    else next.add(cellMenu.rowIdx);
                    return next;
                  });
                  setCellMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-red-500/15 text-red-400 disabled:opacity-40 flex items-center gap-2"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {isDeleted ? "Undo Delete Row" : "Delete Row"}
              </button>
            )}
          </ContextMenu>
        );
      })()}

      {/* Bottom Record Edit & Pagination Bar */}
      <div className="min-h-9 px-2.5 py-1 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-[var(--text-secondary)] shrink-0 select-none">
        {/* Left: Unified + / - / ✓ / ✕ / ↻ Record Controls */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <div className="flex items-center gap-1 shrink-0">
            {!isReadOnly && (
              <>
                <button
                  type="button"
                  onClick={addBlankRow}
                  title="Add Record (Ctrl+N)"
                  aria-label="Add Record"
                  className="h-7 w-7 shrink-0 flex items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] text-[var(--status-success-text)] transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={rows.length === 0}
                  onClick={() => {
                    setStagedDeletes((prev) => {
                      const next = new Set(prev);
                      if (next.has(selectedRowIdx)) next.delete(selectedRowIdx);
                      else next.add(selectedRowIdx);
                      return next;
                    });
                  }}
                  title="Delete Selected Record (Ctrl+Del)"
                  aria-label="Delete Selected Record"
                  className="h-7 w-7 shrink-0 flex items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-card)] hover:bg-[var(--status-danger-subtle)] text-[var(--status-danger-text)] disabled:opacity-35 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={totalStagedCount === 0 || applying}
                  onClick={handleApplyChanges}
                  title={applying ? "Applying changes..." : "Apply Staged Changes (Ctrl+S)"}
                  aria-label="Apply Staged Changes"
                  className="h-7 w-7 shrink-0 flex items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-card)] hover:bg-[var(--status-success-subtle)] text-[var(--status-success-text)] disabled:opacity-35 transition-colors cursor-pointer"
                >
                  {applying ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-text)]" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  disabled={totalStagedCount === 0 || applying}
                  onClick={() => {
                    setStagedUpdates({});
                    setStagedDeletes(new Set());
                    setStagedInserts([]);
                  }}
                  title="Discard Changes"
                  aria-label="Discard Changes"
                  className="h-7 w-7 shrink-0 flex items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] disabled:opacity-35 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            <button
              type="button"
              disabled={applying}
              onClick={() => fetchData()}
              title="Refresh (F5 / Ctrl+R)"
              aria-label="Refresh Data"
              className="h-7 w-7 shrink-0 flex items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
          <span className="text-[var(--text-muted)] tabular-nums inline-flex items-center gap-1.5 whitespace-nowrap">
            {applying ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-[var(--accent-text)] shrink-0" />
                <span className="text-[var(--accent-text)] font-medium">
                  Applying changes...
                </span>
              </>
            ) : loading ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-[var(--accent-text)] shrink-0" />
                <span className="text-[var(--accent-text)] font-medium">
                  {loadingLabel ?? "Loading..."}
                </span>
              </>
            ) : data ? (
              `${rows.length} rows${
                data.totalCount != null ? ` / ${data.totalCount.toLocaleString()}` : ""
              } • ${data.executionMs}ms`
            ) : (
              "Ready"
            )}
          </span>
          <SelectionStatsPill stats={selectionStats} />
        </div>

        {/* Right: Pagination */}
        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
          <Select
            value={String(pageSize)}
            onValueChange={(val) => {
              setPageSize(Number(val));
              setPage(1);
            }}
          >
            <SelectTrigger size="xs" className="w-28 tabular-nums">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="100">100 / page</SelectItem>
              <SelectItem value="500">500 / page</SelectItem>
              <SelectItem value="1000">1000 / page</SelectItem>
            </SelectContent>
          </Select>
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage(1)}
            title="First Page"
            className="p-1 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
          >
            <ChevronsLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            title="Previous Page"
            className="p-1 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = parseInt(pageInput, 10);
              if (Number.isFinite(parsed)) {
                const clamped = Math.max(1, Math.min(totalPages, parsed));
                setPage(clamped);
                setPageInput(String(clamped));
              } else {
                setPageInput(String(page));
              }
            }}
            className="flex items-center gap-1 font-mono tabular-nums"
          >
            <span className="text-[var(--text-muted)]">Page</span>
            <input
              type="text"
              inputMode="numeric"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ""))}
              onBlur={() => {
                const parsed = parseInt(pageInput, 10);
                if (Number.isFinite(parsed)) {
                  const clamped = Math.max(1, Math.min(totalPages, parsed));
                  setPage(clamped);
                  setPageInput(String(clamped));
                } else {
                  setPageInput(String(page));
                }
              }}
              aria-label="Page number"
              className="w-12 h-6 px-1.5 text-center rounded-[var(--radius-xs)] bg-[var(--surface-input)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-focus)] focus:shadow-[var(--ring-focus)]"
            />
            <span className="text-[var(--text-muted)]">/ {totalPages}</span>
          </form>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            title="Next Page"
            className="p-1 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage(totalPages)}
            title="Last Page"
            className="p-1 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
          >
            <ChevronsRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Last Executed SQL Bar */}
      {data?.statement && (
        <div className="h-6 px-2.5 border-t border-[var(--border-subtle)] bg-[var(--surface-canvas)] flex items-center justify-between gap-2 text-[0.72rem] text-[var(--text-muted)] shrink-0">
          <div
            onClick={() => copyToClipboard(data.statement, "Last Executed SQL")}
            title="Click to copy Last Executed SQL"
            className="flex items-center gap-1.5 min-w-0 cursor-pointer hover:text-[var(--text-primary)] transition-colors"
          >
            <Code2 className="w-3 h-3 shrink-0 text-[var(--accent-text)]" />
            <span className="font-mono truncate">{data.statement.replace(/\s+/g, " ")}</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => copyToClipboard(data.statement, "Last Executed SQL")}
              title="Copy SQL"
              className="px-1.5 py-0.5 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
            >
              <Copy className="w-3 h-3" />
              Copy
            </button>
            <button
              type="button"
              onClick={() =>
                openTab({
                  kind: "query",
                  title: `${tab.table ?? "Query"}.sql`,
                  connectionId: tab.connectionId,
                  database: activeDb || undefined,
                  schema: tab.schema,
                  sql: data.statement,
                })
              }
              title="Open SQL in Query Editor"
              className="px-1.5 py-0.5 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] text-[var(--accent-text)] flex items-center gap-1 cursor-pointer"
            >
              <FileCode2 className="w-3 h-3" />
              Query Editor
            </button>
          </div>
        </div>
      )}

      {/* Preview SQL Dialog */}
      <Dialog
        open={Boolean(previewSqlModal)}
        onOpenChange={(open) => {
          if (!open) setPreviewSqlModal(null);
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              Staged Changes SQL Preview ({previewSqlModal?.length ?? 0} statements)
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            <CodePreview
              code={(previewSqlModal ?? []).join("\n")}
              language="SQL"
              maxHeightClassName="max-h-80"
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPreviewSqlModal(null)}>
              Close
            </Button>
            <Button
              size="sm"
              loading={applying}
              onClick={() => {
                setPreviewSqlModal(null);
                handleApplyChanges();
              }}
            >
              {applying ? "Applying..." : "Apply Now"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
