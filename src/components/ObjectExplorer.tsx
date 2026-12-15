import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Braces,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Database,
  Download,
  Edit3,
  Eye,
  FileCode2,
  FileUp,
  Folder,
  FolderOpen,
  FunctionSquare,
  HardDriveDownload,
  KeyRound,
  Layers,
  ListTree,
  Network,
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
  X,
  Zap,
} from "lucide-react";
import { api, formatApiError } from "../lib/tauri";
import {
  buildTabFromSavedQuery,
  formatSavedQueryFilename,
  isMongoSavedQuery,
  isRedisSavedQuery,
} from "../lib/savedQueries";
import {
  formatCopiedObjectsLabel,
  useWorkbenchStore,
  type BrowserContext,
} from "../store/useWorkbenchStore";
import { ContextMenu } from "./ContextMenu";
import { EngineIcon } from "./EngineIcon";
import { InputPromptModal } from "./InputPromptModal";
import { SaveQueryModal } from "./SaveQueryModal";
import {
  Button,
  CodePreview,
  Combobox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
  ConnectionProfile,
  DatabaseObject,
  DbEngine,
  ObjectKind,
  SavedQuery,
} from "../types/dba";

type CategoryId =
  | "collection"
  | "table"
  | "view"
  | "function"
  | "trigger"
  | "index"
  | "sequence"
  | "enum_type"
  | "event"
  | "query";

interface ContextMenuState {
  x: number;
  y: number;
  type: "empty" | "connection" | "database" | "schema" | "category" | "object" | "saved_query";
  connection?: ConnectionProfile;
  database?: string;
  schema?: string;
  categoryId?: CategoryId;
  object?: DatabaseObject;
  savedQuery?: SavedQuery;
}

const ENV_DOT: Record<string, string> = {
  production: "bg-red-500",
  staging: "bg-amber-400",
  dev: "bg-emerald-400",
  local: "bg-emerald-500",
};

const MYSQL_CHARSET_OPTIONS: ComboboxOption[] = [
  {
    value: "",
    label: "Server Default",
    description: "Inherit MySQL server default character set",
  },
  {
    value: "utf8mb4",
    label: "utf8mb4",
    description: "4-byte UTF-8 Unicode (full emoji & symbols)",
    badge: "Recommended",
  },
  {
    value: "utf8mb3",
    label: "utf8mb3",
    description: "Legacy 3-byte UTF-8 Unicode",
  },
  {
    value: "latin1",
    label: "latin1",
    description: "cp1252 West European",
  },
  {
    value: "ascii",
    label: "ascii",
    description: "US ASCII (7-bit)",
  },
  {
    value: "utf16",
    label: "utf16",
    description: "UTF-16 Unicode",
  },
  {
    value: "binary",
    label: "binary",
    description: "Binary pseudo-charset",
  },
];

const MYSQL_COLLATIONS_BY_CHARSET: Record<string, ComboboxOption[]> = {
  utf8mb4: [
    { value: "utf8mb4_unicode_ci", label: "utf8mb4_unicode_ci", badge: "Default" },
    { value: "utf8mb4_0900_ai_ci", label: "utf8mb4_0900_ai_ci", description: "MySQL 8+ Unicode 9.0" },
    { value: "utf8mb4_general_ci", label: "utf8mb4_general_ci" },
    { value: "utf8mb4_bin", label: "utf8mb4_bin", description: "Case-sensitive binary" },
  ],
  utf8mb3: [
    { value: "utf8mb3_unicode_ci", label: "utf8mb3_unicode_ci", badge: "Default" },
    { value: "utf8mb3_general_ci", label: "utf8mb3_general_ci" },
    { value: "utf8mb3_bin", label: "utf8mb3_bin" },
  ],
  latin1: [
    { value: "latin1_swedish_ci", label: "latin1_swedish_ci", badge: "Default" },
    { value: "latin1_general_ci", label: "latin1_general_ci" },
    { value: "latin1_bin", label: "latin1_bin" },
  ],
  ascii: [
    { value: "ascii_general_ci", label: "ascii_general_ci", badge: "Default" },
    { value: "ascii_bin", label: "ascii_bin" },
  ],
  utf16: [
    { value: "utf16_unicode_ci", label: "utf16_unicode_ci", badge: "Default" },
    { value: "utf16_general_ci", label: "utf16_general_ci" },
    { value: "utf16_bin", label: "utf16_bin" },
  ],
  binary: [{ value: "binary", label: "binary", badge: "Default" }],
};

interface CategoryDef {
  id: Exclude<CategoryId, "query">;
  kinds: ObjectKind[];
  label: string;
  browserCategory?: BrowserContext["category"];
  coreSql?: boolean;
  coreMongo?: boolean;
}

const OBJECT_CATEGORIES: CategoryDef[] = [
  { id: "collection", kinds: ["collection"], label: "Collections", browserCategory: "table", coreMongo: true },
  { id: "table", kinds: ["table"], label: "Tables", browserCategory: "table", coreSql: true },
  { id: "view", kinds: ["view", "materialized_view"], label: "Views", browserCategory: "view", coreSql: true, coreMongo: true },
  { id: "function", kinds: ["function", "procedure"], label: "Functions", browserCategory: "function", coreSql: true },
  { id: "trigger", kinds: ["trigger"], label: "Triggers", browserCategory: "trigger", coreSql: true },
  { id: "index", kinds: ["index"], label: "Indexes" },
  { id: "sequence", kinds: ["sequence"], label: "Sequences" },
  { id: "enum_type", kinds: ["enum_type"], label: "Enums / Types" },
  { id: "event", kinds: ["event"], label: "Events" },
];

