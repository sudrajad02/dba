import React, { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  open as openDialog,
  save as saveDialog,
} from "@tauri-apps/plugin-dialog";
import {
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FolderOpen,
  Play,
  Save,
  Square,
  Table2,
  Trash2,
  Upload,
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
} from "@/components/ui";
import type {
  ColumnMapping,
  DataFileFormat,
  DataJobProfile,
  DataJobProgress,
  DataJobResult,
  ImportErrorPolicy,
  SqlExportMode,
} from "../types/dba";

const FORMAT_OPTIONS: { value: DataFileFormat; label: string; ext: string }[] =
  [
    { value: "csv", label: "CSV (.csv)", ext: "csv" },
    { value: "json", label: "JSON Array (.json)", ext: "json" },
    { value: "jsonl", label: "JSON Lines (.jsonl)", ext: "jsonl" },
    { value: "xlsx", label: "Excel (.xlsx)", ext: "xlsx" },
    { value: "sql", label: "SQL Insert/Upsert (.sql)", ext: "sql" },
  ];

export const ImportExportWizard: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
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

  const [mode, setMode] = useState<"export" | "import">(
    tab.wizardMode === "import" ? "import" : "export"
  );
  const [connId, setConnId] = useState(
    tab.connectionId ?? connections[0]?.id ?? ""
  );
  const [database, setDatabase] = useState(tab.database ?? "");
  const [schema, setSchema] = useState(tab.schema ?? "");
  const [table, setTable] = useState(tab.table ?? tab.collection ?? "");
  const [format, setFormat] = useState<DataFileFormat>("csv");
  const [filePath, setFilePath] = useState("");
  const [delimiter, setDelimiter] = useState(",");
  const [includeHeaders, setIncludeHeaders] = useState(true);
  const [sqlMode, setSqlMode] = useState<SqlExportMode>("insert");
  const [errorPolicy, setErrorPolicy] =
    useState<ImportErrorPolicy>("stop_on_error");
  const [batchSize, setBatchSize] = useState(500);
  const [truncateBefore, setTruncateBefore] = useState(false);

  const [mappings, setMappings] = useState<ColumnMapping[]>([]);
  const [previewRows, setPreviewRows] = useState<unknown[][]>([]);
  const [running, setRunning] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<DataJobProgress | null>(null);
  const [result, setResult] = useState<DataJobResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Reusable Profiles
  const [profiles, setProfiles] = useState<DataJobProfile[]>([]);
  const [profileName, setProfileName] = useState("");

  const conn = connections.find((c) => c.id === connId);
  const dbs = databasesByConn[connId] ?? [];
  const effDb = database || conn?.database || dbs[0]?.name || "";
  const schemas = schemasByConnDb[`${connId}::${effDb}`] ?? [];
  const effSchema =
    schema ||
    (conn?.engine === "postgres"
      ? "public"
      : conn?.engine === "mssql"
        ? "dbo"
        : effDb);
  const objects = objectsByKey[`${connId}::${effDb}::${effSchema}`] ?? [];
  const tables = useMemo(
    () =>
      objects.filter(
        (o) =>
          o.kind === "table" || o.kind === "view" || o.kind === "collection"
      ),
    [objects]
  );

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

  const schemaOptions: ComboboxOption[] = useMemo(() => {
    if (schemas.length === 0) {
      return effSchema ? [{ value: effSchema, label: effSchema }] : [];
    }
    return schemas.map((s) => ({ value: s.name, label: s.name }));
  }, [schemas, effSchema]);

  const tableOptions: ComboboxOption[] = useMemo(
    () =>
      tables.map((t) => ({
        value: t.name,
        label: t.name,
        badge: t.kind,
        icon: <Table2 className="size-3.5 text-[var(--text-muted)]" />,
      })),
    [tables]
  );

  const refreshProfiles = useCallback(async () => {
    try {
      const list = await api.listJobProfiles(mode);
      setProfiles(list);
    } catch {
      // ignore
    }
  }, [mode]);

  useEffect(() => {
    refreshProfiles();
  }, [refreshProfiles]);

  const ensureConnectedAndLoaded = async (cid: string) => {
    if (!cid) return;
    if (!connectedIds.has(cid)) {
      await connectTo(cid);
    }
    const dbList = await loadDatabases(cid);
    const c = connections.find((x) => x.id === cid);
    const d = c?.database || dbList[0]?.name;
    if (d) {
      setDatabase(d);
      if (c?.engine === "postgres" || c?.engine === "mssql") {
        const sc = await loadSchemas(cid, d);
        const defSc = c.engine === "mssql" ? "dbo" : "public";
        const chosen =
          sc.find((s) => s.name === defSc)?.name ?? sc[0]?.name ?? defSc;
        setSchema(chosen);
        await loadObjects(cid, d, chosen);
      } else {
        setSchema(d);
        await loadObjects(cid, d, d);
      }
    }
  };

  const handleSelectDatabase = async (nextDb: string) => {
    setDatabase(nextDb);
    setTable("");
    if (!connId || !nextDb) return;
    const c = connections.find((x) => x.id === connId);
    if (c?.engine === "postgres" || c?.engine === "mssql") {
      const sc = await loadSchemas(connId, nextDb);
      const pref = c.engine === "mssql" ? "dbo" : "public";
      const chosen =
        sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
      setSchema(chosen);
      await loadObjects(connId, nextDb, chosen);
    } else if (c?.engine === "mongodb") {
      setSchema("");
      await loadObjects(connId, nextDb, undefined);
    } else {
      setSchema(nextDb);
      await loadObjects(connId, nextDb, nextDb);
    }
  };

  const loadExportColumns = async () => {
    if (!connId || !table) return;
    setError(null);
    try {
      const meta = await api.getTableMetadata(
        connId,
        table,
        effDb || undefined,
        effSchema || undefined
      );
      setMappings(
        meta.columns.map((c) => ({
          sourceColumn: c.name,
          targetColumn: c.name,
          included: true,
          targetType: c.dataType,
        }))
      );
    } catch (err) {
      setError(formatApiError(err));
    }
  };

  const handlePreviewImport = async () => {
    if (!filePath.trim()) {
      setError("Select or enter an input file path first.");
      return;
    }
    setError(null);
    try {
      const res = await api.previewImportFile({
        filePath: filePath.trim(),
        format,
        delimiter,
        hasHeaders: includeHeaders,
        sampleRows: 10,
      });
      setPreviewRows(res.sampleRows);
      setMappings(
        res.columns.map((col) => ({
          sourceColumn: col,
          targetColumn: col,
          included: true,
          targetType: null,
        }))
      );
      addLog(
        "info",
        `Previewed ${res.columns.length} column(s) from ${filePath}`
      );
    } catch (err) {
      setError(formatApiError(err));
    }
  };

  const handleBrowseFile = async () => {
    try {
      const ext = FORMAT_OPTIONS.find((f) => f.value === format)?.ext ?? "csv";
      if (mode === "export") {
        const chosen = await saveDialog({
          defaultPath: `${table || "export"}.${ext}`,
          filters: [{ name: format.toUpperCase(), extensions: [ext] }],
        });
        if (typeof chosen === "string") setFilePath(chosen);
      } else {
        const chosen = await openDialog({
          multiple: false,
          filters: [{ name: format.toUpperCase(), extensions: [ext] }],
        });
        if (typeof chosen === "string") setFilePath(chosen);
      }
    } catch (err) {
      addLog("warn", `File dialog unavailable: ${String(err)}`);
    }
  };

  const executeJob = async (confirmedProduction = false) => {
    if (!connId || !table || !filePath.trim()) {
      setError("Please select connection, table/collection, and file path.");
      return;
    }
    if (
      mode === "import" &&
      conn?.environment === "production" &&
      !confirmedProduction
    ) {
      openSafetyModal({
        title: `Import Data into PRODUCTION (${table})`,
        warnings: [
          `Target connection "${conn.name}" is marked PRODUCTION!`,
          ...(truncateBefore ? ["TRUNCATE before import is enabled!"] : []),
        ],
        sqlPreview: `IMPORT (${format.toUpperCase()}) FROM '${filePath}' INTO ${effSchema ? `${effSchema}.` : ""}${table}`,
        onConfirm: () => executeJob(true),
      });
      return;
    }

    const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let unlistenProgress: (() => void) | null = null;
    setError(null);
    setResult(null);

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
        currentItem:
          mode === "export"
            ? `Starting export of ${table}...`
            : `Starting import into ${table}...`,
        completedItems: 0,
        totalItems: 0,
        rowsProcessed: 0,
        elapsedMs: 0,
        phase: "preparing",
      });
      setRunning(true);

      if (mode === "export") {
        const res = await api.exportTableData({
          jobId,
          connectionId: connId,
          database: effDb || null,
          schema: effSchema || null,
          table,
          format,
          outputPath: filePath.trim(),
          delimiter,
          includeHeaders,
          sqlMode,
          batchSize,
          columnMappings: mappings,
        });
        setResult(res);
        addLog(res.ok ? "success" : "warn", res.summary, undefined, true);
      } else {
        const res = await api.importTableData({
          jobId,
          connectionId: connId,
          database: effDb || null,
          schema: effSchema || null,
          table,
          format,
          filePath: filePath.trim(),
          delimiter,
          hasHeaders: includeHeaders,
          columnMappings: mappings,
          errorPolicy,
          batchSize,
          truncateBefore,
          confirmedProduction,
        });
        setResult(res);
        addLog(res.ok ? "success" : "error", res.summary, undefined, true);
        if (res.rowsProcessed > 0 && effDb) {
          await loadObjects(connId, effDb, effSchema || effDb);
        }
      }
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      addLog("error", msg, undefined, true);
    } finally {
      unlistenProgress?.();
      setRunning(false);
      setActiveJobId(null);
      setProgress(null);
    }
  };

  const handleCancel = async () => {
    if (activeJobId) {
      await api.cancelDataJob(activeJobId);
      addLog("warn", `Requested cancellation for job ${activeJobId}`);
    }
  };

  const handleSaveProfile = async () => {
    if (!profileName.trim()) return;
    try {
      await api.saveJobProfile({
        id: "",
        name: profileName.trim(),
        kind: mode,
        config: {
          connId,
          database: effDb,
          schema: effSchema,
          table,
          format,
          filePath,
          delimiter,
          includeHeaders,
          sqlMode,
          errorPolicy,
          batchSize,
          truncateBefore,
          mappings,
        },
        updatedAt: "",
      });
      setProfileName("");
      addLog("success", `Saved ${mode} profile "${profileName.trim()}"`);
      await refreshProfiles();
    } catch (err) {
      setError(formatApiError(err));
    }
  };

  const applyProfile = (p: DataJobProfile) => {
    const cfg = p.config as Record<string, unknown>;
    if (typeof cfg.connId === "string") setConnId(cfg.connId);
    if (typeof cfg.database === "string") setDatabase(cfg.database);
    if (typeof cfg.schema === "string") setSchema(cfg.schema);
    if (typeof cfg.table === "string") setTable(cfg.table);
    if (typeof cfg.format === "string") setFormat(cfg.format as DataFileFormat);
    if (typeof cfg.filePath === "string") setFilePath(cfg.filePath);
    if (typeof cfg.delimiter === "string") setDelimiter(cfg.delimiter);
    if (typeof cfg.includeHeaders === "boolean")
      setIncludeHeaders(cfg.includeHeaders);
    if (typeof cfg.sqlMode === "string") setSqlMode(cfg.sqlMode as SqlExportMode);
    if (typeof cfg.errorPolicy === "string")
      setErrorPolicy(cfg.errorPolicy as ImportErrorPolicy);
    if (typeof cfg.batchSize === "number") setBatchSize(cfg.batchSize);
    if (typeof cfg.truncateBefore === "boolean")
      setTruncateBefore(cfg.truncateBefore);
    if (Array.isArray(cfg.mappings)) setMappings(cfg.mappings as ColumnMapping[]);
    addLog("info", `Loaded profile "${p.name}"`);
  };

  return (
    <div className="flex h-full flex-col bg-[var(--surface-canvas)] text-xs text-[var(--text-primary)]">
      {/* Unified Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2 shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl
            size="sm"
            value={mode}
            onValueChange={setMode}
            options={[
              { value: "export", label: "Export Wizard", icon: <Download /> },
              { value: "import", label: "Import Wizard", icon: <Upload /> },
            ]}
          />
          <span className="hidden text-[11px] text-[var(--text-muted)] md:inline">
            Built-in Rust Streaming Engine (CSV • JSON/JSONL • Excel .xlsx • SQL)
          </span>
        </div>

        {!(mode === "import" && format === "sql") && (
          <div className="flex items-center gap-2">
            {running ? (
              <Button
                type="button"
                variant="destructive-outline"
                size="sm"
                onClick={handleCancel}
              >
                <Square className="fill-current" />
                Cancel Job
              </Button>
            ) : (
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => executeJob(false)}
              >
                <Play className="fill-current" />
                {mode === "export" ? "Start Export" : "Start Import"}
              </Button>
            )}
          </div>
        )}
      </div>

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

      {running && progress && (
        <div className="space-y-1.5 border-b border-[var(--border-subtle)] bg-[var(--status-info-subtle)] px-4 py-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <StatusPill variant="info" pulse>
                Running
              </StatusPill>
              <span className="truncate font-medium text-[var(--text-primary)]">
                {progress.currentItem ||
                  (mode === "export"
                    ? "Exporting data..."
                    : "Importing data...")}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
              <span>
                {progress.rowsProcessed.toLocaleString()}
                {progress.totalItems > 0
                  ? ` / ${progress.totalItems.toLocaleString()}`
                  : ""}{" "}
                rows
              </span>
              {(progress.failedItems ?? 0) > 0 && (
                <span className="font-semibold text-[var(--status-danger-text)]">
                  {progress.failedItems?.toLocaleString()} failed
                </span>
              )}
              <span>{(progress.elapsedMs / 1000).toFixed(1)}s</span>
              <span className="w-12 text-right font-semibold text-[var(--status-info-text)]">
                {progress.percent.toFixed(1)}%
              </span>
            </div>
          </div>
          <Progress value={Math.max(2, progress.percent)} variant="info" />
        </div>
      )}

      {/* Full-Viewport Responsive Grid */}
      <div className="grid flex-1 grid-cols-1 gap-4 overflow-auto p-4 lg:grid-cols-12">
        {/* Left/Center Config & Mapping */}
        <div className="space-y-4 lg:col-span-8 xl:col-span-9">
          <SectionPanel
            title="1. Source / Target & Format"
            bodyClassName="space-y-4"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="space-y-1.5">
                <Label>Connection</Label>
                <Combobox
                  size="md"
                  options={connectionOptions}
                  value={connId}
                  onValueChange={(val) => {
                    setConnId(val);
                    ensureConnectedAndLoaded(val);
                  }}
                  placeholder="Select connection..."
                  searchPlaceholder="Search connections..."
                  emptyText="No connections found."
                />
              </div>
              <div className="space-y-1.5">
                <Label>Database</Label>
                <Combobox
                  size="md"
                  options={databaseOptions}
                  value={effDb}
                  onValueChange={handleSelectDatabase}
                  placeholder="Select database..."
                  searchPlaceholder="Search databases..."
                  emptyText="No databases found."
                  disabled={!connId}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Schema</Label>
                <Combobox
                  size="md"
                  options={schemaOptions}
                  value={effSchema}
                  onValueChange={(val) => {
                    setSchema(val);
                    loadObjects(connId, effDb, val);
                  }}
                  placeholder="Schema..."
                  searchPlaceholder="Search schemas..."
                  emptyText="No schemas."
                  disabled={!connId || !effDb}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Table / Collection</Label>
                <Combobox
                  size="md"
                  options={tableOptions}
                  value={mode === "import" && format === "sql" ? "" : table}
                  onValueChange={setTable}
                  allowCustomValue
                  disabled={mode === "import" && format === "sql"}
                  placeholder={
                    mode === "import" && format === "sql"
                      ? "Entire database (.sql)"
                      : "Select or type table..."
                  }
                  searchPlaceholder="Search tables..."
                  emptyText="Type a table name..."
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>File Format</Label>
                <Select
                  value={format}
                  onValueChange={(val) => setFormat(val as DataFileFormat)}
                >
                  <SelectTrigger size="md">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FORMAT_OPTIONS.map((f) => (
                      <SelectItem key={f.value} value={f.value}>
                        {f.value === "sql" && mode === "import"
                          ? "SQL Script (.sql)"
                          : f.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="ie-file-path">
                  {mode === "export" ? "Output File Path" : "Input File Path"}
                </Label>
                <div className="flex gap-1.5">
                  <Input
                    id="ie-file-path"
                    inputSize="md"
                    mono
                    value={filePath}
                    onChange={(e) => setFilePath(e.target.value)}
                    placeholder={`/tmp/${table || "data"}.${format}`}
                    className="flex-1"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="md"
                    onClick={handleBrowseFile}
                  >
                    <FolderOpen />
                    Browse
                  </Button>
                </div>
              </div>
            </div>

            {!(mode === "import" && format === "sql") && (
              <div className="flex flex-wrap items-center gap-4 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]/60 p-3">
                {format === "csv" && (
                  <div className="flex items-center gap-2">
                    <Label htmlFor="ie-delimiter">Delimiter</Label>
                    <Input
                      id="ie-delimiter"
                      inputSize="sm"
                      mono
                      value={delimiter}
                      onChange={(e) => setDelimiter(e.target.value)}
                      className="w-12 text-center"
                    />
                  </div>
                )}
                {(format === "csv" || format === "xlsx") && (
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]">
                    <Checkbox
                      checked={includeHeaders}
                      onCheckedChange={(v) => setIncludeHeaders(v === true)}
                    />
                    <span>
                      {mode === "export"
                        ? "Include header row"
                        : "First row is header"}
                    </span>
                  </label>
                )}
                {mode === "export" && format === "sql" && (
                  <div className="flex items-center gap-2">
                    <Label>SQL Mode</Label>
                    <div className="w-56">
                      <Select
                        value={sqlMode}
                        onValueChange={(val) =>
                          setSqlMode(val as SqlExportMode)
                        }
                      >
                        <SelectTrigger size="sm">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="insert">INSERT</SelectItem>
                          <SelectItem value="upsert">
                            UPSERT (ON CONFLICT / DUPLICATE KEY)
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}
                {mode === "import" && (
                  <>
                    <div className="flex items-center gap-2">
                      <Label>Error Policy</Label>
                      <div className="w-44">
                        <Select
                          value={errorPolicy}
                          onValueChange={(val) =>
                            setErrorPolicy(val as ImportErrorPolicy)
                          }
                        >
                          <SelectTrigger size="sm">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="stop_on_error">
                              Stop on error
                            </SelectItem>
                            <SelectItem value="skip_and_log">
                              Skip &amp; log errors
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--status-warning-text)]">
                      <Checkbox
                        checked={truncateBefore}
                        onCheckedChange={(v) => setTruncateBefore(v === true)}
                      />
                      <span>Truncate table first</span>
                    </label>
                  </>
                )}
                <div className="flex items-center gap-2">
                  <Label htmlFor="ie-batch-size">Batch Size</Label>
                  <Input
                    id="ie-batch-size"
                    type="number"
                    inputSize="sm"
                    mono
                    value={batchSize}
                    onChange={(e) =>
                      setBatchSize(Number(e.target.value) || 250)
                    }
                    className="w-20 text-right"
                  />
                </div>
              </div>
            )}
          </SectionPanel>

          {/* Step 2: SQL File Runner OR Column Mapping */}
          {mode === "import" && format === "sql" ? (
            <SqlFileRunnerPanel
              connectionId={connId}
              database={effDb}
              schema={effSchema}
              filePath={filePath}
              onFilePathChange={setFilePath}
              hideFilePicker
              layout="stacked"
            />
          ) : (
            <SectionPanel
              title="2. Column Mapping & Type Transform"
              actions={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={
                    mode === "export" ? loadExportColumns : handlePreviewImport
                  }
                >
                  {mode === "export"
                    ? "Load Table Columns"
                    : "Preview File & Detect Columns"}
                </Button>
              }
              bodyClassName="space-y-3"
            >
              {mappings.length === 0 ? (
                <EmptyState
                  compact
                  icon={<FileSpreadsheet />}
                  title="Automatic 1:1 column mapping"
                  description="Leave empty to map all columns automatically, or load columns above to rename or cast types."
                />
              ) : (
                <div className="overflow-x-auto rounded-[var(--radius-sm)] border border-[var(--border-subtle)]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[11px] font-semibold text-[var(--text-secondary)]">
                        <th className="w-10 px-2.5 py-2">Inc</th>
                        <th className="px-2.5 py-2">Source Column</th>
                        <th className="px-2.5 py-2">Target Column</th>
                        <th className="px-2.5 py-2">Type Cast (optional)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {mappings.map((m, idx) => (
                        <tr
                          key={`${m.sourceColumn}-${idx}`}
                          className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--surface-hover)]/40"
                        >
                          <td className="px-2.5 py-1.5">
                            <Checkbox
                              checked={m.included}
                              onCheckedChange={(v) =>
                                setMappings((prev) =>
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, included: v === true } : x
                                  )
                                )
                              }
                            />
                          </td>
                          <td className="px-2.5 py-1.5 font-mono text-[var(--text-primary)]">
                            {m.sourceColumn}
                          </td>
                          <td className="px-2.5 py-1.5">
                            <Input
                              inputSize="xs"
                              mono
                              value={m.targetColumn}
                              onChange={(e) =>
                                setMappings((prev) =>
                                  prev.map((x, i) =>
                                    i === idx
                                      ? { ...x, targetColumn: e.target.value }
                                      : x
                                  )
                                )
                              }
                            />
                          </td>
                          <td className="px-2.5 py-1.5">
                            <Input
                              inputSize="xs"
                              mono
                              value={m.targetType ?? ""}
                              onChange={(e) =>
                                setMappings((prev) =>
                                  prev.map((x, i) =>
                                    i === idx
                                      ? {
                                          ...x,
                                          targetType: e.target.value || null,
                                        }
                                      : x
                                  )
                                )
                              }
                              placeholder="auto / int / float / bool / json"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {previewRows.length > 0 && mode === "import" && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                    File Preview (first {previewRows.length} rows)
                  </div>
                  <div className="max-h-44 overflow-auto rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-canvas)]">
                    <table className="w-full text-left font-mono text-[11px]">
                      <tbody>
                        {previewRows.map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className="border-b border-[var(--border-subtle)] last:border-b-0"
                          >
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className="max-w-[160px] truncate px-2 py-1 text-[var(--text-primary)]"
                              >
                                {cell === null ? (
                                  <span className="italic text-[var(--text-muted)]">
                                    NULL
                                  </span>
                                ) : (
                                  String(cell)
                                )}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </SectionPanel>
          )}

          {/* Job Result (tabular mode) */}
          {result && !(mode === "import" && format === "sql") && (
            <Card className="p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold">
                {result.ok ? (
                  <CheckCircle2 className="size-4 shrink-0 text-[var(--status-success-text)]" />
                ) : (
                  <XCircle className="size-4 shrink-0 text-[var(--status-danger-text)]" />
                )}
                <span className="text-[var(--text-primary)]">
                  {result.summary}
                </span>
                <Badge
                  variant="neutral"
                  className="ml-auto font-mono tabular-nums"
                >
                  {result.durationMs}ms
                </Badge>
              </div>
              {result.errors.length > 0 && (
                <CodePreview
                  title="Job Errors"
                  code={result.errors.join("\n")}
                  maxHeightClassName="max-h-40"
                />
              )}
            </Card>
          )}
        </div>

        {/* Right Column: Reusable Profiles */}
        <div className="lg:col-span-4 xl:col-span-3">
          <SectionPanel
            title="Reusable Profiles (.dvjob.json)"
            bodyClassName="space-y-3"
          >
            <div className="flex gap-1.5">
              <Input
                inputSize="sm"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder={`Save current ${mode} config...`}
                className="flex-1"
              />
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={!profileName.trim()}
                onClick={handleSaveProfile}
              >
                <Save />
                Save
              </Button>
            </div>

            <div className="space-y-1.5">
              {profiles.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                  No saved {mode} profiles yet.
                </div>
              ) : (
                profiles.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-2 transition-colors hover:border-[var(--border-strong)]"
                  >
                    <button
                      type="button"
                      onClick={() => applyProfile(p)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="truncate font-medium text-[var(--text-primary)] hover:text-[var(--accent-text)]">
                        {p.name}
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                        {new Date(p.updatedAt).toLocaleString()}
                      </div>
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={async () => {
                        await api.deleteJobProfile(p.id);
                        refreshProfiles();
                      }}
                      aria-label={`Delete profile ${p.name}`}
                    >
                      <Trash2 className="text-[var(--text-muted)] hover:text-[var(--status-danger-text)]" />
                    </Button>
                  </div>
                ))
              )}
            </div>
          </SectionPanel>
        </div>
      </div>
    </div>
  );
};
