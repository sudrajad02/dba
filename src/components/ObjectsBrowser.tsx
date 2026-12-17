import React, { useEffect, useMemo, useRef, useState } from "react";
import { isShortcutHandled, markShortcutHandled } from "../lib/keyboardShortcuts";
import {
  ArrowDown,
  ArrowUp,
  Braces,
  ClipboardPaste,
  Copy,
  Database,
  Download,
  Edit3,
  Eye,
  FileCode2,
  FolderOpen,
  FunctionSquare,
  HardDriveDownload,
  KeyRound,
  Layers,
  LayoutGrid,
  List,
  ListTree,
  Play,
  Plug,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  Server,
  Table2,
  Terminal,
  Trash2,
  Upload,
  Wrench,
  Zap,
} from "lucide-react";
import { Badge, Button, EmptyState, Input } from "@/components/ui";
import { api, formatApiError } from "../lib/tauri";
import {
  buildTabFromSavedQuery,
  formatSavedQueryFilename,
  isMongoSavedQuery,
  isRedisSavedQuery,
} from "../lib/savedQueries";
import { formatCopiedObjectsLabel, useWorkbenchStore } from "../store/useWorkbenchStore";
import { ContextMenu } from "./ContextMenu";
import { EngineIcon } from "./EngineIcon";
import { InputPromptModal } from "./InputPromptModal";
import { SaveQueryModal } from "./SaveQueryModal";
import type { ConnectionProfile, DatabaseObject, DbEngine, ObjectKind, SavedQuery } from "../types/dba";

type SortKey = "name" | "kind" | "rowEstimate" | "comment";

const objSelectionKey = (obj: DatabaseObject) => `${obj.kind}::${obj.name}`;

type BrowserCtxMenu =
  | { x: number; y: number; type: "object"; object: DatabaseObject }
  | { x: number; y: number; type: "empty_objects" }
  | { x: number; y: number; type: "saved_query"; query: SavedQuery }
  | { x: number; y: number; type: "connection_card"; connection: ConnectionProfile }
  | { x: number; y: number; type: "empty_connections" };