export const ObjectExplorer: React.FC = () => {
  const {
    connections,
    connectedIds,
    connectingIds,
    databasesByConn,
    schemasByConnDb,
    objectsByKey,
    connectTo,
    disconnectFrom,
    loadDatabases,
    loadSchemas,
    loadObjects,
    openTab,
    updateTab,
    tabs,
    openConnectionModal,
    refreshConnections,
    refreshSavedQueries,
    openSafetyModal,
    openExecuteRoutineModal,
    inspectDatabaseObject,
    addLog,
    runActivity,
    savedQueries,
    browserContext,
    setBrowserContext,
    copiedObject,
    setCopiedObject,
    pasteCopiedObject,
    leftSidebarWidth,
  } = useWorkbenchStore();

  const [filter, setFilter] = useState("");
  const sidebarSearchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onFocusSidebarSearch = () => {
      sidebarSearchRef.current?.focus();
      sidebarSearchRef.current?.select();
    };
    window.addEventListener("dba:focus-sidebar-search", onFocusSidebarSearch);
    return () => window.removeEventListener("dba:focus-sidebar-search", onFocusSidebarSearch);
  }, []);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(null);
  const [selectedObjScope, setSelectedObjScope] = useState<{
    connectionId: string;
    database: string;
    schema: string;
    objKey: string;
  } | null>(null);
  const [selectedObjKeys, setSelectedObjKeys] = useState<Set<string>>(new Set());
  const [redisHideEmptyByConn, setRedisHideEmptyByConn] = useState<Record<string, boolean>>({});
  const [anchorObjKey, setAnchorObjKey] = useState<string | null>(null);
  const sidebarDragRef = useRef<{
    catKey: string;
    objKey: string;
    connectionId: string;
    database: string;
    schema: string;
    items: DatabaseObject[];
    anchorIdx: number;
  } | null>(null);
  const [loadingKeys, setLoadingKeys] = useState<Set<string>>(new Set());

  useEffect(() => {
    const onMouseUp = () => {
      sidebarDragRef.current = null;
    };
    window.addEventListener("mouseup", onMouseUp);
    return () => window.removeEventListener("mouseup", onMouseUp);
  }, []);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [queryModal, setQueryModal] = useState<{
    mode: "rename" | "duplicate";
    query: SavedQuery;
  } | null>(null);
  const [promptModal, setPromptModal] = useState<{
    mode: "rename_table" | "duplicate_table" | "create_schema";
    connection: ConnectionProfile;
    database: string;
    schema?: string;
    tableName?: string;
  } | null>(null);
  const [createDbModal, setCreateDbModal] = useState<{
    connection: ConnectionProfile;
    name: string;
    charset: string;
    collation: string;
    submitting: boolean;
    error: string | null;
  } | null>(null);

  const openCreateDbModal = (conn: ConnectionProfile) => {
    setCreateDbModal({
      connection: conn,
      name: "",
      charset: conn.engine === "mysql" ? "utf8mb4" : conn.engine === "postgres" ? "UTF8" : "",
      collation: conn.engine === "mysql" ? "utf8mb4_unicode_ci" : "",
      submitting: false,
      error: null,
    });
  };

  const handleDuplicateConnection = (conn: ConnectionProfile) => {
    openConnectionModal({
      ...conn,
      id: "",
      name: `${conn.name} (Copy)`,
      keyringRef: null,
      ssh: { ...conn.ssh, keyringRef: null },
    });
  };

  const handleDeleteConnection = (conn: ConnectionProfile) => {
    openSafetyModal({
      title: `Delete Connection "${conn.name}"`,
      warnings: [
        `Remove saved connection profile "${conn.name}" (${conn.host}:${conn.port})?`,
        "Your database server and data will not be affected.",
      ],
      sqlPreview: `DELETE PROFILE "${conn.name}"`,
      onConfirm: async () => {
        await runActivity(`Deleting connection "${conn.name}"...`, async () => {
          try {
            if (connectedIds.has(conn.id)) {
              await disconnectFrom(conn.id);
            }
            await api.deleteConnection(conn.id);
            await refreshConnections();
            addLog("warn", `Deleted connection "${conn.name}"`, undefined, true);
          } catch (err) {
            addLog("error", `Delete connection failed: ${formatApiError(err)}`);
          }
        });
      },
    });
  };

  const handleCreateDatabase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createDbModal) return;
    const trimmed = createDbModal.name.trim();
    if (!trimmed) {
      setCreateDbModal((prev) => (prev ? { ...prev, error: "Database name is required." } : null));
      return;
    }

    setCreateDbModal((prev) => (prev ? { ...prev, submitting: true, error: null } : null));
    const { connection, charset, collation } = createDbModal;
    try {
      if (!connectedIds.has(connection.id)) {
        const ok = await connectTo(connection.id);
        if (!ok) {
          setCreateDbModal((prev) =>
            prev ? { ...prev, submitting: false, error: "Failed to connect to server." } : null
          );
          return;
        }
      }
      const executeCreate = async (confirmedProd: boolean) => {
        await runActivity(`Creating database "${trimmed}"...`, async () => {
          await api.createDatabase(
            connection.id,
            trimmed,
            charset.trim() || undefined,
            collation.trim() || undefined,
            confirmedProd
          );
          addLog("success", `Created database "${trimmed}" on ${connection.name}`, undefined, true);
          await loadDatabases(connection.id);
          setExpanded((prev) => new Set(prev).add(`conn:${connection.id}`));
          setCreateDbModal(null);
        });
      };
      if (connection.environment === "production") {
        setCreateDbModal((prev) => (prev ? { ...prev, submitting: false } : null));
        openSafetyModal({
          title: `Create Database "${trimmed}" on PRODUCTION`,
          warnings: [`Creating database "${trimmed}" on PRODUCTION "${connection.name}".`],
          sqlPreview: `CREATE DATABASE ${trimmed};`,
          onConfirm: async () => {
            try {
              await executeCreate(true);
            } catch (err) {
              const msg = formatApiError(err);
              addLog("error", `Create database failed: ${msg}`);
            }
          },
        });
        return;
      }
      await executeCreate(false);
    } catch (err) {
      const msg = formatApiError(err);
      setCreateDbModal((prev) => (prev ? { ...prev, submitting: false, error: msg } : null));
      addLog("error", `Create database failed: ${msg}`);
    }
  };

  const handleDropDatabase = (conn: ConnectionProfile, db: string) => {
    const quoted =
      conn.engine === "mysql"
        ? `\`${db}\``
        : conn.engine === "mssql"
        ? `[${db}]`
        : `"${db}"`;
    openSafetyModal({
      title: `Drop Database "${db}"`,
      warnings: [
        `This will permanently DROP DATABASE "${db}" and ALL tables/data inside it.`,
        ...(conn.environment === "production"
          ? [`Target connection "${conn.name}" is PRODUCTION!`]
          : []),
      ],
      sqlPreview:
        conn.engine === "mongodb"
          ? `db.getSiblingDB("${db}").dropDatabase()`
          : `DROP DATABASE ${quoted};`,
      onConfirm: async () => {
        await runActivity(`Dropping database "${db}"...`, async () => {
          try {
            await api.dropDatabase(conn.id, db, true);
            addLog("warn", `Dropped database "${db}" on ${conn.name}`, undefined, true);
            await loadDatabases(conn.id);
          } catch (err) {
            addLog("error", `Drop database failed: ${formatApiError(err)}`);
          }
        });
      },
    });
  };

  const handleDropSchema = (conn: ConnectionProfile, db: string, schemaName: string) => {
    const sqlPreview =
      conn.engine === "mssql"
        ? `DROP SCHEMA [${schemaName}];`
        : `DROP SCHEMA "${schemaName}" CASCADE;`;
    openSafetyModal({
      title: `Drop Schema "${schemaName}"`,
      warnings: [
        `Permanently DROP SCHEMA "${schemaName}" in database "${db}"?`,
        ...(conn.engine === "postgres"
          ? ["PostgreSQL will drop all objects inside this schema (CASCADE)."]
          : ["SQL Server requires the schema to be empty before dropping."]),
        ...(conn.environment === "production"
          ? [`Target connection "${conn.name}" is PRODUCTION!`]
          : []),
      ],
      sqlPreview,
      onConfirm: async () => {
        await runActivity(`Dropping schema "${schemaName}"...`, async () => {
          try {
            await api.dropSchema(
              conn.id,
              schemaName,
              true,
              db,
              conn.engine === "postgres"
            );
            addLog("warn", `Dropped schema "${schemaName}" in ${db}`, undefined, true);
            await loadSchemas(conn.id, db);
          } catch (err) {
            addLog("error", `Drop schema failed: ${formatApiError(err)}`);
          }
        });
      },
    });
  };

  const openNewQueryForContext = (
    conn: ConnectionProfile,
    database?: string,
    schema?: string
  ) => {
    if (conn.engine === "mongodb") {
      openTab({
        kind: "mongo_query",
        title: `Query — ${database ?? conn.name}`,
        connectionId: conn.id,
        database: database ?? conn.database ?? undefined,
        mongoMode: "mql",
      });
    } else if (conn.engine === "redis") {
      const dbName = database ?? conn.database ?? `db${conn.redis?.dbIndex ?? 0}`;
      openTab({
        kind: "redis_console",
        title: `Redis CLI — ${conn.name} (${dbName})`,
        connectionId: conn.id,
        database: dbName,
        redisMode: "repl",
      });
    } else {
      openTab({
        kind: "query",
        title: `Query — ${database ?? conn.name}`,
        connectionId: conn.id,
        database: database ?? conn.database ?? undefined,
        schema: schema ?? undefined,
        sql: "",
      });
    }
  };

  const openRedisBrowserForDb = (conn: ConnectionProfile, dbName: string) => {
    openTab({
      kind: "redis_browser",
      title: `${dbName} — ${conn.name}`,
      connectionId: conn.id,
      database: dbName,
    });
  };

  const openRedisInfoTab = (conn: ConnectionProfile) => {
    openTab({
      kind: "redis_info",
      title: `Info — ${conn.name}`,
      connectionId: conn.id,
    });
  };

  const handleFlushRedisDb = (conn: ConnectionProfile, dbName: string) => {
    const dbIdx = Number(dbName.replace(/^db/i, "")) || 0;
    if (conn.readOnly) {
      addLog("warn", `Connection "${conn.name}" is in Read-Only Mode. FLUSHDB is blocked.`, undefined, true);
      return;
    }
    openSafetyModal({
      title: `Flush Redis Database ${dbName} (${conn.name})`,
      warnings: [
        `Permanently DELETE ALL KEYS in ${dbName} on "${conn.name}" (${conn.host}:${conn.port})!`,
        "This operation cannot be undone.",
        ...(conn.environment === "production"
          ? [`Target connection "${conn.name}" is PRODUCTION!`]
          : []),
      ],
      sqlPreview: `SELECT ${dbIdx}\nFLUSHDB ASYNC`,
      onConfirm: async () => {
        await runActivity(`Flushing ${dbName} on ${conn.name}...`, async () => {
          try {
            await api.redisFlushDb({
              connectionId: conn.id,
              db: dbIdx,
              asyncMode: true,
              confirmedProduction: true,
            });
            addLog("warn", `Flushed all keys in ${dbName} on ${conn.name}`, undefined, true);
            await loadDatabases(conn.id);
            window.dispatchEvent(
              new CustomEvent("dba:redis-db-changed", {
                detail: { connectionId: conn.id, db: dbIdx },
              })
            );
          } catch (err) {
            addLog("error", `FLUSHDB failed: ${formatApiError(err)}`);
          }
        });
      },
    });
  };

  const openNewObjectScript = (
    conn: ConnectionProfile,
    db: string,
    schema: string | undefined,
    kind: "view" | "function" | "procedure" | "trigger"
  ) => {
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
      database: db,
      schema,
      objectKind: kind,
      isNewObject: true,
    });
  };

  const openNewTableDesigner = (
    conn: ConnectionProfile,
    db: string,
    schema: string | undefined
  ) => {
    if (conn.engine === "mongodb") {
      openTab({
        kind: "mongo_query",
        title: `Create Collection — ${db}`,
        connectionId: conn.id,
        database: db,
        mongoMode: "mql",
      });
      return;
    }
    openTab({
      kind: "designer",
      title: "New Table",
      connectionId: conn.id,
      database: db,
      schema,
      isNewTable: true,
    });
  };

  const openObjectDdlInEditor = async (
    conn: ConnectionProfile,
    db: string,
    schema: string | undefined,
    obj: DatabaseObject
  ) => {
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
        database: db,
        schema,
        objectKind: obj.kind,
        objectName: obj.name,
        isNewObject: false,
      });
      return;
    }
    try {
      const ddl = await api.getObjectDdl(conn.id, obj.name, obj.kind, db, schema);
      openTab({
        kind: "query",
        title: `${obj.name} (${obj.kind})`,
        connectionId: conn.id,
        database: db,
        schema,
        sql: ddl,
      });
    } catch (err) {
      addLog("error", `Failed to load SQL: ${formatApiError(err)}`);
    }
  };

  const handleOpenObject = async (
    conn: ConnectionProfile,
    db: string,
    schema: string | undefined,
    obj: DatabaseObject
  ) => {
    if (conn.engine === "mongodb") {
      openTab({
        kind: "mongo_collection",
        title: obj.name,
        connectionId: conn.id,
        database: db,
        collection: obj.name,
      });
      return;
    }
    if (obj.kind === "table" || obj.kind === "view" || obj.kind === "materialized_view") {
      openTab({
        kind: "table",
        title: obj.name,
        connectionId: conn.id,
        database: db,
        schema,
        table: obj.name,
      });
      return;
    }
    await openObjectDdlInEditor(conn, db, schema, obj);
  };

  const toggleExpand = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const setLoading = (key: string, on: boolean) => {
    setLoadingKeys((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const handleToggleConnection = async (conn: ConnectionProfile) => {
    const key = `conn:${conn.id}`;
    if (connectingIds.has(conn.id)) return;
    if (!connectedIds.has(conn.id)) {
      setLoading(key, true);
      const ok = await connectTo(conn.id);
      setLoading(key, false);
      if (ok) {
        setExpanded((prev) => new Set(prev).add(key));
      }
      return;
    }
    toggleExpand(key);
  };

  const handleSelectConnection = (conn: ConnectionProfile) => {
    setSelectedNodeKey(`conn:${conn.id}`);
    setBrowserContext({
      connectionId: conn.id,
      database: null,
      schema: null,
      category: "table",
    });
  };

  const handleDoubleClickConnection = async (conn: ConnectionProfile) => {
    const key = `conn:${conn.id}`;
    setSelectedNodeKey(key);
    if (connectingIds.has(conn.id)) return;
    if (!connectedIds.has(conn.id)) {
      setLoading(key, true);
      const ok = await connectTo(conn.id);
      setLoading(key, false);
      if (ok) {
        setExpanded((prev) => new Set(prev).add(key));
      }
      return;
    }
    if (!expanded.has(key)) {
      setExpanded((prev) => new Set(prev).add(key));
    }
  };

  const loadDatabaseChildren = async (conn: ConnectionProfile, dbName: string) => {
    if (conn.engine === "redis") {
      return dbName;
    }
    const key = `db:${conn.id}:${dbName}`;
    if (conn.engine === "postgres" || conn.engine === "mssql") {
      const existingSchemas = schemasByConnDb[`${conn.id}::${dbName}`];
      setLoading(key, true);
      const schemas = existingSchemas ?? (await loadSchemas(conn.id, dbName));
      const preferred = conn.engine === "mssql" ? "dbo" : "public";
      const defaultSchema =
        schemas.find((s) => s.name === preferred)?.name ?? schemas[0]?.name ?? preferred;
      if (!objectsByKey[`${conn.id}::${dbName}::${defaultSchema}`]) {
        await loadObjects(conn.id, dbName, defaultSchema);
      }
      setLoading(key, false);
      return defaultSchema;
    } else {
      if (!objectsByKey[`${conn.id}::${dbName}::${dbName}`]) {
        setLoading(key, true);
        await loadObjects(conn.id, dbName, dbName);
        setLoading(key, false);
      }
      return dbName;
    }
  };

  const handleToggleDatabase = async (conn: ConnectionProfile, dbName: string) => {
    const key = `db:${conn.id}:${dbName}`;
    const willExpand = !expanded.has(key);
    toggleExpand(key);
    if (willExpand) {
      await loadDatabaseChildren(conn, dbName);
    }
  };

  const handleSelectDatabase = async (conn: ConnectionProfile, dbName: string) => {
    setSelectedNodeKey(`db:${conn.id}:${dbName}`);
    if (conn.engine === "redis") {
      setBrowserContext(
        {
          connectionId: conn.id,
          database: dbName,
          schema: dbName,
          category: "table",
        },
        false
      );
      openRedisBrowserForDb(conn, dbName);
      return;
    }
    if (conn.engine === "postgres" || conn.engine === "mssql") {
      const cachedSchemas = schemasByConnDb[`${conn.id}::${dbName}`];
      const preferred = conn.engine === "mssql" ? "dbo" : "public";
      const initialSchema =
        cachedSchemas?.find((s) => s.name === preferred)?.name ??
        cachedSchemas?.[0]?.name ??
        preferred;
      setBrowserContext({
        connectionId: conn.id,
        database: dbName,
        schema: initialSchema,
        category: "table",
      });
      if (!cachedSchemas || !objectsByKey[`${conn.id}::${dbName}::${initialSchema}`]) {
        const resolvedSchema = await loadDatabaseChildren(conn, dbName);
        if (resolvedSchema !== initialSchema) {
          setBrowserContext({
            connectionId: conn.id,
            database: dbName,
            schema: resolvedSchema,
            category: "table",
          });
        }
      }
    } else {
      setBrowserContext({
        connectionId: conn.id,
        database: dbName,
        schema: dbName,
        category: "table",
      });
      if (!objectsByKey[`${conn.id}::${dbName}::${dbName}`]) {
        await loadDatabaseChildren(conn, dbName);
      }
    }
  };

  const handleDoubleClickDatabase = async (conn: ConnectionProfile, dbName: string) => {
    if (conn.engine === "redis") {
      setSelectedNodeKey(`db:${conn.id}:${dbName}`);
      setBrowserContext(
        {
          connectionId: conn.id,
          database: dbName,
          schema: dbName,
          category: "table",
        },
        false
      );
      openRedisBrowserForDb(conn, dbName);
      return;
    }
    const key = `db:${conn.id}:${dbName}`;
    setExpanded((prev) => new Set(prev).add(key));
    await handleSelectDatabase(conn, dbName);
  };

  const handleToggleSchema = async (
    conn: ConnectionProfile,
    dbName: string,
    schemaName: string
  ) => {
    const key = `schema:${conn.id}:${dbName}:${schemaName}`;
    const willExpand = !expanded.has(key);
    toggleExpand(key);
    if (!willExpand) return;

    if (!objectsByKey[`${conn.id}::${dbName}::${schemaName}`]) {
      setLoading(key, true);
      await loadObjects(conn.id, dbName, schemaName);
      setLoading(key, false);
    }
  };

  const handleSelectSchema = async (
    conn: ConnectionProfile,
    dbName: string,
    schemaName: string
  ) => {
    const key = `schema:${conn.id}:${dbName}:${schemaName}`;
    setSelectedNodeKey(key);
    setBrowserContext({
      connectionId: conn.id,
      database: dbName,
      schema: schemaName,
      category: "table",
    });
    if (!objectsByKey[`${conn.id}::${dbName}::${schemaName}`]) {
      setLoading(key, true);
      await loadObjects(conn.id, dbName, schemaName);
      setLoading(key, false);
    }
  };

  const handleDoubleClickSchema = async (
    conn: ConnectionProfile,
    dbName: string,
    schemaName: string
  ) => {
    const key = `schema:${conn.id}:${dbName}:${schemaName}`;
    setExpanded((prev) => new Set(prev).add(key));
    await handleSelectSchema(conn, dbName, schemaName);
  };

  const groupedConnections = useMemo(() => {
    const groups: Record<string, ConnectionProfile[]> = {};
    const q = filter.trim().toLowerCase();
    for (const c of connections) {
      const g = c.groupPath?.trim() || "Connections";
      if (!groups[g]) groups[g] = [];
      if (
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.host.toLowerCase().includes(q) ||
        connectedIds.has(c.id)
      ) {
        groups[g].push(c);
      }
    }
    return groups;
  }, [connections, filter, connectedIds]);

  const handleCopyMultipleDdls = async (
    conn: ConnectionProfile,
    db: string,
    sc: string | undefined,
    targets: DatabaseObject[]
  ) => {
    await runActivity(`Fetching SQL for ${targets.length} objects...`, async () => {
      const chunks: string[] = [];
      const errors: string[] = [];
      for (const obj of targets) {
        try {
          let ddl: string | null = null;
          if (obj.kind === "table") {
            const meta = await api.getTableMetadata(conn.id, obj.name, db, sc);
            ddl = meta.ddl ?? null;
          }
          if (!ddl) {
            ddl = await api.getObjectDdl(conn.id, obj.name, obj.kind, db, sc);
          }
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
  };

  const handleDropMultipleObjects = (
    conn: ConnectionProfile,
    db: string,
    sc: string | undefined,
    targets: DatabaseObject[]
  ) => {
    const prefix = sc ? `${sc}.` : "";
    const previewLines = targets
      .slice(0, 15)
      .map((o) => `DROP ${o.kind.toUpperCase()} ${prefix}${o.name};`);
    if (targets.length > 15) {
      previewLines.push(`-- ... and ${targets.length - 15} more object(s)`);
    }
    openSafetyModal({
      title: `Drop ${targets.length} Objects`,
      warnings: [
        `Permanently drop ${targets.length} selected objects from "${db}"?`,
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
              await api.dropObject(conn.id, obj.name, obj.kind, true, db, sc);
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
          setSelectedObjKeys(new Set());
          await loadObjects(conn.id, db, sc ?? db);
        });
      },
    });
  };

  const handleCopyDdl = async (
    conn: ConnectionProfile,
    db: string,
    schema: string | undefined,
    obj: DatabaseObject
  ) => {
    try {
      let ddl: string | null = null;
      if (obj.kind === "table") {
        const meta = await api.getTableMetadata(conn.id, obj.name, db, schema);
        ddl = meta.ddl ?? null;
      }
      if (!ddl) {
        ddl = await api.getObjectDdl(conn.id, obj.name, obj.kind, db, schema);
      }
      if (ddl) {
        await navigator.clipboard.writeText(ddl);
        addLog("success", `Copied SQL for ${obj.kind} "${obj.name}" to clipboard`, undefined, true);
      }
    } catch (err) {
      addLog("error", `Copy SQL failed: ${formatApiError(err)}`);
    }
  };

  const handlePromptModalSubmit = async (value: string, checked: boolean) => {
    if (!promptModal) return;
    const { mode, connection, database, schema, tableName } = promptModal;
    if (mode === "rename_table" && tableName) {
      const runRename = async (confirmedProd: boolean) => {
        await runActivity(`Renaming "${tableName}" to "${value}"...`, async () => {
          await api.renameTable(
            connection.id,
            tableName,
            value,
            database,
            schema,
            confirmedProd
          );
          addLog("success", `Renamed "${tableName}" to "${value}"`, undefined, true);
          await loadObjects(connection.id, database, schema ?? database);
        });
      };
      if (connection.environment === "production") {
        openSafetyModal({
          title: `Rename "${tableName}" on PRODUCTION`,
          warnings: [
            `Renaming table "${tableName}" to "${value}" on PRODUCTION "${connection.name}".`,
          ],
          sqlPreview: `RENAME "${tableName}" -> "${value}"`,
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
    } else if (mode === "duplicate_table" && tableName) {
      const runDup = async (confirmedProd: boolean) => {
        await runActivity(`Duplicating "${tableName}" -> "${value}"...`, async () => {
          await api.duplicateTable(
            connection.id,
            tableName,
            value,
            checked,
            database,
            schema,
            confirmedProd
          );
          addLog("success", `Duplicated "${tableName}" -> "${value}"`, undefined, true);
          await loadObjects(connection.id, database, schema ?? database);
        });
      };
      if (connection.environment === "production") {
        openSafetyModal({
          title: `Duplicate Table "${tableName}" on PRODUCTION`,
          warnings: [`Duplicating table "${tableName}" -> "${value}" on PRODUCTION "${connection.name}".`],
          sqlPreview: `-- Duplicate ${tableName} -> ${value} (withData=${checked})`,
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
    } else if (mode === "create_schema") {
      const runCreate = async (confirmedProd: boolean) => {
        await runActivity(`Creating schema "${value}"...`, async () => {
          await api.createSchema(connection.id, value, database, confirmedProd);
          addLog("success", `Created schema "${value}" in ${database}`, undefined, true);
          await loadSchemas(connection.id, database);
        });
      };
      if (connection.environment === "production") {
        openSafetyModal({
          title: `Create Schema "${value}" on PRODUCTION`,
          warnings: [`Creating schema "${value}" on PRODUCTION "${connection.name}".`],
          sqlPreview: `CREATE SCHEMA ${value};`,
          onConfirm: async () => {
            try {
              await runCreate(true);
            } catch (err) {
              addLog("error", `Create schema failed: ${formatApiError(err)}`);
            }
          },
        });
        return;
      }
      await runCreate(false);
    }
  };

  const handleTruncate = (
    conn: ConnectionProfile,
    db: string,
    schema: string | undefined,
    table: string
  ) => {
    openSafetyModal({
      title: `Truncate Table "${table}"`,
      warnings: [
        `All rows in "${table}" will be permanently deleted.`,
        ...(conn.environment === "production"
          ? [`Target connection "${conn.name}" is PRODUCTION!`]
          : []),
      ],
      sqlPreview: `TRUNCATE TABLE ${schema ? `${schema}.` : ""}${table};`,
      onConfirm: async () => {
        await runActivity(`Truncating table "${table}"...`, async () => {
          try {
            await api.truncateTable(conn.id, table, true, db, schema);
            addLog("warn", `Truncated table ${table}`, undefined, true);
          } catch (err) {
            addLog("error", formatApiError(err));
          }
        });
      },
    });
  };

  const handleDropObject = (
    conn: ConnectionProfile,
    db: string,
    schema: string | undefined,
    obj: DatabaseObject
  ) => {
    openSafetyModal({
      title: `Drop ${obj.kind} "${obj.name}"`,
      warnings: [
        `This will permanently DROP ${obj.kind.toUpperCase()} "${obj.name}".`,
        ...(conn.environment === "production"
          ? [`Target connection "${conn.name}" is PRODUCTION!`]
          : []),
      ],
      sqlPreview: `DROP ${obj.kind.toUpperCase()} ${schema ? `${schema}.` : ""}${obj.name};`,
      onConfirm: async () => {
        await runActivity(`Dropping ${obj.kind} "${obj.name}"...`, async () => {
          try {
            await api.dropObject(conn.id, obj.name, obj.kind, true, db, schema);
            addLog("warn", `Dropped ${obj.kind} ${obj.name}`, undefined, true);
            await loadObjects(conn.id, db, schema ?? db);
          } catch (err) {
            addLog("error", formatApiError(err));
          }
        });
      },
    });
  };

  const handleOpenSavedQuery = (
    sq: SavedQuery,
    fallback?: { connectionId?: string; database?: string; schema?: string }
  ) => {
    openTab(buildTabFromSavedQuery(sq, fallback));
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
      addLog("success", `Renamed query to ${filename}`, undefined, true);
    } else {
      const dup = await api.duplicateSavedQuery(queryModal.query.path, cleanName);
      const filename = formatSavedQueryFilename(dup);
      await refreshSavedQueries();
      addLog("success", `Duplicated query as ${filename}`, undefined, true);
    }
  };

  const globalSavedQueries = useMemo(() => {
    const connIds = new Set(connections.map((c) => c.id));
    const q = filter.trim().toLowerCase();
    return savedQueries.filter((sq) => {
      const isGlobal =
        !sq.connectionId || !sq.database || !connIds.has(sq.connectionId);
      if (!isGlobal) return false;
      if (q && !sq.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [savedQueries, connections, filter]);

  const renderCategoryIcon = (catId: CategoryId) => {
    switch (catId) {
      case "table":
        return <Table2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
      case "collection":
        return <Layers className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
      case "view":
        return <Eye className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
      case "function":
        return <FunctionSquare className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
      case "trigger":
      case "event":
        return <Zap className="w-3.5 h-3.5 text-orange-400 shrink-0" />;
      case "index":
        return <KeyRound className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
      case "query":
        return <FileCode2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />;
      default:
        return <ListTree className="w-3.5 h-3.5 text-zinc-400 shrink-0" />;
    }
  };

  const renderObjectIcon = (kind: ObjectKind) => {
    switch (kind) {
      case "table":
        return <Table2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
      case "collection":
        return <Layers className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
      case "view":
      case "materialized_view":
        return <Eye className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
      case "function":
      case "procedure":
        return <FunctionSquare className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
      case "trigger":
      case "event":
        return <Zap className="w-3.5 h-3.5 text-orange-400 shrink-0" />;
      case "index":
        return <KeyRound className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
      default:
        return <ListTree className="w-3.5 h-3.5 text-zinc-400 shrink-0" />;
    }
  };

  const renderObjectGroups = (
    conn: ConnectionProfile,
    dbName: string,
    schemaName: string | undefined
  ) => {
    const key = `${conn.id}::${dbName}::${schemaName ?? ""}`;
    const allObjs = objectsByKey[key] ?? [];
    const q = filter.trim().toLowerCase();
    const filtered = q
      ? allObjs.filter((o) => o.name.toLowerCase().includes(q))
      : allObjs;
    const isMongo = conn.engine === "mongodb";
    const isRedis = conn.engine === "redis";

    return (
      <div className="ml-2.5 pl-2 border-l border-[var(--border-subtle)] space-y-0.5">
        {!isRedis && OBJECT_CATEGORIES.map((cat) => {
          const items = filtered.filter((o) => cat.kinds.includes(o.kind));
          const isCore = isMongo ? Boolean(cat.coreMongo) : Boolean(cat.coreSql);
          // Hide non-applicable engine categories and empty secondary categories
          if (isMongo && cat.id === "table" && items.length === 0) return null;
          if (!isMongo && cat.id === "collection" && items.length === 0) return null;
          if (!isCore && items.length === 0) return null;

          const catKey = `cat:${key}:${cat.id}`;
          const isOpen = expanded.has(catKey) || (q.length > 0 && items.length > 0);
          const isActiveCategory =
            selectedNodeKey !== null
              ? selectedNodeKey === catKey
              : browserContext.connectionId === conn.id &&
                browserContext.database === dbName &&
                (browserContext.schema ?? browserContext.database) === (schemaName ?? dbName) &&
                cat.browserCategory !== undefined &&
                browserContext.category === cat.browserCategory;

          return (
            <div key={cat.id}>
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  setSelectedNodeKey(catKey);
                  if (cat.browserCategory) {
                    setBrowserContext({
                      connectionId: conn.id,
                      database: dbName,
                      schema: schemaName ?? dbName,
                      category: cat.browserCategory,
                    });
                  }
                  if (!objectsByKey[key] && connectedIds.has(conn.id)) {
                    loadObjects(conn.id, dbName, schemaName);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedNodeKey(catKey);
                    if (cat.browserCategory) {
                      setBrowserContext({
                        connectionId: conn.id,
                        database: dbName,
                        schema: schemaName ?? dbName,
                        category: cat.browserCategory,
                      });
                    }
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setCtxMenu({
                    x: e.clientX,
                    y: e.clientY,
                    type: "category",
                    connection: conn,
                    database: dbName,
                    schema: schemaName ?? dbName,
                    categoryId: cat.id,
                  });
                }}
                className={`w-full h-[26px] flex items-center gap-1 px-1 rounded text-xs cursor-pointer transition-colors ${
                  isActiveCategory
                    ? "bg-sky-500/20 text-sky-700 dark:text-sky-200 font-semibold"
                    : "text-zinc-600 dark:text-zinc-300 hover:bg-[var(--surface-hover)]"
                }`}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleExpand(catKey);
                  }}
                  aria-label={isOpen ? `Collapse ${cat.label}` : `Expand ${cat.label}`}
                  className="w-4 h-4 flex items-center justify-center rounded hover:bg-zinc-300/70 dark:hover:bg-zinc-700/80 text-zinc-500 shrink-0 cursor-pointer"
                >
                  {isOpen ? (
                    <ChevronDown className="w-3 h-3 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3 h-3 shrink-0" />
                  )}
                </button>
                {renderCategoryIcon(cat.id)}
                <span className={`truncate ${isActiveCategory ? "font-semibold" : "font-medium"}`}>
                  {cat.label}
                </span>
                <span
                  className={`ml-auto pr-1 text-[0.7rem] font-mono ${
                    isActiveCategory
                      ? "text-sky-700 dark:text-sky-300 font-semibold"
                      : "text-zinc-500"
                  }`}
                >
                  {items.length}
                </span>
              </div>
              {isOpen && (
                <div className="ml-2.5 pl-2 border-l border-[var(--border-subtle)] space-y-0.5">
                  {items.length === 0 ? (
                    <div className="px-1.5 py-1 flex items-center justify-between text-[0.72rem] text-zinc-500 italic">
                      <span>No {cat.label.toLowerCase()} yet</span>
                      {(cat.id === "table" ||
                        cat.id === "view" ||
                        cat.id === "function" ||
                        cat.id === "trigger") && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (cat.id === "table") {
                              openNewTableDesigner(conn, dbName, schemaName);
                            } else if (
                              cat.id === "view" ||
                              cat.id === "function" ||
                              cat.id === "trigger"
                            ) {
                              openNewObjectScript(conn, dbName, schemaName, cat.id);
                            }
                          }}
                          className="not-italic px-1.5 py-0.5 rounded bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] text-sky-400 text-[0.68rem] font-medium cursor-pointer"
                        >
                          + New
                        </button>
                      )}
                    </div>
                  ) : (
                    items.map((obj, objIdx) => {
                      const objNodeKey = `obj:${key}:${obj.kind}:${obj.name}`;
                      const isObjSelected =
                        selectedNodeKey === objNodeKey || selectedObjKeys.has(objNodeKey);
                      const resolvedSchema = schemaName ?? dbName;
                      return (
                        <div
                          key={`${obj.kind}-${obj.name}`}
                          onMouseDown={(e) => {
                            if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
                            sidebarDragRef.current = {
                              catKey,
                              objKey: key,
                              connectionId: conn.id,
                              database: dbName,
                              schema: resolvedSchema,
                              items,
                              anchorIdx: objIdx,
                            };
                          }}
                          onMouseEnter={(e) => {
                            const drag = sidebarDragRef.current;
                            if (!drag || (e.buttons & 1) === 0 || drag.catKey !== catKey) return;
                            const start = Math.min(drag.anchorIdx, objIdx);
                            const end = Math.max(drag.anchorIdx, objIdx);
                            const next = new Set<string>();
                            for (let i = start; i <= end; i++) {
                              const it = drag.items[i];
                              if (it) next.add(`obj:${drag.objKey}:${it.kind}:${it.name}`);
                            }
                            setSelectedObjScope({
                              connectionId: drag.connectionId,
                              database: drag.database,
                              schema: drag.schema,
                              objKey: drag.objKey,
                            });
                            setSelectedObjKeys(next);
                            setSelectedNodeKey(objNodeKey);
                            const anchorItem = drag.items[drag.anchorIdx];
                            if (anchorItem) {
                              setAnchorObjKey(`obj:${drag.objKey}:${anchorItem.kind}:${anchorItem.name}`);
                            }
                          }}
                          onClick={(e) => {
                            const sameScope = selectedObjScope?.objKey === key;
                            if (e.shiftKey && sameScope) {
                              const anchorIdx = anchorObjKey
                                ? items.findIndex(
                                    (it) => `obj:${key}:${it.kind}:${it.name}` === anchorObjKey
                                  )
                                : -1;
                              const startIdx = anchorIdx >= 0 ? anchorIdx : 0;
                              const start = Math.min(startIdx, objIdx);
                              const end = Math.max(startIdx, objIdx);
                              setSelectedObjKeys((prev) => {
                                const next =
                                  e.ctrlKey || e.metaKey ? new Set(prev) : new Set<string>();
                                for (let i = start; i <= end; i++) {
                                  const it = items[i];
                                  if (it) next.add(`obj:${key}:${it.kind}:${it.name}`);
                                }
                                return next;
                              });
                              setSelectedNodeKey(objNodeKey);
                            } else if ((e.ctrlKey || e.metaKey) && sameScope) {
                              setSelectedObjKeys((prev) => {
                                const next = new Set(prev);
                                if (next.has(objNodeKey)) next.delete(objNodeKey);
                                else next.add(objNodeKey);
                                return next;
                              });
                              setSelectedNodeKey(objNodeKey);
                              setAnchorObjKey(objNodeKey);
                            } else {
                              setSelectedObjScope({
                                connectionId: conn.id,
                                database: dbName,
                                schema: resolvedSchema,
                                objKey: key,
                              });
                              setSelectedObjKeys(new Set([objNodeKey]));
                              setSelectedNodeKey(objNodeKey);
                              setAnchorObjKey(objNodeKey);
                            }
                            inspectDatabaseObject(conn.id, dbName, schemaName, obj);
                          }}
                          onDoubleClick={() => handleOpenObject(conn, dbName, schemaName, obj)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (!selectedObjKeys.has(objNodeKey)) {
                              setSelectedObjScope({
                                connectionId: conn.id,
                                database: dbName,
                                schema: resolvedSchema,
                                objKey: key,
                              });
                              setSelectedObjKeys(new Set([objNodeKey]));
                              setSelectedNodeKey(objNodeKey);
                              setAnchorObjKey(objNodeKey);
                            }
                            inspectDatabaseObject(conn.id, dbName, schemaName, obj);
                            setCtxMenu({
                              x: e.clientX,
                              y: e.clientY,
                              type: "object",
                              connection: conn,
                              database: dbName,
                              schema: schemaName,
                              object: obj,
                            });
                          }}
                          className={`group h-[26px] flex items-center gap-1.5 px-1.5 rounded text-xs cursor-pointer select-none transition-colors ${
                            isObjSelected
                              ? "bg-sky-500/20 text-sky-700 dark:text-sky-200 font-medium"
                              : "text-zinc-800 dark:text-zinc-200 hover:bg-indigo-500/15"
                          }`}
                        >
                          {renderObjectIcon(obj.kind)}
                          <span className="truncate">{obj.name}</span>
                          {obj.rowEstimate != null && obj.kind === "table" && (
                            <span className="ml-auto text-[0.7rem] text-zinc-500 opacity-0 group-hover:opacity-100 font-mono">
                              ~{obj.rowEstimate.toLocaleString()}
                            </span>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          );
        })}

        {/* Always-Visible Queries Category */}
        {(() => {
          const dbQueries = savedQueries.filter(
            (sq) =>
              sq.connectionId === conn.id &&
              sq.database === dbName &&
              (!q || sq.name.toLowerCase().includes(q))
          );
          const qCatKey = `cat:${key}:queries`;
          const isQOpen = expanded.has(qCatKey) || (q.length > 0 && dbQueries.length > 0);
          const isActiveQueries =
            selectedNodeKey !== null
              ? selectedNodeKey === qCatKey
              : browserContext.connectionId === conn.id &&
                browserContext.database === dbName &&
                (browserContext.schema ?? browserContext.database) === (schemaName ?? dbName) &&
                browserContext.category === "query";

          return (
            <div>
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  setSelectedNodeKey(qCatKey);
                  setBrowserContext({
                    connectionId: conn.id,
                    database: dbName,
                    schema: schemaName ?? dbName,
                    category: "query",
                  });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedNodeKey(qCatKey);
                    setBrowserContext({
                      connectionId: conn.id,
                      database: dbName,
                      schema: schemaName ?? dbName,
                      category: "query",
                    });
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setCtxMenu({
                    x: e.clientX,
                    y: e.clientY,
                    type: "category",
                    connection: conn,
                    database: dbName,
                    schema: schemaName ?? dbName,
                    categoryId: "query",
                  });
                }}
                className={`w-full h-[26px] flex items-center gap-1 px-1 rounded text-xs cursor-pointer transition-colors ${
                  isActiveQueries
                    ? "bg-sky-500/20 text-sky-700 dark:text-sky-200 font-semibold"
                    : "text-zinc-600 dark:text-zinc-300 hover:bg-[var(--surface-hover)]"
                }`}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleExpand(qCatKey);
                  }}
                  aria-label={isQOpen ? "Collapse Queries" : "Expand Queries"}
                  className="w-4 h-4 flex items-center justify-center rounded hover:bg-zinc-300/70 dark:hover:bg-zinc-700/80 text-zinc-500 shrink-0 cursor-pointer"
                >
                  {isQOpen ? (
                    <ChevronDown className="w-3 h-3 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3 h-3 shrink-0" />
                  )}
                </button>
                {renderCategoryIcon("query")}
                <span className={`truncate ${isActiveQueries ? "font-semibold" : "font-medium"}`}>
                  Queries
                </span>
                <span
                  className={`ml-auto pr-1 text-[0.7rem] font-mono ${
                    isActiveQueries
                      ? "text-sky-700 dark:text-sky-300 font-semibold"
                      : "text-zinc-500"
                  }`}
                >
                  {dbQueries.length}
                </span>
              </div>
              {isQOpen && (
                <div className="ml-2.5 pl-2 border-l border-[var(--border-subtle)] space-y-0.5">
                  {dbQueries.length === 0 ? (
                    <div className="px-1.5 py-1 flex items-center justify-between text-[0.72rem] text-zinc-500 italic">
                      <span>No queries yet</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openNewQueryForContext(conn, dbName, schemaName);
                        }}
                        className="not-italic px-1.5 py-0.5 rounded bg-[var(--surface-elevated)] hover:bg-[var(--surface-hover)] text-sky-400 text-[0.68rem] font-medium cursor-pointer"
                      >
                        + New
                      </button>
                    </div>
                  ) : (
                    dbQueries.map((sq) => {
                      const isMongoSq = isMongoSavedQuery(sq);
                      const isRedisSq = isRedisSavedQuery(sq);
                      return (
                        <div
                          key={sq.id}
                          onDoubleClick={() =>
                            handleOpenSavedQuery(sq, {
                              connectionId: conn.id,
                              database: dbName,
                              schema: schemaName,
                            })
                          }
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setCtxMenu({
                              x: e.clientX,
                              y: e.clientY,
                              type: "saved_query",
                              connection: conn,
                              database: dbName,
                              schema: schemaName,
                              savedQuery: sq,
                            });
                          }}
                          className="group h-[26px] flex items-center gap-1.5 px-1.5 rounded text-xs text-zinc-800 dark:text-zinc-200 hover:bg-indigo-500/15 cursor-pointer"
                        >
                          {isMongoSq ? (
                            <Braces className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : isRedisSq ? (
                            <Terminal className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400 shrink-0" />
                          ) : (
                            <FileCode2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                          )}
                          <span className="truncate">{sq.name}</span>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          );
        })()}
      </div>
    );
  };

  return (
    <aside
      style={{ width: leftSidebarWidth }}
      className="shrink-0 h-full flex flex-col border-r border-[var(--border-subtle)] bg-[var(--surface-panel)] select-none"
      onClick={() => ctxMenu && setCtxMenu(null)}
    >
      {/* Search Filter */}
      <div className="h-9 px-2 border-b border-[var(--border-subtle)] flex items-center gap-1.5 shrink-0">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={sidebarSearchRef}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                if (filter) setFilter("");
                else e.currentTarget.blur();
              }
            }}
            placeholder="Filter objects..."
            title="Filter objects (Ctrl+Shift+E)"
            className="w-full h-7 pl-7 pr-2 text-xs rounded-[var(--radius-sm)] bg-[var(--surface-input)] border border-[var(--border-strong)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:outline-none focus:border-[var(--border-focus)] focus:shadow-[var(--ring-focus)]"
          />
        </div>
        <button
          type="button"
          onClick={() => openConnectionModal(null)}
          title="New Connection"
          aria-label="New Connection"
          className="h-7 w-7 shrink-0 flex items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface-input)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:shadow-[var(--ring-focus)]"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Tree Content (Right-click empty area -> New Connection / Refresh) */}
      <div
        tabIndex={0}
        className="flex-1 overflow-y-auto p-1.5 space-y-3 outline-none"
        onKeyDown={(e) => {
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

          if (e.key === "Escape" && selectedObjKeys.size > 0) {
            e.preventDefault();
            e.stopPropagation();
            setSelectedObjKeys(new Set());
            setAnchorObjKey(null);
            return;
          }

          const mod = e.ctrlKey || e.metaKey;
          const lowerKey = e.key.toLowerCase();

          if (!selectedObjScope) return;
          const scopeConn = connections.find((c) => c.id === selectedObjScope.connectionId);
          if (!scopeConn) return;
          const scopeObjects = objectsByKey[selectedObjScope.objKey] ?? [];
          const selectedTargets = scopeObjects.filter((o) =>
            selectedObjKeys.has(`obj:${selectedObjScope.objKey}:${o.kind}:${o.name}`)
          );
          const primaryTarget =
            selectedTargets.find(
              (o) => `obj:${selectedObjScope.objKey}:${o.kind}:${o.name}` === selectedNodeKey
            ) ?? selectedTargets[0];
          const scopeSchema =
            scopeConn.engine === "postgres" || scopeConn.engine === "mssql"
              ? selectedObjScope.schema
              : undefined;

          // Navicat-style Ctrl+D -> Design / Open Object Structure
          if (mod && !e.shiftKey && !e.altKey && lowerKey === "d" && primaryTarget) {
            e.preventDefault();
            e.stopPropagation();
            if (scopeConn.engine === "mongodb") {
              openTab({
                kind: "mongo_designer",
                title: `Design: ${primaryTarget.name}`,
                connectionId: scopeConn.id,
                database: selectedObjScope.database,
                collection: primaryTarget.name,
              });
            } else if (primaryTarget.kind === "table") {
              openTab({
                kind: "designer",
                title: `Design: ${primaryTarget.name}`,
                connectionId: scopeConn.id,
                database: selectedObjScope.database,
                schema: scopeSchema,
                table: primaryTarget.name,
                isNewTable: false,
              });
            } else {
              void openObjectDdlInEditor(
                scopeConn,
                selectedObjScope.database,
                scopeSchema,
                primaryTarget
              );
            }
            return;
          }

          // Navicat-style Ctrl+O / Enter -> Open Selected Object
          if (
            ((mod && !e.shiftKey && !e.altKey && lowerKey === "o") ||
              (e.key === "Enter" && !mod && !e.altKey && !e.shiftKey)) &&
            primaryTarget &&
            selectedTargets.length === 1
          ) {
            e.preventDefault();
            e.stopPropagation();
            void handleOpenObject(
              scopeConn,
              selectedObjScope.database,
              scopeSchema,
              primaryTarget
            );
            return;
          }

          // Navicat-style Ctrl+N -> New Table / Collection in selected DB scope
          if (mod && !e.shiftKey && !e.altKey && lowerKey === "n") {
            e.preventDefault();
            e.stopPropagation();
            openNewTableDesigner(scopeConn, selectedObjScope.database, scopeSchema);
            return;
          }

          // F2 -> Rename Selected Table / Collection
          if (
            e.key === "F2" &&
            !mod &&
            !e.altKey &&
            !e.shiftKey &&
            primaryTarget &&
            selectedTargets.length === 1 &&
            (primaryTarget.kind === "table" || scopeConn.engine === "mongodb")
          ) {
            e.preventDefault();
            e.stopPropagation();
            setPromptModal({
              mode: "rename_table",
              connection: scopeConn,
              database: selectedObjScope.database,
              schema: scopeSchema,
              tableName: primaryTarget.name,
            });
            return;
          }

          // Delete -> Drop Selected Object(s) (opens Safety Confirmation Modal)
          if (e.key === "Delete" && !mod && !e.altKey && !e.shiftKey && selectedTargets.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            if (selectedTargets.length > 1) {
              handleDropMultipleObjects(
                scopeConn,
                selectedObjScope.database,
                scopeSchema,
                selectedTargets
              );
            } else {
              handleDropObject(
                scopeConn,
                selectedObjScope.database,
                scopeSchema,
                selectedTargets[0]
              );
            }
            return;
          }

          // F5 / Ctrl+R -> Refresh selected scope objects
          if (e.key === "F5" || (mod && !e.shiftKey && !e.altKey && lowerKey === "r")) {
            e.preventDefault();
            e.stopPropagation();
            void loadObjects(scopeConn.id, selectedObjScope.database, selectedObjScope.schema);
            return;
          }

          // Ctrl+V -> Paste copied object(s) into selected scope
          if (mod && !e.shiftKey && !e.altKey && lowerKey === "v" && copiedObject) {
            e.preventDefault();
            e.stopPropagation();
            void pasteCopiedObject(scopeConn.id, selectedObjScope.database, selectedObjScope.schema);
            return;
          }

          if (mod && !e.shiftKey && lowerKey === "c" && selectedTargets.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            const payload = {
              connectionId: selectedObjScope.connectionId,
              database: selectedObjScope.database,
              schema: selectedObjScope.schema,
              objects: selectedTargets,
            };
            setCopiedObject(payload);
            addLog(
              "info",
              `Copied ${formatCopiedObjectsLabel(payload)} — paste into any target database`,
              undefined,
              true
            );
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setCtxMenu({ x: e.clientX, y: e.clientY, type: "empty" });
        }}
      >
        {Object.entries(groupedConnections).map(([groupName, conns]) => (
          <div key={groupName}>
            <div className="px-1.5 pb-1 text-[0.7rem] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1">
              <Folder className="w-3 h-3" />
              {groupName}
            </div>
            {conns.length === 0 ? (
              <div className="px-2 py-2 text-xs text-zinc-500 italic">
                No connections yet
              </div>
            ) : (
              <div className="space-y-0.5">
                {conns.map((conn) => {
                  const isConnected = connectedIds.has(conn.id);
                  const isConnecting = connectingIds.has(conn.id);
                  const connKey = `conn:${conn.id}`;
                  const isOpen = expanded.has(connKey);
                  const dbs = databasesByConn[conn.id] ?? [];
                  const isActiveConn =
                    selectedNodeKey !== null
                      ? selectedNodeKey === connKey
                      : browserContext.connectionId === conn.id &&
                        (!isConnected || !isOpen || !browserContext.database);

                  return (
                    <div key={conn.id}>
                      <div
                        role="button"
                        tabIndex={0}
                        aria-busy={isConnecting}
                        onClick={() => handleSelectConnection(conn)}
                        onDoubleClick={() => {
                          if (!isConnecting) handleDoubleClickConnection(conn);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !isConnecting) handleDoubleClickConnection(conn);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setCtxMenu({
                            x: e.clientX,
                            y: e.clientY,
                            type: "connection",
                            connection: conn,
                          });
                        }}
                        className={`group h-[26px] flex items-center gap-1.5 px-1 rounded-md text-xs transition-colors ${
                          isConnecting ? "cursor-wait opacity-80" : "cursor-pointer"
                        } ${
                          isActiveConn
                            ? "bg-sky-500/20 text-sky-700 dark:text-sky-200 font-semibold"
                            : "font-medium text-zinc-800 dark:text-zinc-100 hover:bg-[var(--surface-hover)]"
                        }`}
                      >
                        <button
                          type="button"
                          disabled={isConnecting}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!isConnecting) handleToggleConnection(conn);
                          }}
                          aria-label={isOpen ? `Collapse ${conn.name}` : `Expand ${conn.name}`}
                          className="w-4 h-4 flex items-center justify-center rounded hover:bg-zinc-300/70 dark:hover:bg-zinc-700/80 text-zinc-500 shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-wait"
                        >
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                          )}
                        </button>
                        <EngineIcon engine={conn.engine} connected={isConnected} size="sm" />
                        <span className="truncate">{conn.name}</span>
                        {conn.environment === "production" && (
                          <span
                            title="Production"
                            className="ml-auto px-1 rounded text-[0.62rem] font-semibold uppercase bg-red-500/15 text-red-400 shrink-0"
                          >
                            PRD
                          </span>
                        )}
                        {isConnected && conn.environment !== "production" && (
                          <span
                            className={`ml-auto w-1.5 h-1.5 rounded-full shrink-0 ${
                              ENV_DOT[conn.environment] ?? "bg-emerald-500"
                            }`}
                          />
                        )}
                        {(isConnecting || loadingKeys.has(connKey)) && (
                          <RefreshCw className="w-3 h-3 animate-spin text-indigo-400 shrink-0" />
                        )}
                      </div>

                      {isConnected && isOpen && (
                        <div className="ml-2.5 pl-2 border-l border-[var(--border-subtle)] mt-0.5 space-y-0.5">
                          {conn.engine === "redis" && dbs.length > 1 && (
                            <div className="flex items-center justify-between px-1 py-0.5 text-[0.68rem] text-[var(--text-muted)]">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRedisHideEmptyByConn((prev) => ({
                                    ...prev,
                                    [conn.id]: !prev[conn.id],
                                  }));
                                }}
                                className="hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                              >
                                {redisHideEmptyByConn[conn.id] ? "Show all DBs" : "Hide empty DBs"}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openRedisInfoTab(conn);
                                }}
                                className="hover:text-[var(--accent-text)] cursor-pointer transition-colors"
                              >
                                Server Info
                              </button>
                            </div>
                          )}
                          {dbs
                            .filter((db) => {
                              if (conn.engine !== "redis" || !redisHideEmptyByConn[conn.id]) {
                                return true;
                              }
                              const isSelected = browserContext.connectionId === conn.id && browserContext.database === db.name;
                              return (db.sizeBytes ?? 0) > 0 || isSelected || db.name === "db0";
                            })
                            .map((db) => {
                            const dbKey = `db:${conn.id}:${db.name}`;
                            const dbOpen = expanded.has(dbKey);
                            const schemas =
                              schemasByConnDb[`${conn.id}::${db.name}`] ?? [];
                            const isCurrentDb =
                              browserContext.connectionId === conn.id &&
                              browserContext.database === db.name;
                            const isActiveDb =
                              selectedNodeKey !== null
                                ? selectedNodeKey === dbKey
                                : isCurrentDb && !dbOpen;

                            return (
                              <div key={db.name}>
                                <div
                                  role="button"
                                  tabIndex={0}
                                  onClick={() => handleSelectDatabase(conn, db.name)}
                                  onDoubleClick={() => handleDoubleClickDatabase(conn, db.name)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") handleDoubleClickDatabase(conn, db.name);
                                  }}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setCtxMenu({
                                      x: e.clientX,
                                      y: e.clientY,
                                      type: "database",
                                      connection: conn,
                                      database: db.name,
                                      schema:
                                        conn.engine === "postgres"
                                          ? "public"
                                          : conn.engine === "mssql"
                                          ? "dbo"
                                          : db.name,
                                    });
                                  }}
                                  className={`w-full h-[26px] flex items-center gap-1 px-1 rounded text-xs cursor-pointer transition-colors ${
                                    isActiveDb
                                      ? "bg-sky-500/20 text-sky-700 dark:text-sky-200 font-semibold"
                                      : "text-zinc-700 dark:text-zinc-300 hover:bg-[var(--surface-hover)]"
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleToggleDatabase(conn, db.name);
                                    }}
                                    aria-label={dbOpen ? `Collapse ${db.name}` : `Expand ${db.name}`}
                                    className="w-4 h-4 flex items-center justify-center rounded hover:bg-zinc-300/70 dark:hover:bg-zinc-700/80 text-zinc-500 shrink-0 cursor-pointer"
                                  >
                                    {dbOpen ? (
                                      <ChevronDown className="w-3 h-3 shrink-0" />
                                    ) : (
                                      <ChevronRight className="w-3 h-3 shrink-0" />
                                    )}
                                  </button>
                                  <Database className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                                  <span className="truncate ml-0.5">{db.name}</span>
                                  {conn.engine === "redis" && db.sizeBytes !== null && db.sizeBytes !== undefined && (
                                    <span
                                      className={`ml-auto px-1.5 rounded text-[0.68rem] font-mono tabular-nums ${
                                        db.sizeBytes > 0
                                          ? "bg-[var(--accent-subtle)] text-[var(--accent-text)] font-semibold"
                                          : "text-[var(--text-muted)]"
                                      }`}
                                    >
                                      {db.sizeBytes.toLocaleString()}
                                    </span>
                                  )}
                                  {loadingKeys.has(dbKey) && (
                                    <RefreshCw className="w-3 h-3 ml-auto animate-spin text-indigo-400" />
                                  )}
                                </div>

                                {dbOpen &&
                                  (conn.engine === "postgres" || conn.engine === "mssql" ? (
                                    <div className="ml-2.5 pl-2 border-l border-[var(--border-subtle)] space-y-0.5">
                                      {schemas.map((sc) => {
                                        const scKey = `schema:${conn.id}:${db.name}:${sc.name}`;
                                        const scOpen = expanded.has(scKey);
                                        const isActiveSchema =
                                          selectedNodeKey !== null
                                            ? selectedNodeKey === scKey
                                            : isCurrentDb &&
                                              browserContext.schema === sc.name &&
                                              !scOpen;
                                        return (
                                          <div key={sc.name}>
                                            <div
                                              role="button"
                                              tabIndex={0}
                                              onClick={() =>
                                                handleSelectSchema(conn, db.name, sc.name)
                                              }
                                              onDoubleClick={() =>
                                                handleDoubleClickSchema(conn, db.name, sc.name)
                                              }
                                              onKeyDown={(e) => {
                                                if (e.key === "Enter")
                                                  handleDoubleClickSchema(conn, db.name, sc.name);
                                              }}
                                              onContextMenu={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                setCtxMenu({
                                                  x: e.clientX,
                                                  y: e.clientY,
                                                  type: "schema",
                                                  connection: conn,
                                                  database: db.name,
                                                  schema: sc.name,
                                                });
                                              }}
                                              className={`w-full h-[26px] flex items-center gap-1 px-1 rounded text-xs cursor-pointer transition-colors ${
                                                isActiveSchema
                                                  ? "bg-sky-500/20 text-sky-700 dark:text-sky-200 font-semibold"
                                                  : "text-zinc-700 dark:text-zinc-300 hover:bg-[var(--surface-hover)]"
                                              }`}
                                            >
                                              <button
                                                type="button"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  handleToggleSchema(conn, db.name, sc.name);
                                                }}
                                                aria-label={
                                                  scOpen ? `Collapse ${sc.name}` : `Expand ${sc.name}`
                                                }
                                                className="w-4 h-4 flex items-center justify-center rounded hover:bg-zinc-300/70 dark:hover:bg-zinc-700/80 text-zinc-500 shrink-0 cursor-pointer"
                                              >
                                                {scOpen ? (
                                                  <ChevronDown className="w-3 h-3" />
                                                ) : (
                                                  <ChevronRight className="w-3 h-3" />
                                                )}
                                              </button>
                                              <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                              <span className="truncate ml-0.5">{sc.name}</span>
                                              {loadingKeys.has(scKey) && (
                                                <RefreshCw className="w-3 h-3 ml-auto animate-spin text-indigo-400" />
                                              )}
                                            </div>
                                            {scOpen &&
                                              renderObjectGroups(conn, db.name, sc.name)}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  ) : (
                                    renderObjectGroups(conn, db.name, db.name)
                                  ))}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}

        {/* Global / Legacy Saved Queries Section */}
        {globalSavedQueries.length > 0 && (
          <div className="pt-2 border-t border-[var(--border-subtle)]">
            <div className="px-1.5 pb-1 text-[0.7rem] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1">
              <FileCode2 className="w-3 h-3" />
              Global Saved Queries
            </div>
            <div className="space-y-0.5">
              {globalSavedQueries.map((sq) => {
                const isMongo = isMongoSavedQuery(sq);
                const isRedis = isRedisSavedQuery(sq);
                return (
                  <div
                    key={sq.id}
                    onDoubleClick={() => handleOpenSavedQuery(sq)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setCtxMenu({
                        x: e.clientX,
                        y: e.clientY,
                        type: "saved_query",
                        savedQuery: sq,
                      });
                    }}
                    className="w-full h-[26px] flex items-center gap-1.5 px-2 rounded text-xs text-zinc-700 dark:text-zinc-300 hover:bg-indigo-500/15 text-left cursor-pointer"
                  >
                    {isMongo ? (
                      <Braces className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : isRedis ? (
                      <Terminal className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400 shrink-0" />
                    ) : (
                      <FileCode2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                    )}
                    <span className="truncate">{sq.name}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Unified Navicat Context Menu */}
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          className="w-56"
        >
          {/* 1. Empty Sidebar Area */}
          {ctxMenu.type === "empty" && (
            <>
              <div className="px-3 py-1 text-[0.68rem] uppercase tracking-wider text-zinc-500 font-semibold">
                New Connection
              </div>
              {(
                [
                  { engine: "postgres", label: "PostgreSQL..." },
                  { engine: "mysql", label: "MySQL / MariaDB..." },
                  { engine: "mssql", label: "SQL Server..." },
                  { engine: "mongodb", label: "MongoDB..." },
                  { engine: "redis", label: "Redis..." },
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

          {/* 2. Saved Query Item */}
          {ctxMenu.type === "saved_query" && ctxMenu.savedQuery && (
            <>
              <button
                onClick={() => {
                  handleOpenSavedQuery(ctxMenu.savedQuery!, {
                    connectionId: ctxMenu.connection?.id,
                    database: ctxMenu.database,
                    schema: ctxMenu.schema,
                  });
                  setCtxMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-sky-400" /> Open Query
              </button>
              {ctxMenu.connection && (
                <button
                  onClick={() => {
                    openNewQueryForContext(ctxMenu.connection!, ctxMenu.database, ctxMenu.schema);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-emerald-400" /> New Query
                </button>
              )}
              <button
                onClick={() => {
                  setQueryModal({ mode: "rename", query: ctxMenu.savedQuery! });
                  setCtxMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" /> Rename
              </button>
              <button
                onClick={() => {
                  setQueryModal({ mode: "duplicate", query: ctxMenu.savedQuery! });
                  setCtxMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-teal-400" /> Duplicate
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                onClick={() => {
                  handleDeleteSavedQuery(ctxMenu.savedQuery!);
                  setCtxMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-500 hover:bg-red-500/10 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
            </>
          )}

          {/* 3. Connection Node */}
          {ctxMenu.type === "connection" && ctxMenu.connection && (() => {
            const ctxConn = ctxMenu.connection!;
            const isConnected = connectedIds.has(ctxConn.id);
            return (
              <>
                {isConnected ? (
                  <button
                    onClick={() => {
                      disconnectFrom(ctxConn.id);
                      setExpanded((prev) => {
                        const next = new Set<string>();
                        for (const k of prev) {
                          if (
                            k !== `conn:${ctxConn.id}` &&
                            !k.startsWith(`db:${ctxConn.id}:`) &&
                            !k.startsWith(`schema:${ctxConn.id}:`) &&
                            !k.startsWith(`cat:${ctxConn.id}::`)
                          ) {
                            next.add(k);
                          }
                        }
                        return next;
                      });
                      setSelectedNodeKey((prev) =>
                        prev &&
                        (prev === `conn:${ctxConn.id}` ||
                          prev.includes(`:${ctxConn.id}:`) ||
                          prev.includes(`:${ctxConn.id}::`))
                          ? null
                          : prev
                      );
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Plug className="w-3.5 h-3.5 text-amber-400" /> Disconnect
                  </button>
                ) : (
                  <button
                    disabled={connectingIds.has(ctxConn.id)}
                    onClick={() => {
                      if (connectingIds.has(ctxConn.id)) return;
                      connectTo(ctxConn.id);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] disabled:opacity-50 disabled:cursor-wait cursor-pointer"
                  >
                    {connectingIds.has(ctxConn.id) ? (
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
                {ctxConn.engine === "redis" ? (
                  <>
                    <button
                      disabled={!isConnected}
                      onClick={() => {
                        const defaultDb = `db${ctxConn.redis?.dbIndex ?? 0}`;
                        setBrowserContext(
                          { connectionId: ctxConn.id, database: defaultDb, schema: defaultDb, category: "table" },
                          false
                        );
                        openRedisBrowserForDb(ctxConn, defaultDb);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" /> Open Key Browser
                    </button>
                    <button
                      disabled={!isConnected}
                      onClick={() => {
                        openNewQueryForContext(ctxConn);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Terminal className="w-3.5 h-3.5 text-indigo-400" /> Open Redis CLI
                    </button>
                    <button
                      disabled={!isConnected}
                      onClick={() => {
                        openRedisInfoTab(ctxConn);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Server className="w-3.5 h-3.5 text-sky-400" /> Server Info &amp; Overview
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      disabled={!isConnected}
                      onClick={() => {
                        openNewQueryForContext(ctxConn);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <FileCode2 className="w-3.5 h-3.5 text-indigo-400" />{" "}
                      New Query
                    </button>
                    <button
                      disabled={!isConnected}
                      onClick={() => {
                        openCreateDbModal(ctxConn);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-emerald-400" /> New Database...
                    </button>
                  </>
                )}
                <button
                  disabled={!isConnected}
                  onClick={() => {
                    loadDatabases(ctxConn.id);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh Databases
                </button>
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
                    handleDuplicateConnection(ctxConn);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-teal-400" /> Duplicate Connection
                </button>
                <button
                  onClick={() => {
                    openConnectionModal(ctxConn);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Edit Connection...
                </button>
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  onClick={() => {
                    handleDeleteConnection(ctxConn);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-500 hover:bg-red-500/10 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Connection
                </button>
              </>
            );
          })()}

          {/* 4. Database Node */}
          {ctxMenu.type === "database" && ctxMenu.connection && ctxMenu.database && (() => {
            const ctxConn = ctxMenu.connection!;
            const db = ctxMenu.database!;
            const sc = ctxMenu.schema;
            const supportsSchema = ctxConn.engine === "postgres" || ctxConn.engine === "mssql";
            if (ctxConn.engine === "redis") {
              return (
                <>
                  <button
                    onClick={() => {
                      setBrowserContext(
                        { connectionId: ctxConn.id, database: db, schema: db, category: "table" },
                        false
                      );
                      openRedisBrowserForDb(ctxConn, db);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" /> Open Key Browser
                  </button>
                  <button
                    onClick={() => {
                      setBrowserContext(
                        { connectionId: ctxConn.id, database: db, schema: db, category: "table" },
                        false
                      );
                      openRedisBrowserForDb(ctxConn, db);
                      window.setTimeout(() => {
                        window.dispatchEvent(
                          new CustomEvent("dba:redis-new-key", {
                            detail: { connectionId: ctxConn.id, database: db },
                          })
                        );
                      }, 50);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-emerald-400" /> New Key...
                  </button>
                  <button
                    onClick={() => {
                      openNewQueryForContext(ctxConn, db);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Terminal className="w-3.5 h-3.5 text-indigo-400" /> Open Redis CLI ({db})
                  </button>
                  <button
                    onClick={() => {
                      openRedisInfoTab(ctxConn);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Server className="w-3.5 h-3.5 text-sky-400" /> Server Info &amp; Overview
                  </button>
                  <button
                    onClick={() => {
                      loadDatabases(ctxConn.id);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Refresh Key Counts
                  </button>
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <button
                    onClick={() => {
                      handleFlushRedisDb(ctxConn, db);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-500 hover:bg-red-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Flush Database (FLUSHDB)...
                  </button>
                </>
              );
            }
            return (
              <>
                <button
                  onClick={() => {
                    openNewQueryForContext(ctxConn, db, sc);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5 text-indigo-400" /> New Query
                </button>
                <button
                  onClick={() => {
                    openCreateDbModal(ctxConn);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5 text-emerald-400" /> New Database...
                </button>
                {supportsSchema && (
                  <button
                    onClick={() => {
                      setPromptModal({
                        mode: "create_schema",
                        connection: ctxConn,
                        database: db,
                      });
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5 text-sky-400" /> New Schema...
                  </button>
                )}
                <button
                  onClick={() => {
                    openNewTableDesigner(ctxConn, db, sc);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Table2 className="w-3.5 h-3.5 text-sky-400" />{" "}
                  {ctxConn.engine === "mongodb" ? "New Collection..." : "New Table..."}
                </button>
                {ctxConn.engine !== "mongodb" && (
                  <>
                    <button
                      onClick={() => {
                        openNewObjectScript(ctxConn, db, sc, "view");
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5 text-purple-400" /> New View...
                    </button>
                    <button
                      onClick={() => {
                        openNewObjectScript(ctxConn, db, sc, "function");
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <FunctionSquare className="w-3.5 h-3.5 text-amber-400" /> New Function / Procedure...
                    </button>
                    <button
                      onClick={() => {
                        openNewObjectScript(ctxConn, db, sc, "trigger");
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Zap className="w-3.5 h-3.5 text-orange-400" /> New Trigger...
                    </button>
                  </>
                )}
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                {ctxConn.engine !== "mongodb" && (
                  <>
                    <button
                      onClick={() => {
                        openTab({
                          kind: "dump_backup",
                          title: `Execute SQL: ${db}`,
                          connectionId: ctxConn.id,
                          database: db,
                          schema: sc,
                          wizardMode: "execute_sql",
                        });
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <FileUp className="w-3.5 h-3.5 text-emerald-400" /> Execute SQL File...
                    </button>
                    <button
                      onClick={() => {
                        openTab({
                          kind: "dump_backup",
                          title: `Dump SQL: ${db}`,
                          connectionId: ctxConn.id,
                          database: db,
                          schema: sc,
                          wizardMode: "dump",
                        });
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <HardDriveDownload className="w-3.5 h-3.5 text-blue-400" /> Dump SQL File...
                    </button>
                    <button
                      onClick={() => {
                        openTab({
                          kind: "er_model",
                          title: `ER Model: ${db}`,
                          connectionId: ctxConn.id,
                          database: db,
                          schema: sc,
                        });
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Network className="w-3.5 h-3.5 text-pink-400" /> Reverse Engineer to ER Model
                    </button>
                  </>
                )}
                <button
                  disabled={!copiedObject}
                  onClick={() => {
                    pasteCopiedObject(ctxConn.id, db, sc ?? db);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5 text-teal-400" />
                  {copiedObject
                    ? `Paste ${formatCopiedObjectsLabel(copiedObject)}`
                    : "Paste Object"}
                </button>
                <button
                  onClick={() => {
                    if (supportsSchema) loadSchemas(ctxConn.id, db);
                    loadObjects(ctxConn.id, db, sc ?? db);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh Objects
                </button>
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  onClick={() => {
                    handleDropDatabase(ctxConn, db);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-500 hover:bg-red-500/10 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Drop Database
                </button>
              </>
            );
          })()}

          {/* 5. Schema Node (PG / MSSQL) */}
          {ctxMenu.type === "schema" && ctxMenu.connection && ctxMenu.database && ctxMenu.schema && (() => {
            const ctxConn = ctxMenu.connection!;
            const db = ctxMenu.database!;
            const sc = ctxMenu.schema!;
            return (
              <>
                <button
                  onClick={() => {
                    openNewQueryForContext(ctxConn, db, sc);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <FileCode2 className="w-3.5 h-3.5 text-indigo-400" /> New Query
                </button>
                <button
                  onClick={() => {
                    setPromptModal({
                      mode: "create_schema",
                      connection: ctxConn,
                      database: db,
                    });
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5 text-sky-400" /> New Schema...
                </button>
                <button
                  onClick={() => {
                    openNewTableDesigner(ctxConn, db, sc);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Table2 className="w-3.5 h-3.5 text-sky-400" /> New Table...
                </button>
                <button
                  onClick={() => {
                    openNewObjectScript(ctxConn, db, sc, "view");
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5 text-purple-400" /> New View...
                </button>
                <button
                  onClick={() => {
                    openNewObjectScript(ctxConn, db, sc, "function");
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <FunctionSquare className="w-3.5 h-3.5 text-amber-400" /> New Function / Procedure...
                </button>
                <button
                  onClick={() => {
                    openNewObjectScript(ctxConn, db, sc, "trigger");
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5 text-orange-400" /> New Trigger...
                </button>
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  disabled={!copiedObject}
                  onClick={() => {
                    pasteCopiedObject(ctxConn.id, db, sc);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5 text-teal-400" />
                  {copiedObject
                    ? `Paste ${formatCopiedObjectsLabel(copiedObject)}`
                    : "Paste Object"}
                </button>
                <button
                  onClick={() => {
                    loadObjects(ctxConn.id, db, sc);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh Objects
                </button>
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  onClick={() => {
                    handleDropSchema(ctxConn, db, sc);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-500 hover:bg-red-500/10 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Drop Schema
                </button>
              </>
            );
          })()}

          {/* 6. Category Node (NEVER shows Drop Database!) */}
          {ctxMenu.type === "category" && ctxMenu.connection && ctxMenu.database && (() => {
            const ctxConn = ctxMenu.connection!;
            const db = ctxMenu.database!;
            const sc = ctxMenu.schema;
            const catId = ctxMenu.categoryId;
            return (
              <>
                {(catId === "table" || catId === "collection") && (
                  <>
                    <button
                      onClick={() => {
                        openNewTableDesigner(ctxConn, db, sc);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-emerald-400" />{" "}
                      {catId === "collection" ? "New Collection..." : "New Table..."}
                    </button>
                    <button
                      onClick={() => {
                        openTab({
                          kind: "import_export",
                          title: `Import: ${db}`,
                          connectionId: ctxConn.id,
                          database: db,
                          schema: sc,
                          wizardMode: "import",
                        });
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-emerald-400" /> Import Wizard...
                    </button>
                  </>
                )}
                {catId === "view" && (
                  <button
                    onClick={() => {
                      openNewObjectScript(ctxConn, db, sc, "view");
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-purple-400" /> New View...
                  </button>
                )}
                {catId === "function" && (
                  <>
                    <button
                      onClick={() => {
                        openNewObjectScript(ctxConn, db, sc, "function");
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-amber-400" /> New Function...
                    </button>
                    <button
                      onClick={() => {
                        openNewObjectScript(ctxConn, db, sc, "procedure");
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-amber-400" /> New Procedure...
                    </button>
                  </>
                )}
                {catId === "trigger" && (
                  <button
                    onClick={() => {
                      openNewObjectScript(ctxConn, db, sc, "trigger");
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-orange-400" /> New Trigger...
                  </button>
                )}
                {catId === "query" && (
                  <button
                    onClick={() => {
                      openNewQueryForContext(ctxConn, db, sc);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-indigo-400" /> New Query
                  </button>
                )}
                {catId !== "query" && (
                  <button
                    disabled={!copiedObject}
                    onClick={() => {
                      pasteCopiedObject(ctxConn.id, db, sc ?? db);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 text-teal-400" />
                    {copiedObject
                    ? `Paste ${formatCopiedObjectsLabel(copiedObject)}`
                    : "Paste Object"}
                  </button>
                )}
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  onClick={() => {
                    if (catId === "query") {
                      refreshSavedQueries();
                    } else {
                      loadObjects(ctxConn.id, db, sc ?? db);
                    }
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh
                </button>
              </>
            );
          })()}

          {/* 7. Object Item (Table / Collection / View / Function / Procedure / Trigger / Other) */}
          {ctxMenu.type === "object" && ctxMenu.object && ctxMenu.connection && ctxMenu.database && (() => {
            const ctxConn = ctxMenu.connection!;
            const ctxObj = ctxMenu.object!;
            const db = ctxMenu.database!;
            const sc = ctxMenu.schema;
            const resolvedSchema = sc ?? db;
            const scopeKey = `${ctxConn.id}::${db}::${resolvedSchema}`;
            const ctxObjNodeKey = `obj:${scopeKey}:${ctxObj.kind}:${ctxObj.name}`;
            const scopeObjects = objectsByKey[scopeKey] ?? [];
            const multiTargets =
              selectedObjScope?.objKey === scopeKey &&
              selectedObjKeys.has(ctxObjNodeKey) &&
              selectedObjKeys.size > 1
                ? scopeObjects.filter((o) =>
                    selectedObjKeys.has(`obj:${scopeKey}:${o.kind}:${o.name}`)
                  )
                : null;

            if (multiTargets && multiTargets.length > 1) {
              return (
                <>
                  <div className="px-3 py-1 text-[0.7rem] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    {multiTargets.length} Objects Selected
                  </div>
                  <button
                    onClick={() => {
                      const payload = {
                        connectionId: ctxConn.id,
                        database: db,
                        schema: resolvedSchema,
                        objects: multiTargets,
                      };
                      setCopiedObject(payload);
                      addLog(
                        "info",
                        `Copied ${formatCopiedObjectsLabel(payload)} — paste into any target database`,
                        undefined,
                        true
                      );
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-teal-400" /> Copy {multiTargets.length} Objects
                  </button>
                  {copiedObject && (
                    <button
                      onClick={() => {
                        pasteCopiedObject(ctxConn.id, db, resolvedSchema);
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
                      await navigator.clipboard.writeText(
                        multiTargets.map((o) => o.name).join("\n")
                      );
                      addLog(
                        "info",
                        `Copied ${multiTargets.length} object names`,
                        undefined,
                        true
                      );
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-zinc-400" /> Copy {multiTargets.length} Names
                  </button>
                  {ctxConn.engine !== "mongodb" && (
                    <button
                      onClick={() => {
                        handleCopyMultipleDdls(ctxConn, db, sc, multiTargets);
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
                      handleDropMultipleObjects(ctxConn, db, sc, multiTargets);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-500 hover:bg-red-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Drop {multiTargets.length} Objects
                  </button>
                </>
              );
            }

            const isTableLike = ctxObj.kind === "table" || ctxObj.kind === "collection";
            const isViewLike = ctxObj.kind === "view" || ctxObj.kind === "materialized_view";
            const isRoutine = ctxObj.kind === "function" || ctxObj.kind === "procedure";
            const isTrigger = ctxObj.kind === "trigger";

            return (
              <>
                {/* Table / Collection */}
                {isTableLike && (
                  <>
                    <button
                      onClick={() => {
                        handleOpenObject(ctxConn, db, sc, ctxObj);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Table2 className="w-3.5 h-3.5 text-sky-400" />{" "}
                      {ctxConn.engine === "mongodb" ? "Open Collection" : "Open Table"}
                    </button>
                    {ctxConn.engine === "mongodb" ? (
                      <>
                        <button
                          onClick={() => {
                            openTab({
                              kind: "mongo_designer",
                              title: `Design: ${ctxObj.name}`,
                              connectionId: ctxConn.id,
                              database: db,
                              collection: ctxObj.name,
                            });
                            setCtxMenu(null);
                          }}
                          className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                        >
                          <Wrench className="w-3.5 h-3.5 text-amber-400" /> Indexes &amp; Validation
                        </button>
                        <button
                          onClick={() => {
                            openTab({
                              kind: "mongo_query",
                              title: `Pipeline: ${ctxObj.name}`,
                              connectionId: ctxConn.id,
                              database: db,
                              collection: ctxObj.name,
                              mongoMode: "pipeline",
                            });
                            setCtxMenu(null);
                          }}
                          className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                        >
                          <Layers className="w-3.5 h-3.5 text-emerald-400" /> Aggregation Pipeline
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() => {
                          openTab({
                            kind: "designer",
                            title: `Design: ${ctxObj.name}`,
                            connectionId: ctxConn.id,
                            database: db,
                            schema: sc,
                            table: ctxObj.name,
                            isNewTable: false,
                          });
                          setCtxMenu(null);
                        }}
                        className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        <Wrench className="w-3.5 h-3.5 text-amber-400" /> Design Table
                      </button>
                    )}
                    <button
                      onClick={() => {
                        openNewTableDesigner(ctxConn, db, sc);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-emerald-400" />{" "}
                      {ctxConn.engine === "mongodb" ? "New Collection..." : "New Table..."}
                    </button>
                    <div className="my-1 border-t border-[var(--border-subtle)]" />
                    <button
                      onClick={() => {
                        setPromptModal({
                          mode: "rename_table",
                          connection: ctxConn,
                          database: db,
                          schema: sc,
                          tableName: ctxObj.name,
                        });
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />{" "}
                      {ctxConn.engine === "mongodb" ? "Rename Collection..." : "Rename Table..."}
                    </button>
                    <button
                      onClick={() => {
                        setPromptModal({
                          mode: "duplicate_table",
                          connection: ctxConn,
                          database: db,
                          schema: sc,
                          tableName: ctxObj.name,
                        });
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5 text-sky-400" />{" "}
                      {ctxConn.engine === "mongodb" ? "Duplicate Collection..." : "Duplicate Table..."}
                    </button>
                    <button
                      onClick={() => {
                        handleTruncate(ctxConn, db, sc, ctxObj.name);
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
                          title: `Import: ${ctxObj.name}`,
                          connectionId: ctxConn.id,
                          database: db,
                          schema: sc,
                          table: ctxObj.name,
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
                          title: `Export: ${ctxObj.name}`,
                          connectionId: ctxConn.id,
                          database: db,
                          schema: sc,
                          table: ctxObj.name,
                          wizardMode: "export",
                        });
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-indigo-400" /> Export Wizard...
                    </button>
                    {ctxConn.engine !== "mongodb" && (
                      <button
                        onClick={() => {
                          openTab({
                            kind: "dump_backup",
                            title: `Dump: ${ctxObj.name}`,
                            connectionId: ctxConn.id,
                            database: db,
                            schema: sc,
                            table: ctxObj.name,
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

                {/* View / Materialized View */}
                {isViewLike && (
                  <>
                    <button
                      onClick={() => {
                        handleOpenObject(ctxConn, db, sc, ctxObj);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5 text-purple-400" /> Open View Data
                    </button>
                    {ctxConn.engine !== "mongodb" && (
                      <>
                        <button
                          onClick={() => {
                            openObjectDdlInEditor(ctxConn, db, sc, ctxObj);
                            setCtxMenu(null);
                          }}
                          className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                        >
                          <Wrench className="w-3.5 h-3.5 text-amber-400" /> Design View
                        </button>
                        <button
                          onClick={() => {
                            openNewObjectScript(ctxConn, db, sc, "view");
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

                {/* Function / Procedure */}
                {isRoutine && (
                  <>
                    <button
                      onClick={() => {
                        openExecuteRoutineModal({
                          connectionId: ctxConn.id,
                          database: db,
                          schema: sc,
                          name: ctxObj.name,
                          kind: ctxObj.kind === "procedure" ? "procedure" : "function",
                        });
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 text-emerald-400" /> Execute / Call...
                    </button>
                    <button
                      onClick={() => {
                        openObjectDdlInEditor(ctxConn, db, sc, ctxObj);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5 text-amber-400" /> Design / Edit
                    </button>
                    <button
                      onClick={() => {
                        openNewObjectScript(ctxConn, db, sc, "function");
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-amber-400" /> New Function...
                    </button>
                    <button
                      onClick={() => {
                        openNewObjectScript(ctxConn, db, sc, "procedure");
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-amber-400" /> New Procedure...
                    </button>
                  </>
                )}

                {/* Trigger */}
                {isTrigger && (
                  <>
                    <button
                      onClick={() => {
                        openObjectDdlInEditor(ctxConn, db, sc, ctxObj);
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5 text-orange-400" /> Design / Edit Trigger
                    </button>
                    <button
                      onClick={() => {
                        openNewObjectScript(ctxConn, db, sc, "trigger");
                        setCtxMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-orange-400" /> New Trigger...
                    </button>
                  </>
                )}

                {/* Other secondary objects */}
                {!isTableLike && !isViewLike && !isRoutine && !isTrigger && (
                  <button
                    onClick={() => {
                      openObjectDdlInEditor(ctxConn, db, sc, ctxObj);
                      setCtxMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-sky-400" /> View SQL
                  </button>
                )}

                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  onClick={() => {
                    setCopiedObject({
                      connectionId: ctxConn.id,
                      database: db,
                      schema: sc ?? db,
                      objects: [ctxObj],
                    });
                    addLog(
                      "info",
                      `Copied ${ctxObj.kind} "${ctxObj.name}" — paste into any target database`,
                      undefined,
                      true
                    );
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-teal-400" /> Copy Object
                </button>
                {copiedObject && (
                  <button
                    onClick={() => {
                      pasteCopiedObject(ctxConn.id, db, sc ?? db);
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
                    await navigator.clipboard.writeText(ctxObj.name);
                    addLog("info", `Copied name "${ctxObj.name}"`, undefined, true);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-zinc-400" /> Copy Name
                </button>
                {ctxConn.engine !== "mongodb" && (
                  <button
                    onClick={() => {
                      handleCopyDdl(ctxConn, db, sc, ctxObj);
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
                    handleDropObject(ctxConn, db, sc, ctxObj);
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-red-500 hover:bg-red-500/10 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Drop {ctxObj.kind.replace("_", " ")}
                </button>
              </>
            );
          })()}
        </ContextMenu>
      )}

      {/* Inline Prompt Modal (Rename Table / Duplicate Table / New Schema) */}
      {promptModal && (
        <InputPromptModal
          open={true}
          title={
            promptModal.mode === "rename_table"
              ? `Rename ${promptModal.connection.engine === "mongodb" ? "Collection" : "Table"}`
              : promptModal.mode === "duplicate_table"
              ? `Duplicate ${promptModal.connection.engine === "mongodb" ? "Collection" : "Table"}`
              : "New Schema"
          }
          subtitle={`${promptModal.connection.name} / ${promptModal.database}${
            promptModal.schema && promptModal.schema !== promptModal.database
              ? `.${promptModal.schema}`
              : ""
          }`}
          label={
            promptModal.mode === "create_schema"
              ? "Schema Name"
              : promptModal.mode === "rename_table"
              ? "New Name"
              : "Target Name"
          }
          initialValue={
            promptModal.mode === "rename_table"
              ? promptModal.tableName ?? ""
              : promptModal.mode === "duplicate_table"
              ? `${promptModal.tableName ?? "table"}_copy`
              : ""
          }
          placeholder={
            promptModal.mode === "create_schema" ? "e.g. analytics" : "e.g. users_v2"
          }
          confirmLabel={
            promptModal.mode === "rename_table"
              ? "Rename"
              : promptModal.mode === "duplicate_table"
              ? "Duplicate"
              : "Create Schema"
          }
          checkboxLabel={
            promptModal.mode === "duplicate_table" ? "Copy data rows" : undefined
          }
          initialCheckbox={true}
          onClose={() => setPromptModal(null)}
          onSubmit={handlePromptModalSubmit}
        />
      )}

      {/* Create Database Modal */}
      <Dialog
        open={Boolean(createDbModal)}
        onOpenChange={(open) => {
          if (!open && !createDbModal?.submitting) {
            setCreateDbModal(null);
          }
        }}
      >
        {createDbModal && (
          <DialogContent className="max-w-md p-0">
            <form onSubmit={handleCreateDatabase} className="flex flex-col">
              <DialogHeader>
                <div className="flex items-center gap-2.5">
                  <EngineIcon
                    engine={createDbModal.connection.engine}
                    connected
                    size="md"
                  />
                  <div>
                    <DialogTitle>New Database</DialogTitle>
                    <DialogDescription>
                      {createDbModal.connection.name} (
                      {createDbModal.connection.engine.toUpperCase()})
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              <DialogBody className="space-y-3.5">
                <div className="space-y-1.5">
                  <Label htmlFor="create-db-name">Database Name</Label>
                  <Input
                    id="create-db-name"
                    autoFocus
                    inputSize="md"
                    mono
                    value={createDbModal.name}
                    onChange={(e) =>
                      setCreateDbModal((prev) =>
                        prev
                          ? { ...prev, name: e.target.value, error: null }
                          : null
                      )
                    }
                    placeholder="e.g. my_app_db"
                  />
                </div>

                {createDbModal.connection.engine === "mysql" && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>Character Set</Label>
                      <Combobox
                        size="md"
                        options={MYSQL_CHARSET_OPTIONS}
                        value={createDbModal.charset}
                        onValueChange={(cs) => {
                          const defaultCol =
                            MYSQL_COLLATIONS_BY_CHARSET[cs]?.[0]?.value ?? "";
                          setCreateDbModal((prev) =>
                            prev
                              ? { ...prev, charset: cs, collation: defaultCol }
                              : null
                          );
                        }}
                        placeholder="Server Default"
                        searchPlaceholder="Search charset..."
                        emptyText="No matching charset."
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Collation</Label>
                      <Combobox
                        size="md"
                        options={
                          MYSQL_COLLATIONS_BY_CHARSET[createDbModal.charset] ??
                          []
                        }
                        value={createDbModal.collation}
                        onValueChange={(col) =>
                          setCreateDbModal((prev) =>
                            prev ? { ...prev, collation: col } : null
                          )
                        }
                        allowCustomValue
                        placeholder="utf8mb4_unicode_ci"
                        searchPlaceholder="Search or type collation..."
                        emptyText="Type a custom collation..."
                      />
                    </div>
                  </div>
                )}

                {createDbModal.connection.engine === "postgres" && (
                  <div className="space-y-1.5">
                    <Label>Encoding</Label>
                    <Select
                      value={createDbModal.charset || "__default__"}
                      onValueChange={(val) =>
                        setCreateDbModal((prev) =>
                          prev
                            ? {
                                ...prev,
                                charset: val === "__default__" ? "" : val,
                              }
                            : null
                        )
                      }
                    >
                      <SelectTrigger size="md">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__default__">
                          Server Default
                        </SelectItem>
                        <SelectItem value="UTF8">UTF8</SelectItem>
                        <SelectItem value="SQL_ASCII">SQL_ASCII</SelectItem>
                        <SelectItem value="LATIN1">LATIN1</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {createDbModal.connection.engine === "mssql" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="create-db-mssql-collation">
                      Collation (optional)
                    </Label>
                    <Input
                      id="create-db-mssql-collation"
                      inputSize="md"
                      mono
                      value={createDbModal.collation}
                      onChange={(e) =>
                        setCreateDbModal((prev) =>
                          prev ? { ...prev, collation: e.target.value } : null
                        )
                      }
                      placeholder="e.g. SQL_Latin1_General_CP1_CI_AS"
                    />
                  </div>
                )}

                {createDbModal.connection.engine === "mongodb" && (
                  <p className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    MongoDB materializes databases lazily. An initial{" "}
                    <code className="font-mono text-[var(--text-primary)]">
                      _init
                    </code>{" "}
                    collection will be created so the database appears
                    immediately.
                  </p>
                )}

                {createDbModal.connection.engine !== "mongodb" &&
                  createDbModal.name.trim() && (
                    <CodePreview
                      title="SQL Preview"
                      language="sql"
                      maxHeightClassName="max-h-28"
                      code={
                        createDbModal.connection.engine === "mysql"
                          ? `CREATE DATABASE \`${createDbModal.name.trim()}\`${
                              createDbModal.charset
                                ? ` CHARACTER SET ${createDbModal.charset}`
                                : ""
                            }${
                              createDbModal.collation
                                ? ` COLLATE ${createDbModal.collation}`
                                : ""
                            };`
                          : createDbModal.connection.engine === "postgres"
                            ? `CREATE DATABASE "${createDbModal.name.trim()}"${
                                createDbModal.charset
                                  ? ` WITH ENCODING '${createDbModal.charset}'`
                                  : ""
                              };`
                            : `CREATE DATABASE [${createDbModal.name.trim()}]${
                                createDbModal.collation
                                  ? ` COLLATE ${createDbModal.collation}`
                                  : ""
                              };`
                      }
                    />
                  )}

                {createDbModal.error && (
                  <div className="rounded-[var(--radius-sm)] border border-[var(--status-danger)]/30 bg-[var(--status-danger-subtle)] px-3 py-2 text-xs text-[var(--status-danger-text)]">
                    {createDbModal.error}
                  </div>
                )}
              </DialogBody>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  disabled={createDbModal.submitting}
                  onClick={() => setCreateDbModal(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="default"
                  size="md"
                  loading={createDbModal.submitting}
                  disabled={
                    createDbModal.submitting || !createDbModal.name.trim()
                  }
                >
                  {createDbModal.submitting ? "Creating..." : "Create Database"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>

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
          connectionName={
            connections.find((c) => c.id === queryModal.query.connectionId)?.name ?? null
          }
          databaseName={queryModal.query.database ?? null}
          existingNames={savedQueries
            .filter(
              (sq) =>
                sq.path !== queryModal.query.path &&
                (sq.connectionId ?? "") === (queryModal.query.connectionId ?? "") &&
                (sq.database ?? "") === (queryModal.query.database ?? "")
            )
            .map((sq) => sq.name)}
          allowOverwrite={false}
          onClose={() => setQueryModal(null)}
          onSubmit={handleSavedQueryModalSubmit}
        />
      )}
    </aside>
  );
};
