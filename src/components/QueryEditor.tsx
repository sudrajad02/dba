import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import Editor, { type OnMount } from "@monaco-editor/react";
import { format as formatSql } from "sql-formatter";
import {
  Activity,
  AlertTriangle,
  AlignLeft,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  MessageSquareText,
  Play,
  RefreshCw,
  Save,
  SaveAll,
  Search,
  Square,
  Table2,
  X,
  XCircle,
} from "lucide-react";
import { Combobox } from "@/components/ui";
import { api, formatApiError } from "../lib/tauri";
import { formatSavedQueryFilename } from "../lib/savedQueries";
import {
  formatCsv,
  formatInsertSql,
  formatJson,
  formatRawClipboardValue,
  formatTsv,
} from "../lib/gridFormatters";
import { exportTextNative } from "../lib/nativeExport";
import { useMonacoTheme } from "../lib/monacoTheme";
import {
  containsSchemaChangingDdl,
  registerSqlAutocompleteProvider,
  removeSqlAutocompleteContext,
  setSqlAutocompleteContext,
} from "../lib/sqlAutocomplete";
import { useTableRangeSelection } from "../hooks/useTableRangeSelection";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import { ContextMenu } from "./ContextMenu";
import { SaveQueryModal } from "./SaveQueryModal";
import { SelectionStatsPill } from "./SelectionStatsPill";
import type {
  ExplainNode,
  ExplainPlanResult,
  QueryExecutionResponse,
} from "../types/dba";

interface ExecutionMessageEntry {
  id: string;
  timestamp: string;
  index: number;
  status: "ok" | "error";
  statement: string;
  detail: string;
  executionMs: number;
}

/**
 * Extracts the SQL statement containing `cursorOffset`, respecting quotes,
 * comments (-- and /* *\/), and PostgreSQL dollar-quoted blocks ($tag$...$tag$).
 */
