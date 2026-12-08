import { create } from "zustand";
import type { Update } from "@tauri-apps/plugin-updater";
import { api, formatApiError } from "../lib/tauri";
import {
  checkAppUpdate,
  downloadAndInstallUpdate,
  formatUpdaterError,
  getCurrentAppVersion,
  getSkippedUpdateVersion,
  relaunchAfterUpdate,
  setSkippedUpdateVersion,
  type UpdateDownloadProgress,
} from "../lib/updater";
import type {
  CodeSnippet,
  ConnectionProfile,
  DatabaseInfo,
  DatabaseObject,
  DbEngine,
  FilterCondition,
  QueryHistoryEntry,
  RedisDatabaseInfo,
  RedisKeyDetail,
  SavedQuery,
  SchemaInfo,
  TableMetadata,
} from "../types/dba";

export type ThemeMode = "dark" | "light" | "system";
export type SplitMode = "none" | "horizontal" | "vertical";
export type TabKind =
  | "objects"
  | "table"
  | "query"
  | "designer"
  | "object_designer"
  | "mongo_collection"
  | "mongo_query"
  | "mongo_designer"
  | "redis_browser"
  | "redis_console"
  | "redis_info"
  | "import_export"
  | "dump_backup"
  | "data_transfer"
  | "sync"
  | "er_model"
  | "query_builder"
  | "automation"
  | "charts"
  | "data_gen";

export interface BrowserContext {
  connectionId: string | null;
  database: string | null;
  schema: string | null;
  category: "all" | "table" | "view" | "function" | "trigger" | "query";
}

export const hasActiveDbContext = (
  browserContext: Pick<BrowserContext, "connectionId" | "database">,
  connectedIds: Set<string>
): boolean =>
  Boolean(
    browserContext.connectionId &&
      browserContext.database &&
      connectedIds.has(browserContext.connectionId)
  );

export interface CopiedDbObject {
  connectionId: string;
  database: string;
  schema: string | null;
  objects: DatabaseObject[];
}

export const formatCopiedObjectsLabel = (copied: CopiedDbObject): string => {
  if (copied.objects.length === 1) {
    return `"${copied.objects[0].name}"`;
  }
  const kinds = new Set(copied.objects.map((o) => o.kind));
  if (kinds.size === 1) {
    const kindLabel = copied.objects[0].kind.replace("_", " ");
    return `${copied.objects.length} ${kindLabel}s`;
  }
  return `${copied.objects.length} objects`;
};

export interface WorkbenchTab {
  id: string;
  kind: TabKind;
  title: string;
  connectionId?: string;
  database?: string;
  schema?: string;
  table?: string;
  collection?: string;
  sql?: string;
  savedQueryPath?: string;
  mongoMode?: "mql" | "pipeline";
  redisMode?: "repl" | "script";
  redisInitialKey?: string;
  wizardMode?:
    | "export"
    | "import"
    | "dump"
    | "execute_sql"
    | "native_cli"
    | "structure_sync"
    | "data_sync";
  isNewTable?: boolean;
  objectKind?: "function" | "procedure" | "trigger" | "view" | "materialized_view";
  objectName?: string;
  isNewObject?: boolean;
  initialFilters?: FilterCondition[];
  dirty?: boolean;
}

export interface ConsoleLogEntry {
  id: string;
  timestamp: string;
  level: "info" | "success" | "warn" | "error";
  message: string;
  sql?: string;
}

export interface InspectedCell {
  column: string;
  dataType: string;
  value: unknown;
}

export interface InspectedObjectInfo {
  connectionId: string;
  database: string;
  schema?: string | null;
  object: DatabaseObject;
  tableMeta?: TableMetadata | null;
  ddl?: string | null;
  loading?: boolean;
}

export interface SafetyModalState {
  open: boolean;
  title: string;
  warnings: string[];
  sqlPreview: string;
  onConfirm: () => void;
}

export interface UnsavedCloseModalState {
  title: string;
  message: string;
  dirtyTabTitles: string[];
  onConfirm: () => void;
}

export interface ExecuteRoutineModalState {
  connectionId: string;
  database?: string;
  schema?: string;
  name: string;
  kind: "function" | "procedure";
}

export interface InputPromptModalState {
  title: string;
  subtitle?: string;
  label: string;
  initialValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  checkboxLabel?: string;
  initialCheckbox?: boolean;
  onSubmit: (value: string, checked: boolean) => Promise<void> | void;
}

export type AppUpdateStatus =
  | "idle"
  | "checking"
  | "up_to_date"
  | "available"
  | "downloading"
  | "installing"
  | "ready_to_restart"
  | "error";

interface WorkbenchStore {
  // Theme & Layout
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  uiFontSize: number;
  setUiFontSize: (px: number) => void;
  leftSidebarOpen: boolean;
  rightInspectorOpen: boolean;
  bottomDrawerOpen: boolean;
  bottomDrawerTab: "console" | "history";
  leftSidebarWidth: number;
  rightInspectorWidth: number;
  bottomDrawerHeight: number;
  setLeftSidebarWidth: (px: number) => void;
  setRightInspectorWidth: (px: number) => void;
  setBottomDrawerHeight: (px: number) => void;
  splitMode: SplitMode;
  toggleLeftSidebar: () => void;
  toggleRightInspector: () => void;
  toggleBottomDrawer: () => void;
  setBottomDrawerTab: (tab: "console" | "history") => void;
  setSplitMode: (mode: SplitMode) => void;

  // Connections & Tree Cache
  connections: ConnectionProfile[];
  connectedIds: Set<string>;
  connectingIds: Set<string>;
  databasesByConn: Record<string, DatabaseInfo[]>;
  redisDatabasesByConn: Record<string, RedisDatabaseInfo[]>;
  schemasByConnDb: Record<string, SchemaInfo[]>;
  objectsByKey: Record<string, DatabaseObject[]>;
  activeConnectionId: string | null;
  setActiveConnectionId: (id: string | null) => void;
  browserContext: BrowserContext;
  setBrowserContext: (patch: Partial<BrowserContext>, focusObjectsTab?: boolean) => void;
  copiedObject: CopiedDbObject | null;
  setCopiedObject: (item: CopiedDbObject | null) => void;
  pasteCopiedObject: (
    targetConnectionId: string,
    targetDatabase: string,
    targetSchema: string | null,
    confirmedProduction?: boolean
  ) => Promise<void>;

