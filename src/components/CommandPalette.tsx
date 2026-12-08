import React, { useLayoutEffect, useMemo, useState } from "react";
import { CornerDownLeft, Database, FileCode2, KeyRound, Plus, Search, Table2 } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui";
import { buildTabFromSavedQuery, formatSavedQueryFilename } from "../lib/savedQueries";
import { useWorkbenchStore } from "../store/useWorkbenchStore";

interface PaletteItem {
  id: string;
  label: string;
  subtitle: string;
  kind: "action" | "connection" | "object" | "redis_db" | "saved_query";
  run: () => void;
}

export const CommandPalette: React.FC = () => {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    connections,
    objectsByKey,
    redisDatabasesByConn,
    savedQueries,
    connectTo,
    openTab,
    openConnectionModal,
    checkForUpdates,
    activeConnectionId,
    browserContext,
  } = useWorkbenchStore();

  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  useLayoutEffect(() => {
    if (commandPaletteOpen) {
      setQuery("");
      setSelectedIdx(0);
    }
  }, [commandPaletteOpen]);

  const items = useMemo<PaletteItem[]>(() => {
    const contextConnId = browserContext.connectionId ?? activeConnectionId;
    const activeConn = connections.find((c) => c.id === contextConnId) ?? null;
    const isRedisActive = activeConn?.engine === "redis";
    const parsedRedisDb = Number.parseInt(
      (browserContext.database ?? "").replace(/^db/i, ""),
      10
    );
    const activeRedisDb = Number.isFinite(parsedRedisDb)
      ? parsedRedisDb
      : (activeConn?.redis?.dbIndex ?? 0);
    const activeRedisDbName = `db${activeRedisDb}`;

    const list: PaletteItem[] = isRedisActive && activeConn
      ? [
          {
            id: "act:redis-browser",
            label: "Open Redis Key Browser",
            subtitle: `Browse & edit keys in ${activeConn.name} / ${activeRedisDbName}`,
            kind: "action",
            run: () =>
              openTab({
                kind: "redis_browser",
                title: `${activeConn.name} / ${activeRedisDbName}`,
                connectionId: activeConn.id,
                database: activeRedisDbName,
              }),
          },
          {
            id: "act:redis-console",
            label: "New Redis CLI / Script Tab",
            subtitle: `Ctrl+T — ${activeConn.name} / ${activeRedisDbName}`,
            kind: "action",
            run: () =>
              openTab({
                kind: "redis_console",
                title: `Redis CLI — ${activeConn.name}`,
                connectionId: activeConn.id,
                database: activeRedisDbName,
                redisMode: "repl",
              }),
          },
          {
            id: "act:redis-info",
            label: "Open Redis Server Info",
            subtitle: `Overview, memory, clients & keyspace stats for ${activeConn.name}`,
            kind: "action",
            run: () =>
              openTab({
                kind: "redis_info",
                title: `Server Info — ${activeConn.name}`,
                connectionId: activeConn.id,
                database: activeRedisDbName,
              }),
          },
          {
            id: "act:new-conn",
            label: "New Database Connection",
            subtitle: "Configure PostgreSQL / MySQL / SQL Server / MongoDB / Redis",
            kind: "action",
            run: () => openConnectionModal(null),
          },
        ]
      : [
          {
            id: "act:new-query",
            label: "New SQL Query Tab",
            subtitle: "Ctrl+T",
            kind: "action",
            run: () =>
              openTab({
                kind: "query",
                title: "New Query",
                connectionId: activeConnectionId ?? undefined,
                sql: "",
              }),
          },
          {
            id: "act:new-conn",
            label: "New Database Connection",
            subtitle: "Configure PostgreSQL / MySQL / SQL Server / MongoDB / Redis",
            kind: "action",
            run: () => openConnectionModal(null),
          },
      ...(isRedisActive
        ? []
        : [
            {
              id: "act:import-export",
              label: "Import / Export Wizard",
              subtitle: "Stream CSV, JSON/JSONL, Excel (.xlsx), or SQL Insert/Upsert",
              kind: "action" as const,
              run: () =>
                openTab({
                  kind: "import_export",
                  title: "Import / Export",
                  connectionId: activeConnectionId ?? undefined,
                  wizardMode: "export",
                }),
            },
            {
              id: "act:dump-backup",
              label: "SQL Dump, Execute SQL File & Native Backup",
              subtitle: "Built-in streaming dump + pg_dump / mysqldump / mongodump",
              kind: "action" as const,
              run: () =>
                openTab({
                  kind: "dump_backup",
                  title: "Dump & Backup",
                  connectionId: activeConnectionId ?? undefined,
                  wizardMode: "dump",
                }),
            },
            {
              id: "act:data-transfer",
              label: "Data Transfer Wizard",
              subtitle: "Same-engine & cross-engine transfer with Type Mapping Matrix",
              kind: "action" as const,
              run: () =>
                openTab({
                  kind: "data_transfer",
                  title: "Data Transfer",
                  connectionId: activeConnectionId ?? undefined,
                }),
            },
            {
              id: "act:structure-sync",
              label: "Structure & Data Synchronization",
              subtitle: "Schema diff + DDL migration generator & streaming row-hash data sync",
              kind: "action" as const,
              run: () =>
                openTab({
                  kind: "sync",
                  title: "Structure & Data Sync",
                  connectionId: activeConnectionId ?? undefined,
                  wizardMode: "structure_sync",
                }),
            },
            {
              id: "act:er-model",
              label: "Visual ER Diagram / Data Modeling",
              subtitle:
                "Reverse engineer schema, Crow's Foot editor, Forward SQL, export SVG/PNG/PDF",
              kind: "action" as const,
              run: () =>
                openTab({
                  kind: "er_model",
                  title: "ER Diagram",
                  connectionId: activeConnectionId ?? undefined,
                }),
            },
            {
              id: "act:query-builder",
              label: "Visual Query Builder",
              subtitle: "Drag tables, auto-detect JOINs, aggregations & live SQL preview",
              kind: "action" as const,
              run: () =>
                openTab({
                  kind: "query_builder",
                  title: "Query Builder",
                  connectionId: activeConnectionId ?? undefined,
                }),
            },
            {
              id: "act:charts",
              label: "Charts & BI Dashboard Builder",
              subtitle: "Build interactive Bar, Line, Area, Pie & KPI dashboards from SQL",
              kind: "action" as const,
              run: () =>
                openTab({
                  kind: "charts",
                  title: "Charts Dashboard",
                  connectionId: activeConnectionId ?? undefined,
                }),
            },
            {
              id: "act:automation",
              label: "Automation & Batch Jobs",
              subtitle: "Chain SQL scripts, dumps, transfers, and schedule via systemd / cron",
              kind: "action" as const,
              run: () =>
                openTab({
                  kind: "automation",
                  title: "Automation",
                  connectionId: activeConnectionId ?? undefined,
                }),
            },
            {
              id: "act:data-gen",
              label: "Data Generator",
              subtitle: "Generate realistic synthetic test rows with FK sampling & regex patterns",
              kind: "action" as const,
              run: () =>
                openTab({
                  kind: "data_gen",
                  title: "Data Generator",
                  connectionId: activeConnectionId ?? undefined,
                }),
            },
          ]),
    ];

    list.push({
      id: "act:check-updates",
      label: "Check for Updates",
      subtitle: "Check GitHub Releases for a newer version of DBa",
      kind: "action",
      run: () => void checkForUpdates(false),
    });

    for (const c of connections) {
      list.push({
        id: `conn:${c.id}`,
        label: `Connect: ${c.name}`,
        subtitle: `${c.engine.toUpperCase()} — ${c.host}:${c.port}`,
        kind: "connection",
        run: () => connectTo(c.id),
      });
    }

    for (const [key, objs] of Object.entries(objectsByKey)) {
      const [connId, db, schema] = key.split("::");
      const conn = connections.find((c) => c.id === connId);
      for (const obj of objs) {
        if (obj.kind === "table" || obj.kind === "view" || obj.kind === "collection") {
          list.push({
            id: `obj:${key}:${obj.name}`,
            label: obj.name,
            subtitle: `${conn?.name ?? connId} / ${db}${schema && schema !== db ? `.${schema}` : ""} (${obj.kind})`,
            kind: "object",
            run: () =>
              conn?.engine === "mongodb"
                ? openTab({
                    kind: "mongo_collection",
                    title: obj.name,
                    connectionId: connId,
                    database: db,
                    collection: obj.name,
                  })
                : openTab({
                    kind: "table",
                    title: obj.name,
                    connectionId: connId,
                    database: db,
                    schema: schema || undefined,
                    table: obj.name,
                  }),
          });
        }
      }
    }

    for (const [connId, dbs] of Object.entries(redisDatabasesByConn)) {
      const conn = connections.find((c) => c.id === connId);
      if (!conn) continue;
      for (const dbInfo of dbs) {
        const dbName = dbInfo.name || `db${dbInfo.dbIndex}`;
        const keyLabel =
          typeof dbInfo.keyCount === "number"
            ? `${dbInfo.keyCount.toLocaleString()} keys`
            : "0 keys";
        list.push({
          id: `redisdb:${connId}:${dbInfo.dbIndex}`,
          label: dbName,
          subtitle: `${conn.name} — ${keyLabel} (Redis Key Browser)`,
          kind: "redis_db",
          run: () =>
            openTab({
              kind: "redis_browser",
              title: `${conn.name} / ${dbName}`,
              connectionId: connId,
              database: dbName,
            }),
        });
      }
    }

    for (const sq of savedQueries) {
      const filename = formatSavedQueryFilename(sq);
      list.push({
        id: `sq:${sq.id}`,
        label: filename,
        subtitle: sq.folder ? `Saved Query (${sq.folder})` : "Saved Query",
        kind: "saved_query",
        run: () =>
          openTab(
            buildTabFromSavedQuery(sq, {
              connectionId: activeConnectionId,
            })
          ),
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return list.slice(0, 20);
    return list
      .filter(
        (i) =>
          i.label.toLowerCase().includes(q) || i.subtitle.toLowerCase().includes(q)
      )
      .slice(0, 25);
  }, [
    query,
    connections,
    objectsByKey,
    redisDatabasesByConn,
    savedQueries,
    activeConnectionId,
    browserContext.connectionId,
    browserContext.database,
    connectTo,
    openTab,
    openConnectionModal,
    checkForUpdates,
  ]);

  return (
    <Dialog open={commandPaletteOpen} onOpenChange={setCommandPaletteOpen}>
      <DialogContent
        showCloseButton={false}
        className="max-w-xl top-[18%] translate-y-0 p-0 gap-0 overflow-hidden"
      >
        <DialogTitle className="sr-only">Quick Jump Command Palette</DialogTitle>
        <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(items.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && items[selectedIdx]) {
                e.preventDefault();
                items[selectedIdx].run();
                setCommandPaletteOpen(false);
              }
            }}
            placeholder="Jump to table, connection, saved query, or action..."
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <kbd className="text-[0.68rem] font-mono px-1.5 py-0.5 rounded-[var(--radius-xs)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-muted)] select-none">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              No matches found
            </div>
          ) : (
            items.map((item, idx) => {
              const active = idx === selectedIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    item.run();
                    setCommandPaletteOpen(false);
                  }}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  className={`w-full px-3 py-2 rounded-[var(--radius-md)] text-left flex items-center gap-2.5 text-xs transition-colors cursor-pointer ${
                    active
                      ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                      : "text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  }`}
                >
                  <span
                    className={
                      active ? "text-[var(--accent-text)]" : "text-[var(--text-muted)]"
                    }
                  >
                    {item.kind === "connection" && <Database className="w-4 h-4 shrink-0" />}
                    {item.kind === "object" && <Table2 className="w-4 h-4 shrink-0" />}
                    {item.kind === "redis_db" && <KeyRound className="w-4 h-4 shrink-0 text-rose-500" />}
                    {item.kind === "saved_query" && <FileCode2 className="w-4 h-4 shrink-0" />}
                    {item.kind === "action" && <Plus className="w-4 h-4 shrink-0" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium truncate">{item.label}</div>
                    <div
                      className={`text-[0.74rem] truncate ${
                        active ? "text-[var(--accent-text)]/80" : "text-[var(--text-muted)]"
                      }`}
                    >
                      {item.subtitle}
                    </div>
                  </div>
                  {active && (
                    <kbd className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-[var(--radius-xs)] border border-[var(--accent-border)] bg-[var(--surface-card)] text-[10px] font-mono text-[var(--accent-text)] shrink-0">
                      <CornerDownLeft className="w-2.5 h-2.5" />
                    </kbd>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="px-3.5 py-2 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between text-[11px] text-[var(--text-muted)] select-none">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="font-mono px-1 rounded bg-[var(--surface-elevated)] border border-[var(--border-subtle)]">
                ↑↓
              </kbd>{" "}
              Navigate
            </span>
            <span>
              <kbd className="font-mono px-1 rounded bg-[var(--surface-elevated)] border border-[var(--border-subtle)]">
                ↵
              </kbd>{" "}
              Open
            </span>
          </div>
          <span className="tabular-nums">{items.length} results</span>
        </div>
      </DialogContent>
    </Dialog>
  );
};
