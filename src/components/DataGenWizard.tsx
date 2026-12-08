import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Database,
  Eye,
  Play,
  RefreshCw,
  Sparkles,
  Square,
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
  Combobox,
  EmptyState,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  type ComboboxOption,
} from "@/components/ui";
import type {
  DataGenColumnRule,
  DataGenGeneratorKind,
  DataGenPreviewResult,
  DataGenResult,
} from "../types/dba";

const GENERATOR_OPTIONS: { value: DataGenGeneratorKind; label: string }[] = [
  { value: "auto_increment_skip", label: "Auto-Increment (Skip)" },
  { value: "foreign_key_sample", label: "Foreign Key Sample" },
  { value: "uuid", label: "UUID v4" },
  { value: "full_name", label: "Full Name" },
  { value: "first_name", label: "First Name" },
  { value: "last_name", label: "Last Name" },
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone Number" },
  { value: "username", label: "Username" },
  { value: "address", label: "Street Address" },
  { value: "city", label: "City" },
  { value: "country", label: "Country" },
  { value: "company", label: "Company Name" },
  { value: "url", label: "URL" },
  { value: "boolean", label: "Boolean" },
  { value: "integer_range", label: "Integer Range" },
  { value: "decimal_range", label: "Decimal Range" },
  { value: "date_range", label: "Date Range" },
  { value: "timestamp_range", label: "Timestamp Range" },
  { value: "enum_list", label: "Enum List" },
  { value: "regex_pattern", label: "Regex Pattern" },
  { value: "text_lorem", label: "Lorem Text" },
  { value: "null", label: "Always NULL" },
];

