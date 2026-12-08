import React, { useEffect, useRef, useState } from "react";
import {
  FileCode2,
  KeyRound,
  Link2,
  Play,
  Plus,
  Table2,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  Checkbox,
  CodePreview,
  Combobox,
  EmptyState,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@/components/ui";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import type {
  QbJoinItem,
  QbJoinType,
  QbOrderItem,
  QbSelectColumn,
  QbTableItem,
  QbWhereCondition,
  QueryResultSet,
  TableMetadata,
} from "../types/dba";

const CARD_W = 220;
const HEADER_H = 30;
const ROW_H = 22;

function makeId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const VisualQueryBuilder: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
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
    openTab,
    addLog,
  } = useWorkbenchStore();

  const sqlConns = connections.filter((c) => c.engine !== "mongodb" && c.engine !== "redis");
  const [connId, setConnId] = useState(tab.connectionId ?? sqlConns[0]?.id ?? "");
  const [database, setDatabase] = useState(tab.database ?? "");
  const [schema, setSchema] = useState(tab.schema ?? "");

  const [tables, setTables] = useState<QbTableItem[]>([]);
  const [metaByTableId, setMetaByTableId] = useState<Record<string, TableMetadata>>(
    {}
  );
  const [joins, setJoins] = useState<QbJoinItem[]>([]);
  const [columns, setColumns] = useState<QbSelectColumn[]>([]);
  const [whereConds, setWhereConds] = useState<QbWhereCondition[]>([]);
  const [groupBy, setGroupBy] = useState<string[]>([]);
  const [having, setHaving] = useState("");
  const [orderBy, setOrderBy] = useState<QbOrderItem[]>([]);
  const [distinct, setDistinct] = useState(false);
  const [limit, setLimit] = useState<string>("100");

  const [generatedSql, setGeneratedSql] = useState(
    "-- Add tables from the left panel to start building your query\n"
  );
  const [clauseTab, setClauseTab] = useState<
    "columns" | "joins" | "where" | "order" | "sql" | "results"
  >("sql");
  const [resultSet, setResultSet] = useState<QueryResultSet | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dragRef = useRef<{
    tableId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const conn = sqlConns.find((c) => c.id === connId);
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
  const availTables = (
    objectsByKey[`${connId}::${effDb}::${effSchema}`] ?? []
  ).filter((o) => o.kind === "table" || o.kind === "view");

  const initConn = async (cid: string) => {
    if (!cid) return;
    if (!connectedIds.has(cid)) await connectTo(cid);
    const dbList = await loadDatabases(cid);
    const c = sqlConns.find((x) => x.id === cid);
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
  };

  useEffect(() => {
    if (connId && !dbs.length) {
      initConn(connId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connId]);

  // Live SQL generation via Rust backend whenever visual query state changes
  useEffect(() => {
    const parsedLimit = limit.trim() ? parseInt(limit, 10) : null;
    api
      .generateVisualQuerySql({
        engine: conn?.engine ?? "postgres",
        distinct,
        tables,
        joins,
        columns,
        whereConditions: whereConds,
        groupBy,
        having: having.trim() || null,
        orderBy,
        limit: Number.isFinite(parsedLimit) ? parsedLimit : null,
      })
      .then((sql) => setGeneratedSql(sql))
      .catch(() => {});
  }, [
    conn?.engine,
    distinct,
    tables,
    joins,
    columns,
    whereConds,
    groupBy,
    having,
    orderBy,
    limit,
  ]);

  const handleAddTableToCanvas = async (tableName: string) => {
    if (!connId) return;
    setError(null);
    try {
      const meta = await api.getTableMetadata(
        connId,
        tableName,
        effDb || undefined,
        effSchema || undefined
      );
      const id = makeId();
      const idx = tables.length;
      const baseAlias = tableName.slice(0, 1).toLowerCase() + (idx + 1);
      const newItem: QbTableItem = {
        id,
        schema: effSchema || null,
        table: tableName,
        alias: baseAlias,
        x: 30 + (idx % 4) * 260,
        y: 30 + Math.floor(idx / 4) * 220,
      };

      const nextTables = [...tables, newItem];
      const nextMetas = { ...metaByTableId, [id]: meta };

      // Auto-detect FK joins between new table and existing canvas tables
      const autoJoins: QbJoinItem[] = [];
      for (const existing of tables) {
        const exMeta = metaByTableId[existing.id];
        if (!exMeta) continue;
        // New table references existing table
        for (const fk of meta.foreignKeys) {
          if (fk.refTable.toLowerCase() === existing.table.toLowerCase()) {
            autoJoins.push({
              id: makeId(),
              leftTableId: existing.id,
              leftColumn: fk.refColumns[0] ?? "id",
              rightTableId: id,
              rightColumn: fk.columns[0] ?? "id",
              joinType: "inner",
            });
          }
        }
        // Existing table references new table
        for (const fk of exMeta.foreignKeys) {
          if (fk.refTable.toLowerCase() === tableName.toLowerCase()) {
            autoJoins.push({
              id: makeId(),
              leftTableId: existing.id,
              leftColumn: fk.columns[0] ?? "id",
              rightTableId: id,
              rightColumn: fk.refColumns[0] ?? "id",
              joinType: "inner",
            });
          }
        }
      }

      setTables(nextTables);
      setMetaByTableId(nextMetas);
      if (autoJoins.length > 0) {
        setJoins((prev) => [...prev, ...autoJoins]);
      }
      // Auto-select first 5 columns of first table
      if (tables.length === 0) {
        setColumns(
          meta.columns.slice(0, 5).map((c) => ({
            tableId: id,
            column: c.name,
            alias: null,
            aggregate: null,
            selected: true,
          }))
        );
      }
    } catch (e) {
      setError(formatApiError(e));
    }
  };

  const toggleColumn = (tableId: string, colName: string) => {
    const exists = columns.find(
      (c) => c.tableId === tableId && c.column === colName
    );
    if (exists) {
      setColumns((prev) =>
        prev.filter((c) => !(c.tableId === tableId && c.column === colName))
      );
    } else {
      setColumns((prev) => [
        ...prev,
        {
          tableId,
          column: colName,
          alias: null,
          aggregate: null,
          selected: true,
        },
      ]);
    }
  };

  const removeTable = (tableId: string) => {
    setTables((prev) => prev.filter((t) => t.id !== tableId));
    setJoins((prev) =>
      prev.filter((j) => j.leftTableId !== tableId && j.rightTableId !== tableId)
    );
    setColumns((prev) => prev.filter((c) => c.tableId !== tableId));
    setWhereConds((prev) => prev.filter((w) => w.tableId !== tableId));
    setOrderBy((prev) => prev.filter((o) => o.tableId !== tableId));
  };

  const handleRunQuery = async () => {
    if (!connId || tables.length === 0) return;
    setRunning(true);
    setError(null);
    try {
      const res = await api.executeQuery(
        connId,
        generatedSql,
        effDb || undefined,
        undefined,
        false
      );
      setResultSet(res.resultSets[0] ?? null);
      setClauseTab("results");
      addLog(
        "success",
        `Visual Query executed in ${res.totalExecutionMs} ms`,
        generatedSql
      );
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setRunning(false);
    }
  };

  const tableMap = new Map(tables.map((t) => [t.id, t]));

  const tableOptions = tables.map((t) => ({
    value: t.id,
    label: `${t.table} (${t.alias})`,
  }));

  return (
    <div className="h-full flex flex-col bg-[var(--surface-canvas)] text-[var(--text-primary)] text-xs overflow-hidden">
      {/* Top Toolbar */}
      <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <Wand2 className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
          <span className="font-semibold text-sm text-[var(--text-primary)]">
            Visual Query Builder
          </span>
          <Combobox
            size="sm"
            value={connId}
            onValueChange={(v) => {
              setConnId(v);
              initConn(v);
            }}
            options={sqlConns.map((c) => ({
              value: c.id,
              label: c.name,
              badge: c.engine,
            }))}
            placeholder="Connection..."
            searchPlaceholder="Search connections..."
            emptyText="No SQL connections."
            className="w-44"
            ariaLabel="Connection"
          />
          {dbs.length > 0 && (
            <Combobox
              size="sm"
              value={effDb}
              onValueChange={async (nextDb) => {
                setDatabase(nextDb);
                if (!connId || !nextDb) return;
                const c = sqlConns.find((x) => x.id === connId);
                if (c?.engine === "postgres" || c?.engine === "mssql") {
                  const sc = await loadSchemas(connId, nextDb);
                  const pref = c.engine === "mssql" ? "dbo" : "public";
                  const chosen =
                    sc.find((s) => s.name === pref)?.name ?? sc[0]?.name ?? pref;
                  setSchema(chosen);
                  await loadObjects(connId, nextDb, chosen);
                } else {
                  setSchema(nextDb);
                  await loadObjects(connId, nextDb, nextDb);
                }
              }}
              options={dbs.map((d) => ({ value: d.name, label: d.name }))}
              placeholder="Database..."
              searchPlaceholder="Search databases..."
              emptyText="No databases."
              className="w-36"
              ariaLabel="Database"
            />
          )}
          {schemas.length > 0 && (
            <Combobox
              size="sm"
              value={effSchema}
              onValueChange={(nextSchema) => {
                setSchema(nextSchema);
                loadObjects(connId, effDb, nextSchema);
              }}
              options={schemas.map((s) => ({ value: s.name, label: s.name }))}
              placeholder="Schema..."
              searchPlaceholder="Search schemas..."
              emptyText="No schemas."
              className="w-32"
              ariaLabel="Schema"
            />
          )}
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <label className="flex items-center gap-1.5 cursor-pointer select-none text-[var(--text-secondary)]">
            <Checkbox
              checked={distinct}
              onCheckedChange={(v) => setDistinct(v === true)}
            />
            <span className="font-medium">DISTINCT</span>
          </label>
          <div className="flex items-center gap-1.5">
            <Label className="text-[11px] uppercase">LIMIT</Label>
            <Input
              inputSize="sm"
              mono
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              className="w-16"
              aria-label="Limit"
            />
          </div>
          <Button
            size="sm"
            variant="default"
            loading={running}
            onClick={handleRunQuery}
            disabled={running || tables.length === 0}
            className="bg-[var(--status-success)] hover:bg-[var(--status-success)]/90 text-white"
          >
            {!running && <Play />}
            <span>{running ? "Running..." : "Run Query"}</span>
          </Button>
          <Button
            size="sm"
            variant="default"
            onClick={() =>
              openTab({
                kind: "query",
                title: "Visual Query",
                connectionId: connId || undefined,
                database: effDb || undefined,
                sql: generatedSql,
              })
            }
            disabled={tables.length === 0}
          >
            <FileCode2 />
            <span>Open in SQL Editor</span>
          </Button>
        </div>
      </div>

      {error && (
        <div className="mx-3 mt-2 px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--status-danger-subtle)] border border-[var(--status-danger)]/30 text-[var(--status-danger-text)] flex items-center justify-between gap-2">
          <span>{error}</span>
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="text-[var(--status-danger-text)] hover:bg-[var(--status-danger-subtle)]"
          >
            <X />
          </Button>
        </div>
      )}

      {/* Main Split: Left Table Palette + Right Canvas & Clause Tabs */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Table Palette */}
        <div className="w-56 border-r border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-col min-h-0 shrink-0">
          <div className="px-3 py-2 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--text-muted)] uppercase text-[10px] tracking-wider">
              Tables & Views
            </span>
            <Badge variant="neutral">{availTables.length}</Badge>
          </div>
          <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
            {availTables.map((obj) => (
              <button
                key={obj.name}
                type="button"
                onClick={() => handleAddTableToCanvas(obj.name)}
                className="w-full px-2 py-1.5 rounded-[var(--radius-sm)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] flex items-center justify-between gap-1.5 text-left cursor-pointer transition-colors"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <Table2 className="w-3.5 h-3.5 text-[var(--status-info-text)] shrink-0" />
                  <span className="font-mono truncate">{obj.name}</span>
                </span>
                <Plus className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
              </button>
            ))}
          </div>
        </div>

        {/* Center Canvas + Bottom Clause Drawer */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {/* Interactive Table & Join Canvas */}
          <div
            className="flex-1 relative overflow-auto bg-[var(--surface-canvas)] select-none"
            style={{
              backgroundImage:
                "radial-gradient(var(--border-default) 1px, transparent 1px)",
              backgroundSize: "18px 18px",
            }}
            onMouseMove={(e) => {
              const d = dragRef.current;
              if (!d) return;
              const dx = e.clientX - d.startX;
              const dy = e.clientY - d.startY;
              setTables((prev) =>
                prev.map((t) =>
                  t.id === d.tableId
                    ? {
                        ...t,
                        x: Math.max(0, Math.round(d.origX + dx)),
                        y: Math.max(0, Math.round(d.origY + dy)),
                      }
                    : t
                )
              );
            }}
            onMouseUp={() => {
              dragRef.current = null;
            }}
            onMouseLeave={() => {
              dragRef.current = null;
            }}
          >
            {tables.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <EmptyState
                  icon={<Wand2 />}
                  title="Visual Query Canvas"
                  description="Click tables on the left to add them to the query canvas. Foreign key JOINs are detected automatically."
                />
              </div>
            )}

            {/* Join SVG lines */}
            <svg
              className="absolute inset-0 overflow-visible pointer-events-none"
              width="3000"
              height="2000"
            >
              {joins.map((j) => {
                const lt = tableMap.get(j.leftTableId);
                const rt = tableMap.get(j.rightTableId);
                if (!lt || !rt) return null;
                const x1 = lt.x < rt.x ? lt.x + CARD_W : lt.x;
                const x2 = lt.x < rt.x ? rt.x : rt.x + CARD_W;
                const y1 = lt.y + HEADER_H + 14;
                const y2 = rt.y + HEADER_H + 14;
                const cx = (x1 + x2) / 2;
                return (
                  <g key={j.id}>
                    <path
                      d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth="2"
                    />
                    <rect
                      x={cx - 26}
                      y={(y1 + y2) / 2 - 9}
                      width="52"
                      height="18"
                      rx="4"
                      fill="var(--surface-card)"
                      stroke="var(--accent-border)"
                      strokeWidth="1"
                    />
                    <text
                      x={cx}
                      y={(y1 + y2) / 2 + 3}
                      textAnchor="middle"
                      fill="var(--text-primary)"
                      fontSize="9"
                      fontFamily="monospace"
                    >
                      {j.joinType.toUpperCase()}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Draggable Table Cards */}
            {tables.map((t) => {
              const meta = metaByTableId[t.id];
              return (
                <div
                  key={t.id}
                  style={{ left: t.x, top: t.y, width: CARD_W }}
                  className="absolute rounded-[var(--radius-md)] overflow-hidden bg-[var(--surface-card)] border border-[var(--border-default)] shadow-lg z-10"
                >
                  <div
                    onMouseDown={(e) => {
                      dragRef.current = {
                        tableId: t.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: t.x,
                        origY: t.y,
                      };
                    }}
                    className="h-[30px] px-2 bg-[var(--accent)] text-[var(--text-on-accent)] flex items-center justify-between gap-1 cursor-move"
                  >
                    <span className="font-mono font-semibold truncate">
                      {t.table}{" "}
                      <span className="opacity-75 font-normal">({t.alias})</span>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeTable(t.id);
                      }}
                      aria-label={`Remove table ${t.table}`}
                      className="hover:bg-black/20 p-0.5 rounded cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                    {(meta?.columns ?? []).map((c) => {
                      const isSel = columns.some(
                        (sc) => sc.tableId === t.id && sc.column === c.name
                      );
                      return (
                        <label
                          key={c.name}
                          className="h-[24px] px-2 flex items-center justify-between gap-1.5 hover:bg-[var(--surface-hover)] cursor-pointer text-[0.7rem]"
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <Checkbox
                              checked={isSel}
                              onCheckedChange={() => toggleColumn(t.id, c.name)}
                              className="size-3.5"
                            />
                            {c.isPrimaryKey && (
                              <KeyRound className="w-3 h-3 text-[var(--status-warning-text)] shrink-0" />
                            )}
                            <span className="font-mono truncate text-[var(--text-primary)]">
                              {c.name}
                            </span>
                          </span>
                          <span className="text-[0.62rem] text-[var(--text-muted)] font-mono shrink-0">
                            {c.dataType}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bottom Clause Builder & Live SQL / Results */}
          <div className="h-64 border-t border-[var(--border-subtle)] bg-[var(--surface-canvas)] flex flex-col shrink-0">
            <div className="px-2.5 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center">
              <Tabs
                value={clauseTab}
                onValueChange={(v) =>
                  setClauseTab(v as typeof clauseTab)
                }
              >
                <TabsList>
                  <TabsTrigger value="sql">Live SQL</TabsTrigger>
                  <TabsTrigger value="columns">
                    Columns ({columns.length})
                  </TabsTrigger>
                  <TabsTrigger value="joins">JOINs ({joins.length})</TabsTrigger>
                  <TabsTrigger value="where">
                    WHERE ({whereConds.length})
                  </TabsTrigger>
                  <TabsTrigger value="order">GROUP / ORDER</TabsTrigger>
                  <TabsTrigger value="results">
                    Results{resultSet ? ` (${resultSet.rows.length})` : ""}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            <div className="flex-1 overflow-auto p-2.5">
              {clauseTab === "sql" && (
                <CodePreview
                  code={generatedSql}
                  language="sql"
                  title="Generated Query"
                  maxHeightClassName="max-h-40"
                />
              )}

              {clauseTab === "columns" && (
                <div className="space-y-1.5">
                  {columns.length === 0 ? (
                    <EmptyState
                      compact
                      title="No columns selected"
                      description="Check columns on table cards above (empty = SELECT *)."
                    />
                  ) : (
                    columns.map((c, idx) => {
                      const t = tableMap.get(c.tableId);
                      return (
                        <div
                          key={`${c.tableId}-${c.column}-${idx}`}
                          className="grid grid-cols-[1fr_110px_140px_auto] gap-2 items-center"
                        >
                          <span className="font-mono text-[var(--text-primary)] truncate">
                            {t?.alias || t?.table}.{c.column}
                          </span>
                          <Select
                            value={c.aggregate ?? "__none__"}
                            onValueChange={(val) => {
                              const next = [...columns];
                              next[idx] = {
                                ...c,
                                aggregate: val === "__none__" ? null : val,
                              };
                              setColumns(next);
                            }}
                          >
                            <SelectTrigger size="xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__none__">No Agg</SelectItem>
                              <SelectItem value="COUNT">COUNT</SelectItem>
                              <SelectItem value="SUM">SUM</SelectItem>
                              <SelectItem value="AVG">AVG</SelectItem>
                              <SelectItem value="MIN">MIN</SelectItem>
                              <SelectItem value="MAX">MAX</SelectItem>
                            </SelectContent>
                          </Select>
                          <Input
                            inputSize="xs"
                            mono
                            value={c.alias ?? ""}
                            onChange={(e) => {
                              const next = [...columns];
                              next[idx] = { ...c, alias: e.target.value || null };
                              setColumns(next);
                            }}
                            placeholder="Alias..."
                          />
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            onClick={() =>
                              setColumns((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label={`Remove column ${c.column}`}
                            className="text-[var(--text-muted)] hover:text-[var(--status-danger-text)]"
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {clauseTab === "joins" && (
                <div className="space-y-2">
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => {
                      if (tables.length < 2) return;
                      setJoins((prev) => [
                        ...prev,
                        {
                          id: makeId(),
                          leftTableId: tables[0].id,
                          leftColumn:
                            metaByTableId[tables[0].id]?.columns[0]?.name ?? "id",
                          rightTableId: tables[1].id,
                          rightColumn:
                            metaByTableId[tables[1].id]?.columns[0]?.name ?? "id",
                          joinType: "inner",
                        },
                      ]);
                    }}
                    disabled={tables.length < 2}
                  >
                    <Link2 />
                    <span>Add JOIN</span>
                  </Button>
                  {joins.map((j, idx) => (
                    <div
                      key={j.id}
                      className="flex items-center gap-1.5 flex-wrap"
                    >
                      <Select
                        value={j.joinType}
                        onValueChange={(val) => {
                          const next = [...joins];
                          next[idx] = {
                            ...j,
                            joinType: val as QbJoinType,
                          };
                          setJoins(next);
                        }}
                      >
                        <SelectTrigger size="xs" className="w-32">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="inner">INNER JOIN</SelectItem>
                          <SelectItem value="left">LEFT JOIN</SelectItem>
                          <SelectItem value="right">RIGHT JOIN</SelectItem>
                          <SelectItem value="full">FULL OUTER JOIN</SelectItem>
                        </SelectContent>
                      </Select>
                      <Combobox
                        size="xs"
                        value={j.leftTableId}
                        onValueChange={(val) => {
                          const next = [...joins];
                          next[idx] = { ...j, leftTableId: val };
                          setJoins(next);
                        }}
                        options={tableOptions}
                        placeholder="Left table..."
                        searchPlaceholder="Search tables..."
                        className="w-40"
                        ariaLabel="Left Table"
                      />
                      <Input
                        inputSize="xs"
                        mono
                        value={j.leftColumn}
                        onChange={(e) => {
                          const next = [...joins];
                          next[idx] = { ...j, leftColumn: e.target.value };
                          setJoins(next);
                        }}
                        className="w-28"
                        aria-label="Left Column"
                      />
                      <span className="text-[var(--text-muted)] font-mono">=</span>
                      <Combobox
                        size="xs"
                        value={j.rightTableId}
                        onValueChange={(val) => {
                          const next = [...joins];
                          next[idx] = { ...j, rightTableId: val };
                          setJoins(next);
                        }}
                        options={tableOptions}
                        placeholder="Right table..."
                        searchPlaceholder="Search tables..."
                        className="w-40"
                        ariaLabel="Right Table"
                      />
                      <Input
                        inputSize="xs"
                        mono
                        value={j.rightColumn}
                        onChange={(e) => {
                          const next = [...joins];
                          next[idx] = { ...j, rightColumn: e.target.value };
                          setJoins(next);
                        }}
                        className="w-28"
                        aria-label="Right Column"
                      />
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        onClick={() =>
                          setJoins((prev) => prev.filter((x) => x.id !== j.id))
                        }
                        aria-label="Remove join"
                        className="text-[var(--text-muted)] hover:text-[var(--status-danger-text)]"
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {clauseTab === "where" && (
                <div className="space-y-2">
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => {
                      if (tables.length === 0) return;
                      setWhereConds((prev) => [
                        ...prev,
                        {
                          id: makeId(),
                          conjunction: "AND",
                          tableId: tables[0].id,
                          column:
                            metaByTableId[tables[0].id]?.columns[0]?.name ?? "id",
                          operator: "=",
                          value: "",
                        },
                      ]);
                    }}
                    disabled={tables.length === 0}
                  >
                    <Plus />
                    <span>Add Condition</span>
                  </Button>
                  {whereConds.map((w, idx) => (
                    <div key={w.id} className="flex items-center gap-1.5 flex-wrap">
                      {idx > 0 && (
                        <Select
                          value={w.conjunction}
                          onValueChange={(val) => {
                            const next = [...whereConds];
                            next[idx] = {
                              ...w,
                              conjunction: val as "AND" | "OR",
                            };
                            setWhereConds(next);
                          }}
                        >
                          <SelectTrigger size="xs" className="w-18">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="AND">AND</SelectItem>
                            <SelectItem value="OR">OR</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                      <Combobox
                        size="xs"
                        value={w.tableId}
                        onValueChange={(val) => {
                          const next = [...whereConds];
                          next[idx] = { ...w, tableId: val };
                          setWhereConds(next);
                        }}
                        options={tableOptions}
                        placeholder="Table..."
                        searchPlaceholder="Search tables..."
                        className="w-40"
                        ariaLabel="Condition Table"
                      />
                      <Input
                        inputSize="xs"
                        mono
                        value={w.column}
                        onChange={(e) => {
                          const next = [...whereConds];
                          next[idx] = { ...w, column: e.target.value };
                          setWhereConds(next);
                        }}
                        className="w-28"
                        aria-label="Condition Column"
                      />
                      <Select
                        value={w.operator}
                        onValueChange={(val) => {
                          const next = [...whereConds];
                          next[idx] = { ...w, operator: val };
                          setWhereConds(next);
                        }}
                      >
                        <SelectTrigger size="xs" className="w-28">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {[
                            "=",
                            "!=",
                            ">",
                            "<",
                            ">=",
                            "<=",
                            "LIKE",
                            "IN",
                            "IS NULL",
                            "IS NOT NULL",
                          ].map((op) => (
                            <SelectItem key={op} value={op}>
                              {op}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {w.operator !== "IS NULL" && w.operator !== "IS NOT NULL" && (
                        <Input
                          inputSize="xs"
                          mono
                          value={w.value ?? ""}
                          onChange={(e) => {
                            const next = [...whereConds];
                            next[idx] = { ...w, value: e.target.value };
                            setWhereConds(next);
                          }}
                          placeholder="Value"
                          className="w-36"
                        />
                      )}
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        onClick={() =>
                          setWhereConds((prev) => prev.filter((x) => x.id !== w.id))
                        }
                        aria-label="Remove condition"
                        className="text-[var(--text-muted)] hover:text-[var(--status-danger-text)]"
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {clauseTab === "order" && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="font-semibold text-[var(--text-primary)]">
                      GROUP BY & HAVING
                    </Label>
                    <Input
                      inputSize="sm"
                      mono
                      value={groupBy.join(", ")}
                      onChange={(e) =>
                        setGroupBy(
                          e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean)
                        )
                      }
                      placeholder="e.g. u.email, o.status"
                    />
                    <Input
                      inputSize="sm"
                      mono
                      value={having}
                      onChange={(e) => setHaving(e.target.value)}
                      placeholder="HAVING clause (e.g. COUNT(o.id) > 1)"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label className="font-semibold text-[var(--text-primary)]">
                        ORDER BY
                      </Label>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          if (tables.length === 0) return;
                          setOrderBy((prev) => [
                            ...prev,
                            {
                              tableId: tables[0].id,
                              column:
                                metaByTableId[tables[0].id]?.columns[0]?.name ?? "id",
                              direction: "ASC",
                            },
                          ]);
                        }}
                        disabled={tables.length === 0}
                        className="text-[var(--accent-text)]"
                      >
                        <Plus />
                        <span>Add Sort</span>
                      </Button>
                    </div>
                    {orderBy.map((o, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <Combobox
                          size="xs"
                          value={o.tableId}
                          onValueChange={(val) => {
                            const next = [...orderBy];
                            next[idx] = { ...o, tableId: val };
                            setOrderBy(next);
                          }}
                          options={tableOptions}
                          placeholder="Table..."
                          searchPlaceholder="Search tables..."
                          className="w-36"
                          ariaLabel="Order Table"
                        />
                        <Input
                          inputSize="xs"
                          mono
                          value={o.column}
                          onChange={(e) => {
                            const next = [...orderBy];
                            next[idx] = { ...o, column: e.target.value };
                            setOrderBy(next);
                          }}
                          className="flex-1"
                          aria-label="Order Column"
                        />
                        <Select
                          value={o.direction}
                          onValueChange={(val) => {
                            const next = [...orderBy];
                            next[idx] = {
                              ...o,
                              direction: val as "ASC" | "DESC",
                            };
                            setOrderBy(next);
                          }}
                        >
                          <SelectTrigger size="xs" className="w-20">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="ASC">ASC</SelectItem>
                            <SelectItem value="DESC">DESC</SelectItem>
                          </SelectContent>
                        </Select>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          onClick={() =>
                            setOrderBy((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Remove sort"
                          className="text-[var(--text-muted)] hover:text-[var(--status-danger-text)]"
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {clauseTab === "results" && (
                <div className="h-full overflow-auto">
                  {!resultSet ? (
                    <EmptyState
                      compact
                      title="No query results yet"
                      description="Click Run Query to preview results here."
                    />
                  ) : (
                    <table className="w-full border-collapse text-[0.72rem] font-mono">
                      <thead>
                        <tr className="bg-[var(--surface-panel)] border-b border-[var(--border-default)]">
                          {resultSet.columns.map((col) => (
                            <th
                              key={col.name}
                              className="px-2 py-1 text-left font-semibold text-[var(--text-primary)] whitespace-nowrap"
                            >
                              {col.name}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {resultSet.rows.map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className="hover:bg-[var(--surface-hover)]/50"
                          >
                            {row.map((val, cIdx) => (
                              <td
                                key={cIdx}
                                className="px-2 py-1 whitespace-nowrap max-w-[260px] truncate text-[var(--text-primary)]"
                              >
                                {val === null ? (
                                  <span className="text-[var(--text-muted)] italic">
                                    NULL
                                  </span>
                                ) : typeof val === "object" ? (
                                  JSON.stringify(val)
                                ) : (
                                  String(val)
                                )}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