export const ObjectsBrowser: React.FC = () => {
  const {
    connections,
    connectedIds,
    connectingIds,
    activeTabId,
    tabs,
    browserContext,
    objectsByKey,
    savedQueries,
    connectTo,
    disconnectFrom,
    refreshConnections,
    loadObjects,
    openTab,
    updateTab,
    openConnectionModal,
    openSafetyModal,
    openExecuteRoutineModal,
    inspectDatabaseObject,
    addLog,
    runActivity,
    refreshSavedQueries,
    copiedObject,
    setCopiedObject,
    pasteCopiedObject,
  } = useWorkbenchStore();

  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [anchorKey, setAnchorKey] = useState<string | null>(null);
  const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
  const [selectedQueryPath, setSelectedQueryPath] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<BrowserCtxMenu | null>(null);
  const [queryModal, setQueryModal] = useState<{
    mode: "rename" | "duplicate";
    query: SavedQuery;
  } | null>(null);
  const [promptModal, setPromptModal] = useState<{
    mode: "rename_table" | "duplicate_table";
    tableName: string;
  } | null>(null);
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const dragSelectAnchorIdxRef = useRef<number | null>(null);
  const isDragSelectingRef = useRef(false);

  const conn = connections.find((c) => c.id === browserContext.connectionId);
  const objKey =
    browserContext.connectionId && browserContext.database
      ? `${browserContext.connectionId}::${browserContext.database}::${
          browserContext.schema ?? browserContext.database
        }`
      : null;

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const objects = useMemo(() => {
    if (!objKey) return [];
    const raw = objectsByKey[objKey] ?? [];
    const q = search.trim().toLowerCase();
    const filtered = raw.filter((o) => {
      if (browserContext.category === "table" && o.kind !== "table" && o.kind !== "collection")
        return false;
      if (
        browserContext.category === "view" &&
        o.kind !== "view" &&
        o.kind !== "materialized_view"
      )
        return false;
      if (
        browserContext.category === "function" &&
        o.kind !== "function" &&
        o.kind !== "procedure"
      )
        return false;
      if (browserContext.category === "trigger" && o.kind !== "trigger")
        return false;
      if (q && !o.name.toLowerCase().includes(q)) return false;
      return true;
    });

    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortKey === "rowEstimate") {
        const av = a.rowEstimate ?? -1;
        const bv = b.rowEstimate ?? -1;
        return (av - bv) * dir;
      }
      if (sortKey === "kind") {
        return a.kind.localeCompare(b.kind) * dir;
      }
      if (sortKey === "comment") {
        return (a.comment ?? "").localeCompare(b.comment ?? "") * dir;
      }
      return a.name.localeCompare(b.name) * dir;
    });
  }, [objKey, objectsByKey, browserContext.category, search, sortKey, sortDir]);

  const selectedObjects = useMemo(
    () => objects.filter((o) => selectedKeys.has(objSelectionKey(o))),
    [objects, selectedKeys]
  );

  const selectedObj = useMemo(() => {
    if (activeKey) {
      const active = objects.find((o) => objSelectionKey(o) === activeKey);
      if (active && selectedKeys.has(activeKey)) return active;
    }
    return selectedObjects[0] ?? null;
  }, [objects, activeKey, selectedKeys, selectedObjects]);

  // Clear selection when switching connection / database / schema / category
  useEffect(() => {
    setSelectedKeys(new Set());
    setActiveKey(null);
    setAnchorKey(null);
    isDragSelectingRef.current = false;
    dragSelectAnchorIdxRef.current = null;
  }, [objKey, browserContext.category]);

  // End mouse drag-selection on global mouseup
  useEffect(() => {
    const onMouseUp = () => {
      isDragSelectingRef.current = false;
      dragSelectAnchorIdxRef.current = null;
    };
    window.addEventListener("mouseup", onMouseUp);
    return () => window.removeEventListener("mouseup", onMouseUp);
  }, []);

  const dbSavedQueries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return savedQueries.filter((sq) => {
      if (browserContext.connectionId && browserContext.database) {
        if (
          sq.connectionId !== browserContext.connectionId ||
          sq.database !== browserContext.database
        ) {
          return false;
        }
      }
      if (q && !sq.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [savedQueries, browserContext.connectionId, browserContext.database, search]);

  const selectedSavedQuery =
    dbSavedQueries.find((sq) => sq.path === selectedQueryPath) ?? null;

  const handleDuplicateConnection = (c: ConnectionProfile) => {
    openConnectionModal({
      ...c,
      id: "",
      name: `${c.name} (Copy)`,
      keyringRef: null,
      ssh: { ...c.ssh, keyringRef: null },
    });
  };

  const handleDeleteConnection = (c: ConnectionProfile) => {
    openSafetyModal({
      title: `Delete Connection "${c.name}"`,
      warnings: [
        `Remove saved connection profile "${c.name}" (${c.host}:${c.port})?`,
        "Your database server and data will not be affected.",
      ],
      sqlPreview: `DELETE PROFILE "${c.name}"`,
      onConfirm: async () => {
        try {
          if (connectedIds.has(c.id)) {
            await disconnectFrom(c.id);
          }
          await api.deleteConnection(c.id);
          await refreshConnections();
          addLog("warn", `Deleted connection "${c.name}"`, undefined, true);
        } catch (err) {
          addLog("error", `Delete connection failed: ${formatApiError(err)}`);
        }
      },
    });
  };

  const openNewQuery = () => {
    if (!conn || !browserContext.database) return;
    if (conn.engine === "mongodb") {
      openTab({
        kind: "mongo_query",
        title: `Query — ${browserContext.database}`,
        connectionId: conn.id,
        database: browserContext.database,
        mongoMode: "mql",
      });
    } else if (conn.engine === "redis") {
      openTab({
        kind: "redis_console",
        title: `Redis CLI — ${conn.name} (${browserContext.database})`,
        connectionId: conn.id,
        database: browserContext.database,
        redisMode: "repl",
      });
    } else {
      openTab({
        kind: "query",
        title: `Query — ${browserContext.database}`,
        connectionId: conn.id,
        database: browserContext.database,
        schema: browserContext.schema ?? undefined,
        sql: "",
      });
    }
  };

  const openNewObjectScript = (kind: "view" | "function" | "procedure" | "trigger") => {
    if (!conn || !browserContext.database) return;
    const labelMap = {
      view: "New View",
      function: "New Function",
      procedure: "New Procedure",
      trigger: "New Trigger",
    };
    openTab({
      kind: "object_designer",
      title: labelMap[kind],
      connectionId: conn.id,
      database: browserContext.database,
      schema: browserContext.schema ?? undefined,
      objectKind: kind,
      isNewObject: true,
    });
  };

  const openNewTable = () => {
    if (!conn || !browserContext.database) return;
    if (conn.engine === "mongodb") {
      openTab({
        kind: "mongo_query",
        title: `Create Collection — ${browserContext.database}`,
        connectionId: conn.id,
        database: browserContext.database,
        mongoMode: "mql",
      });
      return;
    }
    openTab({
      kind: "designer",
      title: "New Table",
      connectionId: conn.id,
      database: browserContext.database,
      schema: browserContext.schema ?? undefined,
      isNewTable: true,
    });
  };

  const handleOpenSavedQuery = (sq: SavedQuery) => {
    openTab(
      buildTabFromSavedQuery(sq, {
        connectionId: conn?.id,
        database: browserContext.database,
        schema: browserContext.schema,
      })
    );
  };

  const handleDeleteSavedQuery = (sq: SavedQuery) => {
    const filename = formatSavedQueryFilename(sq);
    openSafetyModal({
      title: `Delete Saved Query "${filename}"`,
      warnings: [`This will permanently delete "${filename}" from your local workspace.`],
      sqlPreview: sq.path,
      onConfirm: async () => {
        try {
          await api.deleteSavedQuery(sq.path);
          await refreshSavedQueries();
          if (selectedQueryPath === sq.path) setSelectedQueryPath(null);
          addLog("warn", `Deleted saved query "${filename}"`, undefined, true);
        } catch (err) {
          addLog("error", formatApiError(err));
        }
      },
    });
  };

  const handleSavedQueryModalSubmit = async (cleanName: string) => {
    if (!queryModal) return;
    if (queryModal.mode === "rename") {
      const renamed = await api.renameSavedQuery(queryModal.query.path, cleanName);
      const filename = formatSavedQueryFilename(renamed);
      for (const t of tabs) {
        if (t.savedQueryPath === queryModal.query.path) {
          updateTab(t.id, { title: filename, savedQueryPath: renamed.path });
        }
      }
      await refreshSavedQueries();
      setSelectedQueryPath(renamed.path);
      addLog("success", `Renamed query to ${filename}`, undefined, true);
    } else {
      const dup = await api.duplicateSavedQuery(queryModal.query.path, cleanName);
      const filename = formatSavedQueryFilename(dup);
      await refreshSavedQueries();
      setSelectedQueryPath(dup.path);
      addLog("success", `Duplicated query as ${filename}`, undefined, true);
    }
  };

  const selectRangeByIndex = (fromIdx: number, toIdx: number, additive = false) => {
    const start = Math.max(0, Math.min(fromIdx, toIdx));
    const end = Math.min(objects.length - 1, Math.max(fromIdx, toIdx));
    setSelectedKeys((prev) => {
      const next = additive ? new Set(prev) : new Set<string>();
      for (let i = start; i <= end; i++) {
        const item = objects[i];
        if (item) next.add(objSelectionKey(item));
      }
      return next;
    });
  };

  const handleSelectObject = (
    obj: DatabaseObject,
    idx?: number,
    e?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }
  ) => {
    const key = objSelectionKey(obj);
    const resolvedIdx = idx ?? objects.findIndex((o) => objSelectionKey(o) === key);

    if (e?.shiftKey && resolvedIdx >= 0) {
      const anchorIdx = anchorKey
        ? objects.findIndex((o) => objSelectionKey(o) === anchorKey)
        : activeKey
        ? objects.findIndex((o) => objSelectionKey(o) === activeKey)
        : 0;
      const startIdx = anchorIdx >= 0 ? anchorIdx : 0;
      selectRangeByIndex(startIdx, resolvedIdx, Boolean(e.ctrlKey || e.metaKey));
      setActiveKey(key);
      if (!anchorKey) setAnchorKey(objects[startIdx] ? objSelectionKey(objects[startIdx]) : key);
    } else if (e?.ctrlKey || e?.metaKey) {
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
      setActiveKey(key);
      setAnchorKey(key);
    } else {
      setSelectedKeys(new Set([key]));
      setActiveKey(key);
      setAnchorKey(key);
    }

    if (conn && browserContext.database) {
      inspectDatabaseObject(
        conn.id,
        browserContext.database,
        browserContext.schema ?? undefined,
        obj
      );
    }
  };

  const handleRowMouseDown = (idx: number, e: React.MouseEvent) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("input, button")) return;
    dragSelectAnchorIdxRef.current = idx;
    isDragSelectingRef.current = true;
  };

  const handleRowMouseEnter = (obj: DatabaseObject, idx: number, e: React.MouseEvent) => {
    if (!isDragSelectingRef.current || (e.buttons & 1) === 0) return;
    const anchorIdx = dragSelectAnchorIdxRef.current;
    if (anchorIdx === null) return;
    selectRangeByIndex(anchorIdx, idx, false);
    const key = objSelectionKey(obj);
    setActiveKey(key);
    if (objects[anchorIdx]) {
      setAnchorKey(objSelectionKey(objects[anchorIdx]));
    }
  };

  const openObjectDdlInEditor = async (obj: DatabaseObject) => {
    if (!conn || !browserContext.database) return;
    if (
      obj.kind === "view" ||
      obj.kind === "materialized_view" ||
      obj.kind === "function" ||
      obj.kind === "procedure" ||
      obj.kind === "trigger"
    ) {
      openTab({
        kind: "object_designer",
        title: `Design: ${obj.name}`,
        connectionId: conn.id,
        database: browserContext.database,
        schema: browserContext.schema ?? undefined,
        objectKind: obj.kind,
        objectName: obj.name,
        isNewObject: false,
      });
      return;
    }
    try {
      const ddl = await api.getObjectDdl(
        conn.id,
        obj.name,
        obj.kind,
        browserContext.database,
        browserContext.schema ?? undefined
      );
      openTab({
        kind: "query",
        title: `${obj.name} (${obj.kind})`,
        connectionId: conn.id,
        database: browserContext.database,
        schema: browserContext.schema ?? undefined,
        sql: ddl,
      });
    } catch (err) {
      addLog("error", formatApiError(err));
    }
  };

  const handleOpenObject = async (obj: DatabaseObject) => {
    if (!conn || !browserContext.database) return;
    if (conn.engine === "mongodb") {
      openTab({
        kind: "mongo_collection",
        title: obj.name,
        connectionId: conn.id,
        database: browserContext.database,
        collection: obj.name,
      });
      return;
    }
    if (
      obj.kind === "function" ||
      obj.kind === "procedure" ||
      obj.kind === "trigger" ||
      obj.kind === "event" ||
      obj.kind === "sequence" ||
      obj.kind === "enum_type"
    ) {
      await openObjectDdlInEditor(obj);
      return;
    }
    openTab({
      kind: "table",
      title: obj.name,
      connectionId: conn.id,
      database: browserContext.database,
      schema: browserContext.schema ?? undefined,
      table: obj.name,
    });
  };

  const handleDesignObject = async (obj: DatabaseObject) => {
    if (!conn || !browserContext.database) return;
    if (conn.engine === "mongodb") {
      openTab({
        kind: "mongo_designer",
        title: `Design: ${obj.name}`,
        connectionId: conn.id,
        database: browserContext.database,
        collection: obj.name,
      });
      return;
    }
    if (obj.kind === "table") {
      openTab({
        kind: "designer",
        title: `Design: ${obj.name}`,
        connectionId: conn.id,
        database: browserContext.database,
        schema: browserContext.schema ?? undefined,
        table: obj.name,
        isNewTable: false,
      });
      return;
    }
    await openObjectDdlInEditor(obj);
  };

  const handleExecuteRoutine = (obj: DatabaseObject) => {
    if (!conn || !browserContext.database) return;
    openExecuteRoutineModal({
      connectionId: conn.id,
      database: browserContext.database,
      schema: browserContext.schema ?? undefined,
      name: obj.name,
      kind: obj.kind === "procedure" ? "procedure" : "function",
    });
  };

  const handleRefresh = async () => {
    if (!conn || !browserContext.database || refreshing) return;
    setRefreshing(true);
    try {
      if (browserContext.category === "query") {
        await refreshSavedQueries();
      } else {
        await loadObjects(
          conn.id,
          browserContext.database,
          browserContext.schema ?? browserContext.database
        );
        if (selectedObj) {
          inspectDatabaseObject(
            conn.id,
            browserContext.database,
            browserContext.schema ?? undefined,
            selectedObj
          );
        }
      }
    } finally {
      setRefreshing(false);
    }
  };

  const handleTruncateTable = (obj: DatabaseObject) => {
    if (!conn || !browserContext.database) return;
    openSafetyModal({
      title: `Truncate Table "${obj.name}"`,
      warnings: [
        `All rows in "${obj.name}" will be permanently deleted.`,
        ...(conn.environment === "production"
          ? [`Target connection "${conn.name}" is PRODUCTION!`]
          : []),
      ],
      sqlPreview: `TRUNCATE TABLE ${browserContext.schema ? `${browserContext.schema}.` : ""}${obj.name};`,
      onConfirm: async () => {
        await runActivity(`Truncating table "${obj.name}"...`, async () => {
          try {
            await api.truncateTable(
              conn.id,
              obj.name,
              true,
              browserContext.database ?? undefined,
              browserContext.schema ?? undefined
            );
            addLog("warn", `Truncated table ${obj.name}`, undefined, true);
          } catch (err) {
            addLog("error", formatApiError(err));
          }
        });
      },
    });
  };

  const handleDeleteObjects = (targets: DatabaseObject[]) => {
    if (!conn || !browserContext.database || targets.length === 0) return;
    if (targets.length === 1) {
      const obj = targets[0];
      openSafetyModal({
        title: `Drop ${obj.kind} "${obj.name}"`,
        warnings: [
          `Permanently drop ${obj.kind.toUpperCase()} "${obj.name}"?`,
          ...(conn.environment === "production"
            ? [`Target connection "${conn.name}" is PRODUCTION!`]
            : []),
        ],
        sqlPreview: `DROP ${obj.kind.toUpperCase()} ${
          browserContext.schema ? `${browserContext.schema}.` : ""
        }${obj.name};`,
        onConfirm: async () => {
          await runActivity(`Dropping ${obj.kind} "${obj.name}"...`, async () => {
            try {
              await api.dropObject(
                conn.id,
                obj.name,
                obj.kind,
                true,
                browserContext.database ?? undefined,
                browserContext.schema ?? undefined
              );
              addLog("warn", `Dropped ${obj.kind} ${obj.name}`, undefined, true);
              setSelectedKeys(new Set());
              await handleRefresh();
            } catch (err) {
              addLog("error", formatApiError(err));
            }
          });
        },
      });
      return;
    }

    const prefix = browserContext.schema ? `${browserContext.schema}.` : "";
    const previewLines = targets
      .slice(0, 15)
      .map((o) => `DROP ${o.kind.toUpperCase()} ${prefix}${o.name};`);
    if (targets.length > 15) {
      previewLines.push(`-- ... and ${targets.length - 15} more object(s)`);
    }

    openSafetyModal({
      title: `Drop ${targets.length} Objects`,
      warnings: [
        `Permanently drop ${targets.length} selected objects from "${browserContext.database}"?`,
        ...(conn.environment === "production"
          ? [`Target connection "${conn.name}" is PRODUCTION!`]
          : []),
      ],
      sqlPreview: previewLines.join("\n"),
      onConfirm: async () => {
        await runActivity(`Dropping ${targets.length} objects...`, async () => {
          let dropped = 0;
          const errors: string[] = [];
          for (const obj of targets) {
            try {
              await api.dropObject(
                conn.id,
                obj.name,
                obj.kind,
                true,
                browserContext.database ?? undefined,
                browserContext.schema ?? undefined
              );
              dropped++;
            } catch (err) {
              errors.push(`${obj.name}: ${formatApiError(err)}`);
            }
          }
          if (errors.length === 0) {
            addLog("warn", `Dropped ${dropped} objects`, undefined, true);
          } else {
            addLog(
              "error",
              `Dropped ${dropped}/${targets.length} objects (${errors.length} failed: ${errors[0]})`,
              errors.join("\n")
            );
          }
          setSelectedKeys(new Set());
          await handleRefresh();
        });
      },
    });
  };

  const handlePromptModalSubmit = async (value: string, checked: boolean) => {
    if (!promptModal || !conn || !browserContext.database) return;
    const db = browserContext.database;
    const sc = browserContext.schema ?? undefined;
    if (promptModal.mode === "rename_table") {
      const runRename = async (confirmedProd: boolean) => {
        await runActivity(`Renaming "${promptModal.tableName}" to "${value}"...`, async () => {
          await api.renameTable(
            conn.id,
            promptModal.tableName,
            value,
            db,
            sc,
            confirmedProd
          );
          addLog("success", `Renamed "${promptModal.tableName}" to "${value}"`, undefined, true);
          const renamedKey = `${conn.engine === "mongodb" ? "collection" : "table"}::${value}`;
          setSelectedKeys(new Set([renamedKey]));
          setActiveKey(renamedKey);
          setAnchorKey(renamedKey);
          await loadObjects(conn.id, db, sc ?? db);
        });
      };
      if (conn.environment === "production") {
        openSafetyModal({
          title: `Rename "${promptModal.tableName}" on PRODUCTION`,
          warnings: [
            `Renaming table "${promptModal.tableName}" to "${value}" on PRODUCTION "${conn.name}".`,
          ],
          sqlPreview: `RENAME "${promptModal.tableName}" -> "${value}"`,
          onConfirm: async () => {
            try {
              await runRename(true);
            } catch (err) {
              addLog("error", `Rename failed: ${formatApiError(err)}`);
            }
          },
        });
        return;
      }
      await runRename(false);
    } else {
      const runDup = async (confirmedProd: boolean) => {
        await runActivity(`Duplicating "${promptModal.tableName}" -> "${value}"...`, async () => {
          await api.duplicateTable(
            conn.id,
            promptModal.tableName,
            value,
            checked,
            db,
            sc,
            confirmedProd
          );
          addLog("success", `Duplicated "${promptModal.tableName}" -> "${value}"`, undefined, true);
          await loadObjects(conn.id, db, sc ?? db);
        });
      };
      if (conn.environment === "production") {
        openSafetyModal({
          title: `Duplicate Table "${promptModal.tableName}" on PRODUCTION`,
          warnings: [
            `Duplicating table "${promptModal.tableName}" -> "${value}" on PRODUCTION "${conn.name}".`,
          ],
          sqlPreview: `-- Duplicate ${promptModal.tableName} -> ${value} (withData=${checked})`,
          onConfirm: async () => {
            try {
              await runDup(true);
            } catch (err) {
              addLog("error", `Duplicate failed: ${formatApiError(err)}`);
            }
          },
        });
        return;
      }
      await runDup(false);
    }
  };

  const handleCopyObjects = (targets: DatabaseObject[]) => {
    if (!conn || !browserContext.database || targets.length === 0) return;
    const payload = {
      connectionId: conn.id,
      database: browserContext.database,
      schema: browserContext.schema ?? browserContext.database,
      objects: targets,
    };
    setCopiedObject(payload);
    const label = formatCopiedObjectsLabel(payload);
    addLog(
      "info",
      `Copied ${label} — switch to any target DB and click Paste (Ctrl+V)`,
      undefined,
      true
    );
  };

  const handlePasteObject = async () => {
    if (!conn || !browserContext.database || !copiedObject || pasting) return;
    setPasting(true);
    try {
      await pasteCopiedObject(
        conn.id,
        browserContext.database,
        browserContext.schema ?? browserContext.database
      );
    } finally {
      setPasting(false);
    }
  };

  const handleCopyNames = async (targets: DatabaseObject[]) => {
    if (targets.length === 0) return;
    const text = targets.map((o) => o.name).join("\n");
    await navigator.clipboard.writeText(text);
    addLog(
      "info",
      targets.length === 1
        ? `Copied name "${targets[0].name}"`
        : `Copied ${targets.length} object names`,
      undefined,
      true
    );
  };

  const handleCopyDdls = async (targets: DatabaseObject[]) => {
    if (!conn || !browserContext.database || targets.length === 0) return;
    const fetchSingleDdl = async (obj: DatabaseObject): Promise<string | null> => {
      let ddl: string | null = null;
      if (obj.kind === "table") {
        const meta = await api.getTableMetadata(
          conn.id,
          obj.name,
          browserContext.database!,
          browserContext.schema ?? undefined
        );
        ddl = meta.ddl ?? null;
      }
      if (!ddl) {
        ddl = await api.getObjectDdl(
          conn.id,
          obj.name,
          obj.kind,
          browserContext.database!,
          browserContext.schema ?? undefined
        );
      }
      return ddl;
    };

    try {
      if (targets.length === 1) {
        const ddl = await fetchSingleDdl(targets[0]);
        if (ddl) {
          await navigator.clipboard.writeText(ddl);
          addLog(
            "success",
            `Copied SQL for ${targets[0].kind} "${targets[0].name}"`,
            undefined,
            true
          );
        }
        return;
      }

      await runActivity(`Fetching SQL for ${targets.length} objects...`, async () => {
        const chunks: string[] = [];
        const errors: string[] = [];
        for (const obj of targets) {
          try {
            const ddl = await fetchSingleDdl(obj);
            if (ddl) {
              chunks.push(`-- ${obj.kind.toUpperCase()}: ${obj.name}\n${ddl.trim()}`);
            }
          } catch (err) {
            errors.push(`${obj.name}: ${formatApiError(err)}`);
          }
        }
        if (chunks.length > 0) {
          await navigator.clipboard.writeText(chunks.join("\n\n"));
          addLog(
            errors.length > 0 ? "warn" : "success",
            errors.length > 0
              ? `Copied SQL for ${chunks.length}/${targets.length} objects (${errors.length} failed)`
              : `Copied SQL for ${chunks.length} objects`,
            errors.length > 0 ? errors.join("\n") : undefined,
            true
          );
        } else {
          addLog("error", `Failed to copy SQL: ${errors[0] ?? "No SQL returned"}`);
        }
      });
    } catch (err) {
      addLog("error", formatApiError(err));
    }
  };

  const renderObjectIcon = (kind: ObjectKind, size: "sm" | "lg" = "sm") => {
    const cls = size === "lg" ? "w-8 h-8 shrink-0" : "w-4 h-4 shrink-0";
    switch (kind) {
      case "table":
        return <Table2 className={`${cls} text-sky-600 dark:text-sky-400`} />;
      case "collection":
        return <Layers className={`${cls} text-[var(--status-success-text)]`} />;
      case "view":
      case "materialized_view":
        return <Eye className={`${cls} text-purple-600 dark:text-purple-400`} />;
      case "function":
      case "procedure":
        return <FunctionSquare className={`${cls} text-[var(--status-warning-text)]`} />;
      case "trigger":
      case "event":
        return <Zap className={`${cls} text-orange-600 dark:text-orange-400`} />;
      case "index":
        return <KeyRound className={`${cls} text-[var(--status-success-text)]`} />;
      default:
        return <ListTree className={`${cls} text-[var(--text-muted)]`} />;
    }
  };

  useEffect(() => {
    if (activeTabId !== "objects") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isShortcutHandled(e)) return;
      if (queryModal || promptModal) return;
      const mod = e.ctrlKey || e.metaKey;
      const lowerKey = e.key.toLowerCase();

      if (mod && !e.shiftKey && !e.altKey && lowerKey === "f") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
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
      if ((e.key === "F5" || (mod && !e.shiftKey && lowerKey === "r")) && conn && browserContext.database) {
        markShortcutHandled(e);
        handleRefresh();
        return;
      }

      // Navicat-style Ctrl+N -> New Object for active category
      if (mod && !e.shiftKey && !e.altKey && lowerKey === "n" && conn && browserContext.database) {
        e.preventDefault();
        const cat = browserContext.category;
        if (cat === "query") {
          openNewQuery();
        } else if (cat === "view" && conn.engine !== "mongodb") {
          openNewObjectScript("view");
        } else if (cat === "function") {
          openNewObjectScript("function");
        } else if (cat === "trigger") {
          openNewObjectScript("trigger");
        } else {
          openNewTable();
        }
        return;
      }

      // Saved Queries category shortcuts (Ctrl+O / Enter, F2 Rename, Ctrl+Shift+D Duplicate, Del Delete)
      if (browserContext.category === "query") {
        if (selectedSavedQuery) {
          if ((mod && !e.shiftKey && !e.altKey && lowerKey === "o") || e.key === "Enter") {
            e.preventDefault();
            handleOpenSavedQuery(selectedSavedQuery);
            return;
          }
          if (e.key === "F2" && !mod && !e.altKey && !e.shiftKey) {
            e.preventDefault();
            setQueryModal({ mode: "rename", query: selectedSavedQuery });
            return;
          }
          if (mod && e.shiftKey && !e.altKey && lowerKey === "d") {
            e.preventDefault();
            setQueryModal({ mode: "duplicate", query: selectedSavedQuery });
            return;
          }
          if (e.key === "Delete" && !mod && !e.altKey && !e.shiftKey) {
            e.preventDefault();
            handleDeleteSavedQuery(selectedSavedQuery);
            return;
          }
        }
        return;
      }

      // Navicat-style Ctrl+D -> Design / Open Object Structure
      if (mod && !e.shiftKey && !e.altKey && lowerKey === "d" && selectedObj) {
        e.preventDefault();
        void handleDesignObject(selectedObj);
        return;
      }

      // Navicat-style Ctrl+O -> Open Selected Object
      if (mod && !e.shiftKey && !e.altKey && lowerKey === "o" && selectedObj) {
        e.preventDefault();
        void handleOpenObject(selectedObj);
        return;
      }

      // Ctrl+Shift+D -> Duplicate Selected Table / Collection
      if (
        mod &&
        e.shiftKey &&
        !e.altKey &&
        lowerKey === "d" &&
        selectedObj &&
        selectedObjects.length === 1 &&
        (selectedObj.kind === "table" || conn?.engine === "mongodb")
      ) {
        e.preventDefault();
        setPromptModal({ mode: "duplicate_table", tableName: selectedObj.name });
        return;
      }

      // F2 -> Rename Selected Table / Collection
      if (
        e.key === "F2" &&
        !mod &&
        !e.altKey &&
        !e.shiftKey &&
        selectedObj &&
        selectedObjects.length === 1 &&
        (selectedObj.kind === "table" || conn?.engine === "mongodb")
      ) {
        e.preventDefault();
        setPromptModal({ mode: "rename_table", tableName: selectedObj.name });
        return;
      }

      // Delete -> Drop Selected Object(s) (opens Safety Confirmation Modal)
      if (e.key === "Delete" && !mod && !e.altKey && !e.shiftKey && selectedObjects.length > 0) {
        e.preventDefault();
        handleDeleteObjects(selectedObjects);
        return;
      }

      if (mod && !e.shiftKey && lowerKey === "a" && objects.length > 0) {
        e.preventDefault();
        setSelectedKeys(new Set(objects.map((o) => objSelectionKey(o))));
        if (!activeKey && objects[0]) {
          const firstKey = objSelectionKey(objects[0]);
          setActiveKey(firstKey);
          setAnchorKey(firstKey);
        }
        return;
      }
      if (e.key === "Escape" && selectedKeys.size > 0) {
        e.preventDefault();
        setSelectedKeys(new Set());
        setActiveKey(null);
        setAnchorKey(null);
        return;
      }
      if (mod && !e.shiftKey && lowerKey === "c" && selectedObjects.length > 0) {
        e.preventDefault();
        handleCopyObjects(selectedObjects);
        return;
      }
      if (mod && !e.shiftKey && lowerKey === "v" && copiedObject && conn && browserContext.database) {
        e.preventDefault();
        handlePasteObject();
        return;
      }

      if (objects.length === 0) return;

      const currentIdx = activeKey
        ? objects.findIndex((o) => objSelectionKey(o) === activeKey)
        : -1;
      let nextIdx: number | null = null;

      if (e.key === "ArrowDown" || (viewMode === "grid" && e.key === "ArrowRight")) {
        nextIdx = currentIdx < 0 ? 0 : Math.min(objects.length - 1, currentIdx + 1);
      } else if (e.key === "ArrowUp" || (viewMode === "grid" && e.key === "ArrowLeft")) {
        nextIdx = currentIdx <= 0 ? 0 : currentIdx - 1;
      } else if (e.key === "Home") {
        nextIdx = 0;
      } else if (e.key === "End") {
        nextIdx = objects.length - 1;
      } else if (e.key === "Enter" && selectedObj && selectedObjects.length === 1) {
        e.preventDefault();
        handleOpenObject(selectedObj);
        return;
      }

      if (nextIdx !== null && objects[nextIdx]) {
        e.preventDefault();
        handleSelectObject(objects[nextIdx], nextIdx, { shiftKey: e.shiftKey });
        const container = listContainerRef.current;
        const el = container?.querySelector(`[data-obj-index="${nextIdx}"]`);
        if (container && el instanceof HTMLElement) {
          const headerHeight =
            container.querySelector("thead")?.getBoundingClientRect().height ?? 0;
          const cRect = container.getBoundingClientRect();
          const eRect = el.getBoundingClientRect();
          const visibleTop = cRect.top + headerHeight;
          if (eRect.top < visibleTop) {
            container.scrollTop -= visibleTop - eRect.top;
          } else if (eRect.bottom > cRect.bottom) {
            container.scrollTop += eRect.bottom - cRect.bottom;
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeTabId,
    queryModal,
    promptModal,
    objects,
    selectedKeys,
    activeKey,
    anchorKey,
    selectedObjects,
    selectedObj,
    selectedSavedQuery,
    copiedObject,
    conn?.id,
    browserContext.database,
    browserContext.schema,
    browserContext.category,
    viewMode,
    pasting,
    refreshing,
  ]);

  // All Connections View (when no database is selected or connection is disconnected)
  if (!conn || !connectedIds.has(conn.id) || !browserContext.database) {
    return (
      <div className="h-full flex flex-col bg-[var(--surface-canvas)]">
        <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between text-xs">
          <div className="font-semibold text-[var(--text-primary)]">
            All Connections <span className="text-[var(--text-muted)] font-normal tabular-nums">({connections.length})</span>
          </div>
          <Button size="sm" onClick={() => openConnectionModal(null)}>
            <Plus className="w-3.5 h-3.5" /> New Connection
          </Button>
        </div>

        <div
          className="flex-1 overflow-auto p-4"
          onClick={() => setSelectedConnectionId(null)}
          onContextMenu={(e) => {
            e.preventDefault();
            setCtxMenu({ x: e.clientX, y: e.clientY, type: "empty_connections" });
          }}
        >
          {connections.length === 0 ? (
            <EmptyState
              icon={<Database className="w-6 h-6" />}
              title="No Connections Configured"
              description="Add a PostgreSQL, MySQL/MariaDB, SQL Server, MongoDB, or Redis server to start exploring and querying your databases."
              action={
                <Button size="md" onClick={() => openConnectionModal(null)}>
                  <Plus className="w-4 h-4" /> New Connection
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
              {connections.map((c) => {
                const active = connectedIds.has(c.id);
                const isConnecting = connectingIds.has(c.id);
                const isCardSelected = selectedConnectionId === c.id;
                return (
                  <div
                    key={c.id}
                    aria-busy={isConnecting}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedConnectionId(c.id);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (!isConnecting && !active) {
                        connectTo(c.id);
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setSelectedConnectionId(c.id);
                      setCtxMenu({
                        x: e.clientX,
                        y: e.clientY,
                        type: "connection_card",
                        connection: c,
                      });
                    }}
                    className={`group p-3.5 rounded-[var(--radius-lg)] border transition-colors flex items-start gap-3 select-none ${
                      isConnecting ? "cursor-wait opacity-85" : "cursor-pointer"
                    } ${
                      isCardSelected
                        ? "border-[var(--accent-border)] bg-[var(--accent-subtle)]"
                        : "border-[var(--border-subtle)] bg-[var(--surface-card)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-panel)]"
                    }`}
                  >
                    <EngineIcon engine={c.engine} connected={active} size="lg" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isConnecting
                                ? "bg-indigo-500 animate-pulse"
                                : active
                                ? "bg-[var(--status-success)]"
                                : "bg-[var(--text-disabled)]"
                            }`}
                          />
                          <span className="font-semibold text-xs truncate text-[var(--text-primary)]">
                            {c.name}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={isConnecting}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isConnecting) return;
                            if (active) disconnectFrom(c.id);
                            else connectTo(c.id);
                          }}
                          title={isConnecting ? "Connecting..." : active ? "Disconnect" : "Connect"}
                          className={`${
                            isConnecting
                              ? "opacity-100 cursor-wait"
                              : "opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                          } inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs)] text-[10px] font-medium bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-70 transition-all shrink-0`}
                        >
                          {isConnecting ? (
                            <>
                              <RefreshCw className="w-2.5 h-2.5 animate-spin text-indigo-400" />
                              Connecting...
                            </>
                          ) : active ? (
                            "Disconnect"
                          ) : (
                            "Connect"
                          )}
                        </button>
                      </div>
                      <div className="text-[0.72rem] font-mono text-[var(--text-muted)] truncate mt-0.5">
                        {c.host}:{c.port}
                      </div>
                      <div className="mt-2 flex items-center gap-1.5">
                        <Badge variant="neutral" className="uppercase text-[0.65rem]">
                          {c.engine}
                        </Badge>
                        <Badge
                          variant={
                            c.environment === "production"
                              ? "destructive"
                              : c.environment === "staging"
                              ? "warning"
                              : "success"
                          }
                          className="uppercase text-[0.65rem]"
                        >
                          {c.environment}
                        </Badge>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Context Menu for Connection Cards & Empty Connections Area */}
        {ctxMenu && (
          <ContextMenu
            x={ctxMenu.x}
            y={ctxMenu.y}
            onClose={() => setCtxMenu(null)}
            className="w-52"
          >
            {ctxMenu.type === "connection_card" && (() => {
              const c = ctxMenu.connection;
              const isConnected = connectedIds.has(c.id);
              return (
                <>
                  {isConnected ? (
                    <button
                      onClick={() => {
                        disconnectFrom(c.id);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Plug className="w-3.5 h-3.5 text-amber-400" /> Disconnect
                    </button>
                  ) : (
                    <button
                      disabled={connectingIds.has(c.id)}
                      onClick={() => {
                        if (connectingIds.has(c.id)) return;
                        connectTo(c.id);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] disabled:opacity-50 disabled:cursor-wait cursor-pointer"
                    >
                      {connectingIds.has(c.id) ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-400" /> Connecting...
                        </>
                      ) : (
                        <>
                          <PlugZap className="w-3.5 h-3.5 text-emerald-400" /> Connect
                        </>
                      )}
                    </button>
                  )}
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <button
                    onClick={() => {
                      openConnectionModal(null);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-sky-400" /> New Connection...
                  </button>
                  <button
                    onClick={() => {
                      handleDuplicateConnection(c);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-teal-400" /> Duplicate Connection
                  </button>
                  <button
                    onClick={() => {
                      openConnectionModal(c);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Edit Connection...
                  </button>
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <button
                    onClick={() => {
                      handleDeleteConnection(c);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-500 hover:bg-red-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete Connection
                  </button>
                </>
              );
            })()}
            {ctxMenu.type === "empty_connections" && (
              <>
                {(
                  [
                    { engine: "postgres", label: "New PostgreSQL..." },
                    { engine: "mysql", label: "New MySQL / MariaDB..." },
                    { engine: "mssql", label: "New SQL Server..." },
                    { engine: "mongodb", label: "New MongoDB..." },
                    { engine: "redis", label: "New Redis..." },
                  ] as { engine: DbEngine; label: string }[]
                ).map((item) => (
                  <button
                    key={item.engine}
                    onClick={() => {
                      openConnectionModal(null, item.engine);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <EngineIcon engine={item.engine} connected={true} size="sm" />
                    <span>{item.label}</span>
                  </button>
                ))}
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  onClick={() => {
                    refreshConnections();
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh Connections
                </button>
              </>
            )}
          </ContextMenu>
        )}
      </div>
    );
  }

  const cat = browserContext.category;

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return null;
    return sortDir === "asc" ? (
      <ArrowUp className="w-3 h-3 inline ml-1 text-[var(--accent-text)]" />
    ) : (
      <ArrowDown className="w-3 h-3 inline ml-1 text-[var(--accent-text)]" />
    );
  };

  return (
    <div className="h-full flex flex-col bg-[var(--surface-canvas)] text-xs">
      {/* Dynamic Context-Sensitive Sub-Toolbar */}
      <div className="px-2.5 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 flex-wrap">
          {cat === "query" ? (
            <>
              <button
                disabled={!selectedSavedQuery}
                onClick={() => selectedSavedQuery && handleOpenSavedQuery(selectedSavedQuery)}
                className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] disabled:opacity-35 flex items-center gap-1.5 font-medium cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-sky-400" /> Open
              </button>
              <button
                onClick={openNewQuery}
                className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] flex items-center gap-1.5 font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-indigo-400" /> New Query
              </button>
              <button
                disabled={!selectedSavedQuery}
                onClick={() =>
                  selectedSavedQuery &&
                  setQueryModal({ mode: "rename", query: selectedSavedQuery })
                }
                className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] disabled:opacity-35 flex items-center gap-1.5 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" /> Rename
              </button>
              <button
                disabled={!selectedSavedQuery}
                onClick={() =>
                  selectedSavedQuery &&
                  setQueryModal({ mode: "duplicate", query: selectedSavedQuery })
                }
                className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] disabled:opacity-35 flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-teal-400" /> Duplicate
              </button>
              <button
                disabled={!selectedSavedQuery}
                onClick={() => selectedSavedQuery && handleDeleteSavedQuery(selectedSavedQuery)}
                className="h-7 px-2.5 rounded hover:bg-red-500/15 text-red-400 disabled:opacity-35 flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
              <button
                onClick={handleRefresh}
                className="h-7 px-2 rounded hover:bg-[var(--surface-hover)] cursor-pointer"
                title="Refresh Saved Queries (F5 / Ctrl+R)"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              </button>
            </>
          ) : (
            <>
              {(cat === "table" || cat === "all" || cat === "view") && (
                <button
                  disabled={!selectedObj}
                  onClick={() => selectedObj && handleOpenObject(selectedObj)}
                  title="Open Object (Ctrl+O / Enter)"
                  className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] disabled:opacity-35 flex items-center gap-1.5 font-medium cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-sky-400" /> Open
                </button>
              )}
              {cat === "function" && (
                <button
                  disabled={!selectedObj}
                  onClick={() => selectedObj && handleExecuteRoutine(selectedObj)}
                  className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] disabled:opacity-35 flex items-center gap-1.5 font-medium cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 text-emerald-400" /> Execute
                </button>
              )}
              <button
                disabled={!selectedObj}
                onClick={() => selectedObj && handleDesignObject(selectedObj)}
                title="Design Object Structure (Ctrl+D)"
                className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] disabled:opacity-35 flex items-center gap-1.5 font-medium cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5 text-amber-400" />
                {cat === "view" ? "Design View" : "Design"}
              </button>

              {(cat === "table" || cat === "all") && (
                <button
                  onClick={openNewTable}
                  title={conn.engine === "mongodb" ? "New Collection (Ctrl+N)" : "New Table (Ctrl+N)"}
                  className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] flex items-center gap-1.5 font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-emerald-400" />
                  {conn.engine === "mongodb" ? "New Collection" : "New Table"}
                </button>
              )}
              {cat === "view" && conn.engine !== "mongodb" && (
                <button
                  onClick={() => openNewObjectScript("view")}
                  title="New View (Ctrl+N)"
                  className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] flex items-center gap-1.5 font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-purple-400" /> New View
                </button>
              )}
              {cat === "function" && (
                <>
                  <button
                    onClick={() => openNewObjectScript("function")}
                    title="New Function (Ctrl+N)"
                    className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] flex items-center gap-1.5 font-medium cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-amber-400" /> New Function
                  </button>
                  <button
                    onClick={() => openNewObjectScript("procedure")}
                    className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] flex items-center gap-1.5 font-medium cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-amber-400" /> New Procedure
                  </button>
                </>
              )}
              {cat === "trigger" && (
                <button
                  onClick={() => openNewObjectScript("trigger")}
                  title="New Trigger (Ctrl+N)"
                  className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] flex items-center gap-1.5 font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-orange-400" /> New Trigger
                </button>
              )}

              <button
                disabled={selectedObjects.length === 0}
                onClick={() => handleCopyObjects(selectedObjects)}
                title={
                  selectedObjects.length > 1
                    ? `Copy ${selectedObjects.length} selected objects (Ctrl+C)`
                    : "Copy selected object (Ctrl+C)"
                }
                className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] disabled:opacity-35 flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-teal-400" />
                {selectedObjects.length > 1 ? `Copy (${selectedObjects.length})` : "Copy"}
              </button>
              <button
                disabled={!copiedObject || pasting}
                onClick={handlePasteObject}
                title={
                  copiedObject
                    ? `Paste ${formatCopiedObjectsLabel(copiedObject)} into ${browserContext.database} (Ctrl+V)`
                    : "Copy one or more objects first to paste here"
                }
                className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] disabled:opacity-35 flex items-center gap-1.5 cursor-pointer"
              >
                <ClipboardPaste className="w-3.5 h-3.5 text-emerald-400" />
                {pasting
                  ? "Pasting..."
                  : copiedObject
                  ? `Paste (${formatCopiedObjectsLabel(copiedObject)})`
                  : "Paste"}
              </button>
              {conn.engine !== "mongodb" && (
                <button
                  disabled={selectedObjects.length === 0}
                  onClick={() => handleCopyDdls(selectedObjects)}
                  className="h-7 px-2.5 rounded hover:bg-[var(--surface-hover)] disabled:opacity-35 flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {selectedObjects.length > 1
                    ? `Copy SQL (${selectedObjects.length})`
                    : "Copy SQL"}
                </button>
              )}
              <button
                disabled={selectedObjects.length === 0}
                onClick={() => handleDeleteObjects(selectedObjects)}
                className="h-7 px-2.5 rounded hover:bg-red-500/15 text-red-400 disabled:opacity-35 flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {selectedObjects.length > 1
                  ? `Delete (${selectedObjects.length})`
                  : "Delete"}
              </button>
              <button
                onClick={handleRefresh}
                className="h-7 px-2 rounded hover:bg-[var(--surface-hover)] cursor-pointer"
                title="Refresh Objects (F5 / Ctrl+R)"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Input
            ref={searchInputRef}
            inputSize="sm"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                if (search) setSearch("");
                else e.currentTarget.blur();
              }
            }}
            placeholder="Search objects... (Ctrl+F)"
            leftIcon={<Search className="w-3.5 h-3.5" />}
            className="w-44"
          />

          {cat !== "query" && (
            <div className="inline-flex items-center gap-0.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-0.5 select-none">
              <button
                type="button"
                onClick={() => setViewMode("list")}
                title="Details List View"
                className={`h-6 px-2 rounded-[var(--radius-sm)] transition-all cursor-pointer ${
                  viewMode === "list"
                    ? "bg-[var(--surface-card)] text-[var(--text-primary)] shadow-xs ring-1 ring-[var(--border-default)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                title="Icon Grid View"
                className={`h-6 px-2 rounded-[var(--radius-sm)] transition-all cursor-pointer ${
                  viewMode === "grid"
                    ? "bg-[var(--surface-card)] text-[var(--text-primary)] shadow-xs ring-1 ring-[var(--border-default)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      <div
        ref={listContainerRef}
        tabIndex={0}
        onContextMenu={(e) => {
          e.preventDefault();
          setCtxMenu({ x: e.clientX, y: e.clientY, type: "empty_objects" });
        }}
        className="flex-1 overflow-auto outline-none"
      >
        {cat === "query" ? (
          dbSavedQueries.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-zinc-500 gap-2 p-6 text-center">
              <FileCode2 className="w-8 h-8 text-indigo-400/60" />
              <div>
                No saved queries for{" "}
                <strong className="text-zinc-700 dark:text-zinc-300">
                  {conn.name} / {browserContext.database}
                </strong>
              </div>
              <button
                onClick={openNewQuery}
                className="mt-1 h-7 px-3 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> New Query
              </button>
            </div>
          ) : (
            <div className="p-2 space-y-0.5">
              {dbSavedQueries.map((sq) => {
                const filename = formatSavedQueryFilename(sq);
                const isMongo = isMongoSavedQuery(sq);
                const isRedis = isRedisSavedQuery(sq);
                const isSel = selectedQueryPath === sq.path;
                return (
                  <div
                    key={sq.id}
                    onClick={() => setSelectedQueryPath(sq.path)}
                    onDoubleClick={() => handleOpenSavedQuery(sq)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setSelectedQueryPath(sq.path);
                      setCtxMenu({ x: e.clientX, y: e.clientY, type: "saved_query", query: sq });
                    }}
                    className={`group px-3 py-1.5 rounded flex items-center justify-between gap-2 cursor-pointer select-none ${
                      isSel
                        ? "bg-sky-600/25 text-zinc-900 dark:text-white"
                        : "hover:bg-sky-500/15"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {isMongo ? (
                        <Braces className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : isRedis ? (
                        <Terminal className="w-4 h-4 text-rose-500 dark:text-rose-400 shrink-0" />
                      ) : (
                        <FileCode2 className="w-4 h-4 text-indigo-400 shrink-0" />
                      )}
                      <span className="font-medium truncate">{filename}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[0.72rem] text-zinc-500 font-mono">
                        {new Date(sq.updatedAt).toLocaleString()}
                      </span>
                      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          title="Open Query"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenSavedQuery(sq);
                          }}
                          className="p-1 rounded hover:bg-[var(--surface-hover)] text-sky-400 cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Rename"
                          onClick={(e) => {
                            e.stopPropagation();
                            setQueryModal({ mode: "rename", query: sq });
                          }}
                          className="p-1 rounded hover:bg-[var(--surface-hover)] text-zinc-400 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Duplicate"
                          onClick={(e) => {
                            e.stopPropagation();
                            setQueryModal({ mode: "duplicate", query: sq });
                          }}
                          className="p-1 rounded hover:bg-[var(--surface-hover)] text-teal-400 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Delete"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteSavedQuery(sq);
                          }}
                          className="p-1 rounded hover:bg-red-500/15 text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : conn.engine === "redis" ? (
          <EmptyState
            icon={<KeyRound className="w-6 h-6 text-rose-500 dark:text-rose-400" />}
            title={`${conn.name} — ${browserContext.database}`}
            description="Redis uses logical keyspace databases rather than SQL tables. Launch Key Browser, Redis CLI Console, or Server Info."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  size="sm"
                  onClick={() =>
                    openTab({
                      kind: "redis_browser",
                      title: `${browserContext.database} — ${conn.name}`,
                      connectionId: conn.id,
                      database: browserContext.database ?? "db0",
                    })
                  }
                >
                  <KeyRound className="w-3.5 h-3.5" /> Open Key Browser
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    openTab({
                      kind: "redis_console",
                      title: `Redis CLI — ${conn.name} (${browserContext.database ?? "db0"})`,
                      connectionId: conn.id,
                      database: browserContext.database ?? "db0",
                      redisMode: "repl",
                    })
                  }
                >
                  <Terminal className="w-3.5 h-3.5" /> Open Redis CLI
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    openTab({
                      kind: "redis_info",
                      title: `Info — ${conn.name}`,
                      connectionId: conn.id,
                    })
                  }
                >
                  <Server className="w-3.5 h-3.5" /> Server Info
                </Button>
              </div>
            }
          />
        ) : objects.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-zinc-500 gap-2 p-6 text-center">
            {cat === "trigger" ? (
              <Zap className="w-8 h-8 text-orange-400/60" />
            ) : cat === "view" ? (
              <Eye className="w-8 h-8 text-purple-400/60" />
            ) : cat === "function" ? (
              <FunctionSquare className="w-8 h-8 text-amber-400/60" />
            ) : (
              <Table2 className="w-8 h-8 text-sky-400/60" />
            )}
            <div>
              No {cat} objects found in{" "}
              <strong className="text-zinc-700 dark:text-zinc-300">
                {browserContext.database}
                {browserContext.schema && browserContext.schema !== browserContext.database
                  ? `.${browserContext.schema}`
                  : ""}
              </strong>
            </div>
            {(cat === "table" || cat === "view" || cat === "function" || cat === "trigger") && (
              <button
                onClick={() => {
                  if (cat === "table") openNewTable();
                  else openNewObjectScript(cat);
                }}
                className="mt-1 h-7 px-3 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> New{" "}
                {cat === "table" && conn.engine === "mongodb"
                  ? "Collection"
                  : cat.charAt(0).toUpperCase() + cat.slice(1)}
              </button>
            )}
          </div>
        ) : viewMode === "list" ? (
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-[var(--surface-panel)] border-b border-[var(--border-subtle)] select-none">
              <tr>
                <th
                  onClick={() => toggleSort("name")}
                  className="px-3 py-1.5 font-semibold text-zinc-600 dark:text-zinc-300 cursor-pointer hover:bg-[var(--surface-hover)]"
                >
                  Name{renderSortIcon("name")}
                </th>
                <th
                  onClick={() => toggleSort("kind")}
                  className="px-3 py-1.5 font-semibold text-zinc-600 dark:text-zinc-300 w-36 cursor-pointer hover:bg-[var(--surface-hover)]"
                >
                  Type{renderSortIcon("kind")}
                </th>
                <th
                  onClick={() => toggleSort("rowEstimate")}
                  className="px-3 py-1.5 font-semibold text-zinc-600 dark:text-zinc-300 w-32 text-right cursor-pointer hover:bg-[var(--surface-hover)]"
                >
                  Rows (Est.){renderSortIcon("rowEstimate")}
                </th>
                <th
                  onClick={() => toggleSort("comment")}
                  className="px-3 py-1.5 font-semibold text-zinc-600 dark:text-zinc-300 cursor-pointer hover:bg-[var(--surface-hover)]"
                >
                  Comment{renderSortIcon("comment")}
                </th>
              </tr>
            </thead>
            <tbody>
              {objects.map((obj, idx) => {
                const key = objSelectionKey(obj);
                const isSelected = selectedKeys.has(key);
                return (
                  <tr
                    key={`${obj.kind}-${obj.name}`}
                    data-obj-index={idx}
                    onMouseDown={(e) => handleRowMouseDown(idx, e)}
                    onMouseEnter={(e) => handleRowMouseEnter(obj, idx, e)}
                    onClick={(e) => handleSelectObject(obj, idx, e)}
                    onDoubleClick={() => handleOpenObject(obj)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!selectedKeys.has(key)) {
                        handleSelectObject(obj, idx);
                      }
                      setCtxMenu({ x: e.clientX, y: e.clientY, type: "object", object: obj });
                    }}
                    className={`h-[26px] border-b border-[var(--border-subtle)]/60 cursor-pointer select-none transition-colors ${
                      isSelected
                        ? "bg-[var(--accent-subtle)] text-[var(--text-primary)]"
                        : idx % 2 === 1
                        ? "bg-[var(--surface-panel)]/45 hover:bg-[var(--surface-hover)]"
                        : "hover:bg-[var(--surface-hover)]"
                    }`}
                  >
                    <td className="px-3 py-1 flex items-center gap-2 font-medium">
                      {renderObjectIcon(obj.kind, "sm")}
                      <span className="truncate">{obj.name}</span>
                    </td>
                    <td className="px-3 py-1 text-zinc-500 capitalize">
                      {obj.kind.replace("_", " ")}
                    </td>
                    <td className="px-3 py-1 text-right font-mono text-zinc-500">
                      {obj.rowEstimate != null ? obj.rowEstimate.toLocaleString() : "—"}
                    </td>
                    <td className="px-3 py-1 text-zinc-500 truncate max-w-xs">
                      {obj.comment ?? ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="p-3 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
            {objects.map((obj, idx) => {
              const key = objSelectionKey(obj);
              const isSelected = selectedKeys.has(key);
              return (
                <div
                  key={`${obj.kind}-${obj.name}`}
                  data-obj-index={idx}
                  onMouseDown={(e) => handleRowMouseDown(idx, e)}
                  onMouseEnter={(e) => handleRowMouseEnter(obj, idx, e)}
                  onClick={(e) => handleSelectObject(obj, idx, e)}
                  onDoubleClick={() => handleOpenObject(obj)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!selectedKeys.has(key)) {
                      handleSelectObject(obj, idx);
                    }
                    setCtxMenu({ x: e.clientX, y: e.clientY, type: "object", object: obj });
                  }}
                  className={`p-3 rounded-[var(--radius-md)] border flex flex-col items-center text-center gap-1.5 cursor-pointer select-none transition-colors ${
                    isSelected
                      ? "border-[var(--accent-border)] bg-[var(--accent-subtle)]"
                      : "border-transparent hover:bg-[var(--surface-hover)]"
                  }`}
                >
                  {renderObjectIcon(obj.kind, "lg")}
                  <span className="text-xs font-medium truncate w-full">
                    {obj.name}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer Status Bar */}
      <div className="px-3 py-1 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[0.74rem] text-zinc-500 flex items-center justify-between gap-3">
        <span className="flex items-center gap-2">
          <span>
            {cat === "query"
              ? `${dbSavedQueries.length} saved quer${dbSavedQueries.length === 1 ? "y" : "ies"} in ${browserContext.database}`
              : `${objects.length} ${cat}(s) in ${browserContext.database}${
                  browserContext.schema && browserContext.schema !== browserContext.database
                    ? `.${browserContext.schema}`
                    : ""
                }`}
          </span>
          {cat !== "query" && selectedObjects.length > 0 && (
            <span className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium tabular-nums">
              {selectedObjects.length} selected
              {selectedObjects.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedKeys(new Set());
                    setActiveKey(null);
                    setAnchorKey(null);
                  }}
                  className="hover:underline text-[0.68rem] opacity-80 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </span>
          )}
        </span>
        <span className="truncate">
          {cat === "query"
            ? selectedSavedQuery
              ? `Selected: ${formatSavedQueryFilename(selectedSavedQuery)} • Double-click to open • Right-click for actions`
              : "Double-click to open • Right-click to rename, duplicate, or delete"
            : "Drag, Shift+Click, or Ctrl+Click to multi-select • Ctrl+A select all • Ctrl+C / Ctrl+V copy & paste"}
        </span>
      </div>

      {/* Unified Context Menu for ObjectsBrowser */}
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          className="w-56"
        >
          {ctxMenu.type === "saved_query" && (
            <>
              <button
                onClick={() => {
                  handleOpenSavedQuery(ctxMenu.query);
                  setCtxMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-sky-400" /> Open Query
              </button>
              <button
                onClick={() => {
                  openNewQuery();
                  setCtxMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-indigo-400" /> New Query
              </button>
              <button
                onClick={() => {
                  setQueryModal({ mode: "rename", query: ctxMenu.query });
                  setCtxMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" /> Rename
              </button>
              <button
                onClick={() => {
                  setQueryModal({ mode: "duplicate", query: ctxMenu.query });
                  setCtxMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-teal-400" /> Duplicate
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                onClick={() => {
                  handleDeleteSavedQuery(ctxMenu.query);
                  setCtxMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-500 hover:bg-red-500/10 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
            </>
          )}

          {ctxMenu.type === "empty_objects" && (
            <>
              {(cat === "table" || cat === "all") && (
                <button
                  onClick={() => {
                    openNewTable();
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-emerald-400" />{" "}
                  {conn.engine === "mongodb" ? "New Collection..." : "New Table..."}
                </button>
              )}
              {cat === "view" && (
                <button
                  onClick={() => {
                    openNewObjectScript("view");
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-purple-400" /> New View...
                </button>
              )}
              {cat === "function" && (
                <>
                  <button
                    onClick={() => {
                      openNewObjectScript("function");
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-amber-400" /> New Function...
                  </button>
                  <button
                    onClick={() => {
                      openNewObjectScript("procedure");
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-amber-400" /> New Procedure...
                  </button>
                </>
              )}
              {cat === "trigger" && (
                <button
                  onClick={() => {
                    openNewObjectScript("trigger");
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-orange-400" /> New Trigger...
                </button>
              )}
              {cat === "query" && (
                <button
                  onClick={() => {
                    openNewQuery();
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-indigo-400" /> New Query
                </button>
              )}
              {cat !== "query" && copiedObject && (
                <button
                  onClick={() => {
                    handlePasteObject();
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5 text-emerald-400" /> Paste{" "}
                  {formatCopiedObjectsLabel(copiedObject)}
                </button>
              )}
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                onClick={() => {
                  handleRefresh();
                  setCtxMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh Objects (F5)
              </button>
            </>
          )}

          {ctxMenu.type === "object" && (() => {
            const obj = ctxMenu.object;
            const multiTargets =
              selectedKeys.has(objSelectionKey(obj)) && selectedObjects.length > 1
                ? selectedObjects
                : null;

            if (multiTargets) {
              return (
                <>
                  <div className="px-3 py-1 text-[0.7rem] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    {multiTargets.length} Objects Selected
                  </div>
                  <button
                    onClick={() => {
                      handleCopyObjects(multiTargets);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-teal-400" /> Copy {multiTargets.length} Objects
                  </button>
                  {copiedObject && (
                    <button
                      onClick={() => {
                        handlePasteObject();
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5 text-emerald-400" /> Paste{" "}
                      {formatCopiedObjectsLabel(copiedObject)}
                    </button>
                  )}
                  <button
                    onClick={() => {
                      handleCopyNames(multiTargets);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-zinc-400" /> Copy {multiTargets.length} Names
                  </button>
                  {conn.engine !== "mongodb" && (
                    <button
                      onClick={() => {
                        handleCopyDdls(multiTargets);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy SQL ({multiTargets.length})
                    </button>
                  )}
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <button
                    onClick={() => {
                      handleDeleteObjects(multiTargets);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-500 hover:bg-red-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Drop {multiTargets.length} Objects
                  </button>
                </>
              );
            }

            const isTableLike = obj.kind === "table" || obj.kind === "collection";
            const isViewLike = obj.kind === "view" || obj.kind === "materialized_view";
            const isRoutine = obj.kind === "function" || obj.kind === "procedure";
            const isTrigger = obj.kind === "trigger";

            return (
              <>
                {isTableLike && (
                  <>
                    <button
                      onClick={() => {
                        handleOpenObject(obj);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Table2 className="w-3.5 h-3.5 text-sky-400" />{" "}
                      {conn.engine === "mongodb" ? "Open Collection" : "Open Table"}
                    </button>
                    <button
                      onClick={() => {
                        handleDesignObject(obj);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5 text-amber-400" />{" "}
                      {conn.engine === "mongodb" ? "Indexes & Validation" : "Design Table"}
                    </button>
                    <button
                      onClick={() => {
                        openNewTable();
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-emerald-400" />{" "}
                      {conn.engine === "mongodb" ? "New Collection..." : "New Table..."}
                    </button>
                    <div className="my-1 border-t border-[var(--border-subtle)]" />
                    <button
                      onClick={() => {
                        setPromptModal({ mode: "rename_table", tableName: obj.name });
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />{" "}
                      {conn.engine === "mongodb" ? "Rename Collection..." : "Rename Table..."}
                    </button>
                    <button
                      onClick={() => {
                        setPromptModal({ mode: "duplicate_table", tableName: obj.name });
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5 text-sky-400" />{" "}
                      {conn.engine === "mongodb" ? "Duplicate Collection..." : "Duplicate Table..."}
                    </button>
                    <button
                      onClick={() => {
                        handleTruncateTable(obj);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-amber-500 hover:bg-amber-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Empty / Truncate Table
                    </button>
                    <div className="my-1 border-t border-[var(--border-subtle)]" />
                    <button
                      onClick={() => {
                        openTab({
                          kind: "import_export",
                          title: `Import: ${obj.name}`,
                          connectionId: conn.id,
                          database: browserContext.database ?? undefined,
                          schema: browserContext.schema ?? undefined,
                          table: obj.name,
                          wizardMode: "import",
                        });
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-emerald-400" /> Import Wizard...
                    </button>
                    <button
                      onClick={() => {
                        openTab({
                          kind: "import_export",
                          title: `Export: ${obj.name}`,
                          connectionId: conn.id,
                          database: browserContext.database ?? undefined,
                          schema: browserContext.schema ?? undefined,
                          table: obj.name,
                          wizardMode: "export",
                        });
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-indigo-400" /> Export Wizard...
                    </button>
                    {conn.engine !== "mongodb" && (
                      <button
                        onClick={() => {
                          openTab({
                            kind: "dump_backup",
                            title: `Dump: ${obj.name}`,
                            connectionId: conn.id,
                            database: browserContext.database ?? undefined,
                            schema: browserContext.schema ?? undefined,
                            table: obj.name,
                            wizardMode: "dump",
                          });
                          setCtxMenu(null);
                        }}
                        className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        <HardDriveDownload className="w-3.5 h-3.5 text-blue-400" /> Dump SQL File...
                      </button>
                    )}
                  </>
                )}

                {isViewLike && (
                  <>
                    <button
                      onClick={() => {
                        handleOpenObject(obj);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5 text-purple-400" /> Open View Data
                    </button>
                    {conn.engine !== "mongodb" && (
                      <>
                        <button
                          onClick={() => {
                            handleDesignObject(obj);
                            setCtxMenu(null);
                          }}
                          className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                        >
                          <Wrench className="w-3.5 h-3.5 text-amber-400" /> Design View
                        </button>
                        <button
                          onClick={() => {
                            openNewObjectScript("view");
                            setCtxMenu(null);
                          }}
                          className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5 text-emerald-400" /> New View...
                        </button>
                      </>
                    )}
                  </>
                )}

                {isRoutine && (
                  <>
                    <button
                      onClick={() => {
                        handleExecuteRoutine(obj);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 text-emerald-400" /> Execute / Call...
                    </button>
                    <button
                      onClick={() => {
                        handleDesignObject(obj);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5 text-amber-400" /> Design / Edit
                    </button>
                    <button
                      onClick={() => {
                        openNewObjectScript("function");
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-amber-400" /> New Function...
                    </button>
                    <button
                      onClick={() => {
                        openNewObjectScript("procedure");
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-amber-400" /> New Procedure...
                    </button>
                  </>
                )}

                {isTrigger && (
                  <>
                    <button
                      onClick={() => {
                        handleDesignObject(obj);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5 text-orange-400" /> Design / Edit Trigger
                    </button>
                    <button
                      onClick={() => {
                        openNewObjectScript("trigger");
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-orange-400" /> New Trigger...
                    </button>
                  </>
                )}

                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  onClick={() => {
                    handleCopyObjects([obj]);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-teal-400" /> Copy Object
                </button>
                {copiedObject && (
                  <button
                    onClick={() => {
                      handlePasteObject();
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 text-emerald-400" /> Paste{" "}
                    {formatCopiedObjectsLabel(copiedObject)}
                  </button>
                )}
                <button
                  onClick={async () => {
                    await handleCopyNames([obj]);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-zinc-400" /> Copy Name
                </button>
                {conn.engine !== "mongodb" && (
                  <button
                    onClick={() => {
                      handleCopyDdls([obj]);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy SQL
                  </button>
                )}
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  onClick={() => {
                    handleDeleteObjects([obj]);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-500 hover:bg-red-500/10 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Drop {obj.kind.replace("_", " ")}
                </button>
              </>
            );
          })()}
        </ContextMenu>
      )}

      {/* Inline Prompt Modal (Rename / Duplicate Table) */}
      {promptModal && (
        <InputPromptModal
          open={true}
          title={
            promptModal.mode === "rename_table"
              ? `Rename ${conn.engine === "mongodb" ? "Collection" : "Table"}`
              : `Duplicate ${conn.engine === "mongodb" ? "Collection" : "Table"}`
          }
          subtitle={`${conn.name} / ${browserContext.database}${
            browserContext.schema && browserContext.schema !== browserContext.database
              ? `.${browserContext.schema}`
              : ""
          }`}
          label={promptModal.mode === "rename_table" ? "New Name" : "Target Name"}
          initialValue={
            promptModal.mode === "rename_table"
              ? promptModal.tableName
              : `${promptModal.tableName}_copy`
          }
          confirmLabel={promptModal.mode === "rename_table" ? "Rename" : "Duplicate"}
          checkboxLabel={
            promptModal.mode === "duplicate_table" ? "Copy data rows" : undefined
          }
          initialCheckbox={true}
          onClose={() => setPromptModal(null)}
          onSubmit={handlePromptModalSubmit}
        />
      )}

      {queryModal && (
        <SaveQueryModal
          open={true}
          mode={queryModal.mode}
          initialName={
            queryModal.mode === "duplicate"
              ? `${queryModal.query.name}_copy`
              : queryModal.query.name
          }
          extension={
            isMongoSavedQuery(queryModal.query)
              ? ".mongodb.json"
              : isRedisSavedQuery(queryModal.query)
              ? ".redis"
              : ".sql"
          }
          connectionName={conn.name}
          databaseName={browserContext.database}
          existingNames={dbSavedQueries
            .filter((sq) => sq.path !== queryModal.query.path)
            .map((sq) => sq.name)}
          allowOverwrite={false}
          onClose={() => setQueryModal(null)}
          onSubmit={handleSavedQueryModalSubmit}
        />
      )}
    </div>
  );
};
