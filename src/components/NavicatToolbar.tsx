import React, { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowLeftRight,
  BarChart3,
  Check,
  ChevronDown,
  Clock,
  Columns2,
  Copy,
  Database,
  Download,
  Eye,
  FileCode2,
  FunctionSquare,
  GitCompare,
  HardDriveDownload,
  Keyboard,
  KeyRound,
  Layers,
  Minus,
  Monitor,
  Moon,
  Network,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Plug,
  RefreshCw,
  Rows2,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  Table2,
  Terminal,
  Wand2,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import { hasActiveDbContext, useWorkbenchStore } from "../store/useWorkbenchStore";
import { ContextMenu } from "./ContextMenu";
import { EngineIcon } from "./EngineIcon";
import { Popover, PopoverContent, PopoverTrigger, Button } from "@/components/ui";
import type { DbEngine } from "../types/dba";

type TopMenuKey =
  | "file"
  | "edit"
  | "view"
  | "tools"
  | "help"
  | "connection"
  | "ribbon_tools";

interface RibbonButtonProps {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  disabled?: boolean;
  hasDropdown?: boolean;
  title?: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}

const RibbonButton: React.FC<RibbonButtonProps> = ({
  icon,
  label,
  active,
  disabled,
  hasDropdown,
  title,
  onClick,
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    title={title}
    className={`relative flex flex-col items-center justify-center gap-0.5 px-2.5 py-1 min-w-[58px] rounded-[var(--radius-sm)] transition-colors duration-150 select-none shrink-0 focus-visible:outline-none focus-visible:shadow-[var(--ring-focus)] ${
      disabled
        ? "opacity-35 grayscale cursor-not-allowed text-[var(--text-muted)]"
        : active
        ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
        : "text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
    }`}
  >
    <div className="flex items-center justify-center">{icon}</div>
    <span className="text-[0.68rem] font-medium leading-tight whitespace-nowrap flex items-center gap-0.5">
      {label}
      {hasDropdown && <ChevronDown className="w-2.5 h-2.5 opacity-70" />}
    </span>
  </button>
);

const ENGINE_OPTIONS: { id: DbEngine; label: string; color: string }[] = [
  { id: "postgres", label: "PostgreSQL", color: "text-sky-600 dark:text-sky-400" },
  { id: "mysql", label: "MySQL / MariaDB", color: "text-teal-600 dark:text-teal-400" },
  { id: "mssql", label: "SQL Server", color: "text-rose-600 dark:text-rose-400" },
  { id: "mongodb", label: "MongoDB", color: "text-emerald-600 dark:text-emerald-400" },
  { id: "redis", label: "Redis", color: "text-rose-600 dark:text-rose-400" },
];

export const NavicatToolbar: React.FC = () => {
  const {
    connections,
    connectedIds,
    activeConnectionId,
    activeTabId,
    tabs,
    browserContext,
    setBrowserContext,
    openConnectionModal,
    openTab,
    requestCloseTab,
    requestCloseAllTabs,
    theme,
    setTheme,
    uiFontSize,
    setUiFontSize,
    leftSidebarOpen,
    rightInspectorOpen,
    bottomDrawerOpen,
    toggleLeftSidebar,
    toggleRightInspector,
    toggleBottomDrawer,
    splitMode,
    setSplitMode,
    setCommandPaletteOpen,
    appVersion,
    availableUpdate,
    checkForUpdates,
    setUpdateModalOpen,
  } = useWorkbenchStore();

  const activeConn = connections.find((c) => c.id === activeConnectionId);
  const contextConn =
    connections.find((c) => c.id === browserContext.connectionId) ?? activeConn;
  const hasActiveDb = hasActiveDbContext(browserContext, connectedIds);
  const isMongoContext = contextConn?.engine === "mongodb";
  const isRedisContext = contextConn?.engine === "redis";
  const dbGateTooltip = "Connect to a server and select a database first";
  const redisGateTooltip = "Not supported for Redis connections";
  const isProd = activeConn?.environment === "production";
  const [isMaximized, setIsMaximized] = useState(false);
  const [openMenu, setOpenMenu] = useState<{
    key: TopMenuKey;
    x: number;
    y: number;
  } | null>(null);
  const ribbonRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!hasActiveDb) {
      setOpenMenu(null);
    }
  }, [hasActiveDb]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    try {
      const win = getCurrentWindow();
      win.isMaximized().then(setIsMaximized).catch(() => {});
      win
        .onResized(() => {
          win.isMaximized().then(setIsMaximized).catch(() => {});
        })
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // Running outside Tauri webview (e.g. browser dev preview)
    }
    return () => {
      unlisten?.();
    };
  }, []);

  const handleMinimize = () => {
    try {
      getCurrentWindow().minimize().catch(() => {});
    } catch {}
  };

  const handleToggleMaximize = () => {
    try {
      getCurrentWindow().toggleMaximize().catch(() => {});
    } catch {}
  };

  const handleCloseWindow = () => {
    try {
      getCurrentWindow().close().catch(() => {});
    } catch {}
  };

  const cycleTheme = () => {
    const next = theme === "dark" ? "light" : theme === "light" ? "system" : "dark";
    setTheme(next);
  };

  const openDropdownFromButton = (
    key: TopMenuKey,
    e: React.MouseEvent<HTMLButtonElement>
  ) => {
    e.stopPropagation();
    if (openMenu?.key === key) {
      setOpenMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    setOpenMenu({ key, x: rect.left, y: rect.bottom + 2 });
  };

  const handleMenuHoverSwitch = (
    key: "file" | "edit" | "view" | "tools" | "help",
    e: React.MouseEvent<HTMLButtonElement>
  ) => {
    if (!openMenu) return;
    if (
      ["file", "edit", "view", "tools", "help"].includes(openMenu.key) &&
      openMenu.key !== key
    ) {
      const rect = e.currentTarget.getBoundingClientRect();
      setOpenMenu({ key, x: rect.left, y: rect.bottom + 2 });
    }
  };

  const dispatchMenuAction = (action: "save" | "save_as" | "format_sql") => {
    window.dispatchEvent(new CustomEvent("dba:menu-action", { detail: { action } }));
  };

  const handleNewQuery = () => {
    if (!hasActiveDb) return;
    if (contextConn?.engine === "mongodb") {
      openTab({
        kind: "mongo_query",
        title: `Query — ${contextConn.name}`,
        connectionId: contextConn.id,
        database: browserContext.database ?? contextConn.database ?? undefined,
        mongoMode: "mql",
      });
      return;
    }
    if (contextConn?.engine === "redis") {
      const dbName = browserContext.database ?? contextConn.database ?? "db0";
      openTab({
        kind: "redis_console",
        title: `Redis CLI — ${contextConn.name} (${dbName})`,
        connectionId: contextConn.id,
        database: dbName,
        redisMode: "repl",
      });
      return;
    }
    openTab({
      kind: "query",
      title: contextConn ? `Query — ${contextConn.name}` : "New Query",
      connectionId: contextConn?.id,
      database: browserContext.database ?? contextConn?.database ?? undefined,
      sql: "-- Write SQL here (Ctrl+Enter to execute)\n",
    });
  };

  const openToolTab = (
    kind:
      | "import_export"
      | "data_transfer"
      | "dump_backup"
      | "sync"
      | "er_model"
      | "query_builder"
      | "automation"
      | "charts"
      | "data_gen"
  ) => {
    if (!hasActiveDb) return;
    const base = {
      connectionId: contextConn?.id,
      database: browserContext.database ?? contextConn?.database ?? undefined,
      schema: browserContext.schema ?? undefined,
    };
    switch (kind) {
      case "import_export":
        openTab({ kind, title: "Import / Export", ...base, wizardMode: "export" });
        break;
      case "data_transfer":
        openTab({ kind, title: "Data Transfer", ...base });
        break;
      case "dump_backup":
        openTab({ kind, title: "Dump & Backup", ...base, wizardMode: "dump" });
        break;
      case "sync":
        openTab({ kind, title: "Structure & Data Sync", ...base, wizardMode: "structure_sync" });
        break;
      case "er_model":
        openTab({ kind, title: "ER Diagram", ...base });
        break;
      case "query_builder":
        openTab({ kind, title: "Query Builder", ...base });
        break;
      case "automation":
        openTab({
          kind,
          title: "Automation",
          connectionId: contextConn?.id,
          database: browserContext.database ?? contextConn?.database ?? undefined,
        });
        break;
      case "charts":
        openTab({
          kind,
          title: "Charts Dashboard",
          connectionId: contextConn?.id,
          database: browserContext.database ?? contextConn?.database ?? undefined,
        });
        break;
      case "data_gen":
        openTab({ kind, title: "Data Generator", ...base });
        break;
    }
  };

  const isObjectsActive = activeTabId === "objects";
  const hasClosableTabs = tabs.some((t) => t.id !== "objects");
  const activeTab = tabs.find((t) => t.id === activeTabId);
  const hasActiveEditorTab = Boolean(
    activeTab &&
      [
        "query",
        "mongo_query",
        "redis_console",
        "redis_browser",
        "table",
        "designer",
        "object_designer",
        "mongo_designer",
      ].includes(activeTab.kind)
  );

  return (
    <header className="flex flex-col shrink-0 select-none">
      {isProd && (
        <div className="h-6 px-3 bg-[var(--status-danger)] text-white text-[0.75rem] font-semibold tracking-wide flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>
              PRODUCTION: {activeConn.name} ({activeConn.host}:{activeConn.port})
            </span>
          </div>
          <span className="uppercase opacity-90">
            {activeConn.readOnly ? "Read-Only Enforced" : "Safety Guard Active"}
          </span>
        </div>
      )}

      {/* Tier 1: Title Bar + Classic Menu Bar */}
      <div
        data-tauri-drag-region
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest("button, input, select")) return;
          handleToggleMaximize();
        }}
        className="h-8 pl-2.5 pr-1 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-canvas)] text-xs"
      >
        <div data-tauri-drag-region className="flex items-center gap-1.5 min-w-0">
          <div className="flex items-center gap-1.5 font-bold text-[var(--text-primary)] pr-1.5 shrink-0">
            <Database className="w-4 h-4 text-[var(--accent)]" />
            <span>DBa</span>
          </div>

          {/* Classic Menu Bar */}
          <nav className="flex items-center gap-0.5 shrink-0" aria-label="Main menu">
            {(
              [
                { key: "file", label: "File" },
                { key: "edit", label: "Edit" },
                { key: "view", label: "View" },
                { key: "tools", label: "Tools" },
                { key: "help", label: "Help" },
              ] as const
            ).map((item) => {
              const isToolsDimmed = item.key === "tools" && !hasActiveDb;
              const showHelpDot = item.key === "help" && Boolean(availableUpdate);
              return (
                <button
                  key={item.key}
                  type="button"
                  title={isToolsDimmed ? dbGateTooltip : undefined}
                  onClick={(e) => openDropdownFromButton(item.key, e)}
                  onMouseEnter={(e) => handleMenuHoverSwitch(item.key, e)}
                  className={`relative h-6 px-2 rounded-[var(--radius-xs)] text-[0.78rem] transition-colors cursor-pointer focus-visible:outline-none focus-visible:shadow-[var(--ring-focus)] ${
                    openMenu?.key === item.key
                      ? "bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium"
                      : isToolsDimmed
                      ? "text-[var(--text-muted)] opacity-65 hover:bg-[var(--surface-hover)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  }`}
                >
                  {item.label}
                  {showHelpDot && (
                    <span
                      aria-hidden="true"
                      className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--accent)] ml-1 align-middle"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Active Connection / Database / Schema Breadcrumb */}
          {activeConn && (
            <div className="flex items-center gap-1.5 pl-2 ml-1 border-l border-[var(--border-subtle)] text-[var(--text-muted)] min-w-0 truncate">
              <span className="font-medium text-[var(--text-primary)] truncate max-w-[160px]">
                {activeConn.name}
              </span>
              {browserContext.database && (
                <>
                  <span>/</span>
                  <span className="text-[var(--accent-text)] font-mono truncate max-w-[140px]">
                    {browserContext.database}
                  </span>
                </>
              )}
              {browserContext.schema &&
                browserContext.schema !== browserContext.database && (
                  <>
                    <span>/</span>
                    <span className="font-mono text-[var(--text-secondary)] truncate max-w-[100px]">
                      {browserContext.schema}
                    </span>
                  </>
                )}
              {activeConn.readOnly && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-[var(--status-info-subtle)] text-[var(--status-info-text)] text-[0.68rem] font-semibold shrink-0">
                  <ShieldCheck className="w-3 h-3" /> RO
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {availableUpdate && (
            <button
              type="button"
              onClick={() => setUpdateModalOpen(true)}
              title={`DBa v${availableUpdate.version} is available — click to review and install`}
              className="h-6 px-2 rounded-[var(--radius-sm)] border border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)] hover:brightness-110 flex items-center gap-1 text-[0.7rem] font-medium transition-all cursor-pointer"
            >
              <Sparkles className="w-3 h-3 shrink-0" />
              <span>Update v{availableUpdate.version}</span>
            </button>
          )}
          {/* Linear/Raycast Style Quick Jump Trigger */}
          <button
            type="button"
            disabled={!hasActiveDb}
            title={hasActiveDb ? "Quick Jump (Ctrl+K)" : dbGateTooltip}
            onClick={() => hasActiveDb && setCommandPaletteOpen(true)}
            className="h-6 pl-2 pr-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:shadow-[var(--ring-focus)]"
          >
            <Search className="w-3 h-3 shrink-0" />
            <span className="hidden sm:inline text-[0.72rem]">Quick Jump...</span>
            <kbd className="text-[0.64rem] font-mono px-1 py-0.2 rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]">
              Ctrl+K
            </kbd>
          </button>

          {/* Compact UI Font Size Popover */}
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                title={`UI Font Size: ${uiFontSize}px (click to adjust)`}
                className={`h-6 px-1.5 rounded-[var(--radius-xs)] text-[0.7rem] font-mono tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:shadow-[var(--ring-focus)] ${
                  uiFontSize !== 14
                    ? "bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                }`}
              >
                {uiFontSize}px
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-44 p-2 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
                <span>UI Scale</span>
                <span className="font-mono tabular-nums text-[var(--text-primary)]">
                  {uiFontSize}px
                </span>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="flex-1"
                  onClick={() => setUiFontSize(uiFontSize - 1)}
                >
                  A-
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  className="flex-1"
                  onClick={() => setUiFontSize(14)}
                >
                  Reset
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="flex-1"
                  onClick={() => setUiFontSize(uiFontSize + 1)}
                >
                  A+
                </Button>
              </div>
            </PopoverContent>
          </Popover>

          <button
            type="button"
            onClick={() =>
              setSplitMode(splitMode === "vertical" ? "none" : "vertical")
            }
            title="Split Side-by-Side"
            className={`p-1 rounded-[var(--radius-xs)] transition-colors cursor-pointer ${
              splitMode === "vertical"
                ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              setSplitMode(splitMode === "horizontal" ? "none" : "horizontal")
            }
            title="Split Top-Bottom"
            className={`p-1 rounded-[var(--radius-xs)] transition-colors cursor-pointer ${
              splitMode === "horizontal"
                ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            }`}
          >
            <Rows2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(new CustomEvent("dba:open-shortcuts"))
            }
            title="Keyboard Shortcuts (Ctrl+/)"
            aria-label="Keyboard Shortcuts"
            className="p-1 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
          >
            <Keyboard className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={cycleTheme}
            title={`Theme: ${theme}`}
            className="p-1 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
          >
            {theme === "dark" ? (
              <Moon className="w-3.5 h-3.5" />
            ) : theme === "light" ? (
              <Sun className="w-3.5 h-3.5" />
            ) : (
              <Monitor className="w-3.5 h-3.5" />
            )}
          </button>

          <div className="w-px h-3.5 bg-[var(--border-subtle)] mx-0.5" />

          <button
            type="button"
            onClick={toggleLeftSidebar}
            title="Toggle Navigation Pane (Ctrl+B)"
            className={`p-1 rounded-[var(--radius-xs)] transition-colors cursor-pointer ${
              leftSidebarOpen
                ? "bg-[var(--surface-elevated)] text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            }`}
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={toggleBottomDrawer}
            title="Toggle Console & History (Ctrl+J / F6)"
            className={`p-1 rounded-[var(--radius-xs)] transition-colors cursor-pointer ${
              bottomDrawerOpen
                ? "bg-[var(--surface-elevated)] text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            }`}
          >
            <PanelBottom className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={toggleRightInspector}
            title="Toggle Object Inspector (Ctrl+I)"
            className={`p-1 rounded-[var(--radius-xs)] transition-colors cursor-pointer ${
              rightInspectorOpen
                ? "bg-[var(--surface-elevated)] text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            }`}
          >
            <PanelRight className="w-3.5 h-3.5" />
          </button>

          <div className="w-px h-3.5 bg-[var(--border-subtle)] mx-1" />

          {/* Window Controls */}
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={handleMinimize}
              title="Minimize"
              aria-label="Minimize window"
              className="h-6 w-7 flex items-center justify-center rounded-[var(--radius-xs)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleToggleMaximize}
              title={isMaximized ? "Restore" : "Maximize"}
              aria-label={isMaximized ? "Restore window" : "Maximize window"}
              className="h-6 w-7 flex items-center justify-center rounded-[var(--radius-xs)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            >
              {isMaximized ? (
                <Copy className="w-3 h-3" />
              ) : (
                <Square className="w-3 h-3" />
              )}
            </button>
            <button
              type="button"
              onClick={handleCloseWindow}
              title="Close"
              aria-label="Close window"
              className="h-6 w-7 flex items-center justify-center rounded-[var(--radius-xs)] text-[var(--text-secondary)] hover:bg-[var(--status-danger)] hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Tier 2: Clean Iconic Ribbon Toolbar */}
      <div
        ref={ribbonRef}
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && ribbonRef.current) {
            ribbonRef.current.scrollLeft += e.deltaY;
          }
        }}
        className="px-2 py-1 flex items-center gap-0.5 tab-bar-scroll border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]"
      >
        {/* Group 1: Core */}
        <RibbonButton
          icon={<Plug className="w-4 h-4 text-[var(--status-success-text)]" />}
          label="Connection"
          hasDropdown
          active={openMenu?.key === "connection"}
          title="New Database Connection (Choose Engine)"
          onClick={(e) => openDropdownFromButton("connection", e)}
        />
        <RibbonButton
          icon={
            isRedisContext ? (
              <Terminal className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            ) : (
              <FileCode2 className="w-4 h-4 text-[var(--accent-text)]" />
            )
          }
          label={isRedisContext ? "Redis CLI" : "New Query"}
          disabled={!hasActiveDb}
          title={
            !hasActiveDb
              ? dbGateTooltip
              : isRedisContext
              ? "Open Redis CLI Console (Ctrl+Q / Ctrl+T)"
              : "New Query (Ctrl+Q / Ctrl+T)"
          }
          onClick={() => hasActiveDb && handleNewQuery()}
        />

        <div className="w-px h-7 bg-[var(--border-subtle)] mx-1 shrink-0" />

        {/* Group 2: Object Categories */}
        <RibbonButton
          icon={
            isRedisContext ? (
              <KeyRound className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            ) : (
              <Table2 className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            )
          }
          label={isRedisContext ? "Key Browser" : "Table"}
          disabled={!hasActiveDb}
          active={
            hasActiveDb &&
            (isRedisContext
              ? activeTab?.kind === "redis_browser"
              : isObjectsActive && browserContext.category === "table")
          }
          title={
            !hasActiveDb
              ? dbGateTooltip
              : isRedisContext
              ? "Open Redis Key Browser"
              : "Show Tables in Objects Pane"
          }
          onClick={() => {
            if (!hasActiveDb) return;
            if (isRedisContext && contextConn) {
              const dbName = browserContext.database ?? "db0";
              openTab({
                kind: "redis_browser",
                title: `${dbName} — ${contextConn.name}`,
                connectionId: contextConn.id,
                database: dbName,
              });
            } else {
              setBrowserContext({ category: "table" }, true);
            }
          }}
        />
        <RibbonButton
          icon={
            isRedisContext ? (
              <Server className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            ) : (
              <Eye className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            )
          }
          label={isRedisContext ? "Server Info" : "View"}
          disabled={!hasActiveDb}
          active={
            hasActiveDb &&
            (isRedisContext
              ? activeTab?.kind === "redis_info"
              : isObjectsActive && browserContext.category === "view")
          }
          title={
            !hasActiveDb
              ? dbGateTooltip
              : isRedisContext
              ? "Open Redis Server Info & Overview"
              : "Show Views in Objects Pane"
          }
          onClick={() => {
            if (!hasActiveDb) return;
            if (isRedisContext && contextConn) {
              openTab({
                kind: "redis_info",
                title: `Info — ${contextConn.name}`,
                connectionId: contextConn.id,
              });
            } else {
              setBrowserContext({ category: "view" }, true);
            }
          }}
        />
        <RibbonButton
          icon={<FunctionSquare className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
          label="Function"
          disabled={!hasActiveDb || isMongoContext || isRedisContext}
          active={
            hasActiveDb &&
            !isMongoContext &&
            !isRedisContext &&
            isObjectsActive &&
            browserContext.category === "function"
          }
          title={
            !hasActiveDb
              ? dbGateTooltip
              : isMongoContext
              ? "Not applicable for MongoDB"
              : isRedisContext
              ? redisGateTooltip
              : "Show Functions & Procedures"
          }
          onClick={() =>
            hasActiveDb &&
            !isMongoContext &&
            !isRedisContext &&
            setBrowserContext({ category: "function" }, true)
          }
        />
        <RibbonButton
          icon={<Zap className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
          label="Trigger"
          disabled={!hasActiveDb || isMongoContext || isRedisContext}
          active={
            hasActiveDb &&
            !isMongoContext &&
            !isRedisContext &&
            isObjectsActive &&
            browserContext.category === "trigger"
          }
          title={
            !hasActiveDb
              ? dbGateTooltip
              : isMongoContext
              ? "Not applicable for MongoDB"
              : isRedisContext
              ? redisGateTooltip
              : "Show Triggers in Objects Pane"
          }
          onClick={() =>
            hasActiveDb &&
            !isMongoContext &&
            !isRedisContext &&
            setBrowserContext({ category: "trigger" }, true)
          }
        />
        <RibbonButton
          icon={<FileCode2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />}
          label="Query"
          disabled={!hasActiveDb}
          active={hasActiveDb && isObjectsActive && browserContext.category === "query"}
          title={hasActiveDb ? "Show Saved Queries in Objects Pane" : dbGateTooltip}
          onClick={() => hasActiveDb && setBrowserContext({ category: "query" }, true)}
        />

        <div className="w-px h-7 bg-[var(--border-subtle)] mx-1 shrink-0" />

        {/* Group 3: Power Tools */}
        <RibbonButton
          icon={<Network className="w-4 h-4 text-purple-600 dark:text-purple-400" />}
          label="Model"
          disabled={!hasActiveDb || isRedisContext}
          title={
            !hasActiveDb
              ? dbGateTooltip
              : isRedisContext
              ? redisGateTooltip
              : "Visual ER Diagram & Data Modeling"
          }
          onClick={() => hasActiveDb && !isRedisContext && openToolTab("er_model")}
        />
        <RibbonButton
          icon={<HardDriveDownload className="w-4 h-4 text-teal-600 dark:text-teal-400" />}
          label="Backup"
          disabled={!hasActiveDb || isRedisContext}
          title={
            !hasActiveDb
              ? dbGateTooltip
              : isRedisContext
              ? redisGateTooltip
              : "SQL Dump, Execute SQL File & Native CLI Backup/Restore"
          }
          onClick={() => hasActiveDb && !isRedisContext && openToolTab("dump_backup")}
        />
        <RibbonButton
          icon={<GitCompare className="w-4 h-4 text-blue-600 dark:text-blue-400" />}
          label="Sync"
          disabled={!hasActiveDb || isRedisContext}
          title={
            !hasActiveDb
              ? dbGateTooltip
              : isRedisContext
              ? redisGateTooltip
              : "Structure & Data Synchronization"
          }
          onClick={() => hasActiveDb && !isRedisContext && openToolTab("sync")}
        />
        <RibbonButton
          icon={<ArrowLeftRight className="w-4 h-4 text-orange-600 dark:text-orange-400" />}
          label="Transfer"
          disabled={!hasActiveDb || isRedisContext}
          title={
            !hasActiveDb
              ? dbGateTooltip
              : isRedisContext
              ? redisGateTooltip
              : "Same-Engine & Cross-Engine Data Transfer Wizard"
          }
          onClick={() => hasActiveDb && !isRedisContext && openToolTab("data_transfer")}
        />
        <RibbonButton
          icon={<Download className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
          label="Import/Export"
          disabled={!hasActiveDb || isRedisContext}
          title={
            !hasActiveDb
              ? dbGateTooltip
              : isRedisContext
              ? redisGateTooltip
              : "Import / Export Wizard (CSV, JSON, Excel .xlsx, SQL)"
          }
          onClick={() => hasActiveDb && !isRedisContext && openToolTab("import_export")}
        />
        <RibbonButton
          icon={<Wrench className="w-4 h-4 text-rose-600 dark:text-rose-400" />}
          label="Tools"
          hasDropdown
          disabled={!hasActiveDb}
          active={hasActiveDb && openMenu?.key === "ribbon_tools"}
          title={
            hasActiveDb
              ? "More Power Tools (Query Builder, Charts, Automation, Data Generator)"
              : dbGateTooltip
          }
          onClick={(e) => hasActiveDb && openDropdownFromButton("ribbon_tools", e)}
        />
      </div>

      {/* Dropdown Menus via Shared Portal ContextMenu */}
      {openMenu && (
        <ContextMenu
          x={openMenu.x}
          y={openMenu.y}
          onClose={() => setOpenMenu(null)}
          className="w-56"
        >
          {openMenu.key === "connection" && (
            <>
              <div className="px-2.5 py-1 text-[0.68rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                New Connection
              </div>
              {ENGINE_OPTIONS.map((eng) => (
                <button
                  key={eng.id}
                  type="button"
                  onClick={() => {
                    openConnectionModal(null, eng.id);
                    setOpenMenu(null);
                  }}
                  className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2 cursor-pointer"
                >
                  <EngineIcon engine={eng.id} size="sm" />
                  <span>{eng.label}</span>
                </button>
              ))}
            </>
          )}

          {openMenu.key === "ribbon_tools" && (
            <>
              {isRedisContext && contextConn && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const dbName = browserContext.database ?? "db0";
                      openTab({
                        kind: "redis_browser",
                        title: `${dbName} — ${contextConn.name}`,
                        connectionId: contextConn.id,
                        database: dbName,
                      });
                      setOpenMenu(null);
                    }}
                    className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" />
                    <span>Redis Key Browser</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const dbName = browserContext.database ?? "db0";
                      openTab({
                        kind: "redis_console",
                        title: `Redis CLI — ${contextConn.name} (${dbName})`,
                        connectionId: contextConn.id,
                        database: dbName,
                        redisMode: "repl",
                      });
                      setOpenMenu(null);
                    }}
                    className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <Terminal className="w-3.5 h-3.5 text-indigo-400" />
                    <span>Redis CLI Console</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      openTab({
                        kind: "redis_info",
                        title: `Info — ${contextConn.name}`,
                        connectionId: contextConn.id,
                      });
                      setOpenMenu(null);
                    }}
                    className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <Server className="w-3.5 h-3.5 text-sky-400" />
                    <span>Redis Server Info</span>
                  </button>
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                </>
              )}
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  openToolTab("query_builder");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
              >
                <Wand2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>Visual Query Builder</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  openToolTab("charts");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
              >
                <BarChart3 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>Charts Dashboard</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  openToolTab("automation");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
              >
                <Clock className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>Automation</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  openToolTab("data_gen");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>Data Generator</span>
              </button>
            </>
          )}

          {openMenu.key === "file" && (
            <>
              <div className="px-2.5 py-1 text-[0.68rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                New Connection
              </div>
              {ENGINE_OPTIONS.map((eng) => (
                <button
                  key={eng.id}
                  type="button"
                  onClick={() => {
                    openConnectionModal(null, eng.id);
                    setOpenMenu(null);
                  }}
                  className="w-full pl-4 pr-2.5 py-1 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2 cursor-pointer"
                >
                  <EngineIcon engine={eng.id} size="sm" />
                  <span>{eng.label}</span>
                </button>
              ))}
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                type="button"
                disabled={!hasActiveDb}
                title={!hasActiveDb ? dbGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb) return;
                  handleNewQuery();
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-between cursor-pointer"
              >
                <span>{isRedisContext ? "New Redis CLI" : "New Query"}</span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+T</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveDb || !hasActiveEditorTab}
                title={
                  !hasActiveDb
                    ? dbGateTooltip
                    : !hasActiveEditorTab
                    ? "No active editor tab to save"
                    : undefined
                }
                onClick={() => {
                  if (!hasActiveDb || !hasActiveEditorTab) return;
                  dispatchMenuAction("save");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-between cursor-pointer"
              >
                <span>Save</span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+S</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveDb || !hasActiveEditorTab}
                title={
                  !hasActiveDb
                    ? dbGateTooltip
                    : !hasActiveEditorTab
                    ? "No active editor tab to save"
                    : undefined
                }
                onClick={() => {
                  if (!hasActiveDb || !hasActiveEditorTab) return;
                  dispatchMenuAction("save_as");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-between cursor-pointer"
              >
                <span>Save As...</span>
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                type="button"
                disabled={!activeTabId || activeTabId === "objects"}
                onClick={() => {
                  if (activeTabId && activeTabId !== "objects") {
                    requestCloseTab(activeTabId);
                  }
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-between cursor-pointer"
              >
                <span>Close Tab</span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+W</span>
              </button>
              <button
                type="button"
                disabled={!hasClosableTabs}
                onClick={() => {
                  requestCloseAllTabs();
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-between cursor-pointer"
              >
                <span>Close All Tabs</span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+Shift+W</span>
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  handleCloseWindow();
                }}
                className="w-full px-2.5 py-1.5 text-left text-[var(--status-danger-text)] hover:bg-[var(--status-danger-subtle)] cursor-pointer"
              >
                Exit
              </button>
            </>
          )}

          {openMenu.key === "edit" && (
            <>
              <button
                type="button"
                onClick={() => {
                  document.execCommand("cut");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between cursor-pointer"
              >
                <span>Cut</span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+X</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  document.execCommand("copy");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between cursor-pointer"
              >
                <span>Copy</span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+C</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  document.execCommand("paste");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between cursor-pointer"
              >
                <span>Paste</span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+V</span>
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  dispatchMenuAction("format_sql");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-between cursor-pointer"
              >
                <span>Format SQL</span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+Shift+F</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveDb}
                title={!hasActiveDb ? dbGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb) return;
                  setCommandPaletteOpen(true);
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-between cursor-pointer"
              >
                <span>Find / Quick Jump...</span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+K</span>
              </button>
            </>
          )}

          {openMenu.key === "view" && (
            <>
              <button
                type="button"
                onClick={() => {
                  toggleLeftSidebar();
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  {leftSidebarOpen && <Check className="w-3.5 h-3.5 text-[var(--accent-text)]" />}
                  <span>Navigation Pane</span>
                </span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+B</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  toggleRightInspector();
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  {rightInspectorOpen && <Check className="w-3.5 h-3.5 text-[var(--accent-text)]" />}
                  <span>Object Inspector</span>
                </span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+I</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  toggleBottomDrawer();
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  {bottomDrawerOpen && <Check className="w-3.5 h-3.5 text-[var(--accent-text)]" />}
                  <span>Console & History Drawer</span>
                </span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+J</span>
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                type="button"
                onClick={() => {
                  setSplitMode(splitMode === "vertical" ? "none" : "vertical");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between cursor-pointer"
              >
                <span>Split Side-by-Side</span>
                {splitMode === "vertical" && <Check className="w-3.5 h-3.5 text-[var(--accent-text)]" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSplitMode(splitMode === "horizontal" ? "none" : "horizontal");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between cursor-pointer"
              >
                <span>Split Top-Bottom</span>
                {splitMode === "horizontal" && <Check className="w-3.5 h-3.5 text-[var(--accent-text)]" />}
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <div className="px-2.5 py-1 text-[0.68rem] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Theme
              </div>
              {(["dark", "light", "system"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setTheme(mode);
                    setOpenMenu(null);
                  }}
                  className="w-full pl-4 pr-2.5 py-1 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between capitalize cursor-pointer"
                >
                  <span>{mode}</span>
                  {theme === mode && <Check className="w-3.5 h-3.5 text-[var(--accent-text)]" />}
                </button>
              ))}
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                type="button"
                onClick={() => setUiFontSize(uiFontSize + 1)}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between cursor-pointer"
              >
                <span>Zoom In</span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">A+</span>
              </button>
              <button
                type="button"
                onClick={() => setUiFontSize(uiFontSize - 1)}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between cursor-pointer"
              >
                <span>Zoom Out</span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">A-</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setUiFontSize(14);
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between cursor-pointer"
              >
                <span>Reset Zoom (14px)</span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono tabular-nums">{uiFontSize}px</span>
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                type="button"
                onClick={() => {
                  window.dispatchEvent(new CustomEvent("dba:open-shortcuts"));
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between cursor-pointer"
              >
                <span>Keyboard Shortcuts</span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+/</span>
              </button>
            </>
          )}

          {openMenu.key === "tools" && (
            <>
              {!hasActiveDb && (
                <div className="px-2.5 py-1.5 text-[0.7rem] text-[var(--text-muted)] border-b border-[var(--border-subtle)] mb-1">
                  Connect and select a database first
                </div>
              )}
              {isRedisContext && contextConn && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const dbName = browserContext.database ?? "db0";
                      openTab({
                        kind: "redis_browser",
                        title: `${dbName} — ${contextConn.name}`,
                        connectionId: contextConn.id,
                        database: dbName,
                      });
                      setOpenMenu(null);
                    }}
                    className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" />
                    <span>Redis Key Browser</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const dbName = browserContext.database ?? "db0";
                      openTab({
                        kind: "redis_console",
                        title: `Redis CLI — ${contextConn.name} (${dbName})`,
                        connectionId: contextConn.id,
                        database: dbName,
                        redisMode: "repl",
                      });
                      setOpenMenu(null);
                    }}
                    className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <Terminal className="w-3.5 h-3.5 text-indigo-400" />
                    <span>Redis CLI Console</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      openTab({
                        kind: "redis_info",
                        title: `Info — ${contextConn.name}`,
                        connectionId: contextConn.id,
                      });
                      setOpenMenu(null);
                    }}
                    className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <Server className="w-3.5 h-3.5 text-sky-400" />
                    <span>Redis Server Info</span>
                  </button>
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                </>
              )}
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  openToolTab("data_transfer");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>Data Transfer</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  openToolTab("sync");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
              >
                <GitCompare className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>Structure & Data Sync</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  openToolTab("dump_backup");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
              >
                <HardDriveDownload className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>Dump & Backup</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  openToolTab("import_export");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>Import / Export</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  openToolTab("er_model");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
              >
                <Network className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>ER Diagram Model</span>
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  openToolTab("query_builder");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
              >
                <Wand2 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>Visual Query Builder</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  openToolTab("charts");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
              >
                <BarChart3 className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>Charts Dashboard</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  openToolTab("automation");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
              >
                <Clock className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>Automation</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveDb || isRedisContext}
                title={!hasActiveDb ? dbGateTooltip : isRedisContext ? redisGateTooltip : undefined}
                onClick={() => {
                  if (!hasActiveDb || isRedisContext) return;
                  openToolTab("data_gen");
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                <span>Data Generator</span>
              </button>
            </>
          )}

          {openMenu.key === "help" && (
            <>
              <button
                type="button"
                onClick={() => {
                  window.dispatchEvent(new CustomEvent("dba:open-shortcuts"));
                  setOpenMenu(null);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Keyboard className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  <span>Keyboard Shortcuts</span>
                </span>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">Ctrl+/</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  void checkForUpdates(false);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)] flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  <span>Check for Updates...</span>
                </span>
                {availableUpdate && (
                  <span className="px-1.5 py-0.2 rounded bg-[var(--accent-subtle)] text-[var(--accent-text)] font-mono text-[0.65rem]">
                    v{availableUpdate.version}
                  </span>
                )}
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <div className="px-2.5 py-1 text-[0.7rem] text-[var(--text-muted)] flex items-center justify-between">
                <span>DBa Desktop</span>
                <span className="font-mono">v{appVersion}</span>
              </div>
            </>
          )}
        </ContextMenu>
      )}
    </header>
  );
};
