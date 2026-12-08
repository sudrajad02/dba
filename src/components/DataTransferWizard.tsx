import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Layers,
  Play,
  Plus,
  Save,
  Square,
  Trash2,
  XCircle,
} from "lucide-react";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import { EngineIcon } from "./EngineIcon";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Combobox,
  EmptyState,
  Input,
  Label,
  SectionPanel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  type ComboboxOption,
} from "@/components/ui";
import type {
  DatabaseObject,
  DataJobProfile,
  DataTransferResult,
  ImportErrorPolicy,
  ObjectKind,
  TransferObjectSelection,
  TransferTableMode,
  TypeMappingRule,
} from "../types/dba";

const TRANSFERABLE_OBJECT_KINDS: ObjectKind[] = [
  "view",
  "materialized_view",
  "function",
  "procedure",
  "trigger",
  "event",
  "sequence",
  "enum_type",
];

interface ObjectCategory {
  id: string;
  label: string;
  kinds: ObjectKind[];
}

const OBJECT_CATEGORIES: ObjectCategory[] = [
  { id: "tables", label: "Tables / Collections", kinds: ["table", "collection"] },
  { id: "views", label: "Views", kinds: ["view", "materialized_view"] },
  { id: "functions", label: "Functions", kinds: ["function"] },
  { id: "procedures", label: "Procedures", kinds: ["procedure"] },
  { id: "triggers", label: "Triggers", kinds: ["trigger"] },
  { id: "events", label: "Events", kinds: ["event"] },
  { id: "other", label: "Sequences & Types", kinds: ["sequence", "enum_type"] },
];

const objKey = (kind: ObjectKind, name: string) => `${kind}::${name}`;

