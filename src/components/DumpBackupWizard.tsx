import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  Database,
  FileCode2,
  FolderOpen,
  HardDriveDownload,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Terminal,
} from "lucide-react";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import { EngineIcon } from "./EngineIcon";
import { SqlFileRunnerPanel } from "./SqlFileRunnerPanel";
import {
  Button,
  Card,
  Checkbox,
  CodePreview,
  Combobox,
  ConsoleLogViewer,
  EmptyState,
  Input,
  Label,
  Progress,
  SectionPanel,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusPill,
  type ComboboxOption,
  type ConsoleLogEntry,
} from "@/components/ui";
import type {
  DataJobLogEvent,
  DataJobProgress,
  DataJobResult,
  NativeCliRunResult,
  NativeCliToolInfo,
} from "../types/dba";

const MAX_DUMP_LOG_ENTRIES = 1000;

type DumpJobStatus =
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

export const DumpBackupWizard: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
  const {
    connections,
    connectedIds,
    databasesByConn,
    schemasByConnDb,
    objectsByKey,
    connectTo,
    loadDatabases,
    loadSchemas,
    loadObjects,
    openSafetyModal,
    addLog,
  } = useWorkbenchStore();

  const [section, setSection] = useState<"dump" | "execute_sql" | "native_cli">(
    tab.wizardMode === "execute_sql"
      ? "execute_sql"
      : tab.wizardMode === "native_cli"
        ? "native_cli"
        : "dump"
  );

  const [connId, setConnId] = useState(
    tab.connectionId ?? connections[0]?.id ?? ""
  );
  const [database, setDatabase] = useState(tab.database ?? "");
  const [schema, setSchema] = useState(tab.schema ?? "");

  // Built-in SQL Dump state
  const [selectedTables, setSelectedTables] = useState<Set<string>>(
    new Set(tab.table ? [tab.table] : [])
  );
  const [tableFilter, setTableFilter] = useState("");
  const [dumpPath, setDumpPath] = useState("");
  const [includeStructure, setIncludeStructure] = useState(true);
  const [includeData, setIncludeData] = useState(true);
  const [dropExisting, setDropExisting] = useState(false);
  const [chunkSize, setChunkSize] = useState(250);
  const [dumpStatus, setDumpStatus] = useState<DumpJobStatus>("idle");
  const [dumpJobId, setDumpJobId] = useState<string | null>(null);
  const [dumpProgress, setDumpProgress] = useState<DataJobProgress | null>(null);
  const [dumpResult, setDumpResult] = useState<DataJobResult | null>(null);
  const [dumpError, setDumpError] = useState<string | null>(null);
  const [dumpElapsedMs, setDumpElapsedMs] = useState(0);
  const [dumpLogs, setDumpLogs] = useState<DataJobLogEvent[]>([]);
  const [dumpTotalLogCount, setDumpTotalLogCount] = useState(0);
  const dumpStartTimeRef = useRef<number>(0);

  const dumpRunning = dumpStatus === "running";

  useEffect(() => {
    if (!dumpRunning) return;
    const timer = window.setInterval(() => {
      if (dumpStartTimeRef.current > 0) {
        setDumpElapsedMs(Date.now() - dumpStartTimeRef.current);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [dumpRunning]);

  const appendDumpLog = useCallback((entry: DataJobLogEvent) => {
    setDumpTotalLogCount((c) => c + 1);
    setDumpLogs((prev) => {
      if (prev.length >= MAX_DUMP_LOG_ENTRIES) {
        return [...prev.slice(prev.length - MAX_DUMP_LOG_ENTRIES + 1), entry];
      }
      return [...prev, entry];
    });
  }, []);

  // Streaming Execute SQL File state
  const [sqlFilePath, setSqlFilePath] = useState("");
  const [sqlRunnerRunning, setSqlRunnerRunning] = useState(false);
  const [sqlRunnerJobId, setSqlRunnerJobId] = useState<string | null>(null);

  const handleSqlRunnerRunningChange = useCallback(
    (isRunning: boolean, jobId: string | null) => {
      setSqlRunnerRunning(isRunning);
      setSqlRunnerJobId(jobId);
    },
    []
  );

  // Native CLI state
  const [cliTools, setCliTools] = useState<NativeCliToolInfo[]>([]);
  const [selectedTool, setSelectedTool] = useState("pg_dump");
  const [cliFilePath, setCliFilePath] = useState("");
  const [cliFormat, setCliFormat] = useState("custom");
  const [cliCompress, setCliCompress] = useState(true);
  const [cliJobs, setCliJobs] = useState(2);
  const [cliSchemaOnly, setCliSchemaOnly] = useState(false);
  const [cliDataOnly, setCliDataOnly] = useState(false);
  const [cliExtraArgs, setCliExtraArgs] = useState("");
  const [cliResult, setCliResult] = useState<NativeCliRunResult | null>(null);
  const [cliLogs, setCliLogs] = useState<DataJobLogEvent[]>([]);

  // Native CLI job state
  const [running, setRunning] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const conn = connections.find((c) => c.id === connId);
  const dbs = databasesByConn[connId] ?? [];
  const effDb = database || conn?.database || dbs[0]?.name || "";
  const effSchema =
    schema ||
    (conn?.engine === "postgres"
      ? "public"
      : conn?.engine === "mssql"
        ? "dbo"
        : effDb);
  const objects = objectsByKey[`${connId}::${effDb}::${effSchema}`] ?? [];
  const tables = useMemo(
    () => objects.filter((o) => o.kind === "table"),
    [objects]
  );

  const filteredTables = useMemo(() => {
    const q = tableFilter.trim().toLowerCase();
    if (!q) return tables;
    return tables.filter((t) => t.name.toLowerCase().includes(q));
  }, [tables, tableFilter]);

  const connectionOptions: ComboboxOption[] = useMemo(
    () =>
      connections
        .filter((c) => c.engine !== "redis")
        .map((c) => ({
        value: c.id,
        label: c.name,
        badge: c.engine.toUpperCase(),
        icon: (
          <EngineIcon
            engine={c.engine}
            connected={connectedIds.has(c.id)}
            size="sm"
          />
        ),
        keywords: [c.engine, c.host ?? "", c.database ?? ""],
      })),
    [connections, connectedIds]
  );

  const databaseOptions: ComboboxOption[] = useMemo(() => {
    if (dbs.length === 0) {
      return effDb
        ? [
            {
              value: effDb,
              label: effDb,
              icon: <Database className="size-3.5 text-[var(--text-muted)]" />,
            },
          ]
        : [];
    }
    return dbs.map((d) => ({
      value: d.name,
      label: d.name,
      icon: <Database className="size-3.5 text-[var(--text-muted)]" />,
    }));
  }, [dbs, effDb]);

  const dumpConsoleEntries: ConsoleLogEntry[] = useMemo(
    () =>
      dumpLogs.map((l, idx) => ({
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
    [dumpLogs]
  );

  const cliConsoleEntries: ConsoleLogEntry[] = useMemo(
    () =>
      cliLogs.map((l, idx) => ({
        id: `${l.timestamp}-${idx}`,
        timestamp: new Date(l.timestamp).toLocaleTimeString(),
        level:
          l.level === "error" || l.level === "warn" || l.level === "success"
            ? l.level
            : "info",
        message: l.message,
      })),
    [cliLogs]
  );

  const loadCliTools = useCallback(async () => {
    try {
      const tools = await api.detectNativeCliTools();
      setCliTools(tools);
      const firstAvail = tools.find(
        (t) => t.available && (!conn || t.engine === conn.engine)
      );
      if (firstAvail) setSelectedTool(firstAvail.name);
    } catch {
      // ignore
    }
  }, [conn]);

  useEffect(() => {
    loadCliTools();
  }, [loadCliTools]);

  const handleSelectConnection = async (cid: string) => {
    setConnId(cid);
    if (!cid) return;
    if (!connectedIds.has(cid)) await connectTo(cid);
    const dbList = await loadDatabases(cid);
    const c = connections.find((x) => x.id === cid);
    const d = c?.database || dbList[0]?.name;
    if (d) {
      setDatabase(d);
      if (c?.engine === "postgres" || c?.engine === "mssql") {
        const sc = await loadSchemas(cid, d);
        const pref = c.engine === "mssql" ? "dbo" : "public";
        const chosen =
          sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
        setSchema(chosen);
        await loadObjects(cid, d, chosen);
      } else {
        setSchema(d);
        await loadObjects(cid, d, d);
      }
    }
  };

  const handleSelectDatabase = async (dbName: string) => {
    setDatabase(dbName);
    setSelectedTables(new Set());
    setError(null);
    if (!connId || !dbName) return;
    if (conn?.engine === "postgres" || conn?.engine === "mssql") {
      const sc = await loadSchemas(connId, dbName);
      const pref = conn.engine === "mssql" ? "dbo" : "public";
      const chosen =
        sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
      setSchema(chosen);
      await loadObjects(connId, dbName, chosen);
    } else {
      setSchema(dbName);
      await loadObjects(connId, dbName, dbName);
    }
  };

  const handleRunDump = async () => {
    const tbls = Array.from(selectedTables);
    if (!connId) {
      setDumpError("Please select a connection.");
      return;
    }
    if (tbls.length === 0) {
      setDumpError("Please select at least one table to dump.");
      return;
    }
    let targetPath = dumpPath.trim();
    if (!targetPath) {
      try {
        const picked = await saveDialog({
          defaultPath: `${effDb || "backup"}.sql`,
          filters: [{ name: "SQL", extensions: ["sql"] }],
        });
        if (typeof picked === "string" && picked.trim()) {
          targetPath = picked.trim();
          setDumpPath(targetPath);
        } else {
          setDumpError(
            "Please choose an output .sql file path (or click Browse)."
          );
          return;
        }
      } catch (err) {
        setDumpError(`Failed to open save dialog: ${formatApiError(err)}`);
        return;
      }
    }
    const jobId = `dump-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let unlistenProgress: (() => void) | null = null;
    let unlistenLog: (() => void) | null = null;
    setDumpError(null);
    setDumpResult(null);
    setDumpLogs([]);
    setDumpTotalLogCount(0);
    dumpStartTimeRef.current = Date.now();
    setDumpElapsedMs(0);

    try {
      // Subscribe to both events BEFORE invoking backend command (zero race condition)
      unlistenProgress = await listen<DataJobProgress>(
        "data-job-progress",
        (event) => {
          if (event.payload && event.payload.jobId === jobId) {
            setDumpProgress(event.payload);
            if (event.payload.elapsedMs > 0) {
              setDumpElapsedMs(event.payload.elapsedMs);
            }
          }
        }
      );
      unlistenLog = await listen<DataJobLogEvent>("data-job-log", (event) => {
        if (event.payload && event.payload.jobId === jobId) {
          appendDumpLog(event.payload);
        }
      });

      setDumpJobId(jobId);
      setDumpStatus("running");
      setDumpProgress({
        jobId,
        percent: 0,
        currentItem: tbls[0] ?? "Initializing...",
        completedItems: 0,
        totalItems: tbls.length,
        rowsProcessed: 0,
        elapsedMs: 0,
        phase: "preparing",
        bytesProcessed: 0,
        totalBytes: 0,
        failedItems: 0,
        etaMs: null,
      });

      const res = await api.dumpSql({
        jobId,
        connectionId: connId,
        database: effDb || null,
        schema: effSchema || null,
        tables: tbls,
        outputPath: targetPath,
        includeStructure,
        includeData,
        dropExisting,
        chunkSize,
      });

      setDumpResult(res);
      setDumpElapsedMs(res.durationMs);

      if (res.cancelled) {
        setDumpStatus("cancelled");
        addLog("warn", res.summary, undefined, true);
      } else if (!res.ok) {
        setDumpStatus("failed");
        addLog("error", res.summary, undefined, true);
      } else if (res.rowsFailed > 0 || res.errors.length > 0) {
        setDumpStatus("completed_with_warnings");
        addLog("warn", res.summary, undefined, true);
      } else {
        setDumpStatus("completed");
        addLog("success", res.summary, undefined, true);
      }
    } catch (err) {
      const msg = formatApiError(err);
      setDumpError(msg);
      setDumpStatus("failed");
      appendDumpLog({
        jobId,
        timestamp: new Date().toISOString(),
        level: "error",
        message: msg,
      });
      addLog("error", `SQL dump failed: ${msg}`, undefined, true);
    } finally {
      unlistenProgress?.();
      unlistenLog?.();
      setDumpJobId(null);
    }
  };

  const handleCancelDump = async () => {
    if (!dumpJobId) return;
    try {
      await api.cancelDataJob(dumpJobId);
      addLog(
        "warn",
        "Cancellation requested for SQL dump...",
        undefined,
        true
      );
    } catch {
      // ignore
    }
  };

  const handleResetDump = () => {
    if (dumpRunning) return;
    setDumpStatus("idle");
    setDumpProgress(null);
    setDumpResult(null);
    setDumpError(null);
    setDumpLogs([]);
    setDumpTotalLogCount(0);
    setDumpElapsedMs(0);
  };

  const handleRunNativeCli = async (confirmedProduction = false) => {
    if (!connId || !cliFilePath.trim()) {
      setError("Select connection and target/source file path.");
      return;
    }
    const isRestore = ["pg_restore", "psql", "mysql", "mongorestore"].includes(
      selectedTool
    );
    if (isRestore && conn?.environment === "production" && !confirmedProduction) {
      openSafetyModal({
        title: `Run ${selectedTool} on PRODUCTION (${conn.name})`,
        warnings: [`Target connection "${conn.name}" is PRODUCTION!`],
        sqlPreview: `${selectedTool} -> ${cliFilePath}`,
        onConfirm: () => handleRunNativeCli(true),
      });
      return;
    }

    const jobId = `cli-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let unlistenLog: (() => void) | null = null;
    setError(null);
    setCliResult(null);
    setCliLogs([]);

    try {
      unlistenLog = await listen<DataJobLogEvent>("data-job-log", (event) => {
        if (event.payload && event.payload.jobId === jobId) {
          setCliLogs((prev) =>
            prev.length >= 1000
              ? [...prev.slice(prev.length - 999), event.payload]
              : [...prev, event.payload]
          );
        }
      });
      setActiveJobId(jobId);
      setRunning(true);

      const res = await api.runNativeCli({
        jobId,
        connectionId: connId,
        database: effDb || null,
        tool: selectedTool,
        filePath: cliFilePath.trim(),
        format: cliFormat,
        compress: cliCompress,
        parallelJobs: cliJobs,
        schemaOnly: cliSchemaOnly,
        dataOnly: cliDataOnly,
        extraArgs: cliExtraArgs
          .split(/\s+/)
          .map((s) => s.trim())
          .filter(Boolean),
        confirmedProduction,
      });
      setCliResult(res);
      addLog(
        res.ok ? "success" : "error",
        `${selectedTool} exited with code ${res.exitCode} (${res.durationMs}ms)`,
        undefined,
        true
      );
      if (isRestore && res.ok && effDb) {
        if (conn?.engine === "postgres" || conn?.engine === "mssql") {
          const sc = await loadSchemas(connId, effDb);
          const pref = conn.engine === "mssql" ? "dbo" : "public";
          const chosen =
            sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
          await loadObjects(connId, effDb, chosen);
        } else {
          await loadObjects(connId, effDb, effDb);
        }
      }
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      addLog("error", `${selectedTool} failed: ${msg}`, undefined, true);
    } finally {
      unlistenLog?.();
      setRunning(false);
      setActiveJobId(null);
    }
  };

  const dumpPct =
    dumpProgress?.percent ?? (dumpStatus === "completed" ? 100 : 0);
  const dumpCompletedTables = dumpProgress?.completedItems ?? 0;
  const dumpTotalTables = dumpProgress?.totalItems ?? selectedTables.size;
  const dumpRows = dumpResult
    ? dumpResult.rowsProcessed
    : dumpProgress?.rowsProcessed ?? 0;
  const dumpErrorsCount = dumpResult
    ? dumpResult.rowsFailed
    : dumpProgress?.failedItems ?? 0;
  const dumpBytes = dumpProgress?.bytesProcessed ?? 0;

  const dumpStatusMeta = (() => {
    switch (dumpStatus) {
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

  return (
    <div className="flex h-full flex-col bg-[var(--surface-canvas)] text-xs text-[var(--text-primary)]">
      {/* Unified Sub-Workspace Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2 shrink-0">
        <SegmentedControl
          size="sm"
          value={section}
          onValueChange={setSection}
          options={[
            {
              value: "dump",
              label: "Built-in SQL Dump",
              icon: <HardDriveDownload />,
              badge: dumpRunning ? "Running" : undefined,
            },
            {
              value: "execute_sql",
              label: "Execute SQL File",
              icon: <FileCode2 />,
              badge: sqlRunnerRunning ? "Running" : undefined,
            },
            {
              value: "native_cli",
              label: "Native CLI Tools",
              icon: <Terminal />,
              badge: running ? "Running" : undefined,
            },
          ]}
        />

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-52">
            <Combobox
              size="sm"
              options={connectionOptions}
              value={connId}
              onValueChange={handleSelectConnection}
              placeholder="Select Connection..."
              searchPlaceholder="Search connections..."
              emptyText="No connections found."
              disabled={running || dumpRunning || sqlRunnerRunning}
              ariaLabel="Connection"
            />
          </div>
          <div className="w-44">
            <Combobox
              size="sm"
              options={databaseOptions}
              value={effDb}
              onValueChange={handleSelectDatabase}
              placeholder="Select Database..."
              searchPlaceholder="Search databases..."
              emptyText="No databases available."
              disabled={!connId || running || dumpRunning || sqlRunnerRunning}
              ariaLabel="Database"
            />
          </div>
          {running && activeJobId && section === "native_cli" && (
            <Button
              type="button"
              variant="destructive-outline"
              size="sm"
              onClick={() => api.cancelDataJob(activeJobId)}
            >
              <Square className="fill-current" />
              Cancel
            </Button>
          )}
        </div>
      </div>

      {/* Top Error Notice (Native CLI) */}
      {error && section === "native_cli" && (
        <div className="flex items-center justify-between gap-2 border-b border-[var(--status-danger)]/30 bg-[var(--status-danger-subtle)] px-4 py-2 font-mono text-xs text-[var(--status-danger-text)] shrink-0">
          <span className="break-words">{error}</span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setError(null)}
          >
            Dismiss
          </Button>
        </div>
      )}

      {/* Active Progress Banner (Native CLI) */}
      {running && section === "native_cli" && (
        <div className="space-y-1.5 border-b border-[var(--border-subtle)] bg-[var(--status-info-subtle)] px-4 py-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <StatusPill variant="info" pulse>
                Running
              </StatusPill>
              <span className="truncate font-medium text-[var(--text-primary)]">
                Running {selectedTool}...
              </span>
            </div>
          </div>
          <Progress indeterminate variant="info" />
        </div>
      )}

      {/* Background Built-in SQL Dump Notice when viewing another section */}
      {dumpRunning && section !== "dump" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--status-info-subtle)] px-4 py-2 text-xs shrink-0">
          <div className="flex min-w-0 items-center gap-2">
            <StatusPill variant="info" pulse>
              Running
            </StatusPill>
            <span className="truncate font-medium text-[var(--text-primary)]">
              SQL dump is still running in the background (
              {dumpPct.toFixed(0)}%)
              {dumpProgress?.currentItem
                ? ` — ${dumpProgress.currentItem}`
                : ""}
              .
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => setSection("dump")}
            >
              View Progress
            </Button>
            {dumpJobId && (
              <Button
                type="button"
                variant="destructive-outline"
                size="xs"
                onClick={handleCancelDump}
              >
                <Square className="fill-current" />
                Cancel
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Background SQL File Runner Notice when viewing another section */}
      {sqlRunnerRunning && section !== "execute_sql" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--status-info-subtle)] px-4 py-2 text-xs shrink-0">
          <div className="flex min-w-0 items-center gap-2">
            <StatusPill variant="info" pulse>
              Running
            </StatusPill>
            <span className="truncate font-medium text-[var(--text-primary)]">
              SQL file execution is still running in the background
              {sqlFilePath ? ` (${sqlFilePath.split(/[\\/]/).pop()})` : ""}.
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => setSection("execute_sql")}
            >
              View Progress
            </Button>
            {sqlRunnerJobId && (
              <Button
                type="button"
                variant="destructive-outline"
                size="xs"
                onClick={() => api.cancelDataJob(sqlRunnerJobId).catch(() => {})}
              >
                <Square className="fill-current" />
                Cancel
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Workspace Body (keep SqlFileRunnerPanel mounted so switching sections never drops active progress/logs) */}
      <div
        className={
          section === "execute_sql"
            ? "flex min-h-0 flex-1 flex-col overflow-auto p-4 lg:overflow-hidden"
            : "hidden"
        }
      >
        <SqlFileRunnerPanel
          connectionId={connId}
          database={effDb}
          schema={effSchema}
          filePath={sqlFilePath}
          onFilePathChange={setSqlFilePath}
          layout="split"
          onRunningChange={handleSqlRunnerRunningChange}
        />
      </div>

      {section === "dump" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-auto p-4 lg:overflow-hidden">
          <div className="flex h-full min-h-0 flex-col gap-4 lg:flex-row">
            {/* Left: Table Selector & Dump Configuration */}
            <div className="flex w-full shrink-0 flex-col gap-3 lg:w-[420px] xl:w-[460px] lg:min-h-0 lg:overflow-y-auto">
              <SectionPanel
                title={`Tables (${selectedTables.size}/${tables.length} selected)`}
                className="flex flex-col shrink-0"
                actions={
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        setSelectedTables(new Set(tables.map((t) => t.name)))
                      }
                      disabled={tables.length === 0 || dumpRunning}
                    >
                      Select All
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => setSelectedTables(new Set())}
                      disabled={selectedTables.size === 0 || dumpRunning}
                    >
                      Clear
                    </Button>
                  </div>
                }
                bodyClassName="space-y-2.5 flex flex-col"
              >
                <Input
                  inputSize="sm"
                  value={tableFilter}
                  onChange={(e) => setTableFilter(e.target.value)}
                  placeholder="Filter tables..."
                  leftIcon={<Search className="size-3.5" />}
                />
                <div className="max-h-[240px] min-h-[150px] overflow-y-auto rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-2">
                  {filteredTables.length === 0 ? (
                    <EmptyState
                      compact
                      icon={<Database />}
                      title={
                        tables.length === 0
                          ? "No tables loaded"
                          : "No matching tables"
                      }
                      description={
                        tables.length === 0
                          ? "Select a connection and database above to list tables."
                          : "Try adjusting your table filter."
                      }
                    />
                  ) : (
                    <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                      {filteredTables.map((t) => {
                        const checked = selectedTables.has(t.name);
                        return (
                          <label
                            key={t.name}
                            title={t.name}
                            className={`flex cursor-pointer items-center gap-2 rounded-[var(--radius-xs)] px-2 py-1.5 font-mono text-xs transition-colors ${
                              checked
                                ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                                : "hover:bg-[var(--surface-hover)] text-[var(--text-primary)]"
                            } ${dumpRunning ? "pointer-events-none opacity-60" : ""}`}
                          >
                            <Checkbox
                              checked={checked}
                              disabled={dumpRunning}
                              onCheckedChange={(next) =>
                                setSelectedTables((prev) => {
                                  const copy = new Set(prev);
                                  if (next === true) copy.add(t.name);
                                  else copy.delete(t.name);
                                  return copy;
                                })
                              }
                            />
                            <span className="truncate">{t.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </SectionPanel>

              <SectionPanel
                title="Dump Configuration"
                className="shrink-0"
                bodyClassName="space-y-3.5"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="dump-output-path">
                    Output <code className="font-mono">.sql</code> File Path
                  </Label>
                  <div className="flex gap-1.5">
                    <Input
                      id="dump-output-path"
                      inputSize="md"
                      mono
                      value={dumpPath}
                      title={dumpPath || undefined}
                      disabled={dumpRunning}
                      onChange={(e) => {
                        setDumpPath(e.target.value);
                        if (dumpError) setDumpError(null);
                      }}
                      placeholder={`/tmp/${effDb || "backup"}.sql`}
                      className="flex-1"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="md"
                      disabled={dumpRunning}
                      onClick={async () => {
                        try {
                          const p = await saveDialog({
                            defaultPath: `${effDb || "backup"}.sql`,
                            filters: [{ name: "SQL", extensions: ["sql"] }],
                          });
                          if (typeof p === "string" && p.trim()) {
                            setDumpPath(p);
                            setDumpError(null);
                          }
                        } catch (err) {
                          setDumpError(
                            `Failed to open save dialog: ${formatApiError(err)}`
                          );
                        }
                      }}
                    >
                      <FolderOpen />
                      Browse
                    </Button>
                  </div>
                </div>

                <div className="space-y-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]/60 p-2.5">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]">
                    <Checkbox
                      checked={includeStructure}
                      disabled={dumpRunning}
                      onCheckedChange={(v) => setIncludeStructure(v === true)}
                    />
                    <span>Include Structure (DDL)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]">
                    <Checkbox
                      checked={includeData}
                      disabled={dumpRunning}
                      onCheckedChange={(v) => setIncludeData(v === true)}
                    />
                    <span>Include Data (Chunked INSERT)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]">
                    <Checkbox
                      checked={dropExisting}
                      disabled={dumpRunning}
                      onCheckedChange={(v) => setDropExisting(v === true)}
                    />
                    <span>Add DROP TABLE IF EXISTS</span>
                  </label>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="dump-chunk-size">
                    Rows per INSERT batch
                  </Label>
                  <Input
                    id="dump-chunk-size"
                    type="number"
                    inputSize="sm"
                    mono
                    disabled={dumpRunning}
                    value={chunkSize}
                    onChange={(e) =>
                      setChunkSize(Number(e.target.value) || 250)
                    }
                    className="w-24 text-right"
                  />
                </div>

                {dumpError && dumpStatus === "idle" && (
                  <div className="rounded-[var(--radius-sm)] border border-[var(--status-danger)]/30 bg-[var(--status-danger-subtle)] px-2.5 py-2 font-mono text-xs text-[var(--status-danger-text)]">
                    {dumpError}
                  </div>
                )}

                <Button
                  type="button"
                  variant="default"
                  size="lg"
                  loading={dumpRunning}
                  disabled={dumpRunning}
                  onClick={handleRunDump}
                  className="w-full"
                >
                  {dumpRunning ? (
                    <span className="tabular-nums">
                      Dumping... ({dumpPct.toFixed(0)}%)
                    </span>
                  ) : (
                    <>
                      <Play className="fill-current" />
                      Start Streaming SQL Dump
                    </>
                  )}
                </Button>
              </SectionPanel>
            </div>

            {/* Right: Dump Telemetry & Live Console Log */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
              <Card className="shrink-0 overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]/60 px-3.5 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                      Dump Telemetry
                    </span>
                    <StatusPill
                      variant={dumpStatusMeta.pillVariant}
                      pulse={dumpStatusMeta.pulse}
                    >
                      {dumpStatusMeta.label}
                    </StatusPill>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {dumpRunning ? (
                      <Button
                        type="button"
                        variant="destructive-outline"
                        size="xs"
                        onClick={handleCancelDump}
                      >
                        <Square className="fill-current" />
                        Cancel
                      </Button>
                    ) : dumpStatus !== "idle" ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={handleResetDump}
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
                      {dumpResult?.summary ||
                        (dumpRunning && dumpProgress
                          ? `Dumping table ${Math.min(dumpCompletedTables + 1, dumpTotalTables)}/${dumpTotalTables}: ${dumpProgress.currentItem}`
                          : selectedTables.size > 0
                            ? `Ready to dump ${selectedTables.size} table(s)${dumpPath.trim() ? ` to ${dumpPath.trim().split(/[/\\]/).pop()}` : ""}`
                            : "Select tables and an output .sql path to start streaming SQL dump.")}
                    </span>
                    <span className="shrink-0 font-mono text-xs font-semibold text-[var(--text-secondary)] tabular-nums">
                      {dumpPct.toFixed(1)}%
                    </span>
                  </div>

                  <Progress
                    value={dumpRunning ? Math.max(2, dumpPct) : dumpPct}
                    variant={dumpStatusMeta.progressVariant}
                  />

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                    <span>
                      {dumpCompletedTables}/{dumpTotalTables} tables
                    </span>
                    <span>{dumpRows.toLocaleString()} rows</span>
                    {dumpBytes > 0 && <span>{formatBytes(dumpBytes)}</span>}
                    <span
                      className={
                        dumpErrorsCount > 0
                          ? "font-semibold text-[var(--status-danger-text)]"
                          : ""
                      }
                    >
                      {dumpErrorsCount.toLocaleString()} errors
                    </span>
                    <span>{formatDuration(dumpElapsedMs)} elapsed</span>
                    {dumpRunning &&
                      dumpProgress?.etaMs != null &&
                      dumpProgress.etaMs > 0 && (
                        <span>~{formatDuration(dumpProgress.etaMs)} ETA</span>
                      )}
                  </div>

                  {dumpError && dumpStatus !== "idle" && (
                    <div className="rounded-[var(--radius-sm)] border border-[var(--status-danger)]/30 bg-[var(--status-danger-subtle)] px-2.5 py-2 font-mono text-xs text-[var(--status-danger-text)]">
                      {dumpError}
                    </div>
                  )}
                </div>
              </Card>

              <ConsoleLogViewer
                entries={dumpConsoleEntries}
                title="Live Console Log"
                emptyMessage={
                  dumpRunning
                    ? "Waiting for output..."
                    : "Table dump progress, row counts, and diagnostics will stream here."
                }
                onClear={
                  !dumpRunning
                    ? () => {
                        setDumpLogs([]);
                        setDumpTotalLogCount(0);
                      }
                    : undefined
                }
                headerExtra={
                  dumpTotalLogCount > MAX_DUMP_LOG_ENTRIES ? (
                    <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                      last {MAX_DUMP_LOG_ENTRIES.toLocaleString()} of{" "}
                      {dumpTotalLogCount.toLocaleString()}
                    </span>
                  ) : undefined
                }
                className="min-h-[260px] flex-1"
              />
            </div>
          </div>
        </div>
      )}

      {section === "native_cli" && (
        <div className="flex-1 overflow-auto p-4 space-y-4">
            <div className="space-y-4">
              {/* Auto-detected binaries */}
              <SectionPanel
                title="Auto-Detected Native CLI Binaries (PATH)"
                actions={
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={loadCliTools}
                  >
                    <RefreshCw />
                    Re-scan
                  </Button>
                }
              >
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                  {cliTools.map((t) => {
                    const active = selectedTool === t.name;
                    return (
                      <button
                        key={t.name}
                        type="button"
                        disabled={!t.available}
                        onClick={() => setSelectedTool(t.name)}
                        className={`rounded-[var(--radius-sm)] border p-2.5 text-left transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
                          active
                            ? "border-[var(--accent-border)] bg-[var(--accent-subtle)]"
                            : "border-[var(--border-default)] bg-[var(--surface-canvas)] hover:bg-[var(--surface-hover)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`font-mono text-xs font-semibold ${
                              active
                                ? "text-[var(--accent-text)]"
                                : "text-[var(--text-primary)]"
                            }`}
                          >
                            {t.name}
                          </span>
                          <span
                            className={`size-2 rounded-full ${
                              t.available
                                ? "bg-[var(--status-success)]"
                                : "bg-[var(--text-disabled)]"
                            }`}
                          />
                        </div>
                        <div className="mt-1 text-[10px] font-medium uppercase tracking-wide text-[var(--text-secondary)]">
                          {t.engine} • {t.role}
                        </div>
                        <div className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">
                          {t.available ? t.version || t.path : "Not installed"}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </SectionPanel>

              {/* Split: Runner Form + Live CLI Output */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <SectionPanel
                  title={`Run ${selectedTool}`}
                  className="lg:col-span-5"
                  bodyClassName="space-y-3.5"
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="cli-file-path">
                      Archive / File / Directory Path
                    </Label>
                    <Input
                      id="cli-file-path"
                      inputSize="md"
                      mono
                      value={cliFilePath}
                      onChange={(e) => setCliFilePath(e.target.value)}
                      placeholder={`/tmp/${effDb || "db"}_backup.dump`}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>Format</Label>
                      <Select value={cliFormat} onValueChange={setCliFormat}>
                        <SelectTrigger size="md">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="custom">
                            Custom Binary (-Fc)
                          </SelectItem>
                          <SelectItem value="plain">Plain SQL (-Fp)</SelectItem>
                          <SelectItem value="directory">
                            Directory (-Fd)
                          </SelectItem>
                          <SelectItem value="archive">
                            BSON Archive (--archive)
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="cli-jobs">Parallel Jobs (-j)</Label>
                      <Input
                        id="cli-jobs"
                        type="number"
                        min={1}
                        max={16}
                        inputSize="md"
                        mono
                        value={cliJobs}
                        onChange={(e) =>
                          setCliJobs(Number(e.target.value) || 1)
                        }
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]/60 p-2.5">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]">
                      <Checkbox
                        checked={cliCompress}
                        onCheckedChange={(v) => setCliCompress(v === true)}
                      />
                      <span>Compression (gzip / -Z6)</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]">
                      <Checkbox
                        checked={cliSchemaOnly}
                        onCheckedChange={(v) => setCliSchemaOnly(v === true)}
                      />
                      <span>Schema Only</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]">
                      <Checkbox
                        checked={cliDataOnly}
                        onCheckedChange={(v) => setCliDataOnly(v === true)}
                      />
                      <span>Data Only</span>
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="cli-extra-args">
                      Extra CLI Flags (optional)
                    </Label>
                    <Input
                      id="cli-extra-args"
                      inputSize="md"
                      mono
                      value={cliExtraArgs}
                      onChange={(e) => setCliExtraArgs(e.target.value)}
                      placeholder="--no-owner --no-acl"
                    />
                  </div>

                  <Button
                    type="button"
                    variant="default"
                    size="lg"
                    loading={running}
                    disabled={running}
                    onClick={() => handleRunNativeCli(false)}
                    className="w-full"
                  >
                    {running ? (
                      `Running ${selectedTool}...`
                    ) : (
                      <>
                        <Play className="fill-current" />
                        Run {selectedTool}
                      </>
                    )}
                  </Button>
                </SectionPanel>

                <div className="flex flex-col gap-3 lg:col-span-7">
                  <ConsoleLogViewer
                    entries={cliConsoleEntries}
                    title={`Live CLI Output (${selectedTool})`}
                    emptyMessage="Run a native CLI binary to stream output here."
                    onClear={!running ? () => setCliLogs([]) : undefined}
                    className="min-h-[280px] flex-1"
                  />

                  {cliResult && (
                    <Card className="p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <StatusPill
                            variant={cliResult.ok ? "success" : "destructive"}
                          >
                            Exit Code: {cliResult.exitCode}
                          </StatusPill>
                          <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                            {cliResult.durationMs}ms
                          </span>
                        </div>
                        <span className="truncate font-mono text-[11px] text-[var(--text-secondary)]">
                          {cliResult.commandPreview}
                        </span>
                      </div>
                      {(cliResult.stdout || cliResult.stderr) && (
                        <CodePreview
                          title="Process Output"
                          code={[cliResult.stdout, cliResult.stderr]
                            .filter(Boolean)
                            .join("\n")}
                          maxHeightClassName="max-h-56"
                        />
                      )}
                    </Card>
                  )}
                </div>
              </div>
            </div>
        </div>
      )}
    </div>
  );
};
