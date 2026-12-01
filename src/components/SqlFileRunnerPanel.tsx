import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FolderOpen,
  Loader2,
  Play,
  Square,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore } from "../store/useWorkbenchStore";
import type {
  DataJobLogEvent,
  DataJobProgress,
  DataJobResult,
  ImportErrorPolicy,
} from "../types/dba";

const MAX_LOG_ENTRIES = 1000;

export interface SqlFileRunnerPanelProps {
  connectionId: string;
  database: string;
  schema?: string;
  filePath: string;
  onFilePathChange: (path: string) => void;
  /** When true, hides the built-in file path input (e.g. when parent wizard already renders one). */
  hideFilePicker?: boolean;
  onRunningChange?: (running: boolean, jobId: string | null) => void;
}

type RunnerStatus =
  | "idle"
  | "running"
  | "completed"
  | "completed_with_warnings"
  | "failed"
  | "cancelled";

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export const SqlFileRunnerPanel: React.FC<SqlFileRunnerPanelProps> = ({
  connectionId,
  database,
  schema,
  filePath,
  onFilePathChange,
  hideFilePicker = false,
  onRunningChange,
}) => {
  const {
    connections,
    loadSchemas,
    loadObjects,
    openSafetyModal,
    addLog,
  } = useWorkbenchStore();

  const conn = connections.find((c) => c.id === connectionId);

  const [errorPolicy, setErrorPolicy] = useState<ImportErrorPolicy>("stop_on_error");
  const [wrapInTransaction, setWrapInTransaction] = useState(false);

  const [status, setStatus] = useState<RunnerStatus>("idle");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<DataJobProgress | null>(null);
  const [jobResult, setJobResult] = useState<DataJobResult | null>(null);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);

  // Live console log state (ring buffer max 1,000 entries)
  const [logs, setLogs] = useState<DataJobLogEvent[]>([]);
  const [totalLogCount, setTotalLogCount] = useState(0);
  const [errorLogCount, setErrorLogCount] = useState(0);
  const [logFilter, setLogFilter] = useState<"all" | "errors">("all");
  const [copiedLog, setCopiedLog] = useState(false);

  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const autoScrollRef = useRef(true);
  const startTimeRef = useRef<number>(0);

  const isRunning = status === "running";

  useEffect(() => {
    onRunningChange?.(isRunning, activeJobId);
  }, [isRunning, activeJobId, onRunningChange]);

  // Smooth 1-second elapsed timer while running
  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      if (startTimeRef.current > 0) {
        setElapsedMs(Date.now() - startTimeRef.current);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  // Auto-scroll live console log unless user scrolled up
  useEffect(() => {
    if (!autoScrollRef.current) return;
    const el = logContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logs, logFilter]);

  const handleLogScroll = () => {
    const el = logContainerRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
    autoScrollRef.current = nearBottom;
  };

  const appendLog = useCallback((entry: DataJobLogEvent) => {
    setTotalLogCount((c) => c + 1);
    if (entry.level === "error") {
      setErrorLogCount((c) => c + 1);
    }
    setLogs((prev) => {
      if (prev.length >= MAX_LOG_ENTRIES) {
        return [...prev.slice(prev.length - MAX_LOG_ENTRIES + 1), entry];
      }
      return [...prev, entry];
    });
  }, []);

  const refreshSidebarObjects = useCallback(async () => {
    if (!connectionId || !database) return;
    try {
      if (conn?.engine === "postgres" || conn?.engine === "mssql") {
        const sc = await loadSchemas(connectionId, database);
        const pref = schema || (conn.engine === "mssql" ? "dbo" : "public");
        const targetSchema = sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
        await loadObjects(connectionId, database, targetSchema);
      } else {
        await loadObjects(connectionId, database, database);
      }
    } catch {
      // non-fatal sidebar refresh
    }
  }, [connectionId, database, schema, conn?.engine, loadSchemas, loadObjects]);

  const handleRunSqlFile = async (confirmedProduction = false) => {
    const trimmedPath = filePath.trim();
    if (!connectionId || !trimmedPath) {
      setFatalError("Please select a connection and a .sql file path.");
      return;
    }
    if (conn?.engine === "mongodb") {
      setFatalError("SQL script execution is not supported for MongoDB connections.");
      return;
    }
    if (conn?.environment === "production" && !confirmedProduction) {
      openSafetyModal({
        title: `Execute SQL File on PRODUCTION (${conn.name})`,
        warnings: [
          `Target connection "${conn.name}" is marked PRODUCTION!`,
          ...(wrapInTransaction
            ? ["Single transaction rollback is enabled."]
            : ["Single transaction rollback is OFF — statements will commit immediately."]),
        ],
        sqlPreview: `-- Streaming execute file:\n${trimmedPath}`,
        onConfirm: () => handleRunSqlFile(true),
      });
      return;
    }

    const jobId = `execsql-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let unlistenProgress: (() => void) | null = null;
    let unlistenLog: (() => void) | null = null;

    // Reset state for new run
    setFatalError(null);
    setJobResult(null);
    setLogs([]);
    setTotalLogCount(0);
    setErrorLogCount(0);
    setLogFilter("all");
    autoScrollRef.current = true;
    startTimeRef.current = Date.now();
    setElapsedMs(0);

    try {
      // CRITICAL: await both event listeners BEFORE invoking backend command (zero race condition)
      unlistenProgress = await listen<DataJobProgress>("data-job-progress", (event) => {
        if (event.payload && event.payload.jobId === jobId) {
          setProgress(event.payload);
          if (event.payload.elapsedMs > 0) {
            setElapsedMs(event.payload.elapsedMs);
          }
        }
      });

      unlistenLog = await listen<DataJobLogEvent>("data-job-log", (event) => {
        if (event.payload && event.payload.jobId === jobId) {
          appendLog(event.payload);
        }
      });

      setActiveJobId(jobId);
      setStatus("running");
      setProgress({
        jobId,
        percent: 0,
        currentItem: "Preparing SQL execution...",
        completedItems: 0,
        totalItems: 0,
        rowsProcessed: 0,
        elapsedMs: 0,
        phase: "preparing",
        bytesProcessed: 0,
        totalBytes: 0,
        failedItems: 0,
        etaMs: null,
      });

      const res = await api.executeSqlFile({
        jobId,
        connectionId,
        database: database || null,
        filePath: trimmedPath,
        errorPolicy,
        wrapInTransaction,
        confirmedProduction,
      });

      setJobResult(res);
      setElapsedMs(res.durationMs);

      if (res.cancelled) {
        setStatus("cancelled");
        addLog("warn", res.summary, undefined, true);
      } else if (!res.ok) {
        setStatus("failed");
        addLog("error", res.summary, undefined, true);
      } else if (res.rowsFailed > 0 || res.errors.length > 0) {
        setStatus("completed_with_warnings");
        addLog("warn", res.summary, undefined, true);
      } else {
        setStatus("completed");
        addLog("success", res.summary, undefined, true);
      }

      if (res.rowsProcessed > 0) {
        await refreshSidebarObjects();
      }
    } catch (err) {
      const msg = formatApiError(err);
      setFatalError(msg);
      setStatus("failed");
      appendLog({
        jobId,
        timestamp: new Date().toISOString(),
        level: "error",
        message: msg,
      });
      addLog("error", `SQL file import failed: ${msg}`, undefined, true);
    } finally {
      unlistenProgress?.();
      unlistenLog?.();
      setActiveJobId(null);
    }
  };

  const handleCancel = async () => {
    if (!activeJobId) return;
    try {
      await api.cancelDataJob(activeJobId);
      addLog("warn", "Cancellation requested for SQL file import...", undefined, true);
    } catch {
      // ignore
    }
  };

  const handleClear = () => {
    if (isRunning) return;
    setStatus("idle");
    setProgress(null);
    setJobResult(null);
    setFatalError(null);
    setLogs([]);
    setTotalLogCount(0);
    setErrorLogCount(0);
    setElapsedMs(0);
  };

  const filteredLogs = useMemo(() => {
    if (logFilter === "errors") {
      return logs.filter((l) => l.level === "error" || l.level === "warn");
    }
    return logs;
  }, [logs, logFilter]);

  const handleCopyLog = async () => {
    const text = filteredLogs
      .map((l) => {
        const prefix = l.line ? `[Line ${l.line}] ` : "";
        const base = `[${l.level.toUpperCase()}] ${prefix}${l.message}`;
        return l.sqlSnippet ? `${base}\n  SQL: ${l.sqlSnippet}` : base;
      })
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLog(true);
      setTimeout(() => setCopiedLog(false), 1500);
    } catch {
      // ignore
    }
  };

  const pct = progress?.percent ?? (status === "completed" ? 100 : 0);
  const bytesProcessed = progress?.bytesProcessed ?? progress?.completedItems ?? 0;
  const totalBytes = progress?.totalBytes ?? progress?.totalItems ?? 0;
  const stmtsExecuted = jobResult ? jobResult.rowsProcessed : progress?.rowsProcessed ?? 0;
  const stmtsFailed = jobResult ? jobResult.rowsFailed : progress?.failedItems ?? 0;

  const badgeMeta = (() => {
    switch (status) {
      case "running":
        return {
          label: "Running",
          cls: "bg-sky-500/15 text-sky-400 border-sky-500/40",
          bar: "bg-sky-500",
          border: "border-sky-500/40 bg-sky-500/5",
          icon: <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />,
        };
      case "completed":
        return {
          label: "Completed",
          cls: "bg-emerald-500/15 text-emerald-400 border-emerald-500/40",
          bar: "bg-emerald-500",
          border: "border-emerald-500/40 bg-emerald-500/5",
          icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />,
        };
      case "completed_with_warnings":
        return {
          label: "Completed with Warnings",
          cls: "bg-amber-500/15 text-amber-400 border-amber-500/40",
          bar: "bg-amber-500",
          border: "border-amber-500/40 bg-amber-500/5",
          icon: <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />,
        };
      case "failed":
        return {
          label: "Failed",
          cls: "bg-red-500/15 text-red-400 border-red-500/40",
          bar: "bg-red-500",
          border: "border-red-500/40 bg-red-500/5",
          icon: <XCircle className="w-3.5 h-3.5 text-red-400" />,
        };
      case "cancelled":
        return {
          label: "Cancelled",
          cls: "bg-zinc-500/15 text-zinc-400 border-zinc-500/40",
          bar: "bg-zinc-500",
          border: "border-zinc-500/40 bg-zinc-500/5",
          icon: <Square className="w-3 h-3 text-zinc-400" />,
        };
      default:
        return null;
    }
  })();

  return (
    <div className="space-y-3">
      {/* Pinned Status & Progress Banner (Always visible at top without scrolling) */}
      {badgeMeta && (
        <div className={`p-3 rounded-lg border space-y-2 ${badgeMeta.border}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {badgeMeta.icon}
              <span
                className={`px-2 py-0.5 rounded-full text-[0.68rem] font-semibold border ${badgeMeta.cls}`}
              >
                {badgeMeta.label}
              </span>
              <span className="text-[0.76rem] font-medium truncate">
                {jobResult?.summary || progress?.currentItem || "Running..."}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isRunning ? (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="h-6 px-2.5 rounded bg-red-600 hover:bg-red-500 text-white text-[0.72rem] font-medium flex items-center gap-1 cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" /> Cancel
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleClear}
                  className="h-6 px-2 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] text-[0.72rem] text-zinc-400 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" /> Clear
                </button>
              )}
            </div>
          </div>

          {/* Progress Bar */}
          <div className="h-2 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-150 ${badgeMeta.bar}`}
              style={{ width: `${Math.min(100, Math.max(isRunning ? 2 : 0, pct))}%` }}
            />
          </div>

          {/* Real-time metrics */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.72rem] font-mono text-zinc-500 dark:text-zinc-400">
            {totalBytes > 0 && (
              <span>
                {formatBytes(bytesProcessed)} / {formatBytes(totalBytes)} ({pct.toFixed(1)}%)
              </span>
            )}
            <span>{stmtsExecuted.toLocaleString()} stmts</span>
            <span className={stmtsFailed > 0 ? "text-red-400 font-semibold" : ""}>
              {stmtsFailed.toLocaleString()} errors
            </span>
            <span>{formatDuration(elapsedMs)} elapsed</span>
            {isRunning && progress?.etaMs != null && progress.etaMs > 0 && (
              <span>~{formatDuration(progress.etaMs)} ETA</span>
            )}
          </div>

          {fatalError && (
            <div className="text-[0.74rem] text-red-400 font-mono bg-red-500/10 border border-red-500/30 rounded px-2.5 py-1.5">
              {fatalError}
            </div>
          )}
        </div>
      )}

      {/* Configuration Card */}
      <div className="p-3.5 rounded-lg border border-zinc-200 dark:border-[#35373c] bg-zinc-50 dark:bg-[#25262a] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="font-semibold">Streaming SQL File Runner</div>
            <p className="text-[0.74rem] text-zinc-500">
              Runs on a dedicated pinned session (supports MySQL <code>\'</code>/<code>DELIMITER</code>/<code>LOCK TABLES</code>, PostgreSQL <code>$tag$</code>, MSSQL <code>GO</code>).
            </p>
          </div>
        </div>

        {!hideFilePicker && (
          <div className="flex gap-1.5">
            <input
              value={filePath}
              onChange={(e) => {
                onFilePathChange(e.target.value);
                if (fatalError) setFatalError(null);
              }}
              disabled={isRunning}
              placeholder="/path/to/dump.sql"
              className="flex-1 h-7 px-2 rounded bg-white dark:bg-[#1e1f22] border border-[var(--border-strong)] font-mono disabled:opacity-60"
            />
            <button
              type="button"
              disabled={isRunning}
              onClick={async () => {
                const p = await openDialog({
                  multiple: false,
                  filters: [{ name: "SQL Script", extensions: ["sql"] }],
                });
                if (typeof p === "string") {
                  onFilePathChange(p);
                  setFatalError(null);
                }
              }}
              className="h-7 px-2.5 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1 cursor-pointer disabled:opacity-60"
            >
              <FolderOpen className="w-3.5 h-3.5" /> Browse
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-1.5">
            <span className="text-zinc-500">Error Policy:</span>
            <select
              value={errorPolicy}
              disabled={isRunning}
              onChange={(e) => setErrorPolicy(e.target.value as ImportErrorPolicy)}
              className="h-7 px-2 rounded bg-white dark:bg-[#1e1f22] border border-[var(--border-strong)] disabled:opacity-60"
            >
              <option value="stop_on_error">Stop on first error</option>
              <option value="skip_and_log">Continue &amp; log errors</option>
            </select>
          </label>

          <label
            className="flex items-center gap-1.5 cursor-pointer"
            title="Wraps the entire SQL file in BEGIN ... COMMIT and automatically rolls back all changes if any error or cancellation occurs."
          >
            <input
              type="checkbox"
              checked={wrapInTransaction}
              disabled={isRunning}
              onChange={(e) => setWrapInTransaction(e.target.checked)}
            />
            <span>Wrap in single transaction (Rollback on error)</span>
          </label>
        </div>

        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            disabled={isRunning || !connectionId || !filePath.trim()}
            onClick={() => handleRunSqlFile(false)}
            className="h-8 px-4 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-medium flex items-center gap-1.5 cursor-pointer"
          >
            {isRunning ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Executing... ({pct.toFixed(0)}%)
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" /> Execute SQL File
              </>
            )}
          </button>

          {isRunning && (
            <button
              type="button"
              onClick={handleCancel}
              className="h-8 px-3 rounded bg-red-600 hover:bg-red-500 text-white font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" /> Stop
            </button>
          )}
        </div>
      </div>

      {/* Live Console Log Panel */}
      {(logs.length > 0 || isRunning) && (
        <div className="rounded-lg border border-zinc-200 dark:border-[#35373c] overflow-hidden">
          <div className="flex items-center justify-between px-3 py-1.5 bg-zinc-100 dark:bg-[#232428] border-b border-zinc-200 dark:border-[#35373c]">
            <div className="flex items-center gap-2">
              <Terminal className="w-3.5 h-3.5 text-zinc-400" />
              <span className="font-semibold text-[0.74rem]">Live Console Log</span>
              <span className="text-[0.68rem] text-zinc-500 font-mono">
                ({totalLogCount > MAX_LOG_ENTRIES ? `last ${MAX_LOG_ENTRIES} of ${totalLogCount}` : totalLogCount})
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="flex rounded border border-[var(--border-strong)] overflow-hidden text-[0.7rem]">
                <button
                  type="button"
                  onClick={() => setLogFilter("all")}
                  className={`px-2 py-0.5 cursor-pointer ${
                    logFilter === "all"
                      ? "bg-indigo-600 text-white"
                      : "hover:bg-[var(--surface-hover)] text-zinc-400"
                  }`}
                >
                  All ({totalLogCount})
                </button>
                <button
                  type="button"
                  onClick={() => setLogFilter("errors")}
                  className={`px-2 py-0.5 cursor-pointer ${
                    logFilter === "errors"
                      ? "bg-red-600 text-white"
                      : errorLogCount > 0
                      ? "text-red-400 hover:bg-[var(--surface-hover)]"
                      : "text-zinc-400 hover:bg-[var(--surface-hover)]"
                  }`}
                >
                  Errors Only ({errorLogCount})
                </button>
              </div>

              <button
                type="button"
                onClick={handleCopyLog}
                disabled={filteredLogs.length === 0}
                className="h-6 px-2 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] text-[0.7rem] flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Copy className="w-3 h-3" /> {copiedLog ? "Copied" : "Copy Log"}
              </button>

              <button
                type="button"
                onClick={() => {
                  setLogs([]);
                  setTotalLogCount(0);
                  setErrorLogCount(0);
                }}
                disabled={isRunning || logs.length === 0}
                className="h-6 px-2 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] text-[0.7rem] text-zinc-400 flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3 h-3" /> Clear
              </button>
            </div>
          </div>

          <div
            ref={logContainerRef}
            onScroll={handleLogScroll}
            className="h-56 overflow-auto bg-[#16171a] text-zinc-200 font-mono text-[0.72rem] p-2.5 space-y-1 select-text"
          >
            {filteredLogs.length === 0 ? (
              <div className="text-zinc-500 py-4 text-center">
                {logFilter === "errors" ? "No errors or warnings recorded." : "Waiting for output..."}
              </div>
            ) : (
              filteredLogs.map((entry, idx) => {
                const levelCls =
                  entry.level === "error"
                    ? "text-red-400"
                    : entry.level === "warn"
                    ? "text-amber-400"
                    : entry.level === "success"
                    ? "text-emerald-400"
                    : "text-sky-300";
                return (
                  <div key={`${entry.timestamp}-${idx}`} className="leading-relaxed break-words">
                    <span className="text-zinc-500 mr-1.5">
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </span>
                    {entry.line != null && (
                      <span className="text-amber-300 mr-1.5">[Line {entry.line}]</span>
                    )}
                    <span className={`font-semibold uppercase mr-1.5 ${levelCls}`}>
                      {entry.level}:
                    </span>
                    <span className={entry.level === "error" ? "text-red-200" : "text-zinc-200"}>
                      {entry.message}
                    </span>
                    {entry.sqlSnippet && (
                      <div className="ml-4 mt-0.5 text-[0.68rem] text-zinc-400 bg-zinc-900/80 border-l-2 border-red-500/60 px-2 py-0.5 rounded-r">
                        {entry.sqlSnippet}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