  // Tabs
  tabs: WorkbenchTab[];
  activeTabId: string | null;
  secondaryTabId: string | null;
  openTab: (tab: Omit<WorkbenchTab, "id"> & { id?: string }) => string;
  closeTab: (id: string) => void;
  requestCloseTab: (id: string) => void;
  reorderTabs: (fromId: string, toIndex: number) => void;
  closeOtherTabs: (keepId: string) => void;
  requestCloseOtherTabs: (keepId: string) => void;
  closeTabsToRight: (id: string) => void;
  requestCloseTabsToRight: (id: string) => void;
  closeAllTabs: () => void;
  requestCloseAllTabs: () => void;
  setActiveTab: (id: string) => void;
  setSecondaryTab: (id: string | null) => void;
  updateTab: (id: string, patch: Partial<WorkbenchTab>) => void;

  // Inspector & Drawer
  inspectedCell: InspectedCell | null;
  setInspectedCell: (cell: InspectedCell | null) => void;
  inspectedTableMeta: TableMetadata | null;
  setInspectedTableMeta: (meta: TableMetadata | null) => void;
  inspectedRedisKey: { connectionId: string; detail: RedisKeyDetail } | null;
  setInspectedRedisKey: (
    info: { connectionId: string; detail: RedisKeyDetail } | null
  ) => void;
  inspectedObject: InspectedObjectInfo | null;
  setInspectedObject: (info: InspectedObjectInfo | null) => void;
  inspectDatabaseObject: (
    connectionId: string,
    database: string,
    schema: string | null | undefined,
    object: DatabaseObject
  ) => Promise<void>;
  consoleLogs: ConsoleLogEntry[];
  toasts: ConsoleLogEntry[];
  activities: { id: string; label: string; startedAt: number }[];
  startActivity: (label: string) => string;
  endActivity: (id: string) => void;
  runActivity: <T>(label: string, fn: () => Promise<T>) => Promise<T>;
  addLog: (
    level: ConsoleLogEntry["level"],
    message: string,
    sql?: string,
    showToast?: boolean
  ) => void;
  dismissToast: (id: string) => void;
  clearLogs: () => void;

  // History, Saved Queries, Snippets
  queryHistory: QueryHistoryEntry[];
  savedQueries: SavedQuery[];
  snippets: CodeSnippet[];
  refreshHistory: (search?: string) => Promise<void>;
  refreshSavedQueries: () => Promise<void>;
  refreshSnippets: () => Promise<void>;

  // Modals
  connectionModalOpen: boolean;
  editingConnection: ConnectionProfile | null;
  initialConnectionEngine: DbEngine | null;
  openConnectionModal: (
    profile?: ConnectionProfile | null,
    initialEngine?: DbEngine | null
  ) => void;
  closeConnectionModal: () => void;

  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;

  safetyModal: SafetyModalState | null;
  openSafetyModal: (modal: Omit<SafetyModalState, "open">) => void;
  closeSafetyModal: () => void;

  unsavedCloseModal: UnsavedCloseModalState | null;
  closeUnsavedCloseModal: () => void;

  executeRoutineModal: ExecuteRoutineModalState | null;
  openExecuteRoutineModal: (modal: ExecuteRoutineModalState) => void;
  closeExecuteRoutineModal: () => void;

  inputPromptModal: InputPromptModalState | null;
  openInputPromptModal: (modal: InputPromptModalState) => void;
  closeInputPromptModal: () => void;

  // Software Updater
  appVersion: string;
  updateModalOpen: boolean;
  updateStatus: AppUpdateStatus;
  availableUpdate: Update | null;
  updateProgress: UpdateDownloadProgress | null;
  updateError: string | null;
  setUpdateModalOpen: (open: boolean) => void;
  checkForUpdates: (silent?: boolean) => Promise<void>;
  installAvailableUpdate: () => Promise<void>;
  skipAvailableUpdate: () => void;
  relaunchAppForUpdate: () => Promise<void>;

  // Async Actions
  bootstrap: () => Promise<void>;
  refreshConnections: () => Promise<void>;
  connectTo: (connectionId: string) => Promise<boolean>;
  disconnectFrom: (connectionId: string) => Promise<void>;
  loadDatabases: (connectionId: string) => Promise<DatabaseInfo[]>;
  loadSchemas: (connectionId: string, database: string) => Promise<SchemaInfo[]>;
  loadObjects: (
    connectionId: string,
    database: string,
    schema?: string
  ) => Promise<DatabaseObject[]>;
  persistOpenQueryTabs: () => void;
}

const makeId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const readClampedNumber = (key: string, fallback: number, min: number, max: number): number => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  } catch {
    return fallback;
  }
};

const readBool = (key: string, fallback: boolean): boolean => {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === "true";
  } catch {
    return fallback;
  }
};

let persistRecoveryTimer: number | null = null;
const inFlightConnects = new Map<string, Promise<boolean>>();

