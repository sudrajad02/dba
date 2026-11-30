import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Code2,
  ListPlus,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import type {
  CheckConstraintMeta,
  ForeignKeyMeta,
  IndexMeta,
  TableDesignColumn,
  TableDesignDraft,
  TableMetadata,
} from "../types/dba";

const PG_TYPES = [
  "bigint",
  "integer",
  "serial",
  "bigserial",
  "varchar",
  "text",
  "boolean",
  "numeric",
  "double precision",
  "uuid",
  "jsonb",
  "timestamp",
  "timestamptz",
  "date",
  "bytea",
];

const MYSQL_TYPES = [
  "BIGINT",
  "INT",
  "VARCHAR",
  "TEXT",
  "BOOLEAN",
  "DECIMAL",
  "DOUBLE",
  "JSON",
  "DATETIME",
  "TIMESTAMP",
  "DATE",
  "BLOB",
];

const MSSQL_TYPES = [
  "BIGINT",
  "INT",
  "SMALLINT",
  "NVARCHAR",
  "VARCHAR",
  "NVARCHAR(MAX)",
  "BIT",
  "DECIMAL",
  "FLOAT",
  "UNIQUEIDENTIFIER",
  "DATETIME2",
  "DATETIMEOFFSET",
  "DATE",
  "VARBINARY(MAX)",
];

const MYSQL_CHARSETS = ["", "utf8mb4", "utf8mb3", "latin1", "ascii", "binary"];
const MYSQL_COLLATIONS = [
  "",
  "utf8mb4_unicode_ci",
  "utf8mb4_general_ci",
  "utf8mb4_0900_ai_ci",
  "utf8mb4_bin",
  "latin1_swedish_ci",
];

function mapMetaToColumns(meta: TableMetadata): TableDesignColumn[] {
  return meta.columns.map((c) => {
    const rawType = c.udtName || c.dataType;
    const isUnsigned = rawType.toLowerCase().includes("unsigned");
    return {
      name: c.name,
      originalName: c.name,
      dataType: rawType,
      length: c.maxLength ? String(c.maxLength) : "",
      nullable: c.nullable,
      defaultValue: c.defaultValue ?? "",
      isPrimaryKey: c.isPrimaryKey,
      isAutoIncrement: c.isAutoIncrement,
      comment: c.comment ?? "",
      unsigned: isUnsigned,
      charset: "",
      collation: "",
    };
  });
}