export const DataGenWizard: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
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

  const [connId, setConnId] = useState(tab.connectionId ?? connections[0]?.id ?? "");
  const [database, setDatabase] = useState(tab.database ?? "");
  const [schema, setSchema] = useState(tab.schema ?? "");
  const [table, setTable] = useState(tab.table ?? "");

  const [rowCount, setRowCount] = useState(1000);
  const [batchSize, setBatchSize] = useState(500);
  const [seed, setSeed] = useState<string>("42");
  const [truncateBefore, setTruncateBefore] = useState(false);

  const [rules, setRules] = useState<DataGenColumnRule[]>([]);
  const [preview, setPreview] = useState<DataGenPreviewResult | null>(null);
  const [result, setResult] = useState<DataGenResult | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
  const availTables = useMemo(
    () =>
      (objectsByKey[`${connId}::${effDb}::${effSchema}`] ?? []).filter(
        (o) => o.kind === "table" || o.kind === "collection"
      ),
    [objectsByKey, connId, effDb, effSchema]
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
      availTables.map((t) => ({
        value: t.name,
        label: t.name,
        badge: t.kind,
        icon: <Table2 className="size-3.5 text-[var(--text-muted)]" />,
      })),
    [availTables]
  );

  const initConn = async (cid: string) => {
    if (!cid) return;
    try {
      if (!connectedIds.has(cid)) await connectTo(cid);
      const dbList = await loadDatabases(cid);
      const c = connections.find((x) => x.id === cid);
      const d = c?.database || dbList[0]?.name || "";
      setDatabase(d);
      if (d && (c?.engine === "postgres" || c?.engine === "mssql")) {
        const sc = await loadSchemas(cid, d);
        const pref = c.engine === "mssql" ? "dbo" : "public";
        const chosen = sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
        setSchema(chosen);
        await loadObjects(cid, d, chosen);
      } else if (d) {
        setSchema(d);
        await loadObjects(cid, d, d);
      }
    } catch (e) {
      setError(formatApiError(e));
    }
  };

  useEffect(() => {
    if (connId && !dbs.length) {
      initConn(connId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connId]);

  const handleInferRules = async (targetTable: string) => {
    if (!connId || !targetTable) return;
    setLoading(true);
    setError(null);
    setPreview(null);
    setResult(null);
    try {
      if (!connectedIds.has(connId)) await connectTo(connId);
      const inferred = await api.inferDataGenRules({
        connectionId: connId,
        database: effDb || null,
        schema: effSchema || null,
        table: targetTable,
      });
      setRules(inferred);
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setLoading(false);
    }
  };

  const buildRequest = (confirmedProd: boolean, jobId?: string) => ({
    jobId: jobId ?? null,
    connectionId: connId,
    database: effDb || null,
    schema: effSchema || null,
    table,
    rowCount,
    batchSize,
    truncateBefore,
    seed: seed.trim() ? Number(seed) : null,
    rules,
    confirmedProduction: confirmedProd,
  });

  const handlePreview = async () => {
    if (!connId || !table || rules.length === 0) return;
    setError(null);
    try {
      const res = await api.previewDataGen(buildRequest(false));
      setPreview(res);
    } catch (e) {
      setError(formatApiError(e));
    }
  };

  const executeRun = async (confirmedProd: boolean) => {
    const jobId = `datagen-${Date.now()}`;
    setActiveJobId(jobId);
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const res = await api.runDataGen(buildRequest(confirmedProd, jobId));
      setResult(res);
      addLog(res.ok ? "success" : "error", `Data Gen: ${res.summary}`);
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setRunning(false);
      setActiveJobId(null);
    }
  };

  const handleGenerate = () => {
    if (!connId || !table || rules.length === 0) return;
    if (conn?.environment === "production" || truncateBefore) {
      openSafetyModal({
        title: `Generate ${rowCount.toLocaleString()} Dummy Rows into ${table}`,
        warnings: [
          ...(conn?.environment === "production"
            ? [`Target connection "${conn.name}" is tagged as PRODUCTION.`]
            : []),
          ...(truncateBefore
            ? [`TRUNCATE BEFORE GENERATE is enabled — existing rows in "${table}" will be deleted!`]
            : []),
        ],
        sqlPreview: `Target: ${effDb}.${effSchema}.${table}\nRows: ${rowCount}\nBatch Size: ${batchSize}\nTruncate: ${truncateBefore}`,
        onConfirm: () => executeRun(true),
      });
    } else {
      executeRun(false);
    }
  };

  const updateRule = (idx: number, patch: Partial<DataGenColumnRule>) => {
    setRules((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--surface-canvas)] text-xs text-[var(--text-primary)]">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2 shrink-0">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-[var(--status-warning-text)]" />
          <span className="text-sm font-semibold text-[var(--text-primary)]">
            Data Generation Engine
          </span>
          {conn?.environment === "production" && (
            <Badge variant="destructive">PRODUCTION</Badge>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handlePreview}
            disabled={rules.length === 0 || running}
          >
            <Eye className="text-[var(--accent-text)]" />
            <span>Preview 10 Rows</span>
          </Button>
          {running && activeJobId ? (
            <Button
              type="button"
              variant="destructive-outline"
              size="sm"
              onClick={() => api.cancelDataJob(activeJobId)}
            >
              <Square className="fill-current" />
              <span>Cancel</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={handleGenerate}
              disabled={rules.length === 0 || !table}
            >
              <Play className="fill-current" />
              <span>Generate {rowCount.toLocaleString()} Rows</span>
            </Button>
          )}
        </div>
      </div>

      {/* Target Picker & Options */}
      <div className="space-y-3 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]/50 px-4 py-3 shrink-0">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1">
            <Label>Connection</Label>
            <Combobox
              size="sm"
              options={connectionOptions}
              value={connId}
              onValueChange={(val) => {
                setConnId(val);
                setTable("");
                setRules([]);
                initConn(val);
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
              options={databaseOptions}
              value={effDb}
              onValueChange={async (nextDb) => {
                setDatabase(nextDb);
                setTable("");
                if (!connId || !nextDb) return;
                const c = connections.find((x) => x.id === connId);
                if (c?.engine === "postgres" || c?.engine === "mssql") {
                  const sc = await loadSchemas(connId, nextDb);
                  const pref = c.engine === "mssql" ? "dbo" : "public";
                  const chosen = sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
                  setSchema(chosen);
                  await loadObjects(connId, nextDb, chosen);
                } else if (c?.engine === "mongodb") {
                  setSchema("");
                  await loadObjects(connId, nextDb, undefined);
                } else {
                  setSchema(nextDb);
                  await loadObjects(connId, nextDb, nextDb);
                }
              }}
              placeholder="Select database..."
              searchPlaceholder="Search databases..."
              emptyText="No databases found."
              disabled={!connId}
            />
          </div>

          <div className="space-y-1">
            <Label>Schema</Label>
            <Combobox
              size="sm"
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

          <div className="space-y-1">
            <Label>Table / Collection</Label>
            <Combobox
              size="sm"
              options={tableOptions}
              value={table}
              onValueChange={(val) => {
                setTable(val);
                if (val) handleInferRules(val);
              }}
              placeholder="Select table..."
              searchPlaceholder="Search tables..."
              emptyText="No tables found."
              disabled={!connId || !effDb}
            />
          </div>

          <div className="flex items-end">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="w-full"
              onClick={() => table && handleInferRules(table)}
              disabled={!table || loading}
            >
              <RefreshCw className={loading ? "animate-spin" : ""} />
              <span>Auto-Detect Rules</span>
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="dg-rows">Rows</Label>
            <Input
              id="dg-rows"
              type="number"
              inputSize="sm"
              mono
              min={1}
              max={1000000}
              value={rowCount}
              onChange={(e) => setRowCount(Math.max(1, Number(e.target.value) || 1))}
              className="w-24"
            />
            {[100, 1000, 10000, 100000].map((n) => (
              <Button
                key={n}
                type="button"
                variant={rowCount === n ? "default" : "secondary"}
                size="xs"
                onClick={() => setRowCount(n)}
                className="font-mono"
              >
                {n >= 1000 ? `${n / 1000}k` : n}
              </Button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <Label htmlFor="dg-batch">Batch</Label>
            <Input
              id="dg-batch"
              type="number"
              inputSize="sm"
              mono
              min={1}
              max={2000}
              value={batchSize}
              onChange={(e) => setBatchSize(Math.max(1, Number(e.target.value) || 500))}
              className="w-20"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <Label htmlFor="dg-seed">Seed</Label>
            <Input
              id="dg-seed"
              inputSize="sm"
              mono
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
              placeholder="Random"
              className="w-24"
            />
          </div>

          <label className="flex cursor-pointer select-none items-center gap-2 text-xs font-medium text-[var(--status-warning-text)]">
            <Checkbox
              checked={truncateBefore}
              onCheckedChange={(v) => setTruncateBefore(v === true)}
            />
            <span>Truncate table before insert</span>
          </label>
        </div>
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
      {result && (
        <div
          className={`mx-4 mt-2 flex items-center gap-2 rounded-[var(--radius-sm)] border px-3 py-2 shrink-0 ${
            result.ok
              ? "border-[var(--status-success)]/30 bg-[var(--status-success-subtle)] text-[var(--status-success-text)]"
              : "border-[var(--status-danger)]/30 bg-[var(--status-danger-subtle)] text-[var(--status-danger-text)]"
          }`}
        >
          {result.ok ? (
            <CheckCircle2 className="size-4 shrink-0" />
          ) : (
            <XCircle className="size-4 shrink-0" />
          )}
          <span className="font-medium">{result.summary}</span>
        </div>
      )}

      {/* Main Content: Rules Table + Preview */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex-1 overflow-auto p-4">
          {rules.length === 0 ? (
            <EmptyState
              className="h-full"
              icon={<Sparkles />}
              title="No column generator rules yet"
              description="Select a target table above to auto-detect column generators (UUID, Name, Email, Phone, Ranges, Regex, and Foreign Key-aware sampling)."
            />
          ) : (
            <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)]">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                    <th className="px-3 py-2">Column</th>
                    <th className="px-3 py-2">DB Type</th>
                    <th className="px-3 py-2">Generator</th>
                    <th className="w-24 px-3 py-2">Null %</th>
                    <th className="px-3 py-2">Parameters (Min/Max, Enum, Pattern, FK)</th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((r, idx) => (
                    <tr
                      key={r.column}
                      className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--surface-hover)]/40"
                    >
                      <td className="px-3 py-2 font-mono font-medium text-[var(--text-primary)]">
                        {r.column}
                      </td>
                      <td className="px-3 py-2 font-mono text-[var(--text-secondary)]">
                        {r.dataType}
                      </td>
                      <td className="px-3 py-2">
                        <div className="w-48">
                          <Select
                            value={r.generator}
                            onValueChange={(val) =>
                              updateRule(idx, {
                                generator: val as DataGenGeneratorKind,
                              })
                            }
                          >
                            <SelectTrigger size="sm">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {GENERATOR_OPTIONS.map((opt) => (
                                <SelectItem key={opt.value} value={opt.value}>
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          inputSize="sm"
                          mono
                          min={0}
                          max={100}
                          value={r.nullPercent}
                          onChange={(e) =>
                            updateRule(idx, {
                              nullPercent: Math.min(
                                100,
                                Math.max(0, Number(e.target.value) || 0)
                              ),
                            })
                          }
                          className="w-16"
                        />
                      </td>
                      <td className="px-3 py-2">
                        {(r.generator === "integer_range" ||
                          r.generator === "decimal_range") && (
                          <div className="flex items-center gap-1.5">
                            <Input
                              type="number"
                              inputSize="sm"
                              mono
                              value={r.minNum ?? 1}
                              onChange={(e) =>
                                updateRule(idx, { minNum: Number(e.target.value) })
                              }
                              placeholder="Min"
                              className="w-24"
                            />
                            <span className="text-[var(--text-muted)]">to</span>
                            <Input
                              type="number"
                              inputSize="sm"
                              mono
                              value={r.maxNum ?? 1000}
                              onChange={(e) =>
                                updateRule(idx, { maxNum: Number(e.target.value) })
                              }
                              placeholder="Max"
                              className="w-24"
                            />
                          </div>
                        )}
                        {(r.generator === "date_range" ||
                          r.generator === "timestamp_range") && (
                          <div className="flex items-center gap-1.5">
                            <Input
                              inputSize="sm"
                              mono
                              value={r.startDate ?? "2022-01-01"}
                              onChange={(e) =>
                                updateRule(idx, { startDate: e.target.value })
                              }
                              className="w-28"
                            />
                            <span className="text-[var(--text-muted)]">to</span>
                            <Input
                              inputSize="sm"
                              mono
                              value={r.endDate ?? "2026-12-31"}
                              onChange={(e) =>
                                updateRule(idx, { endDate: e.target.value })
                              }
                              className="w-28"
                            />
                          </div>
                        )}
                        {r.generator === "enum_list" && (
                          <Input
                            inputSize="sm"
                            mono
                            value={r.enumValues.join(", ")}
                            onChange={(e) =>
                              updateRule(idx, {
                                enumValues: e.target.value
                                  .split(",")
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder="active, pending, inactive"
                            className="w-full max-w-sm"
                          />
                        )}
                        {r.generator === "regex_pattern" && (
                          <Input
                            inputSize="sm"
                            mono
                            value={r.pattern ?? "[A-Z]{3}-\\d{4}"}
                            onChange={(e) => updateRule(idx, { pattern: e.target.value })}
                            placeholder="[A-Z]{3}-\d{4}"
                            className="w-56"
                          />
                        )}
                        {r.generator === "foreign_key_sample" && (
                          <Badge variant="accent" className="font-mono">
                            FK → {r.fkTable}.{r.fkColumn}
                          </Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Sample Preview Drawer */}
        {preview && (
          <div className="flex h-56 flex-col border-t border-[var(--border-subtle)] bg-[var(--surface-card)] shrink-0">
            <div className="border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-1.5 font-semibold text-[var(--text-primary)]">
              Sample Preview ({preview.rows.length} rows)
            </div>
            <div className="flex-1 overflow-auto">
              <table className="w-full border-collapse text-left font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]">
                    {preview.columns.map((c) => (
                      <th key={c} className="whitespace-nowrap px-2.5 py-1.5 font-semibold">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row, ri) => (
                    <tr
                      key={ri}
                      className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--surface-hover)]/40"
                    >
                      {row.map((cell, ci) => (
                        <td
                          key={ci}
                          className="whitespace-nowrap px-2.5 py-1 text-[var(--text-primary)]"
                        >
                          {cell === null ? (
                            <span className="italic text-[var(--text-muted)]">NULL</span>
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
      </div>
    </div>
  );
};