function extractCurrentStatement(sqlText: string, cursorOffset: number): string {
  const len = sqlText.length;
  if (len === 0) return "";
  const boundaries: Array<{ start: number; end: number }> = [];
  let stmtStart = 0;
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;
  let dollarTag: string | null = null;

  while (i < len) {
    const ch = sqlText[i];
    const next = i + 1 < len ? sqlText[i + 1] : "";

    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      i++;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (dollarTag) {
      if (sqlText.startsWith(dollarTag, i)) {
        i += dollarTag.length;
        dollarTag = null;
        continue;
      }
      i++;
      continue;
    }
    if (inSingle) {
      if (ch === "\\" && next) {
        i += 2;
        continue;
      }
      if (ch === "'" && next === "'") {
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i++;
      continue;
    }
    if (inDouble) {
      if (ch === '"' && next === '"') {
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i++;
      continue;
    }
    if (inBacktick) {
      if (ch === "`" && next === "`") {
        i += 2;
        continue;
      }
      if (ch === "`") inBacktick = false;
      i++;
      continue;
    }

    if (ch === "-" && next === "-") {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      i++;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      i++;
      continue;
    }
    if (ch === "`") {
      inBacktick = true;
      i++;
      continue;
    }
    if (ch === "$") {
      const m = sqlText.slice(i).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/);
      if (m) {
        dollarTag = m[0];
        i += dollarTag.length;
        continue;
      }
    }
    if (ch === ";") {
      boundaries.push({ start: stmtStart, end: i + 1 });
      stmtStart = i + 1;
    }
    i++;
  }
  if (stmtStart < len) {
    boundaries.push({ start: stmtStart, end: len });
  }

  const clamped = Math.max(0, Math.min(cursorOffset, len));
  for (const b of boundaries) {
    if (clamped >= b.start && clamped <= b.end) {
      const candidate = sqlText.slice(b.start, b.end).trim();
      if (candidate) return candidate;
    }
  }
  // Fallback: last non-empty statement before cursor, or whole text
  for (let k = boundaries.length - 1; k >= 0; k--) {
    if (boundaries[k].start <= clamped) {
      const candidate = sqlText.slice(boundaries[k].start, boundaries[k].end).trim();
      if (candidate) return candidate;
    }
  }
  return sqlText.trim();
}

const ExplainTreeNode: React.FC<{ node: ExplainNode; depth?: number }> = ({
  node,
  depth = 0,
}) => (
  <div style={{ marginLeft: depth * 18 }} className="my-1.5">
    <div
      className={`p-2 rounded-lg border text-xs ${
        node.isFullScan
          ? "border-amber-500/50 bg-amber-500/10"
          : "border-[var(--border-subtle)] bg-[var(--surface-panel)]"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold">
          {node.isFullScan && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 text-[0.72rem]">
              <AlertTriangle className="w-3 h-3" /> FULL SCAN
            </span>
          )}
          <span className="text-zinc-900 dark:text-zinc-100">{node.nodeType}</span>
          {node.relation && (
            <span className="font-mono text-cyan-500 dark:text-cyan-400">on {node.relation}</span>
          )}
        </div>
        <div className="flex items-center gap-3 text-[0.8rem] font-mono text-zinc-500">
          {node.totalCost != null && <span>cost: {node.totalCost.toFixed(2)}</span>}
          {node.actualTimeMs != null && (
            <span className="text-indigo-500 dark:text-indigo-400">{node.actualTimeMs.toFixed(2)}ms</span>
          )}
          {node.actualRows != null && <span>rows: {node.actualRows}</span>}
        </div>
      </div>
      {node.extra && (
        <div className="mt-1 text-[0.8rem] font-mono text-zinc-500">{node.extra}</div>
      )}
    </div>
    {node.children.map((child, idx) => (
      <ExplainTreeNode key={idx} node={child} depth={depth + 1} />
    ))}
  </div>
);

export const QueryEditor: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
  const {
    connections,
    connectedIds,
    databasesByConn,
    savedQueries,
    activeTabId,
    connectTo,
    loadDatabases,
    updateTab,
    openSafetyModal,
    setInspectedCell,
    addLog,
    refreshHistory,
    refreshSavedQueries,
    theme,
    uiFontSize,
  } = useWorkbenchStore();

  const [connId, setConnId] = useState(tab.connectionId ?? "");
  const [database, setDatabase] = useState(tab.database ?? "");
  const [sql, setSql] = useState(tab.sql ?? "");
  const [running, setRunning] = useState(false);
  const [activeQueryId, setActiveQueryId] = useState<string | null>(null);
  const [response, setResponse] = useState<QueryExecutionResponse | null>(null);
  const [activeResultTab, setActiveResultTab] = useState(0);
  const [explainPlan, setExplainPlan] = useState<ExplainPlanResult | null>(null);
  const [resultView, setResultView] = useState<"results" | "message" | "explain">("results");
  const [messages, setMessages] = useState<ExecutionMessageEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [runMenuOpen, setRunMenuOpen] = useState(false);
  const [saveModalMode, setSaveModalMode] = useState<"save" | "save_as" | null>(null);
  const [schemaRefreshing, setSchemaRefreshing] = useState(false);
  const [schemaTableCount, setSchemaTableCount] = useState(0);
  const [editorHeightPct, setEditorHeightPct] = useState<number>(() => {
    const saved = Number(localStorage.getItem("dv_query_editor_split_pct"));
    return Number.isFinite(saved) && saved >= 20 && saved <= 80 ? saved : 46;
  });
  const [colWidths, setColWidths] = useState<Record<number, number>>({});
  const [resultSearch, setResultSearch] = useState("");
  const [resultSort, setResultSort] = useState<{ colIdx: number; dir: "asc" | "desc" } | null>(null);
  const [resultMenu, setResultMenu] = useState<{
    x: number;
    y: number;
    rowIdx: number;
    colIdx: number;
  } | null>(null);

  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const resultScrollRef = useRef<HTMLDivElement | null>(null);
  const resultSearchRef = useRef<HTMLInputElement | null>(null);
  const runMenuRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const modelUriRef = useRef<string | null>(null);
  const schemaCacheRef = useRef<Record<string, string[]>>({});
  const selectionDisposablesRef = useRef<{ dispose: () => void }[]>([]);
  const monacoTheme = useMonacoTheme(theme);

  const sqlConnections = useMemo(
    () => connections.filter((c) => c.engine !== "mongodb" && c.engine !== "redis"),
    [connections]
  );
  const selectedConn = sqlConnections.find((c) => c.id === connId) ?? connections.find((c) => c.id === connId);
  const dbs = databasesByConn[connId] ?? [];
  const effectiveDb = database || selectedConn?.database || "";
  const effectiveSchema =
    selectedConn?.engine === "postgres"
      ? tab.schema || "public"
      : selectedConn?.engine === "mssql"
      ? tab.schema || "dbo"
      : effectiveDb || undefined;

  // Ensure databases are loaded when a connected connection is selected
  useEffect(() => {
    if (connId && connectedIds.has(connId) && !databasesByConn[connId]) {
      loadDatabases(connId);
    }
  }, [connId, connectedIds, databasesByConn, loadDatabases]);

  // Existing query names in the target connection/database folder (for overwrite warning)
  const existingNamesInTarget = useMemo(() => {
    return savedQueries
      .filter(
        (sq) =>
          (sq.connectionId ?? "") === (connId || "") &&
          (sq.database ?? "") === (effectiveDb || "")
      )
      .map((sq) => sq.name);
  }, [savedQueries, connId, effectiveDb]);

  // Keep singleton autocomplete registry synced with current tab dialect & schema
  const syncAutocompleteContext = useCallback(
    (tables: Record<string, string[]>) => {
      if (!modelUriRef.current) return;
      setSqlAutocompleteContext(modelUriRef.current, {
        engine: selectedConn?.engine,
        database: effectiveDb || undefined,
        schema: effectiveSchema,
        tables,
      });
    },
    [selectedConn?.engine, effectiveDb, effectiveSchema]
  );

  // Refresh schema cache (tables + views + columns) for Monaco autocomplete
  const refreshAutocompleteSchema = useCallback(
    async (showToast = false) => {
      if (!connId || !connectedIds.has(connId)) {
        schemaCacheRef.current = {};
        setSchemaTableCount(0);
        syncAutocompleteContext({});
        return;
      }
      setSchemaRefreshing(true);
      try {
        const res = await api.getAutocompleteSchema(
          connId,
          effectiveDb || undefined,
          effectiveSchema
        );
        schemaCacheRef.current = res.tables;
        const count = Object.keys(res.tables).length;
        setSchemaTableCount(count);
        syncAutocompleteContext(res.tables);
        if (showToast) {
          addLog(
            "info",
            `Autocomplete schema refreshed (${count} tables/views)`,
            undefined,
            true
          );
        }
      } catch (err) {
        if (showToast) {
          addLog(
            "warn",
            `Failed to refresh autocomplete schema: ${formatApiError(err)}`,
            undefined,
            true
          );
        }
      } finally {
        setSchemaRefreshing(false);
      }
    },
    [connId, connectedIds, effectiveDb, effectiveSchema, syncAutocompleteContext, addLog]
  );

  // Auto-sync dialect immediately and load schema cache on connection/database change
  useEffect(() => {
    syncAutocompleteContext(schemaCacheRef.current);
    refreshAutocompleteSchema(false);
  }, [syncAutocompleteContext, refreshAutocompleteSchema]);

  const runSqlText = useCallback(
    async (sqlToRun: string, confirmedSafety = false) => {
      const trimmed = sqlToRun.trim();
      if (!trimmed) return;
      if (!connId) {
        setError("Please select a database connection first.");
        return;
      }
      if (!connectedIds.has(connId)) {
        const ok = await connectTo(connId);
        if (!ok) return;
      }

      setError(null);
      if (!confirmedSafety) {
        try {
          const safety = await api.checkSqlSafety(connId, trimmed);
          if (!safety.allowed) {
            setError(safety.warnings.join(" "));
            addLog("warn", safety.warnings.join(" "), trimmed);
            return;
          }
          if (safety.requiresConfirmation) {
            openSafetyModal({
              title: "Confirm SQL Execution",
              warnings: safety.warnings,
              sqlPreview: trimmed,
              onConfirm: () => runSqlText(trimmed, true),
            });
            return;
          }
        } catch (err) {
          setError(formatApiError(err));
          return;
        }
      }

      const qid =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}`;
      setRunning(true);
      setActiveQueryId(qid);
      setResultView("results");

      try {
        const res = await api.executeQuery(
          connId,
          trimmed,
          database || selectedConn?.database || undefined,
          qid,
          confirmedSafety
        );
        setResponse(res);
        setActiveResultTab(0);
        setResultSearch("");
        setResultSort(null);
        const ts = new Date().toLocaleTimeString();
        const entries: ExecutionMessageEntry[] = res.resultSets.map((rs, idx) => ({
          id: `${qid}-${idx}`,
          timestamp: ts,
          index: idx + 1,
          status: "ok",
          statement: rs.statement || trimmed,
          detail:
            rs.columns.length > 0
              ? `${rs.rows.length} row(s) returned`
              : `${rs.rowsAffected ?? 0} row(s) affected`,
          executionMs: rs.executionMs,
        }));
        setMessages(entries);
        // If all statements are non-row statements (DML/DDL), still allow viewing results or message
        if (res.resultSets.length === 0) {
          setResultView("message");
        }
        addLog(
          "success",
          `Executed ${res.resultSets.length} statement(s) in ${res.totalExecutionMs}ms`,
          trimmed
        );
        refreshHistory();
        if (containsSchemaChangingDdl(trimmed)) {
          refreshAutocompleteSchema(false);
        }
      } catch (err) {
        const msg = formatApiError(err);
        setError(msg);
        setMessages([
          {
            id: `${qid}-err`,
            timestamp: new Date().toLocaleTimeString(),
            index: 1,
            status: "error",
            statement: trimmed,
            detail: msg,
            executionMs: 0,
          },
        ]);
        addLog("error", msg, trimmed);
        refreshHistory();
      } finally {
        setRunning(false);
        setActiveQueryId(null);
      }
    },
    [
      connId,
      database,
      connectedIds,
      connectTo,
      selectedConn,
      openSafetyModal,
      addLog,
      refreshHistory,
      refreshAutocompleteSchema,
    ]
  );

  const getSelectedSql = useCallback((): string => {
    const ed = editorRef.current;
    if (!ed) return "";
    const sel = ed.getSelection();
    if (!sel || sel.isEmpty()) return "";
    return ed.getModel()?.getValueInRange(sel) ?? "";
  }, []);

  const handleRun = useCallback(() => {
    const selectedText = getSelectedSql();
    if (selectedText.trim()) {
      runSqlText(selectedText);
      return;
    }
    const currentSql = editorRef.current?.getValue() ?? sql;
    runSqlText(currentSql);
  }, [sql, getSelectedSql, runSqlText]);

  const handleRunSelected = useCallback(() => {
    const selectedText = getSelectedSql();
    if (selectedText.trim()) {
      runSqlText(selectedText);
      return;
    }
    addLog("info", "Select SQL text first to run selected query.", undefined, true);
  }, [getSelectedSql, runSqlText, addLog]);

  const handleRunCurrentStatement = useCallback(() => {
    const ed = editorRef.current;
    const currentSql = ed?.getValue() ?? sql;
    if (!currentSql.trim()) return;
    let offset = 0;
    if (ed) {
      const pos = ed.getPosition();
      const model = ed.getModel();
      if (pos && model) {
        offset = model.getOffsetAt(pos);
      }
    }
    const stmt = extractCurrentStatement(currentSql, offset);
    if (stmt) {
      runSqlText(stmt);
    }
  }, [sql, runSqlText]);

  const handleCancel = useCallback(async () => {
    if (!connId || !activeQueryId) return;
    await api.cancelQuery(connId, activeQueryId).catch(() => {});
    addLog("warn", "Cancel signal sent to database server");
  }, [connId, activeQueryId, addLog]);

  const executeExplain = useCallback(
    async (trimmed: string, confirmedSafety = false) => {
      if (!trimmed || !connId) return;
      if (!connectedIds.has(connId)) {
        const ok = await connectTo(connId);
        if (!ok) return;
      }
      setError(null);
      if (!confirmedSafety) {
        try {
          const safety = await api.checkSqlSafety(connId, trimmed);
          if (!safety.allowed) {
            setError(safety.warnings.join(" "));
            addLog("warn", safety.warnings.join(" "), trimmed);
            return;
          }
          if (safety.requiresConfirmation) {
            openSafetyModal({
              title: "Confirm EXPLAIN Execution",
              warnings: safety.warnings,
              sqlPreview: trimmed,
              onConfirm: () => executeExplain(trimmed, true),
            });
            return;
          }
        } catch (err) {
          setError(formatApiError(err));
          return;
        }
      }
      setRunning(true);
      try {
        const res = await api.explainQuery(
          connId,
          trimmed,
          database || selectedConn?.database || undefined
        );
        setExplainPlan(res);
        setResultView("explain");
      } catch (err) {
        setError(formatApiError(err));
      } finally {
        setRunning(false);
      }
    },
    [connId, connectedIds, connectTo, database, selectedConn?.database, openSafetyModal, addLog]
  );

  const handleExplain = () => {
    const trimmed = getSelectedSql().trim() || sql.trim();
    if (!trimmed || !connId) return;
    executeExplain(trimmed, false);
  };

  const handleBeautify = useCallback(() => {
    try {
      const currentSql = editorRef.current?.getValue() ?? sql;
      const formatted = formatSql(currentSql, {
        language:
          selectedConn?.engine === "mysql"
            ? "mysql"
            : selectedConn?.engine === "mssql"
            ? "tsql"
            : "postgresql",
        keywordCase: "upper",
      });
      setSql(formatted);
      updateTab(tab.id, { sql: formatted, dirty: true });
    } catch (err) {
      addLog("warn", `SQL format skipped: ${String(err)}`);
    }
  }, [sql, selectedConn?.engine, tab.id, updateTab, addLog]);

  const handleSaveQuery = useCallback(async () => {
    const currentSql = editorRef.current?.getValue() ?? sql;
    if (tab.savedQueryPath) {
      try {
        const saved = await api.saveQueryFile("", tab.title, currentSql, {
          connectionId: connId || null,
          database: effectiveDb || null,
          schema: tab.schema || null,
          engine: selectedConn?.engine ?? null,
          overwritePath: tab.savedQueryPath,
        });
        const filename = formatSavedQueryFilename(saved);
        updateTab(tab.id, {
          title: filename,
          sql: currentSql,
          savedQueryPath: saved.path,
          dirty: false,
        });
        await refreshSavedQueries();
        addLog("success", `Saved ${filename}`, undefined, true);
      } catch (err) {
        addLog("error", formatApiError(err));
      }
      return;
    }
    setSaveModalMode("save");
  }, [
    sql,
    tab.savedQueryPath,
    tab.title,
    tab.schema,
    tab.id,
    connId,
    effectiveDb,
    selectedConn?.engine,
    updateTab,
    refreshSavedQueries,
    addLog,
  ]);

  const handleSaveAs = useCallback(() => {
    setSaveModalMode("save_as");
  }, []);

  const handleModalSaveSubmit = useCallback(
    async (cleanName: string) => {
      const currentSql = editorRef.current?.getValue() ?? sql;
      const saved = await api.saveQueryFile("", cleanName, currentSql, {
        connectionId: connId || null,
        database: effectiveDb || null,
        schema: tab.schema || null,
        engine: selectedConn?.engine ?? null,
      });
      const filename = formatSavedQueryFilename(saved);
      updateTab(tab.id, {
        title: filename,
        sql: currentSql,
        connectionId: connId || undefined,
        database: effectiveDb || undefined,
        savedQueryPath: saved.path,
        dirty: false,
      });
      await refreshSavedQueries();
      addLog("success", `Saved ${filename}`, undefined, true);
    },
    [sql, connId, effectiveDb, tab.schema, tab.id, selectedConn?.engine, updateTab, refreshSavedQueries, addLog]
  );

  // Keep latest action callbacks in a ref so Monaco commands never hit stale closures
  const actionsRef = useRef({
    handleRun,
    handleRunSelected,
    handleRunCurrentStatement,
    handleSaveQuery,
    handleBeautify,
    handleCancel,
    running,
  });
  actionsRef.current = {
    handleRun,
    handleRunSelected,
    handleRunCurrentStatement,
    handleSaveQuery,
    handleBeautify,
    handleCancel,
    running,
  };

  // Close split Run menu on outside click
  useEffect(() => {
    if (!runMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (runMenuRef.current && !runMenuRef.current.contains(e.target as Node)) {
        setRunMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [runMenuOpen]);

  // Tab-scoped window shortcuts (works even when focus is outside Monaco editor)
  useEffect(() => {
    if (activeTabId !== tab.id) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (saveModalMode) return;
      const target = e.target as HTMLElement | null;
      const inMonaco = Boolean(target?.closest(".monaco-editor"));
      if (inMonaco) return; // handled directly by Monaco commands below

      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === "f") {
        if (resultSearchRef.current) {
          e.preventDefault();
          resultSearchRef.current.focus();
          resultSearchRef.current.select();
          return;
        }
      }
      if (mod && e.shiftKey && e.key === "Enter") {
        e.preventDefault();
        actionsRef.current.handleRunCurrentStatement();
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "r") {
        e.preventDefault();
        actionsRef.current.handleRunSelected();
        return;
      }
      if (mod && !e.shiftKey && (e.key.toLowerCase() === "r" || e.key === "Enter")) {
        e.preventDefault();
        actionsRef.current.handleRun();
        return;
      }
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        actionsRef.current.handleSaveQuery();
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        actionsRef.current.handleBeautify();
        return;
      }
      if (
        actionsRef.current.running &&
        (e.key === "Escape" || (mod && e.key === "."))
      ) {
        e.preventDefault();
        actionsRef.current.handleCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTabId, tab.id, saveModalMode]);

  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;

    const updateSelectionState = () => {
      const sel = editor.getSelection();
      const nonEmpty = Boolean(
        sel &&
          !sel.isEmpty() &&
          (editor.getModel()?.getValueInRange(sel) ?? "").trim().length > 0
      );
      setHasSelection(nonEmpty);
    };

    selectionDisposablesRef.current.forEach((d) => d.dispose());
    selectionDisposablesRef.current = [
      editor.onDidChangeCursorSelection(updateSelectionState),
      editor.onDidChangeModelContent(updateSelectionState),
    ];

    // Navicat & IDE Shortcuts via fresh actionsRef (no stale closures)
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      actionsRef.current.handleRun();
    });
    editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.Enter,
      () => {
        actionsRef.current.handleRunCurrentStatement();
      }
    );
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyR, () => {
      actionsRef.current.handleRun();
    });
    editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyR,
      () => {
        actionsRef.current.handleRunSelected();
      }
    );
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      actionsRef.current.handleSaveQuery();
    });
    editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF,
      () => {
        actionsRef.current.handleBeautify();
      }
    );
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Period, () => {
      if (actionsRef.current.running) actionsRef.current.handleCancel();
    });
    editor.onKeyDown((e) => {
      if (e.keyCode === monaco.KeyCode.Escape && actionsRef.current.running) {
        actionsRef.current.handleCancel();
      }
    });

    // Register singleton dialect-aware & schema-aware SQL autocomplete provider
    registerSqlAutocompleteProvider(monaco);
    const modelUri = editor.getModel()?.uri.toString() ?? null;
    modelUriRef.current = modelUri;
    if (modelUri) {
      setSqlAutocompleteContext(modelUri, {
        engine: selectedConn?.engine,
        database: effectiveDb || undefined,
        schema: effectiveSchema,
        tables: schemaCacheRef.current,
      });
    }
  };

  useEffect(() => {
    return () => {
      if (modelUriRef.current) {
        removeSqlAutocompleteContext(modelUriRef.current);
        modelUriRef.current = null;
      }
      selectionDisposablesRef.current.forEach((d) => d.dispose());
    };
  }, []);

  // Keep-Alive Monaco Layout Sync when tab becomes active
  useEffect(() => {
    if (activeTabId === tab.id) {
      const raf = window.requestAnimationFrame(() => {
        editorRef.current?.layout();
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [activeTabId, tab.id]);

  // Listen for Classic Menu Bar actions (File -> Save/Save As, Edit -> Format SQL)
  // and RightInspector Snippets "Insert at Cursor"
  useEffect(() => {
    if (activeTabId !== tab.id) return;
    const onMenuAction = (e: Event) => {
      const action = (e as CustomEvent<{ action?: string }>).detail?.action;
      if (action === "save") actionsRef.current.handleSaveQuery();
      else if (action === "save_as") handleSaveAs();
      else if (action === "format_sql") actionsRef.current.handleBeautify();
    };
    const onInsertSnippet = (e: Event) => {
      const text = (e as CustomEvent<{ text?: string }>).detail?.text;
      if (!text) return;
      const editor = editorRef.current;
      if (!editor) return;
      const selection = editor.getSelection();
      if (selection) {
        editor.executeEdits("snippet-insert", [
          { range: selection, text, forceMoveMarkers: true },
        ]);
      } else {
        const model = editor.getModel();
        if (model) {
          const lastLine = model.getLineCount();
          const lastCol = model.getLineMaxColumn(lastLine);
          editor.executeEdits("snippet-insert", [
            {
              range: {
                startLineNumber: lastLine,
                startColumn: lastCol,
                endLineNumber: lastLine,
                endColumn: lastCol,
              },
              text: `\n${text}`,
              forceMoveMarkers: true,
            },
          ]);
        }
      }
      editor.focus();
    };
    window.addEventListener("dba:menu-action", onMenuAction);
    window.addEventListener("dba:insert-snippet", onInsertSnippet);
    return () => {
      window.removeEventListener("dba:menu-action", onMenuAction);
      window.removeEventListener("dba:insert-snippet", onInsertSnippet);
    };
  }, [activeTabId, tab.id, handleSaveAs]);

  const startEditorSplitResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: PointerEvent) => {
      const pct = Math.max(20, Math.min(80, ((ev.clientY - rect.top) / rect.height) * 100));
      const rounded = Math.round(pct * 10) / 10;
      setEditorHeightPct(rounded);
      localStorage.setItem("dv_query_editor_split_pct", String(rounded));
      window.requestAnimationFrame(() => editorRef.current?.layout());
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

  const startResultColResize = (e: React.PointerEvent<HTMLDivElement>, colIdx: number) => {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.currentTarget as HTMLElement).parentElement;
    const startX = e.clientX;
    const startW = colWidths[colIdx] ?? th?.getBoundingClientRect().width ?? 140;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: PointerEvent) => {
      const nextW = Math.max(60, Math.min(720, Math.round(startW + (ev.clientX - startX))));
      setColWidths((prev) => ({ ...prev, [colIdx]: nextW }));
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

  const autoFitResultCol = (colIdx: number) => {
    if (!currentResult) return;
    const col = currentResult.columns[colIdx];
    let maxLen = (col?.name.length ?? 4) + (col?.dataType.length ?? 0) + 2;
    const sampleRows = currentResult.rows.slice(0, 100);
    for (const row of sampleRows) {
      const val = row[colIdx];
      const str = val === null || val === undefined ? "NULL" : typeof val === "object" ? JSON.stringify(val) : String(val);
      if (str.length > maxLen) maxLen = str.length;
    }
    const fitted = Math.max(72, Math.min(480, maxLen * 7.5 + 28));
    setColWidths((prev) => ({ ...prev, [colIdx]: Math.round(fitted) }));
  };

  const currentResult = response?.resultSets[activeResultTab];

  const filteredSortedRows = useMemo(() => {
    if (!currentResult) return [];
    const needle = resultSearch.trim().toLowerCase();
    let list = currentResult.rows;
    if (needle) {
      list = list.filter((row) =>
        row.some((cell) => {
          if (cell === null || cell === undefined) return "null".includes(needle);
          const s = typeof cell === "object" ? JSON.stringify(cell) : String(cell);
          return s.toLowerCase().includes(needle);
        })
      );
    }
    if (resultSort) {
      const { colIdx, dir } = resultSort;
      const mult = dir === "asc" ? 1 : -1;
      list = [...list].sort((a, b) => {
        const av = a[colIdx];
        const bv = b[colIdx];
        if (av === bv) return 0;
        if (av === null || av === undefined) return 1;
        if (bv === null || bv === undefined) return -1;
        if (typeof av === "number" && typeof bv === "number") {
          return (av - bv) * mult;
        }
        return String(av).localeCompare(String(bv), undefined, { numeric: true }) * mult;
      });
    }
    return list;
  }, [currentResult, resultSearch, resultSort]);

  const resultVirtualizer = useVirtualizer({
    count: filteredSortedRows.length,
    getScrollElement: () => resultScrollRef.current,
    estimateSize: () => 26,
    overscan: 16,
  });

  const rangeSel = useTableRangeSelection({
    rowCount: filteredSortedRows.length,
    colCount: currentResult?.columns.length ?? 0,
    scrollContainerRef: resultScrollRef,
    onScrollToCell: (row) => {
      if (filteredSortedRows.length > 0) {
        resultVirtualizer.scrollToIndex(row, { align: "auto" });
      }
    },
    onActiveCellChange: (coord) => {
      if (coord && currentResult) {
        const row = filteredSortedRows[coord.row];
        const col = currentResult.columns[coord.col];
        if (row && col) {
          setInspectedCell({
            column: col.name,
            dataType: col.dataType,
            value: row[coord.col],
          });
        }
      }
    },
  });

  // Clear selection when switching result sets or running a new query
  useEffect(() => {
    rangeSel.clearSelection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentResult, activeResultTab]);

  const resultSelectionStats = useMemo(
    () =>
      rangeSel.computeSelectionStats((r, c) => filteredSortedRows[r]?.[c] ?? null),
    [rangeSel.computeSelectionStats, filteredSortedRows]
  );

  const copyResultText = useCallback(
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

  const copyResultSelection = useCallback(
    (format: "tsv" | "tsv_headers" | "csv" | "json" | "insert_sql") => {
      if (!currentResult) return;
      const { rowIndices, colIndices } = rangeSel.selectedIndices;
      if (rowIndices.length === 0 || colIndices.length === 0) return;

      if (format === "tsv" && rowIndices.length === 1 && colIndices.length === 1) {
        const val = filteredSortedRows[rowIndices[0]]?.[colIndices[0]];
        copyResultText(formatRawClipboardValue(val), "cell value");
        return;
      }

      const colNames = colIndices.map((c) => currentResult.columns[c]?.name ?? `col_${c}`);
      const matrix = rowIndices.map((r) =>
        colIndices.map((c) => filteredSortedRows[r]?.[c] ?? null)
      );
      if (format === "tsv") {
        copyResultText(formatTsv(matrix, colNames, false), "selection");
      } else if (format === "tsv_headers") {
        copyResultText(formatTsv(matrix, colNames, true), "selection with headers");
      } else if (format === "csv") {
        copyResultText(formatCsv(matrix, colNames, true), "selection (CSV)");
      } else if (format === "json") {
        copyResultText(formatJson(matrix, colNames), "selection (JSON)");
      } else if (format === "insert_sql") {
        copyResultText(
          formatInsertSql("query_result", effectiveSchema, selectedConn?.engine, matrix, colNames),
          "selection (INSERT SQL)"
        );
      }
    },
    [
      currentResult,
      rangeSel.selectedIndices,
      filteredSortedRows,
      copyResultText,
      effectiveSchema,
      selectedConn?.engine,
    ]
  );

  const handleResultGridKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.closest(".monaco-editor"))
      ) {
        return;
      }
      if (resultView !== "results" || !currentResult || currentResult.columns.length === 0) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "c") {
        if (rangeSel.selectedCellCount > 0) {
          e.preventDefault();
          copyResultSelection(
            e.shiftKey || rangeSel.includesColHeaders ? "tsv_headers" : "tsv"
          );
        }
        return;
      }
      rangeSel.handleGridKeyDown(e);
    },
    [resultView, currentResult, rangeSel, copyResultSelection]
  );

  const handleExportResult = useCallback(
    async (format: "csv" | "json") => {
      if (!currentResult || currentResult.columns.length === 0) return;
      const colNames = currentResult.columns.map((c) => c.name);
      const baseName = `${tab.title.replace(/\.sql$/i, "") || "query_result"}_r${activeResultTab + 1}`;
      try {
        const content =
          format === "csv"
            ? formatCsv(filteredSortedRows, colNames, true)
            : formatJson(filteredSortedRows, colNames);
        const savedPath = await exportTextNative(
          content,
          baseName,
          format,
          format === "csv" ? "CSV File" : "JSON File",
          format === "csv" ? "text/csv;charset=utf-8" : "application/json;charset=utf-8"
        );
        if (savedPath) {
          addLog(
            "success",
            `Exported ${filteredSortedRows.length} rows to ${savedPath}`,
            undefined,
            true
          );
        }
      } catch (err) {
        addLog("error", `Export failed: ${formatApiError(err)}`);
      }
    },
    [currentResult, filteredSortedRows, tab.title, activeResultTab, addLog]
  );

  const toggleResultSort = (colIdx: number) => {
    setResultSort((prev) => {
      if (!prev || prev.colIdx !== colIdx) return { colIdx, dir: "asc" };
      if (prev.dir === "asc") return { colIdx, dir: "desc" };
      return null;
    });
  };

  return (
    <div className="h-full flex flex-col bg-[var(--surface-canvas)] text-xs">
      {/* Query Toolbar */}
      <div className="px-2.5 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          {running ? (
            <button
              onClick={handleCancel}
              title="Stop Query (Esc / Ctrl+.)"
              className="h-7 px-3 rounded bg-red-600 hover:bg-red-500 text-white font-medium flex items-center gap-1.5"
            >
              <Square className="w-3 h-3 fill-current" />
              Stop
            </button>
          ) : (
            <div ref={runMenuRef} className="relative flex items-center">
              <button
                type="button"
                onClick={handleRun}
                title={
                  hasSelection
                    ? "Run Selected Query (Ctrl+R / Ctrl+Shift+R)"
                    : "Run Query (Ctrl+R / Ctrl+Enter)"
                }
                className="h-7 px-3 rounded-l-[var(--radius-sm)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--text-on-accent)] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                {hasSelection ? "Run Selected" : "Run"}
              </button>
              <button
                type="button"
                onClick={() => setRunMenuOpen((o) => !o)}
                title="More Run Options"
                className="h-7 px-1.5 rounded-r-[var(--radius-sm)] border-l border-white/20 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--text-on-accent)] flex items-center transition-colors cursor-pointer"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              {runMenuOpen && (
                <div className="absolute left-0 top-full mt-1 z-40 w-60 rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-card)] shadow-[var(--shadow-popover)] p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setRunMenuOpen(false);
                      handleRun();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-[var(--radius-xs)] text-left text-[var(--text-primary)] hover:bg-[var(--surface-hover)] flex items-center justify-between cursor-pointer"
                  >
                    <span>Run All / Selection</span>
                    <kbd className="text-[0.68rem] font-mono text-[var(--text-muted)]">Ctrl+Enter</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRunMenuOpen(false);
                      handleRunCurrentStatement();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-[var(--radius-xs)] text-left text-[var(--text-primary)] hover:bg-[var(--surface-hover)] flex items-center justify-between cursor-pointer"
                  >
                    <span>Run Current Statement</span>
                    <kbd className="text-[0.68rem] font-mono text-[var(--text-muted)]">Ctrl+Shift+Enter</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRunMenuOpen(false);
                      handleRunSelected();
                    }}
                    disabled={!hasSelection}
                    className="w-full px-2.5 py-1.5 rounded-[var(--radius-xs)] text-left text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40 flex items-center justify-between cursor-pointer"
                  >
                    <span>Run Selected Only</span>
                    <kbd className="text-[0.68rem] font-mono text-[var(--text-muted)]">Ctrl+Shift+R</kbd>
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            onClick={handleExplain}
            disabled={running}
            title="Visual Explain Plan (EXPLAIN ANALYZE)"
            className="h-7 px-2.5 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1.5"
          >
            <Activity className="w-3.5 h-3.5 text-amber-400" />
            Explain
          </button>

          <button
            onClick={handleBeautify}
            title="Beautify / Format SQL (Ctrl+Shift+F)"
            className="h-7 px-2.5 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1.5"
          >
            <AlignLeft className="w-3.5 h-3.5 text-neutral-600 dark:text-neutral-300" />
            Format
          </button>

          <button
            onClick={handleSaveQuery}
            title={
              tab.savedQueryPath
                ? "Save Query (Ctrl+S)"
                : "Save Query to Workspace (Ctrl+S)"
            }
            className="h-7 px-2.5 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            Save
          </button>

          <button
            onClick={handleSaveAs}
            title="Save a Copy As..."
            className="h-7 px-2.5 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1.5"
          >
            <SaveAll className="w-3.5 h-3.5" />
            Save As
          </button>
        </div>

        {/* Connection & Database Selector (SQL-only) */}
        <div className="flex items-center gap-1.5">
          <Combobox
            size="sm"
            className="w-44"
            placeholder="Connection..."
            searchPlaceholder="Search connection..."
            value={connId}
            onValueChange={(nextConnId) => {
              setConnId(nextConnId);
              setDatabase("");
              updateTab(tab.id, { connectionId: nextConnId, database: "" });
            }}
            options={sqlConnections.map((c) => ({
              value: c.id,
              label: c.name,
              badge: c.engine.toUpperCase(),
            }))}
          />

          <Combobox
            size="sm"
            className="w-40 font-mono"
            placeholder="Default DB"
            searchPlaceholder="Search database..."
            value={database}
            onValueChange={(val) => {
              setDatabase(val);
              updateTab(tab.id, { database: val });
            }}
            options={dbs.map((db) => ({
              value: db.name,
              label: db.name,
            }))}
          />

          <button
            type="button"
            onClick={() => refreshAutocompleteSchema(true)}
            disabled={!connId || !connectedIds.has(connId) || schemaRefreshing}
            title={`Refresh Autocomplete Schema (${schemaTableCount} tables/views)`}
            className="h-7 px-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface-input)] hover:bg-[var(--surface-hover)] disabled:opacity-40 flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${schemaRefreshing ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Split Container: Monaco SQL Editor + Result / Explain Pane */}
      <div ref={splitContainerRef} className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Monaco SQL Editor */}
      <div
        style={{ height: `${editorHeightPct}%` }}
        className="min-h-[120px] shrink-0"
      >
        <Editor
          height="100%"
          defaultLanguage="sql"
          path={`dba-query-${tab.id}.sql`}
          theme={monacoTheme}
          value={sql}
          onChange={(val) => {
            const next = val ?? "";
            setSql(next);
            updateTab(tab.id, { sql: next, dirty: true });
          }}
          onMount={handleEditorMount}
          options={{
            minimap: { enabled: false },
            fontSize: Math.max(12, Math.round(uiFontSize * 0.92)),
            fontFamily: "JetBrains Mono, Fira Code, monospace",
            lineNumbersMinChars: 3,
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 2,
            wordWrap: "on",
            quickSuggestions: { other: true, comments: false, strings: false },
            suggestOnTriggerCharacters: true,
            wordBasedSuggestions: "off",
          }}
        />
      </div>

      {/* Vertical Resize Splitter */}
      <div
        role="separator"
        aria-orientation="horizontal"
        onPointerDown={startEditorSplitResize}
        className="h-1 shrink-0 cursor-row-resize bg-[var(--border-subtle)] hover:bg-indigo-500/70 active:bg-indigo-500 transition-colors"
      />

      {/* Result / Message / Explain Pane */}
      <div className="flex-1 flex flex-col min-h-0">
        {/* Sub-tabs + Result Tools */}
        <div className="px-2.5 h-8 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center gap-1.5 overflow-x-auto shrink-0">
          {(messages.length > 0 || response) && (
            <button
              onClick={() => setResultView("message")}
              className={`h-6 px-2.5 rounded text-[0.8rem] flex items-center gap-1.5 shrink-0 ${
                resultView === "message"
                  ? "bg-indigo-600 text-white font-medium"
                  : "text-zinc-500 hover:bg-[var(--surface-hover)]"
              }`}
            >
              <MessageSquareText className="w-3 h-3" />
              Message ({messages.length})
            </button>
          )}
          {response?.resultSets.map((rs, idx) => (
            <button
              key={idx}
              onClick={() => {
                setResultView("results");
                setActiveResultTab(idx);
                setResultSearch("");
                setResultSort(null);
              }}
              className={`h-6 px-2.5 rounded text-[0.8rem] flex items-center gap-1.5 shrink-0 ${
                resultView === "results" && activeResultTab === idx
                  ? "bg-indigo-600 text-white font-medium"
                  : "text-zinc-500 hover:bg-[var(--surface-hover)]"
              }`}
            >
              <Table2 className="w-3 h-3" />
              Result {idx + 1} (
              {rs.columns.length > 0
                ? `${rs.rows.length} rows`
                : `${rs.rowsAffected ?? 0} affected`}
              )
            </button>
          ))}
          {explainPlan && (
            <button
              onClick={() => setResultView("explain")}
              className={`h-6 px-2.5 rounded text-[0.8rem] flex items-center gap-1.5 shrink-0 ${
                resultView === "explain"
                  ? "bg-amber-600 text-white font-medium"
                  : "text-zinc-500 hover:bg-[var(--surface-hover)]"
              }`}
            >
              <Activity className="w-3 h-3" />
              Explain Plan ({explainPlan.executionMs}ms)
            </button>
          )}

          {/* Result Quick Search & Export */}
          {resultView === "results" && currentResult && currentResult.columns.length > 0 && (
            <div className="ml-auto flex items-center gap-1.5 shrink-0">
              <div className="relative flex items-center">
                <Search className="w-3 h-3 text-zinc-500 absolute left-2 pointer-events-none" />
                <input
                  ref={resultSearchRef}
                  type="text"
                  value={resultSearch}
                  onChange={(e) => setResultSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      if (resultSearch) setResultSearch("");
                      else e.currentTarget.blur();
                    }
                  }}
                  placeholder="Filter rows... (Ctrl+F)"
                  className="h-6 pl-6 pr-6 w-40 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] text-[0.75rem] focus:outline-none focus:border-indigo-500"
                />
                {resultSearch && (
                  <button
                    onClick={() => setResultSearch("")}
                    className="absolute right-1.5 text-zinc-400 hover:text-zinc-200"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <button
                onClick={() => handleExportResult("csv")}
                title="Export Result as CSV"
                className="h-6 px-2 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1 text-[0.75rem]"
              >
                <Download className="w-3 h-3 text-sky-400" />
                CSV
              </button>
              <button
                onClick={() => handleExportResult("json")}
                title="Export Result as JSON"
                className="h-6 px-2 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1 text-[0.75rem]"
              >
                <Download className="w-3 h-3 text-amber-400" />
                JSON
              </button>
              {response && (
                <span className="text-[0.75rem] text-zinc-500 font-mono pl-1">
                  {resultSearch
                    ? `${filteredSortedRows.length}/${currentResult.rows.length} • `
                    : ""}
                  {response.totalExecutionMs}ms
                </span>
              )}
            </div>
          )}

          {!(resultView === "results" && currentResult && currentResult.columns.length > 0) &&
            response && (
              <span className="ml-auto text-[0.8rem] text-zinc-500 font-mono shrink-0">
                Total: {response.totalExecutionMs}ms
              </span>
            )}
        </div>

        {error && (
          <div className="p-3 bg-red-500/10 border-b border-red-500/30 text-red-400 font-mono text-xs whitespace-pre-wrap shrink-0">
            {error}
          </div>
        )}

        <div
          ref={resultScrollRef}
          tabIndex={0}
          onKeyDown={handleResultGridKeyDown}
          className="flex-1 overflow-auto relative focus:outline-none scroll-pl-10 scroll-pt-8"
        >
          {resultView === "explain" && explainPlan ? (
            <div className="p-3">
              {explainPlan.root ? (
                <ExplainTreeNode node={explainPlan.root} />
              ) : (
                <pre className="p-3 rounded bg-[var(--surface-panel)] font-mono text-[0.8rem] overflow-auto">
                  {JSON.stringify(explainPlan.rawJson, null, 2)}
                </pre>
              )}
            </div>
          ) : resultView === "message" ? (
            <div className="p-3 space-y-2 font-mono text-xs">
              {messages.length === 0 ? (
                <div className="text-zinc-500">No execution messages yet.</div>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.id}
                    className={`p-2.5 rounded border ${
                      m.status === "ok"
                        ? "border-[var(--border-subtle)] bg-[var(--surface-panel)]"
                        : "border-red-500/40 bg-red-500/10"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <div className="flex items-center gap-2">
                        {m.status === "ok" ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                        )}
                        <span className="font-semibold text-zinc-800 dark:text-zinc-100">
                          Statement #{m.index} — {m.status === "ok" ? "OK" : "ERROR"}
                        </span>
                        <span
                          className={
                            m.status === "ok" ? "text-emerald-400" : "text-red-400"
                          }
                        >
                          {m.detail}
                        </span>
                      </div>
                      <span className="text-[0.72rem] text-zinc-500">
                        {m.executionMs}ms • {m.timestamp}
                      </span>
                    </div>
                    <div className="text-[0.75rem] text-zinc-500 truncate">
                      {m.statement.replace(/\s+/g, " ")}
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : currentResult ? (
            currentResult.columns.length > 0 ? (
              <table className="w-max min-w-full border-collapse text-left select-none">
                <thead className="sticky top-0 z-20 bg-[var(--surface-panel)] border-b border-[var(--border-subtle)]">
                  <tr>
                    <th
                      onClick={() => {
                        resultScrollRef.current?.focus({ preventScroll: true });
                        rangeSel.selectAll();
                      }}
                      title="Select all cells (Ctrl+A)"
                      className="sticky left-0 z-30 w-10 px-2 py-1 text-[0.72rem] text-zinc-500 bg-[var(--surface-panel)] hover:bg-[var(--surface-hover)] border-r border-[var(--border-subtle)] cursor-pointer select-none"
                    >
                      #
                    </th>
                    {currentResult.columns.map((c, idx) => {
                      const isSorted = resultSort?.colIdx === idx;
                      const isColSel = rangeSel.selectedCols.has(idx);
                      const isColHighlight = rangeSel.isColHighlighted(idx);
                      return (
                        <th
                          key={idx}
                          data-grid-col-header=""
                          data-col={idx}
                          style={
                            colWidths[idx]
                              ? {
                                  width: colWidths[idx],
                                  minWidth: colWidths[idx],
                                  maxWidth: colWidths[idx],
                                }
                              : undefined
                          }
                          onMouseDown={(e) => {
                            resultScrollRef.current?.focus({ preventScroll: true });
                            rangeSel.handleColHeaderMouseDown(e, idx);
                          }}
                          onMouseEnter={() => rangeSel.handleColHeaderMouseEnter(idx)}
                          onDoubleClick={() => toggleResultSort(idx)}
                          title="Click/drag to select column • Double-click to sort"
                          className={`relative px-2.5 py-1.5 font-semibold border-r border-[var(--border-subtle)] whitespace-nowrap cursor-pointer select-none transition-colors ${
                            isColSel
                              ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                              : isColHighlight
                              ? "text-[var(--text-primary)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--accent)]"
                              : "text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 pr-1.5">
                            <div className="truncate">
                              {c.name}{" "}
                              <span className="text-[0.72rem] font-normal text-zinc-500">
                                {c.dataType}
                              </span>
                            </div>
                            <button
                              type="button"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleResultSort(idx);
                              }}
                              title={
                                isSorted
                                  ? `Sorted ${resultSort.dir.toUpperCase()} (click to toggle)`
                                  : `Sort by ${c.name}`
                              }
                              className={`p-0.5 rounded hover:bg-[var(--surface-active)] shrink-0 cursor-pointer transition-colors ${
                                isSorted
                                  ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                                  : "text-[var(--text-muted)] opacity-60 hover:opacity-100"
                              }`}
                            >
                              {isSorted ? (
                                resultSort.dir === "desc" ? (
                                  <ArrowDown className="w-3 h-3" />
                                ) : (
                                  <ArrowUp className="w-3 h-3" />
                                )
                              ) : (
                                <ArrowUpDown className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                          <div
                            data-col-resize=""
                            onPointerDown={(e) => startResultColResize(e, idx)}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              autoFitResultCol(idx);
                            }}
                            title="Drag to resize • Double-click to auto-fit"
                            className="absolute top-0 right-0 w-1.5 h-full cursor-col-resize hover:bg-indigo-500/60"
                          />
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {resultVirtualizer.getVirtualItems().length > 0 && (
                    <tr
                      style={{
                        height: `${resultVirtualizer.getVirtualItems()[0].start}px`,
                      }}
                    />
                  )}
                  {resultVirtualizer.getVirtualItems().map((vRow) => {
                    const rIdx = vRow.index;
                    const row = filteredSortedRows[rIdx];
                    if (!row) return null;
                    const isRowSel = rangeSel.selectedRows.has(rIdx);
                    const isRowHighlight = rangeSel.isRowHighlighted(rIdx);
                    return (
                      <tr
                        key={vRow.key}
                        className={`h-[26px] border-b border-[var(--border-subtle)]/60 ${
                          rIdx % 2 === 1
                            ? "bg-black/[0.025] dark:bg-white/[0.02] hover:bg-[var(--surface-hover)]"
                            : "hover:bg-[var(--surface-hover)]"
                        }`}
                      >
                        <td
                          data-grid-row-header=""
                          data-row={rIdx}
                          onMouseDown={(e) => {
                            resultScrollRef.current?.focus({ preventScroll: true });
                            rangeSel.handleRowHeaderMouseDown(e, rIdx);
                          }}
                          onMouseEnter={() => rangeSel.handleRowHeaderMouseEnter(rIdx)}
                          className={`sticky left-0 z-10 px-2 py-0.5 text-[0.72rem] border-r border-[var(--border-subtle)] font-mono cursor-pointer select-none transition-colors ${
                            isRowSel
                              ? "bg-[var(--accent-surface)] text-[var(--accent-text)] font-semibold"
                              : isRowHighlight
                              ? "bg-[var(--surface-elevated)] text-[var(--accent-text)] font-medium"
                              : "text-zinc-500 bg-[var(--surface-panel)] hover:bg-[var(--surface-hover)]"
                          }`}
                        >
                          {rIdx + 1}
                        </td>
                        {row.map((cell, cIdx) => {
                          const isNum = typeof cell === "number";
                          const inSelection = rangeSel.isCellSelected(rIdx, cIdx);
                          const isFocus = rangeSel.isCellFocus(rIdx, cIdx);
                          const edgeClasses = rangeSel.getCellEdgeClasses(rIdx, cIdx);
                          return (
                            <td
                              key={cIdx}
                              data-grid-cell=""
                              data-row={rIdx}
                              data-col={cIdx}
                              style={
                                colWidths[cIdx]
                                  ? {
                                      width: colWidths[cIdx],
                                      minWidth: colWidths[cIdx],
                                      maxWidth: colWidths[cIdx],
                                    }
                                  : undefined
                              }
                              onMouseDown={(e) => {
                                resultScrollRef.current?.focus({ preventScroll: true });
                                rangeSel.handleCellMouseDown(e, rIdx, cIdx);
                              }}
                              onMouseEnter={() => rangeSel.handleCellMouseEnter(rIdx, cIdx)}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                resultScrollRef.current?.focus({ preventScroll: true });
                                rangeSel.handleCellContextMenu(rIdx, cIdx);
                                setResultMenu({
                                  x: e.clientX,
                                  y: e.clientY,
                                  rowIdx: rIdx,
                                  colIdx: cIdx,
                                });
                              }}
                              className={`px-2.5 py-0.5 border-r border-[var(--border-subtle)]/60 font-mono truncate cursor-pointer select-none ${
                                colWidths[cIdx] ? "" : "max-w-[320px]"
                              } ${isNum ? "text-right" : ""} ${
                                inSelection ? "bg-indigo-500/20" : ""
                              } ${edgeClasses} ${
                                isFocus ? "ring-2 ring-inset ring-indigo-500" : ""
                              }`}
                            >
                              {cell === null || cell === undefined ? (
                                <span className="px-1 rounded bg-zinc-500/15 text-zinc-400 italic text-[0.7rem]">
                                  (Null)
                                </span>
                              ) : typeof cell === "object" ? (
                                JSON.stringify(cell)
                              ) : (
                                String(cell)
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {resultVirtualizer.getVirtualItems().length > 0 && (
                    <tr
                      style={{
                        height: `${
                          resultVirtualizer.getTotalSize() -
                          resultVirtualizer.getVirtualItems()[
                            resultVirtualizer.getVirtualItems().length - 1
                          ].end
                        }px`,
                      }}
                    />
                  )}
                </tbody>
              </table>
            ) : (
              <div className="p-4 text-emerald-400 font-mono">
                Statement executed successfully. Rows affected:{" "}
                {currentResult.rowsAffected ?? 0} ({currentResult.executionMs}ms)
              </div>
            )
          ) : (
            <div className="h-full flex items-center justify-center text-zinc-500">
              Press{" "}
              <kbd className="mx-1 px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                Ctrl+R
              </kbd>{" "}
              or{" "}
              <kbd className="mx-1 px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                Ctrl+Enter
              </kbd>{" "}
              to run query •{" "}
              <kbd className="mx-1 px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                Ctrl+Shift+Enter
              </kbd>{" "}
              current statement
            </div>
          )}
        </div>

        {/* Result Grid Selection Summary Footer */}
        {resultView === "results" && currentResult && currentResult.columns.length > 0 && (
          <div className="px-2.5 py-1 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-wrap items-center justify-between gap-2 text-[0.72rem] text-zinc-500 shrink-0">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <span className="font-mono">
                {resultSearch
                  ? `${filteredSortedRows.length} / ${currentResult.rows.length} rows`
                  : `${currentResult.rows.length} rows`}{" "}
                • {currentResult.columns.length} cols • {currentResult.executionMs}ms
              </span>
              <SelectionStatsPill stats={resultSelectionStats} />
            </div>
            <span className="text-[0.68rem] text-zinc-500 hidden sm:inline">
              Drag or Shift+Arrows to select range • Ctrl+C to copy
            </span>
          </div>
        )}
      </div>

      {/* Result Cell Context Menu */}
      {resultMenu && currentResult && (() => {
        const row = filteredSortedRows[resultMenu.rowIdx];
        if (!row) return null;
        const cell = row[resultMenu.colIdx];
        const colNames = currentResult.columns.map((c) => c.name);
        const multiActive = rangeSel.hasMultiSelection;
        return (
          <ContextMenu
            x={resultMenu.x}
            y={resultMenu.y}
            onClose={() => setResultMenu(null)}
            className="w-60"
          >
            {multiActive && (
              <>
                <button
                  onClick={() => {
                    copyResultSelection("tsv");
                    setResultMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
                >
                  <Copy className="w-3.5 h-3.5 text-indigo-400" />
                  Copy Selected
                </button>
                <button
                  onClick={() => {
                    copyResultSelection("tsv_headers");
                    setResultMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
                >
                  <Copy className="w-3.5 h-3.5 text-indigo-400" />
                  Copy Selected with Headers
                </button>
                <button
                  onClick={() => {
                    copyResultSelection("csv");
                    setResultMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
                >
                  <Copy className="w-3.5 h-3.5 text-indigo-400" />
                  Copy Selected as CSV
                </button>
                <button
                  onClick={() => {
                    copyResultSelection("json");
                    setResultMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
                >
                  <Copy className="w-3.5 h-3.5 text-indigo-400" />
                  Copy Selected as JSON
                </button>
                <button
                  onClick={() => {
                    copyResultSelection("insert_sql");
                    setResultMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
                >
                  <Copy className="w-3.5 h-3.5 text-indigo-400" />
                  Copy Selected as INSERT SQL
                </button>
                <div className="my-1 border-t border-[var(--border-subtle)]" />
              </>
            )}
            <button
              onClick={() => {
                copyResultText(formatRawClipboardValue(cell), "cell value");
                setResultMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-zinc-400" />
              Copy Cell Value
            </button>
            <div className="my-1 border-t border-[var(--border-subtle)]" />
            <button
              onClick={() => {
                copyResultText(formatTsv([row], colNames, true), "row");
                setResultMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-zinc-400" />
              Copy Row
            </button>
            <button
              onClick={() => {
                copyResultText(formatCsv([row], colNames, true), "row as CSV");
                setResultMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-zinc-400" />
              Copy Row as CSV
            </button>
            <button
              onClick={() => {
                copyResultText(formatJson([row], colNames), "row as JSON");
                setResultMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-zinc-400" />
              Copy Row as JSON
            </button>
            <button
              onClick={() => {
                copyResultText(
                  formatInsertSql("query_result", effectiveSchema, selectedConn?.engine, [row], colNames),
                  "row as INSERT SQL"
                );
                setResultMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-zinc-400" />
              Copy Row as INSERT SQL
            </button>
            <div className="my-1 border-t border-[var(--border-subtle)]" />
            <button
              onClick={() => {
                setResultMenu(null);
                handleExportResult("csv");
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <Download className="w-3.5 h-3.5 text-sky-400" />
              Export All ({filteredSortedRows.length}) as CSV
            </button>
            <button
              onClick={() => {
                setResultMenu(null);
                handleExportResult("json");
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2"
            >
              <Download className="w-3.5 h-3.5 text-amber-400" />
              Export All ({filteredSortedRows.length}) as JSON
            </button>
          </ContextMenu>
        );
      })()}
      </div>

      <SaveQueryModal
        open={saveModalMode !== null}
        mode={saveModalMode ?? "save"}
        initialName={
          saveModalMode === "save_as"
            ? `${tab.title.replace(/\.sql$/i, "")}_copy`
            : tab.savedQueryPath
            ? tab.title.replace(/\.sql$/i, "")
            : tab.title.startsWith("Query") || tab.title === "New Query"
            ? ""
            : tab.title.replace(/\.sql$/i, "")
        }
        extension=".sql"
        connectionName={selectedConn?.name ?? null}
        databaseName={effectiveDb || null}
        existingNames={existingNamesInTarget}
        allowOverwrite={true}
        onClose={() => setSaveModalMode(null)}
        onSubmit={handleModalSaveSubmit}
      />
    </div>
  );
};