export const TableDesigner: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
  const { connections, activeTabId, loadObjects, openSafetyModal, addLog, updateTab } =
    useWorkbenchStore();
  const conn = connections.find((c) => c.id === tab.connectionId);
  const engine = conn?.engine ?? "postgres";
  const typeList =
    engine === "mysql" ? MYSQL_TYPES : engine === "mssql" ? MSSQL_TYPES : PG_TYPES;

  const [section, setSection] = useState<"columns" | "indexes" | "fks" | "checks">(
    "columns"
  );
  const [isNewTable, setIsNewTable] = useState<boolean>(tab.isNewTable ?? true);
  const [tableName, setTableName] = useState(tab.table ?? "new_table");
  const [columns, setColumns] = useState<TableDesignColumn[]>([
    {
      name: "id",
      dataType: engine === "postgres" ? "bigserial" : "BIGINT",
      nullable: false,
      isPrimaryKey: true,
      isAutoIncrement: engine === "mysql" || engine === "mssql",
      comment: "",
      unsigned: false,
      charset: "",
      collation: "",
    },
  ]);
  const [indexes, setIndexes] = useState<IndexMeta[]>([]);
  const [foreignKeys, setForeignKeys] = useState<ForeignKeyMeta[]>([]);
  const [checks, setChecks] = useState<CheckConstraintMeta[]>([]);
  const [originalMeta, setOriginalMeta] = useState<TableMetadata | null>(null);
  const [selectedColIdx, setSelectedColIdx] = useState<number | null>(0);
  const [ddlPreview, setDdlPreview] = useState("");
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedSnapshotRef = React.useRef<string | null>(null);

  const loadExistingMetadata = useCallback(
    async (targetTable: string) => {
      if (!tab.connectionId || !targetTable) return;
      try {
        const meta = await api.getTableMetadata(
          tab.connectionId,
          targetTable,
          tab.database,
          tab.schema
        );
        const mappedCols = mapMetaToColumns(meta);
        loadedSnapshotRef.current = JSON.stringify({
          tableName: meta.name,
          columns: mappedCols,
          indexes: meta.indexes,
          foreignKeys: meta.foreignKeys,
          checks: meta.checks,
        });
        setOriginalMeta(meta);
        setTableName(meta.name);
        setColumns(mappedCols);
        setIndexes(meta.indexes);
        setForeignKeys(meta.foreignKeys);
        setChecks(meta.checks);
        setSelectedColIdx(mappedCols.length > 0 ? 0 : null);
        updateTab(tab.id, { dirty: false });
      } catch (err) {
        setError(formatApiError(err));
      }
    },
    [tab.connectionId, tab.database, tab.id, tab.schema, updateTab]
  );

  // Sync local isNewTable with tab prop & load existing table metadata
  useEffect(() => {
    const nextIsNew = tab.isNewTable ?? true;
    setIsNewTable(nextIsNew);
    if (nextIsNew || !tab.connectionId || !tab.table) {
      setOriginalMeta(null);
      loadedSnapshotRef.current = JSON.stringify({
        tableName: tab.table ?? "new_table",
        columns,
        indexes: [],
        foreignKeys: [],
        checks: [],
      });
      return;
    }
    loadExistingMetadata(tab.table);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.isNewTable, tab.connectionId, tab.database, tab.schema, tab.table]);

  // Track dirty state for Unsaved Changes Guard
  useEffect(() => {
    if (!loadedSnapshotRef.current) return;
    const current = JSON.stringify({ tableName, columns, indexes, foreignKeys, checks });
    const isDirty = current !== loadedSnapshotRef.current;
    if (Boolean(tab.dirty) !== isDirty) {
      updateTab(tab.id, { dirty: isDirty });
    }
  }, [tableName, columns, indexes, foreignKeys, checks, tab.dirty, tab.id, updateTab]);

  // Live DDL Preview (with full originalMeta diffing for existing tables)
  useEffect(() => {
    const draft: TableDesignDraft = {
      isNewTable,
      schema: tab.schema ?? null,
      tableName,
      columns,
      indexes,
      foreignKeys,
      checks,
      originalMeta: isNewTable ? null : originalMeta,
    };
    api
      .previewTableDdl(engine, draft)
      .then(setDdlPreview)
      .catch(() => {});
  }, [
    engine,
    isNewTable,
    tab.schema,
    tableName,
    columns,
    indexes,
    foreignKeys,
    checks,
    originalMeta,
  ]);

  const hasApplicableChanges =
    ddlPreview.trim().length > 0 && ddlPreview.trim() !== "-- No changes detected";

  const makeNewColumn = (count: number): TableDesignColumn => ({
    name: `col_${count + 1}`,
    dataType: engine === "mysql" ? "VARCHAR" : engine === "mssql" ? "NVARCHAR" : "varchar",
    length: "255",
    nullable: true,
    defaultValue: "",
    isPrimaryKey: false,
    isAutoIncrement: false,
    comment: "",
    unsigned: false,
    charset: "",
    collation: "",
  });

  const handleAddField = () => {
    setColumns((prev) => {
      const next = [...prev, makeNewColumn(prev.length)];
      setSelectedColIdx(next.length - 1);
      return next;
    });
  };

  const handleInsertField = () => {
    setColumns((prev) => {
      const insertAt =
        selectedColIdx !== null && selectedColIdx >= 0 && selectedColIdx < prev.length
          ? selectedColIdx + 1
          : prev.length;
      const next = [...prev];
      next.splice(insertAt, 0, makeNewColumn(prev.length));
      setSelectedColIdx(insertAt);
      return next;
    });
  };

  const handleMoveField = (delta: -1 | 1) => {
    if (selectedColIdx === null) return;
    const target = selectedColIdx + delta;
    if (target < 0 || target >= columns.length) return;
    setColumns((prev) => {
      const next = [...prev];
      const [item] = next.splice(selectedColIdx, 1);
      next.splice(target, 0, item);
      return next;
    });
    setSelectedColIdx(target);
  };

  const handleDeleteField = (idx: number) => {
    setColumns((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      if (selectedColIdx !== null) {
        if (next.length === 0) {
          setSelectedColIdx(null);
        } else if (selectedColIdx >= next.length) {
          setSelectedColIdx(next.length - 1);
        }
      }
      return next;
    });
  };

  const updateColumn = (idx: number, patch: Partial<TableDesignColumn>) => {
    setColumns((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  };

  const executeApply = async (confirmed = false) => {
    if (!tab.connectionId || !hasApplicableChanges) return;
    setError(null);
    setApplying(true);
    try {
      await api.executeDdl(tab.connectionId, ddlPreview, tab.database, confirmed);
      addLog("success", `Applied DDL for table "${tableName}"`);

      // Auto-switch isNewTable -> false after create & update tab title/table
      if (isNewTable) {
        setIsNewTable(false);
        updateTab(tab.id, {
          isNewTable: false,
          table: tableName,
          title: `Design: ${tableName}`,
          dirty: false,
        });
      } else if (tab.table !== tableName) {
        updateTab(tab.id, {
          table: tableName,
          title: `Design: ${tableName}`,
          dirty: false,
        });
      } else {
        updateTab(tab.id, { dirty: false });
      }

      // Reload fresh originalMeta snapshot from DB so subsequent edits diff cleanly
      await loadExistingMetadata(tableName);

      if (tab.database) {
        await loadObjects(tab.connectionId, tab.database, tab.schema ?? tab.database);
      }
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setApplying(false);
    }
  };

  const handleApply = () => {
    if (!hasApplicableChanges || applying) return;
    if (conn?.environment === "production") {
      openSafetyModal({
        title: `Apply Table DDL (${tableName})`,
        warnings: [`Executing DDL on PRODUCTION connection "${conn.name}".`],
        sqlPreview: ddlPreview,
        onConfirm: () => executeApply(true),
      });
    } else {
      executeApply(false);
    }
  };

  // Keyboard shortcuts: Ctrl+S (Apply DDL) & F5/Ctrl+R (Reload existing table metadata)
  const applyRef = React.useRef(handleApply);
  applyRef.current = handleApply;
  useEffect(() => {
    if (activeTabId !== tab.id) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        applyRef.current();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        !isNewTable &&
        tab.table &&
        (e.key === "F5" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r"))
      ) {
        e.preventDefault();
        loadExistingMetadata(tab.table);
      }
    };
    const onMenuAction = (e: Event) => {
      const action = (e as CustomEvent<{ action?: string }>).detail?.action;
      if (action === "save") applyRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("dba:menu-action", onMenuAction);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("dba:menu-action", onMenuAction);
    };
  }, [activeTabId, tab.id, tab.table, isNewTable, loadExistingMetadata]);

  const selectedCol =
    selectedColIdx !== null && selectedColIdx >= 0 && selectedColIdx < columns.length
      ? columns[selectedColIdx]
      : null;

  return (
    <div className="h-full flex flex-col bg-[var(--surface-canvas)] text-xs">
      {/* Header */}
      <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-zinc-500">Table Name:</span>
          <input
            value={tableName}
            onChange={(e) => setTableName(e.target.value)}
            className="h-7 px-2.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono font-semibold"
          />
          {!isNewTable && (
            <span className="px-1.5 py-0.5 rounded text-[0.65rem] font-medium bg-indigo-500/15 text-indigo-400 border border-indigo-500/30">
              ALTER MODE
            </span>
          )}
          <div className="flex items-center gap-1 ml-2">
            {(["columns", "indexes", "fks", "checks"] as const).map((s) => (
              <button
                key={s}
                onClick={() => setSection(s)}
                className={`h-7 px-2.5 rounded capitalize cursor-pointer ${
                  section === s
                    ? "bg-indigo-600 text-white font-medium"
                    : "text-zinc-500 hover:bg-[var(--surface-hover)]"
                }`}
              >
                {s === "fks" ? "Foreign Keys" : s}
              </button>
            ))}
          </div>
        </div>

        <button
          onClick={handleApply}
          disabled={!hasApplicableChanges || applying}
          className="h-7 px-3.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium flex items-center gap-1.5 cursor-pointer"
        >
          <Check className="w-3.5 h-3.5" />
          {applying ? "Applying..." : "Apply DDL"}
        </button>
      </div>

      {error && (
        <div className="px-3 py-2 bg-red-500/10 border-b border-red-500/30 text-red-400 font-mono shrink-0">
          {error}
        </div>
      )}

      {/* Designer Editor Area */}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {section === "columns" && (
          <>
            {/* Navicat Field Toolbar */}
            <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]/60 flex items-center gap-1.5 shrink-0">
              <button
                onClick={handleAddField}
                className="h-6 px-2 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1 cursor-pointer"
                title="Add Field at end"
              >
                <Plus className="w-3.5 h-3.5 text-emerald-400" /> Add Field
              </button>
              <button
                onClick={handleInsertField}
                className="h-6 px-2 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1 cursor-pointer"
                title="Insert Field below selected row"
              >
                <ListPlus className="w-3.5 h-3.5 text-sky-400" /> Insert Field
              </button>
              <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5" />
              <button
                onClick={() => handleMoveField(-1)}
                disabled={selectedColIdx === null || selectedColIdx <= 0}
                className="h-6 px-2 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] disabled:opacity-35 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer"
                title="Move Field Up"
              >
                <ArrowUp className="w-3.5 h-3.5" /> Move Up
              </button>
              <button
                onClick={() => handleMoveField(1)}
                disabled={selectedColIdx === null || selectedColIdx >= columns.length - 1}
                className="h-6 px-2 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] disabled:opacity-35 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer"
                title="Move Field Down"
              >
                <ArrowDown className="w-3.5 h-3.5" /> Move Down
              </button>
              <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5" />
              <button
                onClick={() => selectedColIdx !== null && handleDeleteField(selectedColIdx)}
                disabled={selectedColIdx === null}
                className="h-6 px-2 rounded border border-[var(--border-strong)] hover:bg-red-500/15 hover:text-red-400 disabled:opacity-35 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer"
                title="Delete Selected Field"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete Field
              </button>
            </div>

            {/* Compact Columns Grid */}
            <div className="flex-1 overflow-auto p-2.5">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-zinc-500">
                    <th className="py-1 px-1.5 w-8 text-center">#</th>
                    <th className="py-1 px-2">Column Name</th>
                    <th className="py-1 px-2">Data Type</th>
                    <th className="py-1 px-2 w-24">Length</th>
                    <th className="py-1 px-2 text-center w-12">PK</th>
                    <th className="py-1 px-2 text-center w-16">Nullable</th>
                    <th className="py-1 px-2 text-center w-16">Auto Inc</th>
                    <th className="py-1 px-2">Default</th>
                    <th className="py-1 px-2 w-8" />
                  </tr>
                </thead>
                <tbody>
                  {columns.map((col, idx) => {
                    const isSelected = idx === selectedColIdx;
                    return (
                      <tr
                        key={idx}
                        onClick={() => setSelectedColIdx(idx)}
                        className={`border-b border-[var(--border-subtle)] transition-colors ${
                          isSelected
                            ? "bg-indigo-500/10"
                            : "hover:bg-[var(--surface-hover)]/50"
                        }`}
                      >
                        <td className="p-1 text-center font-mono text-[0.68rem] text-zinc-500 select-none">
                          {idx + 1}
                        </td>
                        <td className="p-1">
                          <input
                            value={col.name}
                            onFocus={() => setSelectedColIdx(idx)}
                            onChange={(e) => updateColumn(idx, { name: e.target.value })}
                            className="w-full h-6 px-2 rounded bg-[var(--surface-panel)] border border-[var(--border-strong)] font-mono"
                          />
                        </td>
                        <td className="p-1">
                          <select
                            value={col.dataType}
                            onFocus={() => setSelectedColIdx(idx)}
                            onChange={(e) => updateColumn(idx, { dataType: e.target.value })}
                            className="w-full h-6 px-2 rounded bg-[var(--surface-panel)] border border-[var(--border-strong)] font-mono"
                          >
                            {!typeList.includes(col.dataType) && (
                              <option value={col.dataType}>{col.dataType}</option>
                            )}
                            {typeList.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-1">
                          <input
                            value={col.length ?? ""}
                            onFocus={() => setSelectedColIdx(idx)}
                            onChange={(e) => updateColumn(idx, { length: e.target.value })}
                            placeholder="255"
                            className="w-full h-6 px-2 rounded bg-[var(--surface-panel)] border border-[var(--border-strong)] font-mono"
                          />
                        </td>
                        <td className="p-1 text-center">
                          <input
                            type="checkbox"
                            checked={col.isPrimaryKey}
                            onChange={(e) =>
                              updateColumn(idx, {
                                isPrimaryKey: e.target.checked,
                                nullable: e.target.checked ? false : col.nullable,
                              })
                            }
                          />
                        </td>
                        <td className="p-1 text-center">
                          <input
                            type="checkbox"
                            checked={col.nullable}
                            onChange={(e) =>
                              updateColumn(idx, { nullable: e.target.checked })
                            }
                          />
                        </td>
                        <td className="p-1 text-center">
                          <input
                            type="checkbox"
                            checked={col.isAutoIncrement}
                            onChange={(e) =>
                              updateColumn(idx, { isAutoIncrement: e.target.checked })
                            }
                          />
                        </td>
                        <td className="p-1">
                          <input
                            value={col.defaultValue ?? ""}
                            onFocus={() => setSelectedColIdx(idx)}
                            onChange={(e) =>
                              updateColumn(idx, { defaultValue: e.target.value })
                            }
                            placeholder="NULL / NOW()"
                            className="w-full h-6 px-2 rounded bg-[var(--surface-panel)] border border-[var(--border-strong)] font-mono"
                          />
                        </td>
                        <td className="p-1 text-center">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteField(idx);
                            }}
                            className="text-zinc-500 hover:text-red-400 cursor-pointer"
                            title="Delete column"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Navicat Column Properties Detail Panel */}
            {selectedCol && selectedColIdx !== null && (
              <div className="px-3 py-2 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] shrink-0">
                <div className="flex items-center gap-1.5 text-[0.7rem] font-semibold text-zinc-400 mb-2">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-400" />
                  <span>
                    Column Properties —{" "}
                    <span className="font-mono text-zinc-200">{selectedCol.name || "(unnamed)"}</span>
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <label className="block">
                    <span className="text-[0.68rem] text-zinc-500">Default Expression</span>
                    <input
                      value={selectedCol.defaultValue ?? ""}
                      onChange={(e) =>
                        updateColumn(selectedColIdx, { defaultValue: e.target.value })
                      }
                      placeholder="e.g. 0, 'active', CURRENT_TIMESTAMP"
                      className="mt-0.5 w-full h-6 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[0.68rem] text-zinc-500">Comment</span>
                    <input
                      value={selectedCol.comment ?? ""}
                      onChange={(e) =>
                        updateColumn(selectedColIdx, { comment: e.target.value })
                      }
                      placeholder="Column description..."
                      className="mt-0.5 w-full h-6 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)]"
                    />
                  </label>
                  <div className="flex items-end gap-4 pb-0.5">
                    <label className="flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={selectedCol.isAutoIncrement}
                        onChange={(e) =>
                          updateColumn(selectedColIdx, {
                            isAutoIncrement: e.target.checked,
                          })
                        }
                      />
                      <span>Auto-Increment / Identity</span>
                    </label>
                    {engine === "mysql" && (
                      <label className="flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedCol.unsigned)}
                          onChange={(e) =>
                            updateColumn(selectedColIdx, {
                              unsigned: e.target.checked,
                            })
                          }
                        />
                        <span>Unsigned</span>
                      </label>
                    )}
                  </div>
                </div>

                {engine === "mysql" && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 mt-2">
                    <label className="block">
                      <span className="text-[0.68rem] text-zinc-500">Character Set</span>
                      <select
                        value={selectedCol.charset ?? ""}
                        onChange={(e) =>
                          updateColumn(selectedColIdx, { charset: e.target.value })
                        }
                        className="mt-0.5 w-full h-6 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                      >
                        {MYSQL_CHARSETS.map((cs) => (
                          <option key={cs || "default"} value={cs}>
                            {cs || "(Table Default)"}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="text-[0.68rem] text-zinc-500">Collation</span>
                      <select
                        value={selectedCol.collation ?? ""}
                        onChange={(e) =>
                          updateColumn(selectedColIdx, { collation: e.target.value })
                        }
                        className="mt-0.5 w-full h-6 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                      >
                        {MYSQL_COLLATIONS.map((col) => (
                          <option key={col || "default"} value={col}>
                            {col || "(Charset Default)"}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {section === "indexes" && (
          <div className="flex-1 overflow-auto p-3 space-y-2">
            {indexes.map((idx, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  value={idx.name}
                  disabled={idx.isPrimary}
                  onChange={(e) =>
                    setIndexes((prev) =>
                      prev.map((x, k) => (k === i ? { ...x, name: e.target.value } : x))
                    )
                  }
                  placeholder="idx_name"
                  className="h-7 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono disabled:opacity-50"
                />
                <input
                  value={idx.columns.join(", ")}
                  disabled={idx.isPrimary}
                  onChange={(e) =>
                    setIndexes((prev) =>
                      prev.map((x, k) =>
                        k === i
                          ? {
                              ...x,
                              columns: e.target.value
                                .split(",")
                                .map((s) => s.trim())
                                .filter(Boolean),
                            }
                          : x
                      )
                    )
                  }
                  placeholder="col1, col2"
                  className="flex-1 h-7 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono disabled:opacity-50"
                />
                {idx.isPrimary ? (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[0.65rem] font-semibold">
                    PRIMARY
                  </span>
                ) : (
                  <>
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={idx.isUnique}
                        onChange={(e) =>
                          setIndexes((prev) =>
                            prev.map((x, k) =>
                              k === i ? { ...x, isUnique: e.target.checked } : x
                            )
                          )
                        }
                      />
                      Unique
                    </label>
                    <button
                      onClick={() => setIndexes((prev) => prev.filter((_, k) => k !== i))}
                      className="text-zinc-500 hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            ))}
            <button
              onClick={() =>
                setIndexes((prev) => [
                  ...prev,
                  {
                    name: `idx_${tableName}_${prev.length + 1}`,
                    columns: [columns[0]?.name ?? "id"],
                    isUnique: false,
                    isPrimary: false,
                    method: "btree",
                  },
                ])
              }
              className="h-7 px-2.5 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Index
            </button>
          </div>
        )}

        {section === "fks" && (
          <div className="flex-1 overflow-auto p-3 space-y-2">
            {foreignKeys.map((fk, i) => (
              <div key={i} className="grid grid-cols-6 gap-2 items-center">
                <input
                  value={fk.name}
                  onChange={(e) =>
                    setForeignKeys((prev) =>
                      prev.map((x, k) => (k === i ? { ...x, name: e.target.value } : x))
                    )
                  }
                  placeholder="fk_name"
                  className="h-7 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                />
                <input
                  value={fk.columns.join(", ")}
                  onChange={(e) =>
                    setForeignKeys((prev) =>
                      prev.map((x, k) =>
                        k === i
                          ? { ...x, columns: e.target.value.split(",").map((s) => s.trim()) }
                          : x
                      )
                    )
                  }
                  placeholder="column"
                  className="h-7 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                />
                <input
                  value={fk.refTable}
                  onChange={(e) =>
                    setForeignKeys((prev) =>
                      prev.map((x, k) => (k === i ? { ...x, refTable: e.target.value } : x))
                    )
                  }
                  placeholder="ref_table"
                  className="h-7 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                />
                <input
                  value={fk.refColumns.join(", ")}
                  onChange={(e) =>
                    setForeignKeys((prev) =>
                      prev.map((x, k) =>
                        k === i
                          ? {
                              ...x,
                              refColumns: e.target.value.split(",").map((s) => s.trim()),
                            }
                          : x
                      )
                    )
                  }
                  placeholder="ref_col"
                  className="h-7 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                />
                <select
                  value={fk.onDelete}
                  onChange={(e) =>
                    setForeignKeys((prev) =>
                      prev.map((x, k) => (k === i ? { ...x, onDelete: e.target.value } : x))
                    )
                  }
                  className="h-7 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)]"
                >
                  <option value="NO ACTION">ON DELETE NO ACTION</option>
                  <option value="CASCADE">ON DELETE CASCADE</option>
                  <option value="SET NULL">ON DELETE SET NULL</option>
                  <option value="RESTRICT">ON DELETE RESTRICT</option>
                </select>
                <button
                  onClick={() => setForeignKeys((prev) => prev.filter((_, k) => k !== i))}
                  className="text-zinc-500 hover:text-red-400 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <button
              onClick={() =>
                setForeignKeys((prev) => [
                  ...prev,
                  {
                    name: `fk_${tableName}_${prev.length + 1}`,
                    columns: [""],
                    refSchema: tab.schema ?? null,
                    refTable: "",
                    refColumns: ["id"],
                    onUpdate: "NO ACTION",
                    onDelete: "CASCADE",
                  },
                ])
              }
              className="h-7 px-2.5 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Foreign Key
            </button>
          </div>
        )}

        {section === "checks" && (
          <div className="flex-1 overflow-auto p-3 space-y-2">
            {checks.map((chk, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  value={chk.name}
                  onChange={(e) =>
                    setChecks((prev) =>
                      prev.map((x, k) => (k === i ? { ...x, name: e.target.value } : x))
                    )
                  }
                  placeholder="chk_name"
                  className="h-7 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                />
                <input
                  value={chk.expression}
                  onChange={(e) =>
                    setChecks((prev) =>
                      prev.map((x, k) =>
                        k === i ? { ...x, expression: e.target.value } : x
                      )
                    )
                  }
                  placeholder="price >= 0"
                  className="flex-1 h-7 px-2 rounded bg-[var(--surface-canvas)] border border-[var(--border-strong)] font-mono"
                />
                <button
                  onClick={() => setChecks((prev) => prev.filter((_, k) => k !== i))}
                  className="text-zinc-500 hover:text-red-400 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <button
              onClick={() =>
                setChecks((prev) => [
                  ...prev,
                  { name: `chk_${tableName}_${prev.length + 1}`, expression: "" },
                ])
              }
              className="h-7 px-2.5 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Check Constraint
            </button>
          </div>
        )}
      </div>

      {/* Live DDL Preview Pane */}
      <div className="h-44 border-t border-[var(--border-subtle)] bg-[#1e1f22] flex flex-col shrink-0">
        <div className="px-3 py-1.5 border-b border-zinc-800 text-[0.8rem] font-semibold text-zinc-400 flex items-center gap-1.5">
          <Code2 className="w-3.5 h-3.5 text-cyan-500 dark:text-cyan-400" />
          Live DDL Preview ({engine.toUpperCase()})
        </div>
        <pre className="flex-1 p-3 overflow-auto font-mono text-[0.8rem] text-neutral-200 whitespace-pre-wrap">
          {ddlPreview}
        </pre>
      </div>
    </div>
  );
};
