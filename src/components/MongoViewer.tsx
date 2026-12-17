import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isShortcutHandled, markShortcutHandled } from "../lib/keyboardShortcuts";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Braces,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Edit3,
  Layers,
  ListTree,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Table2,
  Trash2,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import {
  formatCsv,
  formatJson,
  formatRawClipboardValue,
  formatTsv,
} from "../lib/gridFormatters";
import { api, formatApiError } from "../lib/tauri";
import {
  Badge,
  Button,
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
  Textarea,
} from "@/components/ui";
import { useTableRangeSelection } from "../hooks/useTableRangeSelection";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import { ContextMenu } from "./ContextMenu";
import { SelectionStatsPill } from "./SelectionStatsPill";
import type { MongoDocChange } from "../types/dba";

const JsonTreeNode: React.FC<{
  label: string;
  value: unknown;
  depth?: number;
}> = ({ label, value, depth = 0 }) => {
  const [open, setOpen] = useState(depth < 2);
  const isObject = value !== null && typeof value === "object";
  const isArray = Array.isArray(value);

  if (!isObject) {
    let colorClass = "text-[var(--text-primary)]";
    if (value === null || value === undefined) colorClass = "text-[var(--text-muted)] italic";
    else if (typeof value === "string") colorClass = "text-[var(--status-success-text)]";
    else if (typeof value === "number") colorClass = "text-[var(--status-info-text)]";
    else if (typeof value === "boolean") colorClass = "text-[var(--status-warning-text)]";

    return (
      <div
        style={{ paddingLeft: depth * 14 }}
        className="py-0.5 font-mono text-xs flex items-baseline gap-1.5"
      >
        <span className="text-[var(--accent-text)] shrink-0">{label}:</span>
        <span className={`${colorClass} break-all`}>
          {typeof value === "string" ? `"${value}"` : String(value)}
        </span>
      </div>
    );
  }

  const entries = isArray
    ? (value as unknown[]).map((v, i) => [String(i), v] as [string, unknown])
    : Object.entries(value as Record<string, unknown>);

  // Compact display for MongoDB Extended JSON ($oid, $date)
  if (!isArray && entries.length === 1 && (entries[0][0] === "$oid" || entries[0][0] === "$date")) {
    const tag = entries[0][0] === "$oid" ? "ObjectId" : "ISODate";
    return (
      <div
        style={{ paddingLeft: depth * 14 }}
        className="py-0.5 font-mono text-xs flex items-baseline gap-1.5"
      >
        <span className="text-indigo-400 shrink-0">{label}:</span>
        <span className="text-purple-400">
          {tag}("{String(entries[0][1])}")
        </span>
      </div>
    );
  }

  return (
    <div style={{ paddingLeft: depth * 14 }} className="font-mono text-xs">
      <button
        onClick={() => setOpen((v) => !v)}
        className="py-0.5 flex items-center gap-1 hover:bg-zinc-200/50 dark:hover:bg-zinc-800/70 rounded px-1 -ml-1"
      >
        {open ? (
          <ChevronDown className="w-3 h-3 text-zinc-500" />
        ) : (
          <ChevronRight className="w-3 h-3 text-zinc-500" />
        )}
        <span className="text-indigo-400">{label}</span>
        <span className="text-zinc-500">
          {isArray ? `[${entries.length}]` : `{${entries.length} fields}`}
        </span>
      </button>
      {open && (
        <div className="border-l border-[var(--border-subtle)] ml-1.5">
          {entries.map(([k, v]) => (
            <JsonTreeNode key={k} label={k} value={v} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  );
};

function formatFlatCell(val: unknown): string {
  if (val === null || val === undefined) return "null";
  if (typeof val === "object") {
    const obj = val as Record<string, unknown>;
    if ("$oid" in obj) return `ObjectId(${obj.$oid})`;
    if ("$date" in obj) return String(obj.$date);
    return JSON.stringify(val);
  }
  return String(val);
}

export const MongoViewer: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
  const {
    connections,
    connectedIds,
    databasesByConn,
    objectsByKey,
    activeTabId,
    connectTo,
    loadDatabases,
    loadObjects,
    updateTab,
    openTab,
    openSafetyModal,
    setInspectedCell,
    addLog,
    runActivity,
  } = useWorkbenchStore();

  const mongoConnections = useMemo(
    () => connections.filter((c) => c.engine === "mongodb"),
    [connections]
  );
  const conn = connections.find((c) => c.id === tab.connectionId);
  const isProd = conn?.environment === "production";
  const isReadOnly = conn?.readOnly ?? false;
  const database = tab.database ?? conn?.database ?? "admin";
  const collection = tab.collection ?? tab.table ?? "";
  const dbs = tab.connectionId ? databasesByConn[tab.connectionId] ?? [] : [];
  const availableCollections = useMemo(() => {
    if (!tab.connectionId || !database) return [];
    const objs =
      objectsByKey[`${tab.connectionId}::${database}::`] ??
      objectsByKey[`${tab.connectionId}::${database}::${database}`] ??
      [];
    return objs.filter((o) => o.kind === "collection");
  }, [objectsByKey, tab.connectionId, database]);
  const [switchingDb, setSwitchingDb] = useState(false);

  const [docs, setDocs] = useState<Record<string, unknown>[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [executionMs, setExecutionMs] = useState(0);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [sortingColumn, setSortingColumn] = useState<string | null>(null);
  const [loadingLabel, setLoadingLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<"tree" | "json" | "table">("tree");
  const [filterInput, setFilterInput] = useState("{}");
  const [sortInput, setSortInput] = useState("");
  const [appliedFilter, setAppliedFilter] = useState("{}");
  const [appliedSort, setAppliedSort] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Staged Document Edits
  const [instantCommit, setInstantCommit] = useState(false);
  const [stagedInserts, setStagedInserts] = useState<Record<string, unknown>[]>([]);
  const [stagedUpdates, setStagedUpdates] = useState<Record<number, Record<string, unknown>>>({});
  const [stagedDeletes, setStagedDeletes] = useState<Set<number>>(new Set());

  // Document Editor Modal (for editing or adding a document)
  const [editorModal, setEditorModal] = useState<{
    mode: "insert" | "edit";
    rowIdx?: number;
    rawJson: string;
  } | null>(null);
  const [previewOpsModal, setPreviewOpsModal] = useState<string | null>(null);
  const [tableMenu, setTableMenu] = useState<{
    x: number;
    y: number;
    rowIdx: number;
    colIdx: number;
  } | null>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const applyingRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const fetchActionRef = useRef<{
    kind: "sort";
    column: string;
    direction: "ASC" | "DESC" | null;
  } | null>(null);

  const parsedSort = useMemo((): { column: string; direction: "ASC" | "DESC" } | null => {
    const raw = appliedSort.trim();
    if (!raw) return null;
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        const entries = Object.entries(obj as Record<string, unknown>);
        if (entries.length > 0) {
          const [col, dir] = entries[0];
          if (dir === 1 || dir === "asc" || dir === "ASC") return { column: col, direction: "ASC" };
          if (dir === -1 || dir === "desc" || dir === "DESC") return { column: col, direction: "DESC" };
        }
      }
    } catch {
      // ignore invalid JSON while typing
    }
    return null;
  }, [appliedSort]);

  const fetchDocs = useCallback(
    async (opts?: { silentActivity?: boolean }) => {
      if (!tab.connectionId || !collection) return;
      const seq = ++fetchSeqRef.current;
      const pendingAction = fetchActionRef.current;
      const activityLabel =
        !opts?.silentActivity && pendingAction?.kind === "sort"
          ? pendingAction.direction
            ? `Sorting ${collection} by ${pendingAction.column} ${pendingAction.direction}...`
            : `Clearing sort on ${collection}...`
          : null;

      setLoading(true);
      setError(null);

      const runFetch = async () => {
        const res = await api.mongoFetchDocuments({
          connectionId: tab.connectionId!,
          database,
          collection,
          filterJson: appliedFilter.trim() || "{}",
          sortJson: appliedSort.trim() || null,
          projectionJson: null,
          page,
          pageSize,
        });
        if (seq !== fetchSeqRef.current) return;
        setDocs(res.documents);
        setTotalCount(res.totalCount);
        setExecutionMs(res.executionMs);
        setStagedInserts([]);
        setStagedUpdates({});
        setStagedDeletes(new Set());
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
        addLog("error", `Fetch ${collection} failed: ${msg}`);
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
      database,
      collection,
      appliedFilter,
      appliedSort,
      page,
      pageSize,
      addLog,
      runActivity,
    ]
  );

  const toggleColumnSort = useCallback(
    (col: string) => {
      if (applyingRef.current) return;
      const nextDir: "ASC" | "DESC" | null =
        parsedSort?.column !== col
          ? "ASC"
          : parsedSort.direction === "ASC"
          ? "DESC"
          : null;
      const nextSortJson = nextDir
        ? JSON.stringify({ [col]: nextDir === "ASC" ? 1 : -1 })
        : "";
      fetchActionRef.current = { kind: "sort", column: col, direction: nextDir };
      setSortingColumn(col);
      setLoadingLabel(nextDir ? `Sorting by ${col} ${nextDir}...` : `Clearing sort on ${col}...`);
      setSortInput(nextSortJson);
      setAppliedSort(nextSortJson);
      setPage(1);
    },
    [parsedSort]
  );

  const applyFilterAndFind = useCallback(() => {
    const nextFilter = filterInput.trim() || "{}";
    const nextSort = sortInput.trim();
    const unchanged = nextFilter === appliedFilter && nextSort === appliedSort && page === 1;
    setAppliedFilter(nextFilter);
    setAppliedSort(nextSort);
    setPage(1);
    if (unchanged) {
      fetchDocs();
    }
  }, [filterInput, sortInput, appliedFilter, appliedSort, page, fetchDocs]);

  useEffect(() => {
    fetchDocs();
  }, [fetchDocs]);

  // Ensure database list is loaded for the active connection
  useEffect(() => {
    if (!tab.connectionId) return;
    if (connectedIds.has(tab.connectionId) && !databasesByConn[tab.connectionId]) {
      loadDatabases(tab.connectionId);
    }
  }, [tab.connectionId, connectedIds, databasesByConn, loadDatabases]);

  // Load collections list when there is an error or empty result
  useEffect(() => {
    if (!tab.connectionId || !database || !connectedIds.has(tab.connectionId)) return;
    if (error && availableCollections.length === 0) {
      loadObjects(tab.connectionId, database);
    }
  }, [error, tab.connectionId, database, connectedIds, availableCollections.length, loadObjects]);

  const envDotClass =
    conn?.environment === "production"
      ? "bg-red-500"
      : conn?.environment === "staging"
      ? "bg-amber-400"
      : "bg-emerald-500";

  const flatColumns = useMemo(() => {
    const keys = new Set<string>();
    docs.forEach((d) => Object.keys(d).forEach((k) => keys.add(k)));
    const arr = Array.from(keys).sort();
    const idIdx = arr.indexOf("_id");
    if (idIdx > 0) {
      arr.splice(idIdx, 1);
      arr.unshift("_id");
    }
    return arr;
  }, [docs]);

  const rangeSel = useTableRangeSelection({
    rowCount: docs.length,
    colCount: flatColumns.length,
    scrollContainerRef: tableScrollRef,
    onActiveCellChange: (coord) => {
      if (coord) {
        const doc = stagedUpdates[coord.row] ?? docs[coord.row];
        const col = flatColumns[coord.col];
        if (doc && col) {
          setInspectedCell({
            column: col,
            dataType: "bson",
            value: doc[col],
          });
        }
      }
    },
  });

  useEffect(() => {
    rangeSel.clearSelection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, viewMode]);

  const tableSelectionStats = useMemo(
    () =>
      viewMode === "table"
        ? rangeSel.computeSelectionStats((r, c) => {
            const doc = stagedUpdates[r] ?? docs[r];
            const col = flatColumns[c];
            return doc && col ? doc[col] ?? null : null;
          })
        : null,
    [viewMode, rangeSel.computeSelectionStats, stagedUpdates, docs, flatColumns]
  );

  const copyMongoText = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        addLog("info", `Copied ${label} to clipboard`, undefined, true);
      } catch (err) {
        addLog("warn", `Clipboard copy failed: ${String(err)}`);
      }
    },
    [addLog]
  );

  const copyMongoSelection = useCallback(
    (format: "tsv" | "tsv_headers" | "csv" | "json") => {
      const { rowIndices, colIndices } = rangeSel.selectedIndices;
      if (rowIndices.length === 0 || colIndices.length === 0) return;

      if (format === "tsv" && rowIndices.length === 1 && colIndices.length === 1) {
        const doc = stagedUpdates[rowIndices[0]] ?? docs[rowIndices[0]];
        const col = flatColumns[colIndices[0]];
        const val = doc && col ? doc[col] : null;
        copyMongoText(formatRawClipboardValue(val), "cell value");
        return;
      }

      const colNames = colIndices.map((c) => flatColumns[c] ?? `col_${c}`);
      const matrix = rowIndices.map((r) => {
        const doc = stagedUpdates[r] ?? docs[r];
        return colIndices.map((c) => {
          const col = flatColumns[c];
          return doc && col ? doc[col] ?? null : null;
        });
      });

      if (format === "tsv") {
        copyMongoText(formatTsv(matrix, colNames, false), "selection");
      } else if (format === "tsv_headers") {
        copyMongoText(formatTsv(matrix, colNames, true), "selection with headers");
      } else if (format === "csv") {
        copyMongoText(formatCsv(matrix, colNames, true), "selection (CSV)");
      } else if (format === "json") {
        copyMongoText(formatJson(matrix, colNames), "selection (JSON)");
      }
    },
    [rangeSel.selectedIndices, stagedUpdates, docs, flatColumns, copyMongoText]
  );

  // Scoped keyboard navigation & 2D range selection in Table View
  useEffect(() => {
    if (activeTabId !== tab.id || viewMode !== "table") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (editorModal || previewOpsModal || tableMenu) return;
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
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "c") {
        if (rangeSel.selectedCellCount > 0) {
          e.preventDefault();
          copyMongoSelection(
            e.shiftKey || rangeSel.includesColHeaders ? "tsv_headers" : "tsv"
          );
        }
        return;
      }
      rangeSel.handleGridKeyDown(e);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeTabId,
    tab.id,
    viewMode,
    editorModal,
    previewOpsModal,
    tableMenu,
    rangeSel,
    copyMongoSelection,
  ]);

  const buildChanges = useCallback((): MongoDocChange[] => {
    const changes: MongoDocChange[] = [];
    for (const ins of stagedInserts) {
      changes.push({ kind: "insert", document: ins });
    }
    for (const [idxStr, doc] of Object.entries(stagedUpdates)) {
      const idx = Number(idxStr);
      if (stagedDeletes.has(idx)) continue;
      const orig = docs[idx];
      if (!orig || !("_id" in orig)) continue;
      changes.push({ kind: "update", id: orig._id, document: doc });
    }
    for (const idx of stagedDeletes) {
      const orig = docs[idx];
      if (!orig || !("_id" in orig)) continue;
      changes.push({ kind: "delete", id: orig._id });
    }
    return changes;
  }, [stagedInserts, stagedUpdates, stagedDeletes, docs]);

  const totalStaged =
    stagedInserts.length + Object.keys(stagedUpdates).length + stagedDeletes.size;

  const executeApply = useCallback(
    async (changes: MongoDocChange[], confirmedProduction = false) => {
      if (!tab.connectionId || !collection || changes.length === 0 || applyingRef.current) return;
      applyingRef.current = true;
      setApplying(true);
      setError(null);
      const label = `Applying ${changes.length} operation${changes.length === 1 ? "" : "s"} to ${collection}...`;
      try {
        await runActivity(label, async () => {
          const affected = await api.mongoApplyDocumentChanges({
            connectionId: tab.connectionId!,
            database,
            collection,
            changes,
            confirmedProduction,
          });
          addLog(
            "success",
            `Applied ${changes.length} operation(s) to ${collection} (${affected} affected)`,
            undefined,
            true
          );
          await fetchDocs({ silentActivity: true });
        });
      } catch (err) {
        const msg = formatApiError(err);
        setError(msg);
        addLog("error", `Apply MongoDB changes failed: ${msg}`);
      } finally {
        applyingRef.current = false;
        setApplying(false);
      }
    },
    [tab.connectionId, database, collection, runActivity, addLog, fetchDocs]
  );

  const handleApply = useCallback(() => {
    const changes = buildChanges();
    if (changes.length === 0) return;
    if (isProd) {
      openSafetyModal({
        title: `Apply ${changes.length} Operation(s) to ${collection}`,
        warnings: [`Target MongoDB connection "${conn?.name}" is PRODUCTION!`],
        sqlPreview: JSON.stringify(changes, null, 2),
        onConfirm: () => executeApply(changes, true),
      });
    } else {
      executeApply(changes, false);
    }
  }, [buildChanges, isProd, collection, conn?.name, openSafetyModal, executeApply]);

  const filterInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (activeTabId !== tab.id) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isShortcutHandled(e)) return;
      const mod = e.ctrlKey || e.metaKey;
      const lowerKey = e.key.toLowerCase();

      if (mod && !e.shiftKey && !e.altKey && lowerKey === "f") {
        e.preventDefault();
        filterInputRef.current?.focus();
        filterInputRef.current?.select();
        return;
      }
      if (mod && !e.shiftKey && !e.altKey && lowerKey === "s" && totalStaged > 0) {
        e.preventDefault();
        handleApply();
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
      // Navicat-style Ctrl+D -> Open Collection Structure (Indexes & Validation)
      if (mod && !e.shiftKey && !e.altKey && lowerKey === "d" && tab.connectionId && collection) {
        e.preventDefault();
        openTab({
          kind: "mongo_designer",
          title: `Design: ${collection}`,
          connectionId: tab.connectionId,
          database,
          collection,
        });
        return;
      }
      // Navicat-style Ctrl+N -> Insert New Document
      if (mod && !e.shiftKey && !e.altKey && lowerKey === "n" && !isReadOnly) {
        e.preventDefault();
        setEditorModal({
          mode: "insert",
          rawJson: '{\n  "name": ""\n}',
        });
        return;
      }
      if (e.key === "F5" || (mod && !e.shiftKey && !e.altKey && lowerKey === "r")) {
        markShortcutHandled(e);
        fetchDocs();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeTabId,
    tab.id,
    tab.connectionId,
    database,
    collection,
    isReadOnly,
    totalStaged,
    openTab,
    handleApply,
    fetchDocs,
  ]);

  const handleSaveEditorModal = async () => {
    if (!editorModal) return;
    try {
      const parsed = JSON.parse(editorModal.rawJson);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        setError("Document must be a valid JSON object");
        return;
      }
      setError(null);
      if (editorModal.mode === "insert") {
        if (instantCommit && !isProd && !isReadOnly) {
          await executeApply([{ kind: "insert", document: parsed }], false);
        } else {
          setStagedInserts((prev) => [...prev, parsed]);
        }
      } else if (editorModal.rowIdx !== undefined) {
        const idx = editorModal.rowIdx;
        if (instantCommit && !isProd && !isReadOnly && "_id" in docs[idx]) {
          await executeApply([{ kind: "update", id: docs[idx]._id, document: parsed }], false);
        } else {
          setStagedUpdates((prev) => ({ ...prev, [idx]: parsed }));
        }
      }
      setEditorModal(null);
    } catch (err) {
      setError(`Invalid JSON: ${String(err)}`);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  return (
    <div className="h-full flex flex-col bg-[var(--surface-canvas)] text-xs">
      {/* Top Toolbar */}
      <div className="px-2.5 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => fetchDocs()}
            disabled={applying}
            title="Refresh Collection"
            className="h-7 px-2 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>

          {!isReadOnly && (
            <button
              onClick={() =>
                setEditorModal({
                  mode: "insert",
                  rawJson: "{\n  \"name\": \"\"\n}",
                })
              }
              title="Insert New Document (Ctrl+N)"
              className="h-7 px-2.5 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-emerald-400" />
              Insert Doc
            </button>
          )}

          {/* View Mode Switcher: Tree / Raw JSON / Flattened Grid */}
          <SegmentedControl
            size="xs"
            value={viewMode}
            onValueChange={(v) => setViewMode(v as "tree" | "json" | "table")}
            options={[
              { value: "tree", label: "Tree", icon: <ListTree className="w-3 h-3" /> },
              { value: "json", label: "JSON", icon: <Braces className="w-3 h-3" /> },
              { value: "table", label: "Table", icon: <Table2 className="w-3 h-3" /> },
            ]}
          />

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              openTab({
                kind: "mongo_query",
                title: `Pipeline: ${collection}`,
                connectionId: tab.connectionId,
                database,
                collection,
                mongoMode: "pipeline",
              })
            }
          >
            <Layers className="w-3.5 h-3.5 text-[var(--status-success-text)]" />
            Pipeline
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              openTab({
                kind: "mongo_designer",
                title: `Design: ${collection}`,
                connectionId: tab.connectionId,
                database,
                collection,
              })
            }
          >
            <Wrench className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
            Indexes &amp; Validation
          </Button>

          {!isReadOnly && !isProd && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setInstantCommit((v) => !v)}
              className={
                instantCommit
                  ? "border-[var(--status-warning)]/50 bg-[var(--status-warning-subtle)] text-[var(--status-warning-text)]"
                  : "text-[var(--text-secondary)]"
              }
            >
              <Zap className="w-3 h-3" />
              {instantCommit ? "Instant Commit" : "Staged"}
            </Button>
          )}
        </div>

        {/* Staged Operations Controls & Read-Only Context Badge */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {applying && totalStaged === 0 && (
            <div className="inline-flex items-center gap-1.5 h-6 px-2 rounded-[var(--radius-xs)] border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)] text-[11px] font-medium">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>Saving...</span>
            </div>
          )}
          {totalStaged > 0 && (
            <div className="flex items-center gap-1.5 pr-1.5 border-r border-[var(--border-subtle)]">
              <Badge variant="warning" className="tabular-nums">
                {totalStaged} staged
              </Badge>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={applying}
                onClick={() => setPreviewOpsModal(JSON.stringify(buildChanges(), null, 2))}
              >
                <Code2 className="w-3 h-3" /> Preview
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={applying}
                onClick={() => {
                  setStagedInserts([]);
                  setStagedUpdates({});
                  setStagedDeletes(new Set());
                }}
              >
                <RotateCcw className="w-3 h-3" /> Discard
              </Button>
              <Button type="button" size="xs" loading={applying} onClick={handleApply}>
                {!applying && <Save className="w-3 h-3" />}
                {applying ? "Applying..." : "Apply (Ctrl+S)"}
              </Button>
            </div>
          )}

          {/* Read-Only Context Badge */}
          <div
            title={`${conn?.name ?? "MongoDB"}${database ? ` · ${database}` : ""}`}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-xs text-[var(--text-secondary)] max-w-[280px]"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${envDotClass}`}
              title={`Environment: ${conn?.environment ?? "local"}`}
            />
            <span className="font-medium text-[var(--text-primary)] truncate">
              {conn?.name ?? "MongoDB"}
            </span>
            {database && (
              <>
                <span className="text-[var(--text-muted)]">·</span>
                <span className="font-mono text-[var(--text-secondary)] truncate">
                  {database}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* MongoDB Filter & Sort Bar */}
      <div className="px-2.5 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 flex-1 min-w-[220px]">
          <span className="text-[var(--text-muted)] font-mono">Filter:</span>
          <Input
            ref={filterInputRef}
            inputSize="sm"
            mono
            value={filterInput}
            onChange={(e) => setFilterInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                applyFilterAndFind();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
            placeholder='{ "status": "active" } (Ctrl+F)'
            className="flex-1"
          />
        </div>
        <div className="flex items-center gap-1.5 w-60">
          <span className="text-[var(--text-muted)] font-mono">Sort:</span>
          <Input
            inputSize="sm"
            mono
            value={sortInput}
            onChange={(e) => setSortInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                applyFilterAndFind();
              }
            }}
            placeholder='{ "_id": -1 }'
            className="flex-1"
          />
        </div>
        <Button type="button" size="sm" onClick={applyFilterAndFind}>
          <Search className="w-3 h-3" /> Find
        </Button>
      </div>

      {error && (
        <div className="px-3 py-2 bg-[var(--status-danger-subtle)] border-b border-[var(--status-danger)]/30 text-[var(--status-danger-text)] font-mono flex flex-wrap items-center justify-between gap-2">
          <span>{error}</span>
          {availableCollections.length > 0 && (
            <div className="flex items-center gap-1.5 text-[var(--text-primary)] font-sans">
              <span className="text-[0.75rem] text-[var(--text-secondary)]">
                Open another collection in {database}:
              </span>
              <Select
                value=""
                onValueChange={(val) => {
                  if (!val) return;
                  setPage(1);
                  updateTab(tab.id, {
                    collection: val,
                    table: val,
                    title: val,
                  });
                }}
              >
                <SelectTrigger size="xs" className="w-44 font-mono">
                  <SelectValue placeholder="Select collection..." />
                </SelectTrigger>
                <SelectContent>
                  {availableCollections.map((c) => (
                    <SelectItem key={c.name} value={c.name}>
                      {c.name}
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
              ? "Applying MongoDB changes"
              : loadingLabel ?? "Loading documents"
          }
          className="h-[2px] w-full overflow-hidden bg-[var(--accent-subtle)] shrink-0"
        >
          <div className="h-full bg-[var(--accent)] dba-activity-bar" />
        </div>
      )}

      {/* Main Content */}
      <div
        ref={tableScrollRef}
        className={
          viewMode === "table"
            ? "flex-1 overflow-auto relative select-none scroll-pl-11 scroll-pt-8"
            : "flex-1 overflow-auto p-2.5 space-y-2"
        }
      >
        {/* Staged Inserts */}
        {stagedInserts.length > 0 && (
          <div className={viewMode === "table" ? "p-2.5 space-y-2 border-b border-[var(--border-subtle)]" : "space-y-2"}>
            {stagedInserts.map((ins, i) => (
              <div
                key={`ins-${i}`}
                className="p-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10"
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[0.72rem] font-mono font-semibold text-emerald-400">
                    + NEW DOCUMENT (STAGED)
                  </span>
                  <button
                    onClick={() => setStagedInserts((prev) => prev.filter((_, idx) => idx !== i))}
                    className="text-zinc-400 hover:text-red-400"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <pre className="font-mono text-xs text-emerald-200 whitespace-pre-wrap">
                  {JSON.stringify(ins, null, 2)}
                </pre>
              </div>
            ))}
          </div>
        )}

        {viewMode === "table" ? (
          <table className="w-max min-w-full border-collapse text-left select-none">
            <thead className="sticky top-0 z-20 bg-[var(--surface-elevated)] border-b border-[var(--border-default)]">
              <tr>
                <th
                  onClick={() => rangeSel.selectAll()}
                  title="Select all cells (Ctrl+A)"
                  className="sticky left-0 z-30 w-11 px-2 py-1.5 text-right text-[0.72rem] font-semibold text-[var(--text-muted)] bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] border-r border-[var(--border-subtle)] cursor-pointer select-none"
                >
                  #
                </th>
                {flatColumns.map((col, cIdx) => {
                  const isColSel = rangeSel.selectedCols.has(cIdx);
                  const isColHighlight = rangeSel.isColHighlighted(cIdx);
                  const isSorted = parsedSort?.column === col;
                  const isSortingCol = loading && sortingColumn === col;
                  return (
                    <th
                      key={col}
                      data-grid-col-header=""
                      data-col={cIdx}
                      onMouseDown={(e) => rangeSel.handleColHeaderMouseDown(e, cIdx)}
                      onMouseEnter={() => rangeSel.handleColHeaderMouseEnter(cIdx)}
                      onDoubleClick={() => toggleColumnSort(col)}
                      className={`px-2.5 py-1.5 font-semibold border-r border-[var(--border-subtle)] whitespace-nowrap font-mono cursor-pointer select-none transition-colors ${
                        isColSel
                          ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                          : isColHighlight
                          ? "bg-[var(--surface-hover)] text-[var(--text-primary)]"
                          : "hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span>{col}</span>
                        <button
                          type="button"
                          disabled={applying}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleColumnSort(col);
                          }}
                          title={
                            isSortingCol
                              ? `Sorting by ${col}...`
                              : isSorted
                              ? `Sorted ${parsedSort.direction} (click to toggle)`
                              : `Sort by ${col}`
                          }
                          aria-label={
                            isSortingCol
                              ? `Sorting by ${col}`
                              : isSorted
                              ? `Sorted ${col} ${parsedSort.direction}`
                              : `Sort by ${col}`
                          }
                          className={`p-0.5 rounded hover:bg-[var(--surface-active)] shrink-0 cursor-pointer transition-colors disabled:opacity-40 ${
                            isSortingCol || isSorted
                              ? "bg-[var(--accent-subtle)] text-[var(--accent-text)] opacity-100"
                              : "text-[var(--text-muted)] opacity-60 hover:opacity-100"
                          }`}
                        >
                          {isSortingCol ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : isSorted ? (
                            parsedSort.direction === "ASC" ? (
                              <ArrowUp className="w-3 h-3" />
                            ) : (
                              <ArrowDown className="w-3 h-3" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3" />
                          )}
                        </button>
                      </div>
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
              {docs.map((origDoc, idx) => {
                const isDeleted = stagedDeletes.has(idx);
                const patched = stagedUpdates[idx];
                const doc = patched ?? origDoc;
                const isRowSel = rangeSel.selectedRows.has(idx);
                const isRowHighlight = rangeSel.isRowHighlighted(idx);
                return (
                  <tr
                    key={idx}
                    className={`border-b border-[var(--border-subtle)] ${
                      isDeleted
                        ? "bg-red-500/15 line-through text-red-400"
                        : patched
                        ? "bg-amber-500/15"
                        : "hover:bg-[var(--surface-hover)]"
                    }`}
                  >
                    <td
                      data-grid-row-header=""
                      data-row={idx}
                      onMouseDown={(e) => rangeSel.handleRowHeaderMouseDown(e, idx)}
                      onMouseEnter={() => rangeSel.handleRowHeaderMouseEnter(idx)}
                      onDoubleClick={() => {
                        if (!isReadOnly) {
                          setEditorModal({
                            mode: "edit",
                            rowIdx: idx,
                            rawJson: JSON.stringify(doc, null, 2),
                          });
                        }
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (flatColumns.length > 0) {
                          rangeSel.handleCellContextMenu(idx, 0);
                          setTableMenu({
                            x: e.clientX,
                            y: e.clientY,
                            rowIdx: idx,
                            colIdx: 0,
                          });
                        }
                      }}
                      className={`sticky left-0 z-10 w-11 px-2 py-0.5 h-[26px] text-right text-[0.72rem] border-r border-[var(--border-subtle)] font-mono tabular-nums cursor-pointer select-none transition-colors ${
                        isRowSel
                          ? "bg-[var(--accent-surface)] text-[var(--accent-text)] font-semibold"
                          : isRowHighlight
                          ? "bg-[var(--surface-elevated)] text-[var(--text-primary)] font-medium"
                          : "text-[var(--text-muted)] bg-[var(--surface-panel)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      <div className="flex items-center justify-end gap-1.5">
                        {(isDeleted || Boolean(patched)) && (
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              isDeleted
                                ? "bg-[var(--status-danger)]"
                                : "bg-[var(--status-warning)]"
                            }`}
                            title={isDeleted ? "Staged for deletion" : "Staged edit"}
                          />
                        )}
                        <span>{(page - 1) * pageSize + idx + 1}</span>
                      </div>
                    </td>
                    {flatColumns.map((col, cIdx) => {
                      const inSelection = rangeSel.isCellSelected(idx, cIdx);
                      const isFocus = rangeSel.isCellFocus(idx, cIdx);
                      const edgeClasses = rangeSel.getCellEdgeClasses(idx, cIdx);
                      return (
                        <td
                          key={col}
                          data-grid-cell=""
                          data-row={idx}
                          data-col={cIdx}
                          onMouseDown={(e) => rangeSel.handleCellMouseDown(e, idx, cIdx)}
                          onMouseEnter={() => rangeSel.handleCellMouseEnter(idx, cIdx)}
                          onDoubleClick={() => {
                            if (!isReadOnly) {
                              setEditorModal({
                                mode: "edit",
                                rowIdx: idx,
                                rawJson: JSON.stringify(doc, null, 2),
                              });
                            }
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            rangeSel.handleCellContextMenu(idx, cIdx);
                            setTableMenu({
                              x: e.clientX,
                              y: e.clientY,
                              rowIdx: idx,
                              colIdx: cIdx,
                            });
                          }}
                          className={`px-2.5 py-0.5 h-[26px] border-r border-[var(--border-subtle)] font-mono max-w-[280px] truncate cursor-pointer select-none ${
                            inSelection ? "bg-indigo-500/20" : ""
                          } ${edgeClasses} ${
                            isFocus ? "ring-2 ring-inset ring-indigo-500" : ""
                          }`}
                        >
                          {formatFlatCell(doc[col])}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          docs.map((origDoc, idx) => {
            const isDeleted = stagedDeletes.has(idx);
            const patched = stagedUpdates[idx];
            const doc = patched ?? origDoc;
            return (
              <div
                key={idx}
                className={`rounded-lg border p-2.5 ${
                  isDeleted
                    ? "border-red-500/40 bg-red-500/10 opacity-75"
                    : patched
                    ? "border-amber-500/40 bg-amber-500/10"
                    : "border-[var(--border-subtle)] bg-[var(--surface-panel)]"
                }`}
              >
                <div className="flex items-center justify-between pb-1.5 mb-1.5 border-b border-[var(--border-subtle)]">
                  <span className="font-mono text-[0.72rem] text-zinc-500">
                    #{(page - 1) * pageSize + idx + 1} • _id: {formatFlatCell(doc._id)}
                    {patched && <span className="ml-2 text-amber-400">(modified)</span>}
                    {isDeleted && <span className="ml-2 text-red-400">(staged delete)</span>}
                  </span>
                  {!isReadOnly && (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() =>
                          setEditorModal({
                            mode: "edit",
                            rowIdx: idx,
                            rawJson: JSON.stringify(doc, null, 2),
                          })
                        }
                        className="h-6 px-2 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1"
                      >
                        <Edit3 className="w-3 h-3" /> Edit
                      </button>
                      <button
                        onClick={() =>
                          setStagedDeletes((prev) => {
                            const next = new Set(prev);
                            if (next.has(idx)) next.delete(idx);
                            else next.add(idx);
                            return next;
                          })
                        }
                        className="h-6 px-2 rounded border border-[var(--border-strong)] hover:bg-red-500/15 text-red-400 flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" /> {isDeleted ? "Undo" : "Delete"}
                      </button>
                    </div>
                  )}
                </div>
                {viewMode === "tree" ? (
                  <JsonTreeNode label="Document" value={doc} depth={0} />
                ) : (
                  <pre className="font-mono text-xs overflow-auto whitespace-pre-wrap text-zinc-800 dark:text-zinc-200">
                    {JSON.stringify(doc, null, 2)}
                  </pre>
                )}
              </div>
            );
          })
        )}

        {!loading && docs.length === 0 && (
          <div className="py-12 text-center text-zinc-500">
            No documents matched filter in <span className="font-mono">{database}.{collection}</span>
          </div>
        )}
      </div>

      {/* Table View Context Menu */}
      {tableMenu && (() => {
        const doc = stagedUpdates[tableMenu.rowIdx] ?? docs[tableMenu.rowIdx];
        const col = flatColumns[tableMenu.colIdx];
        if (!doc || !col) return null;
        const cellVal = doc[col];
        const multiActive = rangeSel.hasMultiSelection;
        return (
          <ContextMenu
            x={tableMenu.x}
            y={tableMenu.y}
            onClose={() => setTableMenu(null)}
            className="w-60"
          >
            {multiActive && (
              <>
                <button
                  onClick={() => {
                    copyMongoSelection("tsv");
                    setTableMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
                >
                  <Copy className="w-3.5 h-3.5 text-indigo-400" />
                  Copy Selected
                </button>
                <button
                  onClick={() => {
                    copyMongoSelection("tsv_headers");
                    setTableMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
                >
                  <Copy className="w-3.5 h-3.5 text-indigo-400" />
                  Copy Selected with Headers
                </button>
                <button
                  onClick={() => {
                    copyMongoSelection("csv");
                    setTableMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
                >
                  <Copy className="w-3.5 h-3.5 text-indigo-400" />
                  Copy Selected as CSV
                </button>
                <button
                  onClick={() => {
                    copyMongoSelection("json");
                    setTableMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
                >
                  <Copy className="w-3.5 h-3.5 text-indigo-400" />
                  Copy Selected as JSON
                </button>
                <div className="my-1 border-t border-[var(--border-subtle)]" />
              </>
            )}
            <button
              onClick={() => {
                copyMongoText(formatRawClipboardValue(cellVal), "cell value");
                setTableMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-zinc-400" />
              Copy Cell Value
            </button>
            <button
              onClick={() => {
                copyMongoText(JSON.stringify(doc, null, 2), "document JSON");
                setTableMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-zinc-400" />
              Copy Document as JSON
            </button>
            {!isReadOnly && (
              <>
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  onClick={() => {
                    setEditorModal({
                      mode: "edit",
                      rowIdx: tableMenu.rowIdx,
                      rawJson: JSON.stringify(doc, null, 2),
                    });
                    setTableMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
                >
                  <Edit3 className="w-3.5 h-3.5 text-indigo-400" />
                  Edit Document JSON
                </button>
                <button
                  onClick={() => {
                    const targetRow = tableMenu.rowIdx;
                    setStagedDeletes((prev) => {
                      const next = new Set(prev);
                      if (next.has(targetRow)) next.delete(targetRow);
                      else next.add(targetRow);
                      return next;
                    });
                    setTableMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-red-500/15 text-red-400 flex items-center gap-2"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {stagedDeletes.has(tableMenu.rowIdx) ? "Undo Delete Document" : "Delete Document"}
                </button>
              </>
            )}
          </ContextMenu>
        );
      })()}

      {/* Pagination Footer */}
      <div className="px-3 py-1.5 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-wrap items-center justify-between gap-2 text-[var(--text-secondary)]">
        <div className="flex items-center gap-2 flex-wrap min-w-0 tabular-nums">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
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
            ) : (
              `${docs.length} / ${totalCount.toLocaleString()} documents • ${executionMs}ms`
            )}
          </span>
          <SelectionStatsPill stats={tableSelectionStats} />
        </div>
        <div className="flex items-center gap-2 shrink-0 ml-auto">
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
              <SelectItem value="25">25 / page</SelectItem>
              <SelectItem value="50">50 / page</SelectItem>
              <SelectItem value="100">100 / page</SelectItem>
            </SelectContent>
          </Select>
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="p-1 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="font-mono tabular-nums">
            Page {page} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="p-1 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Document JSON Editor Dialog */}
      <Dialog
        open={Boolean(editorModal)}
        onOpenChange={(open) => {
          if (!open) setEditorModal(null);
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {editorModal?.mode === "insert" ? "Insert New Document" : "Edit Document JSON"}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Textarea
              mono
              rows={16}
              value={editorModal?.rawJson ?? ""}
              onChange={(e) =>
                setEditorModal((prev) => (prev ? { ...prev, rawJson: e.target.value } : null))
              }
              className="bg-[var(--surface-code)] text-[var(--text-primary)]"
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setEditorModal(null)}>
              Cancel
            </Button>
            <Button size="sm" onClick={handleSaveEditorModal}>
              {instantCommit && !isProd ? "Commit Now" : "Stage Document"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Preview Operations Dialog */}
      <Dialog
        open={Boolean(previewOpsModal)}
        onOpenChange={(open) => {
          if (!open) setPreviewOpsModal(null);
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Staged MongoDB Operations</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <CodePreview
              code={previewOpsModal ?? ""}
              language="JSON"
              maxHeightClassName="max-h-80"
            />
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPreviewOpsModal(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