export const DataTransferWizard: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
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

  const [srcConnId, setSrcConnId] = useState(tab.connectionId ?? connections[0]?.id ?? "");
  const [srcDb, setSrcDb] = useState(tab.database ?? "");
  const [srcSchema, setSrcSchema] = useState(tab.schema ?? "");

  const [tgtConnId, setTgtConnId] = useState(connections[1]?.id ?? connections[0]?.id ?? "");
  const [tgtDb, setTgtDb] = useState("");
  const [tgtSchema, setTgtSchema] = useState("");

  const [selectedTables, setSelectedTables] = useState<Set<string>>(new Set());
  const [selectedObjects, setSelectedObjects] = useState<Set<string>>(new Set());
  const [includeData, setIncludeData] = useState(true);
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    new Set(["tables", "views", "functions", "procedures"])
  );
  const [mode, setMode] = useState<TransferTableMode>("create_if_not_exists");
  const [errorPolicy, setErrorPolicy] = useState<ImportErrorPolicy>("stop_on_error");
  const [batchSize, setBatchSize] = useState(250);
  const [typeMappings, setTypeMappings] = useState<TypeMappingRule[]>([]);

  const [running, setRunning] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [result, setResult] = useState<DataTransferResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [profiles, setProfiles] = useState<DataJobProfile[]>([]);
  const [profileName, setProfileName] = useState("");

  const srcConn = connections.find((c) => c.id === srcConnId);
  const tgtConn = connections.find((c) => c.id === tgtConnId);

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
  const allSrcObjects = objectsByKey[`${srcConnId}::${effSrcDb}::${effSrcSchema}`] ?? [];
  const srcTableObjects = useMemo(
    () => allSrcObjects.filter((o) => o.kind === "table" || o.kind === "collection"),
    [allSrcObjects]
  );
  const srcOtherObjects = useMemo(
    () => allSrcObjects.filter((o) => TRANSFERABLE_OBJECT_KINDS.includes(o.kind)),
    [allSrcObjects]
  );
  const objectsByCategory = useMemo(() => {
    const map: Record<string, DatabaseObject[]> = {};
    for (const cat of OBJECT_CATEGORIES) {
      map[cat.id] = allSrcObjects.filter((o) => cat.kinds.includes(o.kind));
    }
    return map;
  }, [allSrcObjects]);
  const totalAvailableCount = srcTableObjects.length + srcOtherObjects.length;
  const totalSelectedCount = selectedTables.size + selectedObjects.size;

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

  const loadProfiles = useCallback(async () => {
    try {
      setProfiles(await api.listJobProfiles("transfer"));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadProfiles();
  }, [loadProfiles]);

  // Auto-load default Type Mapping Matrix whenever source or target engine changes
  useEffect(() => {
    if (!srcConn || !tgtConn) return;
    api
      .getDefaultTypeMappings(srcConn.engine, tgtConn.engine)
      .then((rules) => setTypeMappings(rules))
      .catch(() => {});
  }, [srcConn?.engine, tgtConn?.engine]);

  const initConnection = async (cid: string, isSource: boolean) => {
    if (!cid) return;
    if (!connectedIds.has(cid)) await connectTo(cid);
    const dbList = await loadDatabases(cid);
    const c = connections.find((x) => x.id === cid);
    const d = c?.database || dbList[0]?.name || "";
    if (isSource) setSrcDb(d);
    else setTgtDb(d);

    if (d && (c?.engine === "postgres" || c?.engine === "mssql")) {
      const sc = await loadSchemas(cid, d);
      const pref = c.engine === "mssql" ? "dbo" : "public";
      const chosen = sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
      if (isSource) {
        setSrcSchema(chosen);
        await loadObjects(cid, d, chosen);
      } else {
        setTgtSchema(chosen);
      }
    } else if (d && isSource) {
      setSrcSchema(d);
      await loadObjects(cid, d, d);
    } else if (d) {
      setTgtSchema(d);
    }
  };

  const executeTransfer = async (confirmedProduction = false) => {
    const tbls = Array.from(selectedTables);
    const objs: TransferObjectSelection[] = srcOtherObjects
      .filter((o) => selectedObjects.has(objKey(o.kind, o.name)))
      .map((o) => ({ name: o.name, kind: o.kind }));

    if (!srcConnId || !tgtConnId || (tbls.length === 0 && objs.length === 0)) {
      setError("Select source connection, target connection, and at least one database object.");
      return;
    }
    if (tgtConn?.environment === "production" && !confirmedProduction) {
      openSafetyModal({
        title: `Data Transfer to PRODUCTION (${tgtConn.name})`,
        warnings: [
          `Target connection "${tgtConn.name}" is marked PRODUCTION!`,
          `Mode: ${mode} (${tbls.length} table(s), ${objs.length} object(s))`,
        ],
        sqlPreview: `TRANSFER ${[...tbls, ...objs.map((o) => `${o.kind}:${o.name}`)].join(", ")}\nFROM ${srcConn?.name} (${srcConn?.engine})\nTO ${tgtConn.name} (${tgtConn.engine})`,
        onConfirm: () => executeTransfer(true),
      });
      return;
    }

    const jobId = `transfer-${Date.now()}`;
    setActiveJobId(jobId);
    setRunning(true);
    setError(null);
    setResult(null);

    try {
      const res = await api.runDataTransfer({
        jobId,
        sourceConnectionId: srcConnId,
        sourceDatabase: effSrcDb || null,
        sourceSchema: effSrcSchema || null,
        targetConnectionId: tgtConnId,
        targetDatabase: effTgtDb || null,
        targetSchema: effTgtSchema || null,
        tables: tbls.map((t) => ({
          sourceTable: t,
          targetTable: t,
          includeData,
        })),
        objects: objs,
        mode,
        typeMappings,
        batchSize,
        errorPolicy,
        confirmedProduction,
      });
      setResult(res);
      addLog(res.ok ? "success" : "error", res.summary);
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      addLog("error", msg);
    } finally {
      setRunning(false);
      setActiveJobId(null);
    }
  };

  const handleSaveProfile = async () => {
    if (!profileName.trim()) return;
    await api.saveJobProfile({
      id: "",
      name: profileName.trim(),
      kind: "transfer",
      config: {
        srcConnId,
        srcDb: effSrcDb,
        srcSchema: effSrcSchema,
        tgtConnId,
        tgtDb: effTgtDb,
        tgtSchema: effTgtSchema,
        selectedTables: Array.from(selectedTables),
        selectedObjects: Array.from(selectedObjects),
        includeData,
        mode,
        errorPolicy,
        batchSize,
        typeMappings,
      },
      updatedAt: "",
    });
    setProfileName("");
    loadProfiles();
    addLog("success", `Saved Transfer Profile "${profileName.trim()}"`);
  };

  const isCrossEngine = srcConn && tgtConn && srcConn.engine !== tgtConn.engine;

  return (
    <div className="flex h-full flex-col bg-[var(--surface-canvas)] text-xs text-[var(--text-primary)]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <ArrowLeftRight className="size-4 text-[var(--accent-text)]" />
          <span className="text-sm font-semibold text-[var(--text-primary)]">
            Data Transfer Wizard
          </span>
          {isCrossEngine && (
            <Badge variant="accent" className="font-mono">
              Cross-Engine: {srcConn.engine.toUpperCase()} → {tgtConn.engine.toUpperCase()}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          {running ? (
            <Button
              type="button"
              variant="destructive-outline"
              size="sm"
              onClick={() => activeJobId && api.cancelDataJob(activeJobId)}
            >
              <Square className="fill-current" />
              Cancel Transfer
            </Button>
          ) : (
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => executeTransfer(false)}
            >
              <Play className="fill-current" />
              Start Transfer
            </Button>
          )}
        </div>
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

      <div className="flex-1 overflow-auto p-4 space-y-4">
        {/* Source -> Target Pickers */}
        <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-11">
          <SectionPanel
            title="Source Database"
            className="lg:col-span-5"
            bodyClassName="grid grid-cols-1 gap-2.5 sm:grid-cols-3"
          >
            <div className="space-y-1.5">
              <Label>Connection</Label>
              <Combobox
                size="sm"
                options={connectionOptions}
                value={srcConnId}
                onValueChange={(val) => {
                  setSrcConnId(val);
                  initConnection(val, true);
                }}
                placeholder="Select connection..."
                searchPlaceholder="Search connections..."
                emptyText="No connections found."
              />
            </div>
            <div className="space-y-1.5">
              <Label>Database</Label>
              <Combobox
                size="sm"
                options={srcDatabaseOptions}
                value={effSrcDb}
                onValueChange={async (nextDb) => {
                  setSrcDb(nextDb);
                  setSelectedTables(new Set());
                  setSelectedObjects(new Set());
                  if (!srcConnId || !nextDb) return;
                  if (srcConn?.engine === "postgres" || srcConn?.engine === "mssql") {
                    const sc = await loadSchemas(srcConnId, nextDb);
                    const pref = srcConn.engine === "mssql" ? "dbo" : "public";
                    const chosen = sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
                    setSrcSchema(chosen);
                    await loadObjects(srcConnId, nextDb, chosen);
                  } else if (srcConn?.engine === "mongodb") {
                    setSrcSchema("");
                    await loadObjects(srcConnId, nextDb, undefined);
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
            <div className="space-y-1.5">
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

          <div className="flex items-center justify-center text-[var(--accent-text)] lg:col-span-1">
            <ArrowRight className="size-5" />
          </div>

          <SectionPanel
            title="Target Database"
            actions={
              tgtConn?.environment === "production" ? (
                <Badge variant="destructive">PRODUCTION</Badge>
              ) : undefined
            }
            className="lg:col-span-5"
            bodyClassName="grid grid-cols-1 gap-2.5 sm:grid-cols-3"
          >
            <div className="space-y-1.5">
              <Label>Connection</Label>
              <Combobox
                size="sm"
                options={connectionOptions}
                value={tgtConnId}
                onValueChange={(val) => {
                  setTgtConnId(val);
                  initConnection(val, false);
                }}
                placeholder="Select connection..."
                searchPlaceholder="Search connections..."
                emptyText="No connections found."
              />
            </div>
            <div className="space-y-1.5">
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
                  } else if (tgtConn?.engine === "mongodb") {
                    setTgtSchema("");
                  } else {
                    setTgtSchema(nextDb);
                  }
                }}
                placeholder="Database..."
                searchPlaceholder="Search databases..."
                emptyText="No databases found."
                disabled={!tgtConnId}
              />
            </div>
            <div className="space-y-1.5">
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

        {/* Options + Table Picker + Type Mapping Matrix */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Database Objects Selection (Navicat-style) */}
          <SectionPanel
            title={`Database Objects (${totalSelectedCount}/${totalAvailableCount})`}
            actions={
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setSelectedTables(new Set(srcTableObjects.map((o) => o.name)));
                    if (!isCrossEngine) {
                      setSelectedObjects(
                        new Set(srcOtherObjects.map((o) => objKey(o.kind, o.name)))
                      );
                    }
                  }}
                >
                  All
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setSelectedTables(new Set());
                    setSelectedObjects(new Set());
                  }}
                >
                  None
                </Button>
              </div>
            }
            bodyClassName="space-y-3"
          >
            <div className="max-h-64 overflow-auto space-y-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-2">
              {totalAvailableCount === 0 ? (
                <EmptyState
                  compact
                  icon={<Layers />}
                  title="No database objects"
                  description="Select a connected source database to list objects."
                />
              ) : (
                OBJECT_CATEGORIES.map((cat) => {
                  const items = objectsByCategory[cat.id] ?? [];
                  if (items.length === 0) return null;
                  const isTableCat = cat.id === "tables";
                  const disabled = !isTableCat && Boolean(isCrossEngine);
                  const selectedInCat = isTableCat
                    ? items.filter((o) => selectedTables.has(o.name)).length
                    : items.filter((o) => selectedObjects.has(objKey(o.kind, o.name))).length;
                  const allInCatSelected = selectedInCat === items.length && items.length > 0;
                  const catChecked: boolean | "indeterminate" = allInCatSelected
                    ? true
                    : selectedInCat > 0
                    ? "indeterminate"
                    : false;
                  const expanded = expandedCategories.has(cat.id);

                  return (
                    <div key={cat.id} className="space-y-0.5">
                      <div className="flex items-center justify-between rounded-[var(--radius-xs)] bg-[var(--surface-panel)] px-1.5 py-1">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCategories((prev) => {
                                const next = new Set(prev);
                                if (next.has(cat.id)) next.delete(cat.id);
                                else next.add(cat.id);
                                return next;
                              })
                            }
                            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            {expanded ? (
                              <ChevronDown className="size-3.5" />
                            ) : (
                              <ChevronRight className="size-3.5" />
                            )}
                          </button>
                          <Checkbox
                            disabled={disabled}
                            checked={catChecked}
                            onCheckedChange={(v) => {
                              const checked = v === true;
                              if (isTableCat) {
                                setSelectedTables((prev) => {
                                  const next = new Set(prev);
                                  for (const item of items) {
                                    if (checked) next.add(item.name);
                                    else next.delete(item.name);
                                  }
                                  return next;
                                });
                              } else {
                                setSelectedObjects((prev) => {
                                  const next = new Set(prev);
                                  for (const item of items) {
                                    const k = objKey(item.kind, item.name);
                                    if (checked) next.add(k);
                                    else next.delete(k);
                                  }
                                  return next;
                                });
                              }
                            }}
                          />
                          <span
                            className={`truncate font-semibold ${
                              disabled ? "text-[var(--text-muted)]" : "text-[var(--text-primary)]"
                            }`}
                          >
                            {cat.label}
                          </span>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                          {disabled ? "same-engine only" : `${selectedInCat}/${items.length}`}
                        </span>
                      </div>

                      {expanded && (
                        <div className="space-y-0.5 pl-5">
                          {items.map((o) => {
                            const key = objKey(o.kind, o.name);
                            const isChecked = isTableCat
                              ? selectedTables.has(o.name)
                              : selectedObjects.has(key);
                            return (
                              <label
                                key={key}
                                className={`flex items-center justify-between rounded-[var(--radius-xs)] px-2 py-1 font-mono hover:bg-[var(--surface-hover)] ${
                                  disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
                                }`}
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <Checkbox
                                    disabled={disabled}
                                    checked={isChecked}
                                    onCheckedChange={(v) => {
                                      const checked = v === true;
                                      if (isTableCat) {
                                        setSelectedTables((prev) => {
                                          const next = new Set(prev);
                                          if (checked) next.add(o.name);
                                          else next.delete(o.name);
                                          return next;
                                        });
                                      } else {
                                        setSelectedObjects((prev) => {
                                          const next = new Set(prev);
                                          if (checked) next.add(key);
                                          else next.delete(key);
                                          return next;
                                        });
                                      }
                                    }}
                                  />
                                  <span className="truncate text-[var(--text-primary)]">
                                    {o.name}
                                  </span>
                                </span>
                                <span className="ml-2 shrink-0 text-[10px] text-[var(--text-muted)]">
                                  {o.kind}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="space-y-2.5 pt-1">
              <label className="flex cursor-pointer select-none items-center gap-2 text-xs text-[var(--text-primary)]">
                <Checkbox
                  checked={includeData}
                  onCheckedChange={(v) => setIncludeData(v === true)}
                />
                <span>Include Table Data (uncheck for structure-only copy)</span>
              </label>

              <div className="space-y-1.5">
                <Label>Transfer Mode</Label>
                <Select
                  value={mode}
                  onValueChange={(val) => setMode(val as TransferTableMode)}
                >
                  <SelectTrigger size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="create_if_not_exists">
                      Create if Missing &amp; Insert
                    </SelectItem>
                    <SelectItem value="drop_and_recreate">
                      Drop &amp; Recreate Target
                    </SelectItem>
                    <SelectItem value="append">
                      Append to Existing Table
                    </SelectItem>
                    <SelectItem value="upsert">
                      Upsert (Match Primary Key)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1.5">
                  <Label htmlFor="dt-batch-size">Batch Size</Label>
                  <Input
                    id="dt-batch-size"
                    type="number"
                    inputSize="sm"
                    mono
                    value={batchSize}
                    onChange={(e) => setBatchSize(Number(e.target.value) || 250)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>On Error</Label>
                  <Select
                    value={errorPolicy}
                    onValueChange={(val) => setErrorPolicy(val as ImportErrorPolicy)}
                  >
                    <SelectTrigger size="sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="stop_on_error">Stop</SelectItem>
                      <SelectItem value="skip_and_log">Skip Object</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
          </SectionPanel>

          {/* Customizable Type Mapping Matrix */}
          <SectionPanel
            title="Type Mapping Matrix"
            actions={
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() =>
                  setTypeMappings((prev) => [...prev, { sourceType: "", targetType: "" }])
                }
              >
                <Plus />
                Add Rule
              </Button>
            }
            bodyClassName="space-y-2"
          >
            <div className="max-h-72 overflow-auto space-y-1.5">
              {typeMappings.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  No custom type mapping rules configured.
                </div>
              ) : (
                typeMappings.map((rule, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <Input
                      inputSize="xs"
                      mono
                      value={rule.sourceType}
                      onChange={(e) =>
                        setTypeMappings((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, sourceType: e.target.value } : x
                          )
                        )
                      }
                      placeholder="source type"
                      className="flex-1"
                    />
                    <span className="text-[var(--text-muted)]">→</span>
                    <Input
                      inputSize="xs"
                      mono
                      value={rule.targetType}
                      onChange={(e) =>
                        setTypeMappings((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, targetType: e.target.value } : x
                          )
                        )
                      }
                      placeholder="target type"
                      className="flex-1 text-[var(--accent-text)]"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={() =>
                        setTypeMappings((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label="Remove mapping rule"
                    >
                      <Trash2 className="text-[var(--text-muted)] hover:text-[var(--status-danger-text)]" />
                    </Button>
                  </div>
                ))
              )}
            </div>
          </SectionPanel>

          {/* Saved Transfer Profiles */}
          <SectionPanel title="Transfer Profiles" bodyClassName="space-y-3">
            <div className="flex gap-1.5">
              <Input
                inputSize="sm"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="Profile name..."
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
            <div className="max-h-64 overflow-auto space-y-1.5">
              {profiles.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                  No saved transfer profiles.
                </div>
              ) : (
                profiles.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-2 transition-colors hover:border-[var(--border-strong)]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const cfg = p.config as Record<string, unknown>;
                        if (typeof cfg.srcConnId === "string") setSrcConnId(cfg.srcConnId);
                        if (typeof cfg.srcDb === "string") setSrcDb(cfg.srcDb);
                        if (typeof cfg.srcSchema === "string") setSrcSchema(cfg.srcSchema);
                        if (typeof cfg.tgtConnId === "string") setTgtConnId(cfg.tgtConnId);
                        if (typeof cfg.tgtDb === "string") setTgtDb(cfg.tgtDb);
                        if (typeof cfg.tgtSchema === "string") setTgtSchema(cfg.tgtSchema);
                        if (Array.isArray(cfg.selectedTables))
                          setSelectedTables(new Set(cfg.selectedTables as string[]));
                        if (Array.isArray(cfg.selectedObjects))
                          setSelectedObjects(new Set(cfg.selectedObjects as string[]));
                        if (typeof cfg.includeData === "boolean")
                          setIncludeData(cfg.includeData);
                        if (typeof cfg.mode === "string") setMode(cfg.mode as TransferTableMode);
                        if (Array.isArray(cfg.typeMappings))
                          setTypeMappings(cfg.typeMappings as TypeMappingRule[]);
                        addLog("info", `Loaded transfer profile "${p.name}"`);
                      }}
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
                        loadProfiles();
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

        {/* Transfer Result Report */}
        {result && (
          <Card className="p-3.5 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold">
              {result.ok ? (
                <CheckCircle2 className="size-4 shrink-0 text-[var(--status-success-text)]" />
              ) : (
                <XCircle className="size-4 shrink-0 text-[var(--status-warning-text)]" />
              )}
              <span className="text-[var(--text-primary)]">{result.summary}</span>
              <Badge variant="neutral" className="ml-auto font-mono tabular-nums">
                {result.durationMs}ms
              </Badge>
            </div>
            <div className="overflow-x-auto rounded-[var(--radius-sm)] border border-[var(--border-subtle)]">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[11px] font-semibold text-[var(--text-secondary)]">
                    <th className="px-2.5 py-1.5">Type</th>
                    <th className="px-2.5 py-1.5">Source</th>
                    <th className="px-2.5 py-1.5">Target</th>
                    <th className="px-2.5 py-1.5 text-right">Rows</th>
                    <th className="px-2.5 py-1.5">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {result.tables.map((tr) => (
                    <tr
                      key={`tbl-${tr.sourceTable}`}
                      className="border-b border-[var(--border-subtle)] font-mono last:border-b-0 hover:bg-[var(--surface-hover)]/40"
                    >
                      <td className="px-2.5 py-1.5">
                        <Badge variant="info">table</Badge>
                      </td>
                      <td className="px-2.5 py-1.5 text-[var(--text-primary)]">
                        {tr.sourceTable}
                      </td>
                      <td className="px-2.5 py-1.5 text-[var(--text-primary)]">
                        {tr.targetTable}
                      </td>
                      <td className="px-2.5 py-1.5 text-right tabular-nums text-[var(--text-secondary)]">
                        {tr.rowsTransferred.toLocaleString()}
                      </td>
                      <td className="px-2.5 py-1.5">
                        {tr.ok ? (
                          <Badge variant="success">OK</Badge>
                        ) : (
                          <span className="text-[var(--status-danger-text)]">{tr.error}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {(result.objects ?? []).map((or) => (
                    <tr
                      key={`obj-${or.kind}-${or.name}`}
                      className="border-b border-[var(--border-subtle)] font-mono last:border-b-0 hover:bg-[var(--surface-hover)]/40"
                    >
                      <td className="px-2.5 py-1.5">
                        <Badge variant="accent">{or.kind}</Badge>
                      </td>
                      <td className="px-2.5 py-1.5 text-[var(--text-primary)]">{or.name}</td>
                      <td className="px-2.5 py-1.5 text-[var(--text-primary)]">{or.name}</td>
                      <td className="px-2.5 py-1.5 text-right text-[var(--text-muted)]">—</td>
                      <td className="px-2.5 py-1.5">
                        {or.ok ? (
                          <Badge variant="success">OK</Badge>
                        ) : (
                          <span className="text-[var(--status-danger-text)]">{or.error}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
};