export const useWorkbenchStore = create<WorkbenchStore>((set, get) => ({
  theme: (localStorage.getItem("dv_theme") as ThemeMode) || "dark",
  setTheme: (theme) => {
    localStorage.setItem("dv_theme", theme);
    set({ theme });
  },
  uiFontSize: readClampedNumber("dv_font_size", 14, 12, 22),
  setUiFontSize: (px) => {
    const clamped = Math.max(12, Math.min(22, px));
    localStorage.setItem("dv_font_size", String(clamped));
    set({ uiFontSize: clamped });
  },
  leftSidebarOpen: true,
  rightInspectorOpen: readBool("dv_right_inspector_open", false),
  bottomDrawerOpen: false,
  bottomDrawerTab: "console",
  leftSidebarWidth: readClampedNumber("dv_left_sidebar_width", 256, 180, 520),
  rightInspectorWidth: readClampedNumber("dv_right_inspector_width", 300, 240, 560),
  bottomDrawerHeight: readClampedNumber("dv_bottom_drawer_height", 208, 120, 500),
  setLeftSidebarWidth: (px) => {
    const clamped = Math.max(180, Math.min(520, Math.round(px)));
    localStorage.setItem("dv_left_sidebar_width", String(clamped));
    set({ leftSidebarWidth: clamped });
  },
  setRightInspectorWidth: (px) => {
    const clamped = Math.max(240, Math.min(560, Math.round(px)));
    localStorage.setItem("dv_right_inspector_width", String(clamped));
    set({ rightInspectorWidth: clamped });
  },
  setBottomDrawerHeight: (px) => {
    const clamped = Math.max(120, Math.min(500, Math.round(px)));
    localStorage.setItem("dv_bottom_drawer_height", String(clamped));
    set({ bottomDrawerHeight: clamped });
  },
  splitMode: "none",
  toggleLeftSidebar: () => set((s) => ({ leftSidebarOpen: !s.leftSidebarOpen })),
  toggleRightInspector: () =>
    set((s) => {
      const next = !s.rightInspectorOpen;
      localStorage.setItem("dv_right_inspector_open", String(next));
      return { rightInspectorOpen: next };
    }),
  toggleBottomDrawer: () =>
    set((s) => ({ bottomDrawerOpen: !s.bottomDrawerOpen })),
  setBottomDrawerTab: (tab) => set({ bottomDrawerTab: tab, bottomDrawerOpen: true }),
  setSplitMode: (splitMode) =>
    set((s) => {
      if (splitMode === "none") return { splitMode, secondaryTabId: null };
      const other = s.tabs.find((t) => t.id !== s.activeTabId)?.id ?? s.activeTabId;
      return { splitMode, secondaryTabId: other };
    }),

  connections: [],
  connectedIds: new Set(),
  connectingIds: new Set(),
  databasesByConn: {},
  redisDatabasesByConn: {},
  schemasByConnDb: {},
  objectsByKey: {},
  activeConnectionId: null,
  setActiveConnectionId: (id) => set({ activeConnectionId: id }),
  browserContext: {
    connectionId: null,
    database: null,
    schema: null,
    category: "table",
  },
  setBrowserContext: (patch, focusObjectsTab = true) =>
    set((s) => ({
      browserContext: { ...s.browserContext, ...patch },
      activeConnectionId:
        patch.connectionId !== undefined ? patch.connectionId : s.activeConnectionId,
      activeTabId: focusObjectsTab ? "objects" : s.activeTabId,
    })),

  copiedObject: null,
  setCopiedObject: (copiedObject) => set({ copiedObject }),
  pasteCopiedObject: async (
    targetConnectionId,
    targetDatabase,
    targetSchema,
    confirmedProduction = false
  ) => {
    const state = get();
    const copied = state.copiedObject;
    if (!copied || copied.objects.length === 0) return;

    const tgtConn = state.connections.find((c) => c.id === targetConnectionId);
    const srcConn = state.connections.find((c) => c.id === copied.connectionId);
    if (!tgtConn || !srcConn) return;

    const sameLocation =
      copied.connectionId === targetConnectionId &&
      copied.database === targetDatabase &&
      (copied.schema ?? copied.database) === (targetSchema ?? targetDatabase);

    // Single table/collection pasted into the exact same location -> prompt for duplicate name
    if (copied.objects.length === 1) {
      const single = copied.objects[0];
      const isTable = single.kind === "table" || single.kind === "collection";
      if (isTable && sameLocation) {
        if (tgtConn.readOnly) {
          state.addLog(
            "error",
            `Connection "${tgtConn.name}" is in Read-Only Mode. Paste is blocked.`
          );
          return;
        }
        const isCollection = single.kind === "collection";
        const kindLabel = isCollection ? "Collection" : "Table";
        const subtitleSchema =
          targetSchema && targetSchema !== targetDatabase ? `.${targetSchema}` : "";

        state.openInputPromptModal({
          title: `Paste ${kindLabel}`,
          subtitle: `${tgtConn.name} / ${targetDatabase}${subtitleSchema}`,
          label: `Target ${kindLabel} Name`,
          initialValue: `${single.name}_copy`,
          placeholder: isCollection ? "e.g. users_copy" : "e.g. users_copy",
          confirmLabel: "Paste",
          checkboxLabel: isCollection ? "Copy documents" : "Copy data rows",
          initialCheckbox: true,
          onSubmit: async (targetName, withData) => {
            const runPasteDup = async (confirmedProd: boolean) => {
              await api.duplicateTable(
                targetConnectionId,
                single.name,
                targetName,
                withData,
                targetDatabase,
                targetSchema ?? undefined,
                confirmedProd
              );
              get().addLog(
                "success",
                `Pasted ${kindLabel.toLowerCase()} "${single.name}" as "${targetName}"`,
                undefined,
                true
              );
              await get().loadObjects(
                targetConnectionId,
                targetDatabase,
                targetSchema ?? targetDatabase
              );
            };

            if (tgtConn.environment === "production") {
              get().openSafetyModal({
                title: `Paste ${kindLabel} "${single.name}" on PRODUCTION`,
                warnings: [
                  `Duplicating ${kindLabel.toLowerCase()} "${single.name}" -> "${targetName}" on PRODUCTION "${tgtConn.name}".`,
                ],
                sqlPreview: `-- Paste ${single.name} -> ${targetName}`,
                onConfirm: () => {
                  void runPasteDup(true).catch((err) => {
                    get().addLog("error", `Paste failed: ${formatApiError(err)}`);
                  });
                },
              });
              return;
            }

            try {
              await runPasteDup(false);
            } catch (err) {
              const msg = formatApiError(err);
              get().addLog("error", `Paste failed: ${msg}`);
              throw new Error(msg);
            }
          },
        });
        return;
      }
    }

    const copiedLabel = formatCopiedObjectsLabel(copied);

    if (tgtConn.environment === "production" && !confirmedProduction) {
      const previewList = copied.objects
        .slice(0, 12)
        .map((o) => `PASTE ${o.kind.toUpperCase()} ${o.name} -> ${targetDatabase}`)
        .join("\n");
      const moreSuffix =
        copied.objects.length > 12
          ? `\n-- ... and ${copied.objects.length - 12} more object(s)`
          : "";

      state.openSafetyModal({
        title: `Paste ${copiedLabel} to PRODUCTION`,
        warnings: [
          `Target connection "${tgtConn.name}" is marked PRODUCTION!`,
          `Copy ${copiedLabel} from ${srcConn.name}/${copied.database} to ${tgtConn.name}/${targetDatabase}.`,
        ],
        sqlPreview: `${previewList}${moreSuffix}`,
        onConfirm: () => {
          state.pasteCopiedObject(
            targetConnectionId,
            targetDatabase,
            targetSchema,
            true
          );
        },
      });
      return;
    }

    const tableObjects = copied.objects.filter(
      (o) => o.kind === "table" || o.kind === "collection"
    );
    const nonTableObjects = copied.objects.filter(
      (o) => o.kind !== "table" && o.kind !== "collection"
    );

    await state.runActivity(`Pasting ${copiedLabel} into ${targetDatabase}...`, async () => {
      try {
        if (!state.connectedIds.has(copied.connectionId)) {
          await state.connectTo(copied.connectionId);
        }
        if (!state.connectedIds.has(targetConnectionId)) {
          await state.connectTo(targetConnectionId);
        }
        const res = await api.runDataTransfer({
          jobId: `paste-${Date.now()}`,
          sourceConnectionId: copied.connectionId,
          sourceDatabase: copied.database,
          sourceSchema: copied.schema ?? copied.database,
          targetConnectionId,
          targetDatabase,
          targetSchema: targetSchema ?? targetDatabase,
          tables: tableObjects.map((o) => ({
            sourceTable: o.name,
            targetTable: sameLocation ? `${o.name}_copy` : o.name,
            includeData: true,
          })),
          objects: nonTableObjects.map((o) => ({ name: o.name, kind: o.kind })),
          mode: "create_if_not_exists",
          typeMappings: [],
          batchSize: 250,
          errorPolicy: copied.objects.length > 1 ? "skip_and_log" : "stop_on_error",
          confirmedProduction,
        });

        const okTables = res.tables.filter((t) => t.ok).length;
        const okObjects = (res.objects ?? []).filter((o) => o.ok).length;
        const totalOk = okTables + okObjects;
        const failedItems = [
          ...res.tables.filter((t) => !t.ok).map((t) => `${t.sourceTable}: ${t.error ?? "failed"}`),
          ...(res.objects ?? [])
            .filter((o) => !o.ok)
            .map((o) => `${o.name}: ${o.error ?? "failed"}`),
        ];

        if (res.ok) {
          state.addLog(
            "success",
            `Pasted ${copiedLabel} into ${targetDatabase}`,
            undefined,
            true
          );
          await state.loadObjects(
            targetConnectionId,
            targetDatabase,
            targetSchema ?? targetDatabase
          );
        } else if (totalOk > 0) {
          state.addLog(
            "warn",
            `Pasted ${totalOk}/${copied.objects.length} objects into ${targetDatabase} (${failedItems.length} failed: ${failedItems[0]})`,
            failedItems.join("\n"),
            true
          );
          await state.loadObjects(
            targetConnectionId,
            targetDatabase,
            targetSchema ?? targetDatabase
          );
        } else {
          const firstErr = failedItems[0] ?? res.summary;
          state.addLog("error", `Paste failed: ${firstErr}`, failedItems.join("\n"));
        }
      } catch (err) {
        state.addLog("error", `Paste failed: ${formatApiError(err)}`);
      }
    });
  },

  tabs: [
    {
      id: "objects",
      kind: "objects",
      title: "Objects",
    },
  ],
  activeTabId: "objects",
  secondaryTabId: null,

  openTab: (tabInput) => {
    const state = get();
    // Reuse already-open saved query tab by path
    if (tabInput.savedQueryPath) {
      const existingSaved = state.tabs.find(
        (t) => t.savedQueryPath === tabInput.savedQueryPath
      );
      if (existingSaved) {
        set({ activeTabId: existingSaved.id });
        return existingSaved.id;
      }
    }
    // Reuse existing table/designer/mongo tab if identical
    if (
      tabInput.kind === "table" ||
      tabInput.kind === "designer" ||
      tabInput.kind === "mongo_collection" ||
      tabInput.kind === "mongo_designer" ||
      tabInput.kind === "redis_browser" ||
      tabInput.kind === "redis_info"
    ) {
      const existing = state.tabs.find(
        (t) =>
          t.kind === tabInput.kind &&
          t.connectionId === tabInput.connectionId &&
          t.database === tabInput.database &&
          t.schema === tabInput.schema &&
          t.table === tabInput.table &&
          t.collection === tabInput.collection &&
          !tabInput.initialFilters?.length
      );
      if (existing) {
        if (tabInput.redisInitialKey) {
          set((s) => ({
            activeTabId: existing.id,
            tabs: s.tabs.map((t) =>
              t.id === existing.id
                ? { ...t, redisInitialKey: tabInput.redisInitialKey }
                : t
            ),
          }));
        } else {
          set({ activeTabId: existing.id });
        }
        return existing.id;
      }
    }

    const id = tabInput.id || makeId();
    const newTab: WorkbenchTab = { ...tabInput, id };
    set({
      tabs: [...state.tabs, newTab],
      activeTabId: id,
      activeConnectionId: newTab.connectionId ?? state.activeConnectionId,
    });
    if (newTab.kind === "query") {
      get().persistOpenQueryTabs();
    }
    return id;
  },

  closeTab: (id) => {
    if (id === "objects") return; // Navicat pins Objects as the first tab
    const state = get();
    const idx = state.tabs.findIndex((t) => t.id === id);
    if (idx === -1) return;
    const remaining = state.tabs.filter((t) => t.id !== id);
    let nextActive = state.activeTabId;
    if (state.activeTabId === id) {
      nextActive = remaining[Math.max(0, idx - 1)]?.id ?? "objects";
    }
    let nextSecondary = state.secondaryTabId;
    if (state.secondaryTabId === id) {
      nextSecondary = remaining.find((t) => t.id !== nextActive)?.id ?? null;
    }
    set({
      tabs: remaining,
      activeTabId: nextActive,
      secondaryTabId: nextSecondary,
    });
    get().persistOpenQueryTabs();
  },

  requestCloseTab: (id) => {
    if (id === "objects") return;
    const state = get();
    const target = state.tabs.find((t) => t.id === id);
    if (!target) return;
    if (!target.dirty) {
      state.closeTab(id);
      return;
    }
    set({
      unsavedCloseModal: {
        title: "Unsaved Changes",
        message: `Tab "${target.title}" has unsaved changes. Discard and close?`,
        dirtyTabTitles: [target.title],
        onConfirm: () => {
          set({ unsavedCloseModal: null });
          get().closeTab(id);
        },
      },
    });
  },

  reorderTabs: (fromId, toIndex) => {
    if (fromId === "objects") return;
    const state = get();
    const fromIdx = state.tabs.findIndex((t) => t.id === fromId);
    if (fromIdx <= 0) return;
    const clampedTarget = Math.max(1, Math.min(toIndex, state.tabs.length - 1));
    if (fromIdx === clampedTarget) return;
    const next = [...state.tabs];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(clampedTarget, 0, moved);
    set({ tabs: next });
    get().persistOpenQueryTabs();
  },

  closeOtherTabs: (keepId) => {
    const state = get();
    const remaining = state.tabs.filter((t) => t.id === "objects" || t.id === keepId);
    const keepExists = remaining.some((t) => t.id === keepId);
    const nextActive = keepExists ? keepId : "objects";
    const nextSecondary =
      state.secondaryTabId && remaining.some((t) => t.id === state.secondaryTabId)
        ? state.secondaryTabId
        : null;
    set({
      tabs: remaining,
      activeTabId: nextActive,
      secondaryTabId: nextSecondary,
    });
    get().persistOpenQueryTabs();
  },

  requestCloseOtherTabs: (keepId) => {
    const state = get();
    const dirtyTargets = state.tabs.filter(
      (t) => t.id !== "objects" && t.id !== keepId && t.dirty
    );
    if (dirtyTargets.length === 0) {
      state.closeOtherTabs(keepId);
      return;
    }
    set({
      unsavedCloseModal: {
        title: "Unsaved Changes",
        message:
          dirtyTargets.length === 1
            ? `Tab "${dirtyTargets[0].title}" has unsaved changes. Discard and close?`
            : `${dirtyTargets.length} tabs have unsaved changes. Discard all and close?`,
        dirtyTabTitles: dirtyTargets.map((t) => t.title),
        onConfirm: () => {
          set({ unsavedCloseModal: null });
          get().closeOtherTabs(keepId);
        },
      },
    });
  },

  closeTabsToRight: (id) => {
    const state = get();
    const idx = state.tabs.findIndex((t) => t.id === id);
    if (idx === -1) return;
    const remaining = state.tabs.slice(0, idx + 1);
    const nextActive = remaining.some((t) => t.id === state.activeTabId)
      ? state.activeTabId
      : id;
    const nextSecondary =
      state.secondaryTabId && remaining.some((t) => t.id === state.secondaryTabId)
        ? state.secondaryTabId
        : null;
    set({
      tabs: remaining,
      activeTabId: nextActive,
      secondaryTabId: nextSecondary,
    });
    get().persistOpenQueryTabs();
  },

  requestCloseTabsToRight: (id) => {
    const state = get();
    const idx = state.tabs.findIndex((t) => t.id === id);
    if (idx === -1) return;
    const dirtyTargets = state.tabs.slice(idx + 1).filter((t) => t.dirty);
    if (dirtyTargets.length === 0) {
      state.closeTabsToRight(id);
      return;
    }
    set({
      unsavedCloseModal: {
        title: "Unsaved Changes",
        message:
          dirtyTargets.length === 1
            ? `Tab "${dirtyTargets[0].title}" has unsaved changes. Discard and close?`
            : `${dirtyTargets.length} tabs to the right have unsaved changes. Discard all and close?`,
        dirtyTabTitles: dirtyTargets.map((t) => t.title),
        onConfirm: () => {
          set({ unsavedCloseModal: null });
          get().closeTabsToRight(id);
        },
      },
    });
  },

  closeAllTabs: () => {
    const state = get();
    const objectsTab = state.tabs.find((t) => t.id === "objects");
    set({
      tabs: objectsTab ? [objectsTab] : [{ id: "objects", kind: "objects", title: "Objects" }],
      activeTabId: "objects",
      secondaryTabId: null,
    });
    get().persistOpenQueryTabs();
  },

  requestCloseAllTabs: () => {
    const state = get();
    const dirtyTargets = state.tabs.filter((t) => t.id !== "objects" && t.dirty);
    if (dirtyTargets.length === 0) {
      state.closeAllTabs();
      return;
    }
    set({
      unsavedCloseModal: {
        title: "Unsaved Changes",
        message:
          dirtyTargets.length === 1
            ? `Tab "${dirtyTargets[0].title}" has unsaved changes. Discard and close?`
            : `${dirtyTargets.length} tabs have unsaved changes. Discard all and close?`,
        dirtyTabTitles: dirtyTargets.map((t) => t.title),
        onConfirm: () => {
          set({ unsavedCloseModal: null });
          get().closeAllTabs();
        },
      },
    });
  },

  setActiveTab: (id) => {
    const tab = get().tabs.find((t) => t.id === id);
    set((s) => ({
      activeTabId: id,
      activeConnectionId: tab?.connectionId ?? s.activeConnectionId,
    }));
  },

  setSecondaryTab: (id) => set({ secondaryTabId: id }),

  updateTab: (id, patch) => {
    set((s) => ({
      tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }));
    if (patch.sql !== undefined) {
      get().persistOpenQueryTabs();
    }
  },

  inspectedCell: null,
  setInspectedCell: (cell) => set({ inspectedCell: cell }),
  inspectedTableMeta: null,
  setInspectedTableMeta: (meta) => set({ inspectedTableMeta: meta }),
  inspectedRedisKey: null,
  setInspectedRedisKey: (info) => set({ inspectedRedisKey: info }),
  inspectedObject: null,
  setInspectedObject: (info) => set({ inspectedObject: info }),
  inspectDatabaseObject: async (connectionId, database, schema, object) => {
    const cleanSchema = schema ?? null;
    const reqKey = `${connectionId}::${database}::${cleanSchema ?? ""}::${object.kind}::${object.name}`;
    set({
      inspectedObject: {
        connectionId,
        database,
        schema: cleanSchema,
        object,
        tableMeta: null,
        ddl: null,
        loading: true,
      },
    });

    const isCurrent = () => {
      const cur = get().inspectedObject;
      if (!cur) return false;
      const curKey = `${cur.connectionId}::${cur.database}::${cur.schema ?? ""}::${cur.object.kind}::${cur.object.name}`;
      return curKey === reqKey;
    };

    try {
      let tableMeta: TableMetadata | null = null;
      let ddl: string | null = null;

      if (
        object.kind === "table" ||
        object.kind === "view" ||
        object.kind === "materialized_view"
      ) {
        try {
          tableMeta = await api.getTableMetadata(
            connectionId,
            object.name,
            database,
            cleanSchema ?? undefined
          );
          ddl = tableMeta.ddl ?? null;
        } catch {
          tableMeta = null;
        }
      }

      if (!ddl && object.kind !== "collection") {
        try {
          ddl = await api.getObjectDdl(
            connectionId,
            object.name,
            object.kind,
            database,
            cleanSchema ?? undefined
          );
        } catch {
          ddl = null;
        }
      }

      if (!isCurrent()) return;
      set({
        inspectedObject: {
          connectionId,
          database,
          schema: cleanSchema,
          object,
          tableMeta,
          ddl,
          loading: false,
        },
        ...(tableMeta ? { inspectedTableMeta: tableMeta } : {}),
      });
    } catch {
      if (!isCurrent()) return;
      set((s) =>
        s.inspectedObject
          ? { inspectedObject: { ...s.inspectedObject, loading: false } }
          : s
      );
    }
  },

  consoleLogs: [],
  toasts: [],
  activities: [],
  startActivity: (label) => {
    const id = makeId();
    set((s) => ({
      activities: [...s.activities, { id, label, startedAt: Date.now() }],
    }));
    return id;
  },
  endActivity: (id) =>
    set((s) => ({
      activities: s.activities.filter((a) => a.id !== id),
    })),
  runActivity: async (label, fn) => {
    const id = get().startActivity(label);
    try {
      return await fn();
    } finally {
      get().endActivity(id);
    }
  },
  addLog: (level, message, sql, showToast) => {
    const entry: ConsoleLogEntry = {
      id: makeId(),
      timestamp: new Date().toLocaleTimeString(),
      level,
      message,
      sql,
    };
    const shouldToast = showToast ?? level === "error";
    set((s) => ({
      consoleLogs: [entry, ...s.consoleLogs.slice(0, 199)],
      toasts: shouldToast ? [...s.toasts.slice(-3), entry] : s.toasts,
    }));
    if (shouldToast) {
      window.setTimeout(() => {
        set((s) => ({
          toasts: s.toasts.filter((t) => t.id !== entry.id),
        }));
      }, level === "error" ? 7000 : 3200);
    }
  },
  dismissToast: (id) =>
    set((s) => ({
      toasts: s.toasts.filter((t) => t.id !== id),
    })),
  clearLogs: () => set({ consoleLogs: [] }),

  queryHistory: [],
  savedQueries: [],
  snippets: [],
  refreshHistory: async (search) => {
    try {
      const items = await api.searchQueryHistory(search, 120);
      set({ queryHistory: items });
    } catch {
      // ignore if outside tauri
    }
  },
  refreshSavedQueries: async () => {
    try {
      const items = await api.listSavedQueries();
      set({ savedQueries: items });
    } catch {
      // ignore
    }
  },
  refreshSnippets: async () => {
    try {
      const items = await api.listSnippets();
      set({ snippets: items });
    } catch {
      // ignore
    }
  },

  connectionModalOpen: false,
  editingConnection: null,
  initialConnectionEngine: null,
  openConnectionModal: (profile = null, initialEngine = null) =>
    set({
      connectionModalOpen: true,
      editingConnection: profile,
      initialConnectionEngine: profile ? null : initialEngine,
    }),
  closeConnectionModal: () =>
    set({
      connectionModalOpen: false,
      editingConnection: null,
      initialConnectionEngine: null,
    }),

  commandPaletteOpen: false,
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),

  safetyModal: null,
  openSafetyModal: (modal) => set({ safetyModal: { ...modal, open: true } }),
  closeSafetyModal: () => set({ safetyModal: null }),

  unsavedCloseModal: null,
  closeUnsavedCloseModal: () => set({ unsavedCloseModal: null }),

  executeRoutineModal: null,
  openExecuteRoutineModal: (modal) => set({ executeRoutineModal: modal }),
  closeExecuteRoutineModal: () => set({ executeRoutineModal: null }),

  inputPromptModal: null,
  openInputPromptModal: (modal) => set({ inputPromptModal: modal }),
  closeInputPromptModal: () => set({ inputPromptModal: null }),

  appVersion: "0.3.1",
  updateModalOpen: false,
  updateStatus: "idle",
  availableUpdate: null,
  updateProgress: null,
  updateError: null,
  setUpdateModalOpen: (open) => set({ updateModalOpen: open }),
  checkForUpdates: async (silent = false) => {
    const currentStatus = get().updateStatus;
    if (
      currentStatus === "checking" ||
      currentStatus === "downloading" ||
      currentStatus === "installing"
    ) {
      if (!silent) set({ updateModalOpen: true });
      return;
    }

    set({
      updateStatus: "checking",
      updateError: null,
      updateProgress: null,
      ...(silent ? {} : { updateModalOpen: true }),
    });

    try {
      const version = await getCurrentAppVersion();
      set({ appVersion: version });
    } catch {
      // ignore
    }

    try {
      const prevUpdate = get().availableUpdate;
      const update = await checkAppUpdate();
      if (prevUpdate && prevUpdate.version !== update?.version) {
        prevUpdate.close().catch(() => {});
      }

      if (!update) {
        set({
          availableUpdate: null,
          updateStatus: "up_to_date",
          updateError: null,
        });
        return;
      }

      if (silent && getSkippedUpdateVersion() === update.version) {
        update.close().catch(() => {});
        set({
          availableUpdate: null,
          updateStatus: "up_to_date",
          updateError: null,
        });
        return;
      }

      set({
        availableUpdate: update,
        updateStatus: "available",
        updateError: null,
        updateProgress: null,
      });

      if (silent) {
        get().addLog(
          "info",
          `Update available: DBa v${update.version} (Help -> Check for Updates)`,
          undefined,
          true
        );
      }
    } catch (err) {
      if (silent) {
        set({ updateStatus: "idle", updateError: null });
        return;
      }
      set({
        updateStatus: "error",
        updateError: formatUpdaterError(err),
      });
    }
  },
  installAvailableUpdate: async () => {
    const update = get().availableUpdate;
    if (!update) return;
    setSkippedUpdateVersion(null);
    set({
      updateStatus: "downloading",
      updateError: null,
      updateProgress: { downloadedBytes: 0, totalBytes: null, percent: 0 },
    });

    try {
      await downloadAndInstallUpdate(update, (progress) => {
        set((s) => ({
          updateProgress: progress,
          updateStatus:
            progress.percent === 100 && s.updateStatus === "downloading"
              ? "installing"
              : s.updateStatus,
        }));
      });
      set({ updateStatus: "ready_to_restart" });
      try {
        await relaunchAfterUpdate();
      } catch {
        // User can trigger relaunch manually via the Restart DBa Now button
      }
    } catch (err) {
      set({
        updateStatus: "error",
        updateError: formatUpdaterError(err),
      });
    }
  },
  skipAvailableUpdate: () => {
    const update = get().availableUpdate;
    if (update) {
      setSkippedUpdateVersion(update.version);
      update.close().catch(() => {});
    }
    set({
      availableUpdate: null,
      updateStatus: "idle",
      updateModalOpen: false,
    });
  },
  relaunchAppForUpdate: async () => {
    try {
      await relaunchAfterUpdate();
    } catch (err) {
      set({
        updateStatus: "error",
        updateError: formatUpdaterError(err),
      });
    }
  },

  bootstrap: async () => {
    void getCurrentAppVersion()
      .then((version) => set({ appVersion: version }))
      .catch(() => {});
    await get().refreshConnections();
    await Promise.all([
      get().refreshHistory(),
      get().refreshSavedQueries(),
      get().refreshSnippets(),
    ]);
    try {
      const ids = await api.getConnectedIds();
      set({ connectedIds: new Set(ids) });
      // Restore crash-recovered unsaved SQL tabs if any (deduplicated by id for React StrictMode)
      const recovered = await api.loadRecoveryState("open_query_tabs");
      if (recovered) {
        const parsed: WorkbenchTab[] = JSON.parse(recovered);
        if (Array.isArray(parsed) && parsed.length > 0) {
          set((s) => {
            const seen = new Set(s.tabs.map((t) => t.id));
            const uniqueNew: WorkbenchTab[] = [];
            for (const item of parsed) {
              if (item && item.id && !seen.has(item.id)) {
                seen.add(item.id);
                uniqueNew.push(item);
              }
            }
            return uniqueNew.length > 0 ? { tabs: [...s.tabs, ...uniqueNew] } : s;
          });
        }
      }
    } catch {
      // ignore
    }
  },

  refreshConnections: async () => {
    try {
      const list = await api.listConnections();
      set({ connections: list });
    } catch (err) {
      get().addLog("error", `Failed to load connections: ${formatApiError(err)}`);
    }
  },

  connectTo: async (connectionId) => {
    if (get().connectedIds.has(connectionId)) {
      return true;
    }
    const existing = inFlightConnects.get(connectionId);
    if (existing) {
      return existing;
    }

    const profile = get().connections.find((c) => c.id === connectionId);
    const label = `Connecting to ${profile?.name ?? connectionId}...`;

    set((s) => {
      const next = new Set(s.connectingIds);
      next.add(connectionId);
      return { connectingIds: next };
    });

    const promise = get()
      .runActivity(label, async () => {
        try {
          const res = await api.connectDb(connectionId);
          set((s) => {
            const next = new Set(s.connectedIds);
            next.add(connectionId);
            return { connectedIds: next, activeConnectionId: connectionId };
          });
          get().addLog(
            "success",
            `Connected to ${profile?.name ?? connectionId} (${res.latencyMs}ms)${
              res.serverVersion ? ` — ${res.serverVersion.slice(0, 60)}` : ""
            }`
          );
          await get().loadDatabases(connectionId);
          return true;
        } catch (err) {
          get().addLog(
            "error",
            `Connection failed (${profile?.name ?? connectionId}): ${formatApiError(err)}`
          );
          set({ bottomDrawerOpen: true, bottomDrawerTab: "console" });
          return false;
        }
      })
      .finally(() => {
        inFlightConnects.delete(connectionId);
        set((s) => {
          if (!s.connectingIds.has(connectionId)) return s;
          const next = new Set(s.connectingIds);
          next.delete(connectionId);
          return { connectingIds: next };
        });
      });

    inFlightConnects.set(connectionId, promise);
    return promise;
  },

  disconnectFrom: async (connectionId) => {
    const profile = get().connections.find((c) => c.id === connectionId);
    return get().runActivity(`Disconnecting from ${profile?.name ?? connectionId}...`, async () => {
    try {
      await api.disconnectDb(connectionId);
      set((s) => {
        const nextConnected = new Set(s.connectedIds);
        nextConnected.delete(connectionId);

        // Close all tabs belonging to the disconnected connection (keep Objects tab & other connections)
        const remainingTabs = s.tabs.filter(
          (t) => t.id === "objects" || t.connectionId !== connectionId
        );
        const activeStillExists = remainingTabs.some((t) => t.id === s.activeTabId);
        const nextActiveTabId = activeStillExists
          ? s.activeTabId
          : remainingTabs[remainingTabs.length - 1]?.id ?? "objects";

        const secondaryStillExists =
          s.secondaryTabId !== null && remainingTabs.some((t) => t.id === s.secondaryTabId);
        const nextSecondaryTabId = secondaryStillExists ? s.secondaryTabId : null;
        const nextSplitMode =
          s.splitMode !== "none" && !nextSecondaryTabId ? "none" : s.splitMode;

        // Reset browserContext if it pointed to this connection
        const nextBrowserContext =
          s.browserContext.connectionId === connectionId
            ? { connectionId: null, database: null, schema: null, category: "table" as const }
            : s.browserContext;

        // Reset activeConnectionId to null if it pointed to this connection
        const nextActiveConnId =
          s.activeConnectionId === connectionId ? null : s.activeConnectionId;

        const nextHasActiveDb = hasActiveDbContext(nextBrowserContext, nextConnected);

        // Clear cached databases, schemas, and objects for this connection
        const nextDatabasesByConn = { ...s.databasesByConn };
        delete nextDatabasesByConn[connectionId];
        const nextRedisDbs = { ...s.redisDatabasesByConn };
        delete nextRedisDbs[connectionId];

        const prefix = `${connectionId}::`;
        const nextSchemasByConnDb: Record<string, SchemaInfo[]> = {};
        for (const [k, v] of Object.entries(s.schemasByConnDb)) {
          if (!k.startsWith(prefix)) nextSchemasByConnDb[k] = v;
        }
        const nextObjectsByKey: Record<string, DatabaseObject[]> = {};
        for (const [k, v] of Object.entries(s.objectsByKey)) {
          if (!k.startsWith(prefix)) nextObjectsByKey[k] = v;
        }

        // Clear inspector / clipboard if referencing this connection
        const clearInspector = s.inspectedObject?.connectionId === connectionId;
        const clearRedisInspector = s.inspectedRedisKey?.connectionId === connectionId;
        const clearCopied = s.copiedObject?.connectionId === connectionId;

        return {
          connectedIds: nextConnected,
          tabs: remainingTabs,
          activeTabId: nextActiveTabId,
          secondaryTabId: nextSecondaryTabId,
          splitMode: nextSplitMode,
          browserContext: nextBrowserContext,
          activeConnectionId: nextActiveConnId,
          commandPaletteOpen: nextHasActiveDb ? s.commandPaletteOpen : false,
          databasesByConn: nextDatabasesByConn,
          redisDatabasesByConn: nextRedisDbs,
          schemasByConnDb: nextSchemasByConnDb,
          objectsByKey: nextObjectsByKey,
          ...(clearInspector ? { inspectedObject: null, inspectedTableMeta: null } : {}),
          ...(clearRedisInspector ? { inspectedRedisKey: null } : {}),
          ...(clearCopied ? { copiedObject: null } : {}),
        };
      });
      get().addLog("info", `Disconnected from ${profile?.name ?? connectionId}`);
    } catch (err) {
      get().addLog("error", formatApiError(err));
    }
    });
  },

  loadDatabases: async (connectionId) => {
    try {
      const profile = get().connections.find((c) => c.id === connectionId);
      if (profile?.engine === "redis") {
        const rdbs = await api.redisListDatabases(connectionId);
        const dbs: DatabaseInfo[] = rdbs.map((r) => ({
          name: r.name,
          sizeBytes: r.keyCount ?? null,
        }));
        set((s) => ({
          databasesByConn: { ...s.databasesByConn, [connectionId]: dbs },
          redisDatabasesByConn: { ...s.redisDatabasesByConn, [connectionId]: rdbs },
        }));
        return dbs;
      }
      const dbs = await api.listDatabases(connectionId);
      set((s) => ({
        databasesByConn: { ...s.databasesByConn, [connectionId]: dbs },
      }));
      return dbs;
    } catch (err) {
      get().addLog("error", `List databases failed: ${formatApiError(err)}`);
      return [];
    }
  },

  loadSchemas: async (connectionId, database) => {
    const key = `${connectionId}::${database}`;
    try {
      const schemas = await api.listSchemas(connectionId, database);
      set((s) => ({
        schemasByConnDb: { ...s.schemasByConnDb, [key]: schemas },
      }));
      return schemas;
    } catch (err) {
      get().addLog("error", `List schemas failed: ${formatApiError(err)}`);
      return [];
    }
  },

  loadObjects: async (connectionId, database, schema) => {
    const key = `${connectionId}::${database}::${schema ?? ""}`;
    try {
      const objects = await api.listObjects(connectionId, database, schema);
      set((s) => ({
        objectsByKey: { ...s.objectsByKey, [key]: objects },
      }));
      return objects;
    } catch (err) {
      get().addLog("error", `List objects failed: ${formatApiError(err)}`);
      return [];
    }
  },

  persistOpenQueryTabs: () => {
    if (persistRecoveryTimer !== null) {
      window.clearTimeout(persistRecoveryTimer);
    }
    persistRecoveryTimer = window.setTimeout(() => {
      persistRecoveryTimer = null;
      const queryTabs = get().tabs.filter((t) => t.kind === "query" && t.sql?.trim());
      api
        .saveRecoveryState("open_query_tabs", JSON.stringify(queryTabs.slice(0, 10)))
        .catch(() => {});
    }, 600);
  },
}));
