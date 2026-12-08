import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  GitCompare,
  Play,
  RefreshCw,
  Table2,
  XCircle,
} from "lucide-react";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import { EngineIcon } from "./EngineIcon";
import {
  Badge,
  Button,
  Checkbox,
  CodePreview,
  Combobox,
  EmptyState,
  Input,
  Label,
  SectionPanel,
  SegmentedControl,
  type BadgeProps,
  type ComboboxOption,
} from "@/components/ui";
import type {
  DataSyncPlan,
  StructureSyncPlan,
  SyncDiffStatus,
  SyncExecutionResult,
} from "../types/dba";

const STATUS_VARIANT: Record<SyncDiffStatus, BadgeProps["variant"]> = {
  new: "success",
  modified: "warning",
  deleted: "destructive",
  unchanged: "neutral",
};

export const SyncWizard: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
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

  const sqlConns = useMemo(
    () => connections.filter((c) => c.engine !== "mongodb" && c.engine !== "redis"),
    [connections]
  );

  const [mode, setMode] = useState<"structure" | "data">(
    tab.wizardMode === "data_sync" ? "data" : "structure"
  );

  const [srcConnId, setSrcConnId] = useState(
    tab.connectionId ?? sqlConns[0]?.id ?? ""
  );
  const [srcDb, setSrcDb] = useState(tab.database ?? "");
  const [srcSchema, setSrcSchema] = useState(tab.schema ?? "");

  const [tgtConnId, setTgtConnId] = useState(
    sqlConns[1]?.id ?? sqlConns[0]?.id ?? ""
  );
  const [tgtDb, setTgtDb] = useState("");
  const [tgtSchema, setTgtSchema] = useState("");

  // Structure sync state
  const [includeDrops, setIncludeDrops] = useState(false);
  const [structPlan, setStructPlan] = useState<StructureSyncPlan | null>(null);
  const [selectedStructTables, setSelectedStructTables] = useState<Set<string>>(
    new Set()
  );
  const [expandedTables, setExpandedTables] = useState<Set<string>>(new Set());

  // Data sync state
  const [selectedDataTables, setSelectedDataTables] = useState<Set<string>>(
    new Set()
  );
  const [customKeys, setCustomKeys] = useState<Record<string, string>>({});
  const [includeDeletes, setIncludeDeletes] = useState(false);
  const [dataPlan, setDataPlan] = useState<DataSyncPlan | null>(null);
  const [activeDataTable, setActiveDataTable] = useState<string | null>(null);

  // Shared run/result state
  const [comparing, setComparing] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [execResult, setExecResult] = useState<SyncExecutionResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const srcConn = sqlConns.find((c) => c.id === srcConnId);
  const tgtConn = sqlConns.find((c) => c.id === tgtConnId);

  const srcDbs = databasesByConn[srcConnId] ?? [];
  const effSrcDb = srcDb || srcConn?.database || srcDbs[0]?.name || "";
  const srcSchemas = schemasByConnDb[`${srcConnId}::${effSrcDb}`] ?? [];
  const effSrcSchema =
    srcSchema ||
    (srcConn?.engine === "postgres"
      ? "public"
      : srcConn?.engine === "mssql"
      ? "dbo"
      : effSrcDb);
  const srcTables = (
    objectsByKey[`${srcConnId}::${effSrcDb}::${effSrcSchema}`] ?? []
  ).filter((o) => o.kind === "table");

  const tgtDbs = databasesByConn[tgtConnId] ?? [];
  const effTgtDb = tgtDb || tgtConn?.database || tgtDbs[0]?.name || "";
  const tgtSchemas = schemasByConnDb[`${tgtConnId}::${effTgtDb}`] ?? [];
  const effTgtSchema =
    tgtSchema ||
    (tgtConn?.engine === "postgres"
      ? "public"
      : tgtConn?.engine === "mssql"
      ? "dbo"
      : effTgtDb);

  const sqlConnectionOptions: ComboboxOption[] = useMemo(
    () =>
      sqlConns.map((c) => ({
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
    [sqlConns, connectedIds]
  );

  const srcDatabaseOptions: ComboboxOption[] = useMemo(() => {
    if (srcDbs.length === 0) {
      return effSrcDb
        ? [
            {
              value: effSrcDb,
              label: effSrcDb,
              icon: <Database className="size-3.5 text-[var(--text-muted)]" />,
            },
          ]
        : [];
    }
    return srcDbs.map((d) => ({
      value: d.name,
      label: d.name,
      icon: <Database className="size-3.5 text-[var(--text-muted)]" />,
    }));
  }, [srcDbs, effSrcDb]);

  const srcSchemaOptions: ComboboxOption[] = useMemo(() => {
    if (srcSchemas.length === 0) {
      return effSrcSchema ? [{ value: effSrcSchema, label: effSrcSchema }] : [];
    }
    return srcSchemas.map((s) => ({ value: s.name, label: s.name }));
  }, [srcSchemas, effSrcSchema]);

  const tgtDatabaseOptions: ComboboxOption[] = useMemo(() => {
    if (tgtDbs.length === 0) {
      return effTgtDb
        ? [
            {
              value: effTgtDb,
              label: effTgtDb,
              icon: <Database className="size-3.5 text-[var(--text-muted)]" />,
            },
          ]
        : [];
    }
    return tgtDbs.map((d) => ({
      value: d.name,
      label: d.name,
      icon: <Database className="size-3.5 text-[var(--text-muted)]" />,
    }));
  }, [tgtDbs, effTgtDb]);

  const tgtSchemaOptions: ComboboxOption[] = useMemo(() => {
    if (tgtSchemas.length === 0) {
      return effTgtSchema ? [{ value: effTgtSchema, label: effTgtSchema }] : [];
    }
    return tgtSchemas.map((s) => ({ value: s.name, label: s.name }));
  }, [tgtSchemas, effTgtSchema]);

  const initConn = async (cid: string, isSrc: boolean) => {
    if (!cid) return;
    try {
      if (!connectedIds.has(cid)) await connectTo(cid);
      const dbs = await loadDatabases(cid);
      const c = sqlConns.find((x) => x.id === cid);
      const d = c?.database || dbs[0]?.name || "";
      if (isSrc) setSrcDb(d);
      else setTgtDb(d);
      if (d && (c?.engine === "postgres" || c?.engine === "mssql")) {
        const sc = await loadSchemas(cid, d);
        const pref = c.engine === "mssql" ? "dbo" : "public";
        const chosen = sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
        if (isSrc) setSrcSchema(chosen);
        else setTgtSchema(chosen);
        await loadObjects(cid, d, chosen);
      } else if (d) {
        if (isSrc) setSrcSchema(d);
        else setTgtSchema(d);
        await loadObjects(cid, d, d);
      }
    } catch (e) {
      setError(formatApiError(e));
    }
  };

  useEffect(() => {
    if (srcConnId && !srcDbs.length) {
      initConn(srcConnId, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcConnId]);

  useEffect(() => {
    if (tgtConnId && !tgtDbs.length) {
      initConn(tgtConnId, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tgtConnId]);

  const handleCompareStructure = async () => {
    if (!srcConnId || !tgtConnId) return;
    setError(null);
    setExecResult(null);
    setComparing(true);
    try {
      if (!connectedIds.has(srcConnId)) await connectTo(srcConnId);
      if (!connectedIds.has(tgtConnId)) await connectTo(tgtConnId);
      const plan = await api.computeStructureSync({
        sourceConnectionId: srcConnId,
        sourceDatabase: effSrcDb || null,
        sourceSchema: effSrcSchema || null,
        targetConnectionId: tgtConnId,
        targetDatabase: effTgtDb || null,
        targetSchema: effTgtSchema || null,
        includeDrops,
      });
      setStructPlan(plan);
      const changed = new Set(
        plan.tables
          .filter((t) => t.ddlStatements.length > 0)
          .map((t) => t.tableName)
      );
      setSelectedStructTables(changed);
      setExpandedTables(new Set(Array.from(changed).slice(0, 5)));
      addLog("info", `Structure Sync compare: ${plan.summary}`);
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setComparing(false);
    }
  };

  const handleCompareData = async () => {
    if (!srcConnId || !tgtConnId) return;
    const picked = Array.from(selectedDataTables);
    if (picked.length === 0) {
      setError("Select at least one source table to compare data.");
      return;
    }
    setError(null);
    setExecResult(null);
    setComparing(true);
    try {
      if (!connectedIds.has(srcConnId)) await connectTo(srcConnId);
      if (!connectedIds.has(tgtConnId)) await connectTo(tgtConnId);
      const plan = await api.computeDataSync({
        sourceConnectionId: srcConnId,
        sourceDatabase: effSrcDb || null,
        sourceSchema: effSrcSchema || null,
        targetConnectionId: tgtConnId,
        targetDatabase: effTgtDb || null,
        targetSchema: effTgtSchema || null,
        tables: picked.map((t) => ({
          sourceTable: t,
          targetTable: t,
          keyColumns: (customKeys[t] || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        })),
        includeDeletes,
        maxDiffRowsPerTable: 150,
      });
      setDataPlan(plan);
      setActiveDataTable(plan.tables[0]?.sourceTable ?? null);
      addLog("info", `Data Sync compare: ${plan.summary}`);
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setComparing(false);
    }
  };

  const activeStatements = useMemo(() => {
    if (mode === "structure" && structPlan) {
      return structPlan.tables
        .filter((t) => selectedStructTables.has(t.tableName))
        .flatMap((t) => t.ddlStatements);
    }
    if (mode === "data" && dataPlan) {
      return dataPlan.tables.flatMap((t) => t.statements);
    }
    return [];
  }, [mode, structPlan, selectedStructTables, dataPlan]);

  const executeStatements = async (confirmedProd: boolean) => {
    if (!tgtConnId || activeStatements.length === 0) return;
    setExecuting(true);
    setError(null);
    try {
      const res = await api.executeSyncScript({
        connectionId: tgtConnId,
        database: effTgtDb || null,
        statements: activeStatements,
        stopOnError: true,
        confirmedProduction: confirmedProd,
      });
      setExecResult(res);
      addLog(res.ok ? "success" : "error", `Sync executed: ${res.summary}`);
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setExecuting(false);
    }
  };

  const handleApplySync = () => {
    if (activeStatements.length === 0) return;
    if (tgtConn?.environment === "production") {
      openSafetyModal({
        title: `Apply ${mode === "structure" ? "Structure" : "Data"} Sync to PRODUCTION`,
        warnings: [
          `Target connection "${tgtConn.name}" is tagged as PRODUCTION.`,
          `This will execute ${activeStatements.length} statement(s) on ${effTgtDb || "target database"}.`,
        ],
        sqlPreview: activeStatements.slice(0, 30).join("\n"),
        onConfirm: () => executeStatements(true),
      });
    } else {
      executeStatements(false);
    }
  };

  const currentDataDiff = dataPlan?.tables.find(
    (t) => t.sourceTable === activeDataTable
  );

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--surface-canvas)] text-xs text-[var(--text-primary)]">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2 shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
            <GitCompare className="size-4 text-[var(--accent-text)]" />
            <span>Synchronization</span>
          </div>
          <SegmentedControl
            size="sm"
            value={mode}
            onValueChange={(next) => {
              setMode(next);
              setExecResult(null);
            }}
            options={[
              { value: "structure", label: "Structure Sync" },
              { value: "data", label: "Data Sync" },
            ]}
          />
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={mode === "structure" ? handleCompareStructure : handleCompareData}
            disabled={comparing || !srcConnId || !tgtConnId}
          >
            <RefreshCw className={comparing ? "animate-spin" : ""} />
            <span>{comparing ? "Comparing..." : "Compare"}</span>
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={handleApplySync}
            disabled={executing || activeStatements.length === 0}
            loading={executing}
          >
            {!executing && <Play className="fill-current" />}
            <span>
              {executing
                ? "Applying..."
                : `Apply (${activeStatements.length} stmt)`}
            </span>
          </Button>
        </div>
      </div>

      {/* Source -> Target Picker */}
      <div className="grid grid-cols-1 items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]/40 px-4 py-3 lg:grid-cols-[1fr_auto_1fr] shrink-0">
        <SectionPanel
          title="Source (Reference)"
          bodyClassName="grid grid-cols-1 gap-2 sm:grid-cols-3 p-3"
        >
          <div className="space-y-1">
            <Label>Connection</Label>
            <Combobox
              size="sm"
              options={sqlConnectionOptions}
              value={srcConnId}
              onValueChange={(val) => {
                setSrcConnId(val);
                initConn(val, true);
              }}
              placeholder="Select connection..."
              searchPlaceholder="Search connections..."
              emptyText="No connections found."
            />
          </div>
          <div className="space-y-1">
            <Label>Database</Label>
            <Combobox
              size="sm"
              options={srcDatabaseOptions}
              value={effSrcDb}
              onValueChange={async (nextDb) => {
                setSrcDb(nextDb);
                if (!srcConnId || !nextDb) return;
                if (srcConn?.engine === "postgres" || srcConn?.engine === "mssql") {
                  const sc = await loadSchemas(srcConnId, nextDb);
                  const pref = srcConn.engine === "mssql" ? "dbo" : "public";
                  const chosen = sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
                  setSrcSchema(chosen);
                  await loadObjects(srcConnId, nextDb, chosen);
                } else {
                  setSrcSchema(nextDb);
                  await loadObjects(srcConnId, nextDb, nextDb);
                }
              }}
              placeholder="Database..."
              searchPlaceholder="Search databases..."
              emptyText="No databases found."
              disabled={!srcConnId}
            />
          </div>
          <div className="space-y-1">
            <Label>Schema</Label>
            <Combobox
              size="sm"
              options={srcSchemaOptions}
              value={effSrcSchema}
              onValueChange={(val) => {
                setSrcSchema(val);
                loadObjects(srcConnId, effSrcDb, val);
              }}
              placeholder="Schema..."
              searchPlaceholder="Search schemas..."
              emptyText="No schemas."
              disabled={!srcConnId || !effSrcDb}
            />
          </div>
        </SectionPanel>

        <div className="flex flex-col items-center justify-center gap-1.5 text-[var(--text-secondary)]">
          <ArrowRight className="size-5 text-[var(--accent-text)]" />
          <label className="flex cursor-pointer select-none items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
            <Checkbox
              checked={mode === "structure" ? includeDrops : includeDeletes}
              onCheckedChange={(v) =>
                mode === "structure"
                  ? setIncludeDrops(v === true)
                  : setIncludeDeletes(v === true)
              }
            />
            <span>{mode === "structure" ? "Include DROPs" : "Include DELETEs"}</span>
          </label>
        </div>

        <SectionPanel
          title="Target (To Update)"
          actions={
            tgtConn?.environment === "production" ? (
              <Badge variant="destructive">PRODUCTION</Badge>
            ) : undefined
          }
          bodyClassName="grid grid-cols-1 gap-2 sm:grid-cols-3 p-3"
        >
          <div className="space-y-1">
            <Label>Connection</Label>
            <Combobox
              size="sm"
              options={sqlConnectionOptions}
              value={tgtConnId}
              onValueChange={(val) => {
                setTgtConnId(val);
                initConn(val, false);
              }}
              placeholder="Select connection..."
              searchPlaceholder="Search connections..."
              emptyText="No connections found."
            />
          </div>
          <div className="space-y-1">
            <Label>Database</Label>
            <Combobox
              size="sm"
              options={tgtDatabaseOptions}
              value={effTgtDb}
              onValueChange={async (nextDb) => {
                setTgtDb(nextDb);
                if (!tgtConnId || !nextDb) return;
                if (tgtConn?.engine === "postgres" || tgtConn?.engine === "mssql") {
                  const sc = await loadSchemas(tgtConnId, nextDb);
                  const pref = tgtConn.engine === "mssql" ? "dbo" : "public";
                  const chosen = sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
                  setTgtSchema(chosen);
                  await loadObjects(tgtConnId, nextDb, chosen);
                } else {
                  setTgtSchema(nextDb);
                  await loadObjects(tgtConnId, nextDb, nextDb);
                }
              }}
              placeholder="Database..."
              searchPlaceholder="Search databases..."
              emptyText="No databases found."
              disabled={!tgtConnId}
            />
          </div>
          <div className="space-y-1">
            <Label>Schema</Label>
            <Combobox
              size="sm"
              options={tgtSchemaOptions}
              value={effTgtSchema}
              onValueChange={setTgtSchema}
              placeholder="Schema..."
              searchPlaceholder="Search schemas..."
              emptyText="No schemas."
              disabled={!tgtConnId || !effTgtDb}
            />
          </div>
        </SectionPanel>
      </div>

      {/* Banners */}
      {error && (
        <div className="mx-4 mt-2 flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--status-danger)]/30 bg-[var(--status-danger-subtle)] px-3 py-2 text-[var(--status-danger-text)] shrink-0">
          <div className="flex min-w-0 items-center gap-2">
            <XCircle className="size-4 shrink-0" />
            <span className="truncate font-mono">{error}</span>
          </div>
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
      {execResult && (
        <div
          className={`mx-4 mt-2 flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border px-3 py-2 shrink-0 ${
            execResult.ok
              ? "border-[var(--status-success)]/30 bg-[var(--status-success-subtle)] text-[var(--status-success-text)]"
              : "border-[var(--status-danger)]/30 bg-[var(--status-danger-subtle)] text-[var(--status-danger-text)]"
          }`}
        >
          <div className="flex items-center gap-2">
            {execResult.ok ? (
              <CheckCircle2 className="size-4 shrink-0" />
            ) : (
              <XCircle className="size-4 shrink-0" />
            )}
            <span className="font-medium">
              {execResult.summary} ({execResult.durationMs} ms)
            </span>
          </div>
          {execResult.errors.length > 0 && (
            <span className="max-w-md truncate font-mono text-[11px]">
              {execResult.errors[0]}
            </span>
          )}
        </div>
      )}

      {/* Main Content Area */}
      {mode === "structure" ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-2">
          {/* Left: Visual Schema Diff Tree */}
          <div className="flex min-h-0 flex-col overflow-hidden border-r border-[var(--border-subtle)]">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-2">
              <span className="font-semibold text-[var(--text-primary)]">
                Schema Diff {structPlan ? `— ${structPlan.summary}` : ""}
              </span>
              {structPlan && (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      setSelectedStructTables(
                        new Set(
                          structPlan.tables
                            .filter((t) => t.ddlStatements.length > 0)
                            .map((t) => t.tableName)
                        )
                      )
                    }
                  >
                    Select Changed
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setSelectedStructTables(new Set())}
                  >
                    None
                  </Button>
                </div>
              )}
            </div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
              {!structPlan ? (
                <EmptyState
                  className="h-full"
                  icon={<GitCompare />}
                  title="Ready to compare schemas"
                  description="Choose Source & Target connections above and click Compare to inspect table, column, index, and foreign key differences."
                />
              ) : (
                structPlan.tables.map((t) => {
                  const isOpen = expandedTables.has(t.tableName);
                  const checked = selectedStructTables.has(t.tableName);
                  return (
                    <div
                      key={t.tableName}
                      className="rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-card)]"
                    >
                      <div className="flex items-center gap-2 px-2.5 py-1.5">
                        <Checkbox
                          checked={checked}
                          disabled={t.ddlStatements.length === 0}
                          onCheckedChange={(v) => {
                            const next = new Set(selectedStructTables);
                            if (v === true) next.add(t.tableName);
                            else next.delete(t.tableName);
                            setSelectedStructTables(next);
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = new Set(expandedTables);
                            if (isOpen) next.delete(t.tableName);
                            else next.add(t.tableName);
                            setExpandedTables(next);
                          }}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                        >
                          {isOpen ? (
                            <ChevronDown className="size-3.5 shrink-0 text-[var(--text-muted)]" />
                          ) : (
                            <ChevronRight className="size-3.5 shrink-0 text-[var(--text-muted)]" />
                          )}
                          <Table2 className="size-3.5 shrink-0 text-[var(--accent-text)]" />
                          <span className="truncate font-mono font-medium text-[var(--text-primary)]">
                            {t.tableName}
                          </span>
                        </button>
                        <Badge variant={STATUS_VARIANT[t.status]} className="uppercase">
                          {t.status}
                        </Badge>
                        <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                          {t.ddlStatements.length} DDL
                        </span>
                      </div>
                      {isOpen &&
                        (t.columnDiffs.length > 0 ||
                          t.indexDiffs.length > 0 ||
                          t.fkDiffs.length > 0) && (
                          <div className="space-y-1 border-t border-[var(--border-subtle)] px-7 pb-2 pt-1.5 text-[11px]">
                            {t.columnDiffs.map((c) => (
                              <div
                                key={`c-${c.name}`}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="font-mono text-[var(--text-primary)]">
                                  COL <strong>{c.name}</strong>
                                </span>
                                <span className="truncate text-[var(--text-secondary)]">
                                  {c.details}
                                </span>
                                <Badge variant={STATUS_VARIANT[c.status]} className="uppercase">
                                  {c.status}
                                </Badge>
                              </div>
                            ))}
                            {t.indexDiffs.map((i) => (
                              <div
                                key={`i-${i.name}`}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="font-mono text-[var(--accent-text)]">
                                  IDX {i.name}
                                </span>
                                <span className="truncate text-[var(--text-secondary)]">
                                  {i.details}
                                </span>
                                <Badge variant={STATUS_VARIANT[i.status]} className="uppercase">
                                  {i.status}
                                </Badge>
                              </div>
                            ))}
                            {t.fkDiffs.map((f) => (
                              <div
                                key={`f-${f.name}`}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="font-mono text-[var(--status-warning-text)]">
                                  FK {f.name}
                                </span>
                                <span className="truncate text-[var(--text-secondary)]">
                                  {f.sourceSummary || f.targetSummary}
                                </span>
                                <Badge variant={STATUS_VARIANT[f.status]} className="uppercase">
                                  {f.status}
                                </Badge>
                              </div>
                            ))}
                          </div>
                        )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Generated Migration DDL Script */}
          <div className="flex min-h-0 flex-col overflow-hidden">
            <CodePreview
              title="Migration DDL Preview"
              language="sql"
              code={
                activeStatements.length > 0
                  ? activeStatements.join("\n\n")
                  : "-- No migration statements selected."
              }
              copyable={activeStatements.length > 0}
              className="flex h-full flex-col rounded-none border-0"
              maxHeightClassName="flex-1 min-h-0 max-h-none"
            />
          </div>
        </div>
      ) : (
        /* Data Sync View */
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[280px_1fr]">
          {/* Table selector + custom keys */}
          <div className="flex min-h-0 flex-col overflow-hidden border-r border-[var(--border-subtle)]">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-2">
              <span className="font-semibold text-[var(--text-primary)]">
                Tables ({srcTables.length})
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() =>
                  setSelectedDataTables(
                    selectedDataTables.size === srcTables.length
                      ? new Set()
                      : new Set(srcTables.map((t) => t.name))
                  )
                }
              >
                {selectedDataTables.size === srcTables.length ? "None" : "All"}
              </Button>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
              {srcTables.map((t) => {
                const checked = selectedDataTables.has(t.name);
                return (
                  <div
                    key={t.name}
                    className="space-y-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-card)] p-2"
                  >
                    <label className="flex cursor-pointer items-center gap-2">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(v) => {
                          const next = new Set(selectedDataTables);
                          if (v === true) next.add(t.name);
                          else next.delete(t.name);
                          setSelectedDataTables(next);
                        }}
                      />
                      <span className="truncate font-mono font-medium text-[var(--text-primary)]">
                        {t.name}
                      </span>
                    </label>
                    {checked && (
                      <Input
                        inputSize="xs"
                        mono
                        value={customKeys[t.name] ?? ""}
                        onChange={(e) =>
                          setCustomKeys((prev) => ({
                            ...prev,
                            [t.name]: e.target.value,
                          }))
                        }
                        placeholder="Key cols (blank = auto PK)"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Data diff results & row inspector */}
          <div className="flex min-h-0 flex-col overflow-hidden">
            {!dataPlan ? (
              <EmptyState
                className="flex-1"
                icon={<GitCompare />}
                title="Ready to compare table data"
                description="Select tables on the left and click Compare to compute streaming row-hash differences (Inserts / Updates / Deletes)."
              />
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-2">
                  <div className="flex items-center gap-1.5">
                    <Badge variant="success" className="font-mono tabular-nums">
                      +{dataPlan.totalInserts} Inserts
                    </Badge>
                    <Badge variant="warning" className="font-mono tabular-nums">
                      ~{dataPlan.totalUpdates} Updates
                    </Badge>
                    <Badge variant="destructive" className="font-mono tabular-nums">
                      -{dataPlan.totalDeletes} Deletes
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1 overflow-x-auto">
                    {dataPlan.tables.map((tb) => (
                      <Button
                        key={tb.sourceTable}
                        type="button"
                        variant={activeDataTable === tb.sourceTable ? "default" : "secondary"}
                        size="xs"
                        onClick={() => setActiveDataTable(tb.sourceTable)}
                        className="font-mono"
                      >
                        {tb.sourceTable} ({tb.inserts + tb.updates + tb.deletes})
                      </Button>
                    ))}
                  </div>
                </div>

                {currentDataDiff && (
                  <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden xl:grid-cols-2">
                    <div className="overflow-y-auto border-r border-[var(--border-subtle)] p-2.5 space-y-2">
                      {currentDataDiff.error && (
                        <div className="rounded-[var(--radius-sm)] border border-[var(--status-danger)]/30 bg-[var(--status-danger-subtle)] p-2 font-mono text-[var(--status-danger-text)]">
                          {currentDataDiff.error}
                        </div>
                      )}
                      {currentDataDiff.sampleDiffs.length === 0 ? (
                        <EmptyState
                          compact
                          icon={<CheckCircle2 />}
                          title="Table is in sync"
                          description={`${currentDataDiff.unchanged} unchanged rows.`}
                        />
                      ) : (
                        currentDataDiff.sampleDiffs.map((row, i) => (
                          <div
                            key={i}
                            className="space-y-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-card)] p-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <Badge
                                variant={
                                  row.kind === "insert"
                                    ? "success"
                                    : row.kind === "update"
                                    ? "warning"
                                    : "destructive"
                                }
                                className="uppercase"
                              >
                                {row.kind}
                              </Badge>
                              <span className="truncate font-mono text-[11px] text-[var(--text-secondary)]">
                                Key: {JSON.stringify(row.keyValues)}
                              </span>
                            </div>
                            {row.changedColumns.length > 0 && (
                              <div className="text-[11px] text-[var(--text-secondary)]">
                                Changed:{" "}
                                <span className="font-mono text-[var(--status-warning-text)]">
                                  {row.changedColumns.join(", ")}
                                </span>
                              </div>
                            )}
                            <div className="overflow-x-auto rounded-[var(--radius-xs)] border border-[var(--border-subtle)] bg-[var(--surface-code)] p-2 font-mono text-[11px] text-[var(--text-primary)]">
                              {row.sql}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                    <CodePreview
                      title="Sync SQL Statements"
                      language="sql"
                      code={
                        currentDataDiff.statements.length > 0
                          ? currentDataDiff.statements.join("\n")
                          : "-- No sync SQL statements for this table."
                      }
                      copyable={currentDataDiff.statements.length > 0}
                      className="flex h-full flex-col rounded-none border-0"
                      maxHeightClassName="flex-1 min-h-0 max-h-none"
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
