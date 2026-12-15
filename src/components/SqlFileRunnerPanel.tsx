import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { FolderOpen, Play, RotateCcw, Square } from "lucide-react";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore } from "../store/useWorkbenchStore";
import {
  Button,
  Card,
  ConsoleLogViewer,
  Input,
  Label,
  Progress,
  SectionPanel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusPill,
  Switch,
  type ConsoleLogEntry,
} from "@/components/ui";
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
  /** Layout mode: "split" fills full viewport (left config + right telemetry & console), "stacked" stacks vertically. */
  layout?: "split" | "stacked";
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
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0
    ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}`
    : `${pad(mins)}:${pad(secs)}`;
}

export const SqlFileRunnerPanel: React.FC<SqlFileRunnerPanelProps> = ({
  connectionId,
  database,
  schema,
  filePath,
  onFilePathChange,
  hideFilePicker = false,
  layout = "split",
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

  const [errorPolicy, setErrorPolicy] =
    useState<ImportErrorPolicy>("stop_on_error");
  const [wrapInTransaction, setWrapInTransaction] = useState(false);
  const [fastBulkMode, setFastBulkMode] = useState(true);
  const [disableChecks, setDisableChecks] = useState(false);

  const [status, setStatus] = useState<RunnerStatus>("idle");
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<DataJobProgress | null>(null);
  const [jobResult, setJobResult] = useState<DataJobResult | null>(null);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);

  // Live console log state (ring buffer max 1,000 entries)
  const [logs, setLogs] = useState<DataJobLogEvent[]>([]);
  const [totalLogCount, setTotalLogCount] = useState(0);

  const startTimeRef = useRef<number>(0);

  const isRunning = status === "running";

  useEffect(() => {
    onRunningChange?.(isRunning, activeJobId);
  }, [isRunning, activeJobId, onRunningChange]);

  // Smooth elapsed timer while running
  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      if (startTimeRef.current > 0) {
        setElapsedMs(Date.now() - startTimeRef.current);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const appendLog = useCallback((entry: DataJobLogEvent) => {
    setTotalLogCount((c) => c + 1);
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
        const targetSchema =
          sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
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
      setFatalError(
        "SQL script execution is not supported for MongoDB connections."
      );
      return;
    }
    if (conn?.environment === "production" && !confirmedProduction) {
      openSafetyModal({
        title: `Execute SQL File on PRODUCTION (${conn.name})`,
        warnings: [
          `Target connection "${conn.name}" is marked PRODUCTION!`,
          ...(wrapInTransaction
            ? ["Single transaction rollback is enabled."]
            : [
                "Single transaction rollback is OFF — statements will commit immediately.",
              ]),
        ],
        sqlPreview: `-- Streaming execute file:\n${trimmedPath}`,
        onConfirm: () => handleRunSqlFile(true),
      });
      return;
    }

    const jobId = `execsql-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let unlistenProgress: (() => void) | null = null;
    let unlistenLog: (() => void) | null = null;

    setFatalError(null);
    setJobResult(null);
    setLogs([]);
    setTotalLogCount(0);
    startTimeRef.current = Date.now();
    setElapsedMs(0);

    try {
      // CRITICAL: await both event listeners BEFORE invoking backend command (zero race condition)
      unlistenProgress = await listen<DataJobProgress>(
        "data-job-progress",
        (event) => {
          if (event.payload && event.payload.jobId === jobId) {
            setProgress(event.payload);
            if (event.payload.elapsedMs > 0) {
              setElapsedMs(event.payload.elapsedMs);
            }
          }
        }
      );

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
        fastBulkMode,
        disableChecks: conn?.engine === "mysql" ? disableChecks : false,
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
      addLog(
        "warn",
        "Cancellation requested for SQL file import...",
        undefined,
        true
      );
    } catch {
      // ignore
    }
  };

  const handleReset = () => {
    if (isRunning) return;
    setStatus("idle");
    setProgress(null);
    setJobResult(null);
    setFatalError(null);
    setLogs([]);
    setTotalLogCount(0);
    setElapsedMs(0);
  };

  const consoleEntries: ConsoleLogEntry[] = useMemo(
    () =>
      logs.map((l, idx) => ({
        id: `${l.timestamp}-${idx}`,
        timestamp: new Date(l.timestamp).toLocaleTimeString([], {
          hour12: false,
        }),
        level:
          l.level === "error" || l.level === "warn" || l.level === "success"
            ? l.level
            : "info",
        message: l.message,
        lineNumber: l.line ?? null,
        snippet: l.sqlSnippet ?? null,
      })),
    [logs]
  );

  const pct = progress?.percent ?? (status === "completed" ? 100 : 0);
  const bytesProcessed =
    progress?.bytesProcessed ?? progress?.completedItems ?? 0;
  const totalBytes = progress?.totalBytes ?? progress?.totalItems ?? 0;
  const stmtsExecuted = jobResult
    ? jobResult.rowsProcessed
    : progress?.rowsProcessed ?? 0;
  const stmtsFailed = jobResult
    ? jobResult.rowsFailed
    : progress?.failedItems ?? 0;

  const statusMeta = (() => {
    switch (status) {
      case "running":
        return {
          label: "Running",
          pillVariant: "info" as const,
          progressVariant: "info" as const,
          pulse: true,
        };
      case "completed":
        return {
          label: "Completed",
          pillVariant: "success" as const,
          progressVariant: "success" as const,
          pulse: false,
        };
      case "completed_with_warnings":
        return {
          label: "Completed with Warnings",
          pillVariant: "warning" as const,
          progressVariant: "warning" as const,
          pulse: false,
        };
      case "failed":
        return {
          label: "Failed",
          pillVariant: "destructive" as const,
          progressVariant: "destructive" as const,
          pulse: false,
        };
      case "cancelled":
        return {
          label: "Cancelled",
          pillVariant: "neutral" as const,
          progressVariant: "default" as const,
          pulse: false,
        };
      default:
        return {
          label: "Ready",
          pillVariant: "neutral" as const,
          progressVariant: "default" as const,
          pulse: false,
        };
    }
  })();

  const configPanel = (
    <SectionPanel
      title="Configuration"
      description="Streaming SQL runner on a dedicated pinned session (MySQL DELIMITER/LOCK, PostgreSQL $tag$, MSSQL GO)."
      className={
        layout === "split" ? "w-full lg:w-[376px] xl:w-[400px] shrink-0" : ""
      }
      bodyClassName="space-y-4"
    >
      {!hideFilePicker && (
        <div className="space-y-1.5">
          <Label htmlFor="sql-runner-file">SQL Script File</Label>
          <div className="flex gap-1.5">
            <Input
              id="sql-runner-file"
              inputSize="md"
              mono
              value={filePath}
              title={filePath || undefined}
              onChange={(e) => {
                onFilePathChange(e.target.value);
                if (fatalError) setFatalError(null);
              }}
              disabled={isRunning}
              placeholder="/path/to/dump.sql"
              className="flex-1"
            />
            <Button
              type="button"
              variant="outline"
              size="md"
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
            >
              <FolderOpen />
              Browse
            </Button>
          </div>
          {totalBytes > 0 && (
            <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
              {formatBytes(totalBytes)} • UTF-8 SQL Script
            </p>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <Label>Error Policy</Label>
        <Select
          value={errorPolicy}
          disabled={isRunning}
          onValueChange={(val) => setErrorPolicy(val as ImportErrorPolicy)}
        >
          <SelectTrigger size="md">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="stop_on_error">Stop on first error</SelectItem>
            <SelectItem value="skip_and_log">Continue &amp; log errors</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-start justify-between gap-3 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]/60 p-2.5">
        <div className="space-y-0.5">
          <Label
            htmlFor="sql-runner-bulk"
            className="text-xs font-medium text-[var(--text-primary)] cursor-pointer"
          >
            Fast bulk mode
          </Label>
          <p className="text-[11px] leading-snug text-[var(--text-muted)]">
            Merges consecutive INSERTs, batches writes, and commits in chunks
            instead of per-statement autocommit.
          </p>
        </div>
        <Switch
          id="sql-runner-bulk"
          checked={fastBulkMode}
          disabled={isRunning}
          onCheckedChange={setFastBulkMode}
        />
      </div>

      {conn?.engine === "mysql" && (
        <div className="flex items-start justify-between gap-3 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]/60 p-2.5">
          <div className="space-y-0.5">
            <Label
              htmlFor="sql-runner-checks"
              className="text-xs font-medium text-[var(--text-primary)] cursor-pointer"
            >
              Disable FK &amp; unique checks
            </Label>
            <p className="text-[11px] leading-snug text-[var(--text-muted)]">
              Temporarily sets foreign_key_checks=0 &amp; unique_checks=0 during
              import and restores them automatically.
            </p>
          </div>
          <Switch
            id="sql-runner-checks"
            checked={disableChecks}
            disabled={isRunning}
            onCheckedChange={setDisableChecks}
          />
        </div>
      )}

      <div className="flex items-start justify-between gap-3 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]/60 p-2.5">
        <div className="space-y-0.5">
          <Label
            htmlFor="sql-runner-tx"
            className="text-xs font-medium text-[var(--text-primary)] cursor-pointer"
          >
            Wrap in single transaction
          </Label>
          <p className="text-[11px] leading-snug text-[var(--text-muted)]">
            Automatically rolls back all statements if an error or cancellation
            occurs.
          </p>
        </div>
        <Switch
          id="sql-runner-tx"
          checked={wrapInTransaction}
          disabled={isRunning}
          onCheckedChange={setWrapInTransaction}
        />
      </div>

      {fatalError && status === "idle" && (
        <div className="rounded-[var(--radius-sm)] border border-[var(--status-danger)]/30 bg-[var(--status-danger-subtle)] px-2.5 py-2 font-mono text-xs text-[var(--status-danger-text)]">
          {fatalError}
        </div>
      )}

      <div className="pt-1">
        <Button
          type="button"
          variant="default"
          size="lg"
          loading={isRunning}
          disabled={isRunning || !connectionId || !filePath.trim()}
          onClick={() => handleRunSqlFile(false)}
          className="w-full"
        >
          {isRunning ? (
            <span className="tabular-nums">
              Executing... ({pct.toFixed(0)}%)
            </span>
          ) : (
            <>
              <Play className="fill-current" />
              Execute SQL File
            </>
          )}
        </Button>
      </div>
    </SectionPanel>
  );

  const telemetryCard = (
    <Card className="shrink-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]/60 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            Execution Telemetry
          </span>
          <StatusPill
            variant={statusMeta.pillVariant}
            pulse={statusMeta.pulse}
          >
            {statusMeta.label}
          </StatusPill>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {isRunning ? (
            <Button
              type="button"
              variant="destructive-outline"
              size="xs"
              onClick={handleCancel}
            >
              <Square className="fill-current" />
              Cancel
            </Button>
          ) : status !== "idle" ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={handleReset}
            >
              <RotateCcw />
              Reset
            </Button>
          ) : null}
        </div>
      </div>

      <div className="space-y-2.5 p-3.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="truncate font-medium text-[var(--text-primary)]">
            {jobResult?.summary ||
              progress?.currentItem ||
              (filePath.trim()
                ? `Ready to execute ${filePath.trim().split(/[/\\]/).pop()}`
                : "Select a .sql script file to start streaming execution.")}
          </span>
          <span className="shrink-0 font-mono text-xs font-semibold text-[var(--text-secondary)] tabular-nums">
            {pct.toFixed(1)}%
          </span>
        </div>

        <Progress
          value={isRunning ? Math.max(2, pct) : pct}
          variant={statusMeta.progressVariant}
        />

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
          {totalBytes > 0 && (
            <span>
              {formatBytes(bytesProcessed)} / {formatBytes(totalBytes)}
            </span>
          )}
          <span>{stmtsExecuted.toLocaleString()} stmts</span>
          <span
            className={
              stmtsFailed > 0
                ? "font-semibold text-[var(--status-danger-text)]"
                : ""
            }
          >
            {stmtsFailed.toLocaleString()} errors
          </span>
          <span>{formatDuration(elapsedMs)} elapsed</span>
          {isRunning && progress?.etaMs != null && progress.etaMs > 0 && (
            <span>~{formatDuration(progress.etaMs)} ETA</span>
          )}
        </div>

        {fatalError && status !== "idle" && (
          <div className="rounded-[var(--radius-sm)] border border-[var(--status-danger)]/30 bg-[var(--status-danger-subtle)] px-2.5 py-2 font-mono text-xs text-[var(--status-danger-text)]">
            {fatalError}
          </div>
        )}
      </div>
    </Card>
  );

  const consolePanel = (
    <ConsoleLogViewer
      entries={consoleEntries}
      title="Live Console Log"
      emptyMessage={
        isRunning
          ? "Waiting for output..."
          : "Execution output and statement diagnostics will stream here."
      }
      onClear={
        !isRunning
          ? () => {
              setLogs([]);
              setTotalLogCount(0);
            }
          : undefined
      }
      headerExtra={
        totalLogCount > MAX_LOG_ENTRIES ? (
          <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
            last {MAX_LOG_ENTRIES.toLocaleString()} of{" "}
            {totalLogCount.toLocaleString()}
          </span>
        ) : undefined
      }
      className={
        layout === "split" ? "min-h-[260px] flex-1" : "h-[320px] min-h-[240px]"
      }
    />
  );

  if (layout === "stacked") {
    return (
      <div className="flex flex-col gap-3">
        {configPanel}
        {telemetryCard}
        {(logs.length > 0 || isRunning) && consolePanel}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 lg:flex-row">
      <div className="shrink-0">{configPanel}</div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        {telemetryCard}
        {consolePanel}
      </div>
    </div>
  );
};
