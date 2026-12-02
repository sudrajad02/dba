import React, { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  CheckCircle2,
  Database,
  FileCode2,
  FolderOpen,
  HardDriveDownload,
  Play,
  RefreshCw,
  Search,
  Square,
  Terminal,
  XCircle,
} from "lucide-react";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import { EngineIcon } from "./EngineIcon";
import { SqlFileRunnerPanel } from "./SqlFileRunnerPanel";
import {
  Badge,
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

  // Common job state (for Built-in SQL Dump & Native CLI)
  const [running, setRunning] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<DataJobProgress | null>(null);
  const [jobResult, setJobResult] = useState<DataJobResult | null>(null);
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
      connections.map((c) => ({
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
      setError("Please select a connection.");
      return;
    }
    if (tbls.length === 0) {
      setError("Please select at least one table to dump.");
      return;
    }
    let targetPath = dumpPath.trim();
    if (!targetPath) {
      try {
        const picked = await saveDialog({
          defaultPath: `${effDb || "backup"}_dump.sql`,
          filters: [{ name: "SQL", extensions: ["sql"] }],
        });
        if (typeof picked === "string" && picked.trim()) {
          targetPath = picked.trim();
          setDumpPath(targetPath);
        } else {
          setError(
            "Please choose an output .sql file path (or click Browse)."
          );
          return;
        }
      } catch (err) {
        setError(`Failed to open save dialog: ${formatApiError(err)}`);
        return;
      }
    }
    const jobId = `dump-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let unlistenProgress: (() => void) | null = null;
    setError(null);
    setJobResult(null);
    try {
      unlistenProgress = await listen<DataJobProgress>(
        "data-job-progress",
        (event) => {
          if (event.payload && event.payload.jobId === jobId) {
            setProgress(event.payload);
          }
        }
      );
      setActiveJobId(jobId);
      setProgress({
        jobId,
        percent: 0,
        currentItem: tbls[0] ?? "Initializing...",
        completedItems: 0,
        totalItems: tbls.length,
        rowsProcessed: 0,
        elapsedMs: 0,
        phase: "preparing",
      });
      setRunning(true);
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
      setJobResult(res);
      addLog(res.ok ? "success" : "warn", res.summary, undefined, true);
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      addLog("error", `SQL dump failed: ${msg}`, undefined, true);
    } finally {
      unlistenProgress?.();
      setRunning(false);
      setActiveJobId(null);
      setProgress(null);
    }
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
              disabled={running || sqlRunnerRunning}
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
              disabled={!connId || running || sqlRunnerRunning}
              ariaLabel="Database"
            />
          </div>
          {running && activeJobId && section !== "execute_sql" && (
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

      {/* Top Error Notice */}
      {error && (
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

      {/* Active Progress Banner (Built-in Dump & Native CLI) */}
      {running && section !== "execute_sql" && (
        <div className="space-y-1.5 border-b border-[var(--border-subtle)] bg-[var(--status-info-subtle)] px-4 py-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <StatusPill variant="info" pulse>
                Running
              </StatusPill>
              <span className="truncate font-medium text-[var(--text-primary)]">
                {section === "dump"
                  ? progress
                    ? `Dumping table ${Math.min(progress.completedItems + 1, progress.totalItems)}/${progress.totalItems}: ${progress.currentItem}`
                    : "Streaming SQL Dump..."
                  : `Running ${selectedTool}...`}
              </span>
            </div>
            {progress && (
              <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                <span>{progress.rowsProcessed.toLocaleString()} rows</span>
                <span>{(progress.elapsedMs / 1000).toFixed(1)}s</span>
                <span className="w-12 text-right font-semibold text-[var(--status-info-text)]">
                  {progress.percent.toFixed(1)}%
                </span>
              </div>
            )}
          </div>
          <Progress
            value={progress ? Math.max(2, progress.percent) : undefined}
            indeterminate={!progress}
            variant="info"
          />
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

      {section !== "execute_sql" && (
        <div className="flex-1 overflow-auto p-4 space-y-4">
          {section === "dump" && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Left: Table Selector */}
              <SectionPanel
                title={`Tables (${selectedTables.size}/${tables.length} selected)`}
                className="lg:col-span-7 flex flex-col"
                actions={
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        setSelectedTables(new Set(tables.map((t) => t.name)))
                      }
                      disabled={tables.length === 0}
                    >
                      Select All
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => setSelectedTables(new Set())}
                      disabled={selectedTables.size === 0}
                    >
                      Clear
                    </Button>
                  </div>
                }
                bodyClassName="space-y-2.5 flex-1 flex flex-col"
              >
                <Input
                  inputSize="sm"
                  value={tableFilter}
                  onChange={(e) => setTableFilter(e.target.value)}
                  placeholder="Filter tables..."
                  leftIcon={<Search className="size-3.5" />}
                />
                <div className="max-h-[420px] min-h-[220px] flex-1 overflow-y-auto rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-2">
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
                    <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 xl:grid-cols-3">
                      {filteredTables.map((t) => {
                        const checked = selectedTables.has(t.name);
                        return (
                          <label
                            key={t.name}
                            className={`flex cursor-pointer items-center gap-2 rounded-[var(--radius-xs)] px-2 py-1.5 font-mono text-xs transition-colors ${
                              checked
                                ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                                : "hover:bg-[var(--surface-hover)] text-[var(--text-primary)]"
                            }`}
                          >
                            <Checkbox
                              checked={checked}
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

              {/* Right: Dump Output & Options */}
              <div className="space-y-4 lg:col-span-5">
                <SectionPanel
                  title="Dump Configuration"
                  bodyClassName="space-y-4"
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
                        onChange={(e) => {
                          setDumpPath(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder={`/tmp/${effDb || "backup"}_dump.sql`}
                        className="flex-1"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="md"
                        onClick={async () => {
                          try {
                            const p = await saveDialog({
                              defaultPath: `${effDb || "backup"}_dump.sql`,
                              filters: [{ name: "SQL", extensions: ["sql"] }],
                            });
                            if (typeof p === "string" && p.trim()) {
                              setDumpPath(p);
                              setError(null);
                            }
                          } catch (err) {
                            setError(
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

                  <div className="space-y-2.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]/60 p-3">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]">
                      <Checkbox
                        checked={includeStructure}
                        onCheckedChange={(v) => setIncludeStructure(v === true)}
                      />
                      <span>Include Structure (DDL)</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]">
                      <Checkbox
                        checked={includeData}
                        onCheckedChange={(v) => setIncludeData(v === true)}
                      />
                      <span>Include Data (Chunked INSERT)</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]">
                      <Checkbox
                        checked={dropExisting}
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
                      value={chunkSize}
                      onChange={(e) =>
                        setChunkSize(Number(e.target.value) || 250)
                      }
                      className="w-24 text-right"
                    />
                  </div>

                  <Button
                    type="button"
                    variant="default"
                    size="lg"
                    loading={running}
                    disabled={running}
                    onClick={handleRunDump}
                    className="w-full"
                  >
                    {running ? (
                      <span className="tabular-nums">
                        Dumping...{" "}
                        {progress ? `(${progress.percent.toFixed(0)}%)` : ""}
                      </span>
                    ) : (
                      <>
                        <Play className="fill-current" />
                        Start Streaming SQL Dump
                      </>
                    )}
                  </Button>
                </SectionPanel>

                {jobResult && (
                  <Card className="p-3.5 space-y-2.5">
                    <div className="flex items-center gap-2 font-semibold text-xs">
                      {jobResult.ok ? (
                        <CheckCircle2 className="size-4 shrink-0 text-[var(--status-success-text)]" />
                      ) : (
                        <XCircle className="size-4 shrink-0 text-[var(--status-danger-text)]" />
                      )}
                      <span className="text-[var(--text-primary)]">
                        {jobResult.summary}
                      </span>
                      <Badge variant="neutral" className="ml-auto font-mono tabular-nums">
                        {jobResult.durationMs}ms
                      </Badge>
                    </div>
                    {jobResult.errors.length > 0 && (
                      <CodePreview
                        title="Errors"
                        code={jobResult.errors.join("\n")}
                        maxHeightClassName="max-h-40"
                      />
                    )}
                  </Card>
                )}
              </div>
            </div>
          )}

          {section === "native_cli" && (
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
          )}
        </div>
      )}
    </div>
  );
};
