import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { isShortcutHandled } from "./lib/keyboardShortcuts";
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  Braces,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Database,
  Download,
  FileCode2,
  GitCompare,
  HardDriveDownload,
  KeyRound,
  Layers,
  Loader2,
  Network,
  Server,
  Sparkles,
  Table2,
  Terminal,
  Wand2,
  Wrench,
  X,
} from "lucide-react";
import { BottomDrawer } from "./components/BottomDrawer";
import { CommandPalette } from "./components/CommandPalette";
import { ContextMenu } from "./components/ContextMenu";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { InputPromptModal } from "./components/InputPromptModal";
import { NavicatToolbar } from "./components/NavicatToolbar";
import { ObjectExplorer } from "./components/ObjectExplorer";
import { ObjectsBrowser } from "./components/ObjectsBrowser";
import { RightInspector } from "./components/RightInspector";
import { SafetyConfirmModal } from "./components/SafetyConfirmModal";
import { ToastContainer } from "./components/ToastContainer";
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui";
import {
  hasActiveDbContext,
  useWorkbenchStore,
  type WorkbenchTab,
} from "./store/useWorkbenchStore";

function lazyNamed<P extends object, K extends string>(
  factory: () => Promise<Record<K, React.ComponentType<P>>>,
  exportName: K
): React.LazyExoticComponent<React.ComponentType<P>> {
  return React.lazy(async () => {
    const mod = await factory();
    return { default: mod[exportName] };
  });
}

const AutomationWorkbench = lazyNamed(
  () => import("./components/AutomationWorkbench"),
  "AutomationWorkbench"
);
const ChartDashboardBuilder = lazyNamed(
  () => import("./components/ChartDashboardBuilder"),
  "ChartDashboardBuilder"
);
const DataGenWizard = lazyNamed(
  () => import("./components/DataGenWizard"),
  "DataGenWizard"
);
const DataTransferWizard = lazyNamed(
  () => import("./components/DataTransferWizard"),
  "DataTransferWizard"
);
const DataViewer = lazyNamed(
  () => import("./components/DataViewer"),
  "DataViewer"
);
const DumpBackupWizard = lazyNamed(
  () => import("./components/DumpBackupWizard"),
  "DumpBackupWizard"
);
const ErDiagramDesigner = lazyNamed(
  () => import("./components/ErDiagramDesigner"),
  "ErDiagramDesigner"
);
const ImportExportWizard = lazyNamed(
  () => import("./components/ImportExportWizard"),
  "ImportExportWizard"
);
const MongoCollectionDesigner = lazyNamed(
  () => import("./components/MongoCollectionDesigner"),
  "MongoCollectionDesigner"
);
const MongoQueryEditor = lazyNamed(
  () => import("./components/MongoQueryEditor"),
  "MongoQueryEditor"
);
const MongoViewer = lazyNamed(
  () => import("./components/MongoViewer"),
  "MongoViewer"
);
const ObjectScriptDesigner = lazyNamed(
  () => import("./components/ObjectScriptDesigner"),
  "ObjectScriptDesigner"
);
const QueryEditor = lazyNamed(
  () => import("./components/QueryEditor"),
  "QueryEditor"
);
const RedisConsole = lazyNamed(
  () => import("./components/RedisConsole"),
  "RedisConsole"
);
const RedisKeyBrowser = lazyNamed(
  () => import("./components/RedisKeyBrowser"),
  "RedisKeyBrowser"
);
const RedisServerInfo = lazyNamed(
  () => import("./components/RedisServerInfo"),
  "RedisServerInfo"
);
const SyncWizard = lazyNamed(
  () => import("./components/SyncWizard"),
  "SyncWizard"
);
const TableDesigner = lazyNamed(
  () => import("./components/TableDesigner"),
  "TableDesigner"
);
const VisualQueryBuilder = lazyNamed(
  () => import("./components/VisualQueryBuilder"),
  "VisualQueryBuilder"
);

const ConnectionModal = lazyNamed(
  () => import("./components/ConnectionModal"),
  "ConnectionModal"
);
const ExecuteRoutineModal = lazyNamed(
  () => import("./components/ExecuteRoutineModal"),
  "ExecuteRoutineModal"
);
const ShortcutsModal = lazyNamed(
  () => import("./components/ShortcutsModal"),
  "ShortcutsModal"
);
const UpdateModal = lazyNamed(
  () => import("./components/UpdateModal"),
  "UpdateModal"
);

const TabLoadingFallback: React.FC = () => (
  <div className="h-full w-full flex items-center justify-center gap-2 text-xs text-[var(--text-muted)] bg-[var(--surface-canvas)]">
    <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-text)]" />
    <span>Loading workbench module...</span>
  </div>
);

const renderTabIcon = (kind: WorkbenchTab["kind"]) => {
  switch (kind) {
    case "objects":
      return <Database className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />;
    case "table":
      return <Table2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />;
    case "query":
      return <FileCode2 className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />;
    case "designer":
      return <Wrench className="w-3.5 h-3.5 text-[var(--status-warning-text)] shrink-0" />;
    case "object_designer":
      return <Wrench className="w-3.5 h-3.5 text-[var(--status-warning-text)] shrink-0" />;
    case "mongo_collection":
      return <Layers className="w-3.5 h-3.5 text-[var(--status-success-text)] shrink-0" />;
    case "mongo_query":
      return <Braces className="w-3.5 h-3.5 text-[var(--status-success-text)] shrink-0" />;
    case "mongo_designer":
      return <Wrench className="w-3.5 h-3.5 text-[var(--status-success-text)] shrink-0" />;
    case "redis_browser":
      return <KeyRound className="w-3.5 h-3.5 text-rose-500 shrink-0" />;
    case "redis_console":
      return <Terminal className="w-3.5 h-3.5 text-rose-500 shrink-0" />;
    case "redis_info":
      return <Server className="w-3.5 h-3.5 text-rose-500 shrink-0" />;
    case "import_export":
      return <Download className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />;
    case "dump_backup":
      return <HardDriveDownload className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />;
    case "data_transfer":
      return <ArrowLeftRight className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />;
    case "sync":
      return <GitCompare className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />;
    case "er_model":
      return <Network className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />;
    case "query_builder":
      return <Wand2 className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />;
    case "automation":
      return <Clock className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />;
    case "charts":
      return <BarChart3 className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />;
    case "data_gen":
      return <Sparkles className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />;
  }
};

const TabContent: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
  if (tab.kind === "objects") {
    return <ObjectsBrowser />;
  }

  const renderLazyTab = () => {
    switch (tab.kind) {
      case "table":
        return <DataViewer tab={tab} />;
      case "query":
        return <QueryEditor tab={tab} />;
      case "designer":
        return <TableDesigner tab={tab} />;
      case "object_designer":
        return <ObjectScriptDesigner tab={tab} />;
      case "mongo_collection":
        return <MongoViewer tab={tab} />;
      case "mongo_query":
        return <MongoQueryEditor tab={tab} />;
      case "mongo_designer":
        return <MongoCollectionDesigner tab={tab} />;
      case "redis_browser":
        return <RedisKeyBrowser tab={tab} />;
      case "redis_console":
        return <RedisConsole tab={tab} />;
      case "redis_info":
        return <RedisServerInfo tab={tab} />;
      case "import_export":
        return <ImportExportWizard tab={tab} />;
      case "dump_backup":
        return <DumpBackupWizard tab={tab} />;
      case "data_transfer":
        return <DataTransferWizard tab={tab} />;
      case "sync":
        return <SyncWizard tab={tab} />;
      case "er_model":
        return <ErDiagramDesigner tab={tab} />;
      case "query_builder":
        return <VisualQueryBuilder tab={tab} />;
      case "automation":
        return <AutomationWorkbench tab={tab} />;
      case "charts":
        return <ChartDashboardBuilder tab={tab} />;
      case "data_gen":
        return <DataGenWizard tab={tab} />;
      default:
        return <ObjectsBrowser />;
    }
  };

  return <Suspense fallback={<TabLoadingFallback />}>{renderLazyTab()}</Suspense>;
};

export function App() {
  const {
    theme,
    uiFontSize,
    leftSidebarOpen,
    rightInspectorOpen,
    bottomDrawerOpen,
    toggleLeftSidebar,
    toggleRightInspector,
    toggleBottomDrawer,
    leftSidebarWidth,
    rightInspectorWidth,
    bottomDrawerHeight,
    setLeftSidebarWidth,
    setRightInspectorWidth,
    setBottomDrawerHeight,
    tabs,
    activeTabId,
    secondaryTabId,
    splitMode,
    setActiveTab,
    setSecondaryTab,
    closeTab,
    requestCloseTab,
    reorderTabs,
    requestCloseOtherTabs,
    requestCloseTabsToRight,
    requestCloseAllTabs,
    unsavedCloseModal,
    closeUnsavedCloseModal,
    inputPromptModal,
    closeInputPromptModal,
    connectionModalOpen,
    executeRoutineModal,
    updateModalOpen,
    openTab,
    connections,
    connectedIds,
    browserContext,
    activeConnectionId,
    setCommandPaletteOpen,
    bootstrap,
    checkForUpdates,
  } = useWorkbenchStore();

  const hasActiveDb = hasActiveDbContext(browserContext, connectedIds);

  // Chrome-like tab drag-and-drop, overflow controls & context menu state
  const tabBarRef = useRef<HTMLDivElement | null>(null);
  const tabStripRef = useRef<HTMLDivElement | null>(null);
  const tabElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const tabListMenuRef = useRef<HTMLDivElement | null>(null);
  const suppressClickRef = useRef(false);
  const [tabListOpen, setTabListOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [tabScrollState, setTabScrollState] = useState({
    overflowing: false,
    canLeft: false,
    canRight: false,
  });
  const [dragState, setDragState] = useState<{
    draggingId: string;
    insertBeforeIdx: number;
  } | null>(null);
  const [tabCtxMenu, setTabCtxMenu] = useState<{
    x: number;
    y: number;
    tabId: string;
  } | null>(null);

  const updateTabScrollState = useCallback(() => {
    const bar = tabBarRef.current;
    if (!bar) return;
    if (bar.scrollTop !== 0) {
      bar.scrollTop = 0;
    }
    const contentWidth = Math.max(bar.scrollWidth, tabStripRef.current?.scrollWidth ?? 0);
    const maxScroll = contentWidth - bar.clientWidth;
    const overflowing = maxScroll > 2;
    if (!overflowing && bar.scrollLeft !== 0) {
      bar.scrollLeft = 0;
    }
    const canLeft = overflowing && bar.scrollLeft > 2;
    const canRight = overflowing && bar.scrollLeft < maxScroll - 2;
    setTabScrollState((prev) =>
      prev.overflowing === overflowing &&
      prev.canLeft === canLeft &&
      prev.canRight === canRight
        ? prev
        : { overflowing, canLeft, canRight }
    );
  }, []);

  const scrollTabBarBy = useCallback(
    (delta: number) => {
      const bar = tabBarRef.current;
      if (!bar) return;
      const maxScroll = Math.max(0, bar.scrollWidth - bar.clientWidth);
      if (maxScroll <= 2) {
        if (bar.scrollLeft !== 0) bar.scrollLeft = 0;
        if (bar.scrollTop !== 0) bar.scrollTop = 0;
        updateTabScrollState();
        return;
      }
      bar.scrollLeft = Math.max(0, Math.min(maxScroll, bar.scrollLeft + delta));
      if (bar.scrollTop !== 0) bar.scrollTop = 0;
      updateTabScrollState();
    },
    [updateTabScrollState]
  );

  // Panel resize splitter helper
  const startPanelResize = (
    e: React.PointerEvent<HTMLDivElement>,
    kind: "left" | "right" | "bottom"
  ) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const initialSize =
      kind === "left"
        ? leftSidebarWidth
        : kind === "right"
        ? rightInspectorWidth
        : bottomDrawerHeight;

    document.body.style.cursor = kind === "bottom" ? "row-resize" : "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: PointerEvent) => {
      if (kind === "left") {
        setLeftSidebarWidth(initialSize + (ev.clientX - startX));
      } else if (kind === "right") {
        setRightInspectorWidth(initialSize - (ev.clientX - startX));
      } else {
        setBottomDrawerHeight(initialSize - (ev.clientY - startY));
      }
    };

    const onUp = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // Unsaved Changes Dialog handles Escape automatically via Radix Dialog

  const handleTabPointerDown = (e: React.PointerEvent<HTMLDivElement>, tabId: string) => {
    if (e.button !== 0 || tabId === "objects") return;
    if ((e.target as HTMLElement).closest("button")) return;

    const startX = e.clientX;
    const startY = e.clientY;
    let isDragging = false;
    let latestInsertIdx = tabs.findIndex((t) => t.id === tabId);
    let scrollRaf: number | null = null;
    let lastClientX = startX;

    const computeInsertBeforeIdx = (clientX: number): number => {
      // Index 0 ("objects") is always pinned; valid insertion slots are 1..tabs.length
      for (let i = 1; i < tabs.length; i++) {
        const el = tabElsRef.current.get(tabs[i].id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const midX = rect.left + rect.width / 2;
        if (clientX < midX) {
          return i;
        }
      }
      return tabs.length;
    };

    const tickAutoScroll = () => {
      const bar = tabBarRef.current;
      if (!bar || !isDragging) {
        scrollRaf = null;
        return;
      }
      if (bar.scrollWidth > bar.clientWidth + 2) {
        const rect = bar.getBoundingClientRect();
        const edge = 36;
        if (lastClientX < rect.left + edge) {
          bar.scrollLeft -= 8;
        } else if (lastClientX > rect.right - edge) {
          bar.scrollLeft += 8;
        }
      }
      scrollRaf = window.requestAnimationFrame(tickAutoScroll);
    };

    const onPointerMove = (ev: PointerEvent) => {
      lastClientX = ev.clientX;
      if (!isDragging) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
        isDragging = true;
        if (scrollRaf === null) {
          scrollRaf = window.requestAnimationFrame(tickAutoScroll);
        }
      }
      latestInsertIdx = computeInsertBeforeIdx(ev.clientX);
      setDragState({ draggingId: tabId, insertBeforeIdx: latestInsertIdx });
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      if (scrollRaf !== null) {
        window.cancelAnimationFrame(scrollRaf);
        scrollRaf = null;
      }
      setDragState(null);
    };

    const onPointerUp = () => {
      if (isDragging) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        const fromIdx = tabs.findIndex((t) => t.id === tabId);
        if (fromIdx > 0) {
          const toIndex =
            latestInsertIdx > fromIdx ? latestInsertIdx - 1 : latestInsertIdx;
          reorderTabs(tabId, Math.max(1, toIndex));
        }
      }
      cleanup();
    };

    const onPointerCancel = () => {
      cleanup();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  };

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const timer = window.setTimeout(() => {
      void checkForUpdates(true);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [checkForUpdates]);

  // Keep the active tab scrolled into view horizontally without triggering
  // WebKitGTK's smooth scrollIntoView() compositor/clipping glitches.
  useEffect(() => {
    const bar = tabBarRef.current;
    if (!bar) return;
    const syncScroll = () => {
      if (bar.scrollTop !== 0) {
        bar.scrollTop = 0;
      }
      const contentWidth = Math.max(bar.scrollWidth, tabStripRef.current?.scrollWidth ?? 0);
      const maxScroll = Math.max(0, contentWidth - bar.clientWidth);
      if (maxScroll <= 2) {
        if (bar.scrollLeft !== 0) {
          bar.scrollLeft = 0;
        }
        updateTabScrollState();
        return;
      }
      if (activeTabId) {
        const el = tabElsRef.current.get(activeTabId);
        if (el) {
          const barRect = bar.getBoundingClientRect();
          const elRect = el.getBoundingClientRect();
          if (elRect.left < barRect.left) {
            bar.scrollLeft = Math.max(0, bar.scrollLeft + (elRect.left - barRect.left));
          } else if (elRect.right > barRect.right) {
            bar.scrollLeft = Math.min(maxScroll, bar.scrollLeft + (elRect.right - barRect.right));
          }
        }
      }
      updateTabScrollState();
    };
    syncScroll();
    const id = window.requestAnimationFrame(syncScroll);
    return () => window.cancelAnimationFrame(id);
  }, [activeTabId, tabs, updateTabScrollState]);

  // Track horizontal overflow on tab bar / strip resize or tab list changes
  useEffect(() => {
    const bar = tabBarRef.current;
    const strip = tabStripRef.current;
    if (!bar) return;
    updateTabScrollState();
    const ro = new ResizeObserver(updateTabScrollState);
    ro.observe(bar);
    if (strip) ro.observe(strip);
    return () => ro.disconnect();
  }, [tabs, uiFontSize, updateTabScrollState]);

  // Close open-tabs dropdown on outside click or Escape
  useEffect(() => {
    if (!tabListOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (tabListMenuRef.current && !tabListMenuRef.current.contains(e.target as Node)) {
        setTabListOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTabListOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [tabListOpen]);

  useEffect(() => {
    document.documentElement.style.setProperty("--dv-root-font-size", `${uiFontSize}px`);
  }, [uiFontSize]);

  useEffect(() => {
    const root = document.documentElement;
    const apply = (dark: boolean) => {
      root.classList.toggle("dark", dark);
      root.style.backgroundColor = dark ? "#16171a" : "#ffffff";
      root.style.colorScheme = dark ? "dark" : "light";
    };
    if (theme === "dark") apply(true);
    else if (theme === "light") apply(false);
    else {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      apply(mq.matches);
      const handler = (e: MediaQueryListEvent) => apply(e.matches);
      mq.addEventListener("change", handler);
      return () => mq.removeEventListener("change", handler);
    }
  }, [theme]);

  useEffect(() => {
    const onOpenShortcuts = () => setShortcutsOpen((o) => !o);
    window.addEventListener("dba:open-shortcuts", onOpenShortcuts);
    return () => window.removeEventListener("dba:open-shortcuts", onOpenShortcuts);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isShortcutHandled(e)) return;

      // F6 -> Toggle Console / History Drawer (Navicat-style Console shortcut)
      if (e.key === "F6" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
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
        e.preventDefault();
        toggleBottomDrawer();
        return;
      }

      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();

      // Ctrl+/ -> Keyboard Shortcuts Cheat Sheet
      if (e.key === "/" || e.code === "Slash") {
        e.preventDefault();
        setShortcutsOpen((o) => !o);
        return;
      }

      // Ctrl+Shift+E -> Focus Sidebar Explorer Search (auto-open sidebar if collapsed)
      if (e.shiftKey && key === "e") {
        e.preventDefault();
        if (!leftSidebarOpen) {
          toggleLeftSidebar();
        }
        window.requestAnimationFrame(() => {
          window.dispatchEvent(new CustomEvent("dba:focus-sidebar-search"));
        });
        return;
      }

      // Ctrl+Tab / Ctrl+Shift+Tab -> Next / Previous Tab
      if (e.key === "Tab" && tabs.length > 1) {
        e.preventDefault();
        const curIdx = tabs.findIndex((t) => t.id === activeTabId);
        const base = curIdx >= 0 ? curIdx : 0;
        const nextIdx = e.shiftKey
          ? (base - 1 + tabs.length) % tabs.length
          : (base + 1) % tabs.length;
        setActiveTab(tabs[nextIdx].id);
        return;
      }

      // Ctrl+1..9 -> Jump to Tab N (9 = last tab if > 9)
      if (!e.shiftKey && !e.altKey && e.key >= "1" && e.key <= "9") {
        e.preventDefault();
        const num = Number(e.key);
        const targetIdx = num === 9 && tabs.length > 9 ? tabs.length - 1 : num - 1;
        if (tabs[targetIdx]) {
          setActiveTab(tabs[targetIdx].id);
        }
        return;
      }

      // Panel toggles: Ctrl+B (Sidebar), Ctrl+I (Inspector), Ctrl+J / Ctrl+` (Console Drawer)
      if (!e.shiftKey && !e.altKey && key === "b") {
        e.preventDefault();
        toggleLeftSidebar();
        return;
      }
      if (!e.shiftKey && !e.altKey && key === "i") {
        e.preventDefault();
        toggleRightInspector();
        return;
      }
      if (!e.shiftKey && !e.altKey && (key === "j" || e.key === "`" || e.code === "Backquote")) {
        e.preventDefault();
        toggleBottomDrawer();
        return;
      }

      if (key === "k") {
        e.preventDefault();
        if (hasActiveDb) {
          setCommandPaletteOpen(true);
        }
      } else if (!e.shiftKey && !e.altKey && (key === "t" || key === "q")) {
        e.preventDefault();
        if (!hasActiveDb) return;
        const activeConn = connections.find((c) => c.id === browserContext.connectionId);
        if (activeConn?.engine === "mongodb") {
          openTab({
            kind: "mongo_query",
            title: `Query — ${activeConn.name}`,
            connectionId: activeConn.id,
            database: browserContext.database ?? activeConn.database ?? undefined,
            mongoMode: "mql",
          });
        } else if (activeConn?.engine === "redis") {
          const parsedDb = Number.parseInt(
            (browserContext.database ?? "").replace(/^db/i, ""),
            10
          );
          const dbIndex = Number.isFinite(parsedDb) ? parsedDb : (activeConn.redis?.dbIndex ?? 0);
          openTab({
            kind: "redis_console",
            title: `Redis CLI — ${activeConn.name}`,
            connectionId: activeConn.id,
            database: `db${dbIndex}`,
            redisMode: "repl",
          });
        } else {
          openTab({
            kind: "query",
            title: activeConn ? `Query — ${activeConn.name}` : "New Query",
            connectionId: browserContext.connectionId ?? activeConnectionId ?? undefined,
            database: browserContext.database ?? activeConn?.database ?? undefined,
            sql: "-- Write SQL here (Ctrl+Enter to execute)\n",
          });
        }
      } else if (e.shiftKey && key === "w") {
        e.preventDefault();
        requestCloseAllTabs();
      } else if (!e.shiftKey && key === "w" && activeTabId && activeTabId !== "objects") {
        e.preventDefault();
        requestCloseTab(activeTabId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    hasActiveDb,
    connections,
    browserContext,
    setCommandPaletteOpen,
    openTab,
    activeConnectionId,
    activeTabId,
    tabs,
    setActiveTab,
    requestCloseTab,
    requestCloseAllTabs,
    leftSidebarOpen,
    toggleLeftSidebar,
    toggleRightInspector,
    toggleBottomDrawer,
  ]);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  const secondaryTab = tabs.find((t) => t.id === secondaryTabId);

  // Detect duplicate table/collection names opened across different databases/connections
  const duplicateObjectTitles = new Map<string, Set<string>>();
  for (const t of tabs) {
    if (t.kind === "table" || t.kind === "mongo_collection") {
      const objName = t.table ?? t.collection ?? t.title;
      const originKey = `${t.connectionId ?? ""}::${t.database ?? ""}::${t.schema ?? ""}`;
      if (!duplicateObjectTitles.has(objName)) {
        duplicateObjectTitles.set(objName, new Set());
      }
      duplicateObjectTitles.get(objName)!.add(originKey);
    }
  }

  const getTabTooltip = (t: WorkbenchTab): string | undefined => {
    if (
      t.kind === "table" ||
      t.kind === "mongo_collection" ||
      t.kind === "designer" ||
      t.kind === "mongo_designer"
    ) {
      const conn = connections.find((c) => c.id === t.connectionId);
      const connLabel = conn?.name ?? t.connectionId ?? "Unknown Connection";
      const dbPart = t.database
        ? t.schema && t.schema !== t.database
          ? `${t.database}.${t.schema}`
          : t.database
        : conn?.database ?? "";
      const objName = t.table ?? t.collection ?? t.title;
      return dbPart ? `${connLabel} / ${dbPart} / ${objName}` : `${connLabel} / ${objName}`;
    }
    return t.title;
  };

  const getTabDbBadge = (t: WorkbenchTab): string | null => {
    if (t.kind !== "table" && t.kind !== "mongo_collection") return null;
    const objName = t.table ?? t.collection ?? t.title;
    const origins = duplicateObjectTitles.get(objName);
    if (!origins || origins.size < 2) return null;
    const conn = connections.find((c) => c.id === t.connectionId);
    const dbName = t.database ?? conn?.database ?? "";
    const sameDbDifferentConn = tabs.some(
      (other) =>
        other.id !== t.id &&
        (other.kind === "table" || other.kind === "mongo_collection") &&
        (other.table ?? other.collection ?? other.title) === objName &&
        (other.database ?? "") === dbName &&
        other.connectionId !== t.connectionId
    );
    if (sameDbDifferentConn && conn?.name) {
      return dbName ? `@${conn.name}/${dbName}` : `@${conn.name}`;
    }
    return dbName ? `@${dbName}` : conn?.name ? `@${conn.name}` : null;
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[var(--surface-canvas)] text-[var(--text-primary)] overflow-hidden">
      <NavicatToolbar />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {leftSidebarOpen && (
          <>
            <ObjectExplorer />
            <div
              role="separator"
              aria-orientation="vertical"
              onPointerDown={(e) => startPanelResize(e, "left")}
              className="w-1 -mx-[2px] shrink-0 z-20 cursor-col-resize bg-transparent hover:bg-[var(--accent)]/60 active:bg-[var(--accent)] transition-colors"
            />
          </>
        )}

        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {/* Tab Bar — Ultra-slim 3px horizontal scrollbar, wheel scroll, ‹ › arrows & tab list dropdown */}
          <div className="h-9 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-stretch select-none relative shrink-0">
            <div
              ref={tabBarRef}
              onScroll={updateTabScrollState}
              onWheel={(e) => {
                const bar = tabBarRef.current;
                if (!bar || bar.scrollWidth <= bar.clientWidth + 2) return;
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                  bar.scrollLeft += e.deltaY;
                }
              }}
              className={`flex-1 min-w-0 min-h-0 h-full relative ${
                tabScrollState.overflowing ? "tab-bar-scroll" : "overflow-hidden"
              }`}
            >
              <div
                ref={tabStripRef}
                className="flex w-max min-w-full h-full items-stretch pl-0 pr-1.5"
              >
                {tabs.map((t, idx) => {
                  const isActive = t.id === activeTab?.id;
                  const isDragging = dragState?.draggingId === t.id;
                  const showDropBefore =
                    dragState !== null &&
                    dragState.insertBeforeIdx === idx &&
                    idx >= 1;
                  const showDropAfterLast =
                    dragState !== null &&
                    idx === tabs.length - 1 &&
                    dragState.insertBeforeIdx === tabs.length;

                  return (
                    <React.Fragment key={t.id}>
                      {showDropBefore && (
                        <div className="w-0.5 h-6 self-center rounded-full bg-[var(--accent)] shrink-0 -mx-0.5 z-10 pointer-events-none" />
                      )}
                      <div
                        ref={(el) => {
                          if (el) tabElsRef.current.set(t.id, el);
                          else tabElsRef.current.delete(t.id);
                        }}
                        title={getTabTooltip(t)}
                        onPointerDown={(e) => handleTabPointerDown(e, t.id)}
                        onClick={() => {
                          if (suppressClickRef.current) return;
                          setActiveTab(t.id);
                        }}
                        onMouseDown={(e) => {
                          if (e.button === 1 && t.id !== "objects") {
                            e.preventDefault();
                          }
                        }}
                        onAuxClick={(e) => {
                          if (e.button === 1 && t.id !== "objects") {
                            e.preventDefault();
                            requestCloseTab(t.id);
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setTabCtxMenu({ x: e.clientX, y: e.clientY, tabId: t.id });
                        }}
                        className={`group relative h-full px-3 text-xs flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors border-r border-[var(--border-subtle)] ${
                          isActive
                            ? "bg-[var(--surface-canvas)] text-[var(--text-primary)] font-medium shadow-[inset_0_2px_0_0_var(--accent)]"
                            : "bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                        } ${isDragging ? "opacity-50 scale-[0.98] ring-1 ring-[var(--accent)]/60" : ""}`}
                      >
                        {renderTabIcon(t.kind)}
                        <span className="max-w-[180px] truncate">
                          {t.title}
                          {t.dirty ? " •" : ""}
                        </span>
                        {(() => {
                          const badge = getTabDbBadge(t);
                          return badge ? (
                            <span className="max-w-[110px] truncate px-1 py-0.2 rounded text-[0.65rem] font-normal bg-[var(--surface-elevated)] text-[var(--text-secondary)]">
                              {badge}
                            </span>
                          ) : null;
                        })()}
                        {t.id !== "objects" && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              requestCloseTab(t.id);
                            }}
                            className="p-0.5 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] opacity-60 group-hover:opacity-100 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      {showDropAfterLast && (
                        <div className="w-0.5 h-6 self-center rounded-full bg-[var(--accent)] shrink-0 -mx-0.5 z-10 pointer-events-none" />
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            {(tabScrollState.overflowing || tabs.length > 1) && (
              <div className="flex items-center gap-0.5 px-1 border-l border-[var(--border-subtle)] bg-[var(--surface-panel)] shrink-0">
                {tabScrollState.overflowing && (
                  <>
                    <button
                      type="button"
                      disabled={!tabScrollState.canLeft}
                      onClick={() => scrollTabBarBy(-220)}
                      title="Scroll Tabs Left"
                      aria-label="Scroll Tabs Left"
                      className="h-6 w-6 rounded-[var(--radius-xs)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={!tabScrollState.canRight}
                      onClick={() => scrollTabBarBy(220)}
                      title="Scroll Tabs Right"
                      aria-label="Scroll Tabs Right"
                      className="h-6 w-6 rounded-[var(--radius-xs)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}

                <div ref={tabListMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setTabListOpen((v) => !v)}
                    title={`All Open Tabs (${tabs.length})`}
                    aria-label="All Open Tabs"
                    className={`h-6 px-1.5 rounded-[var(--radius-xs)] flex items-center gap-0.5 text-[0.7rem] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer ${
                      tabListOpen ? "bg-[var(--surface-hover)] text-[var(--text-primary)]" : ""
                    }`}
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>

                  {tabListOpen && (
                    <div className="absolute right-0 top-full mt-1 w-64 max-h-80 overflow-y-auto rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-card)] shadow-[var(--shadow-popover)] p-1 z-40 text-xs">
                      <div className="px-2 py-1 text-[0.68rem] font-semibold uppercase tracking-wider text-[var(--text-muted)] border-b border-[var(--border-subtle)] mb-1">
                        Open Tabs ({tabs.length})
                      </div>
                      {tabs.map((t) => {
                        const isActive = t.id === activeTab?.id;
                        const badge = getTabDbBadge(t);
                        return (
                          <div
                            key={t.id}
                            onClick={() => {
                              setActiveTab(t.id);
                              setTabListOpen(false);
                            }}
                            title={getTabTooltip(t)}
                            className={`group px-2 py-1.5 rounded-[var(--radius-xs)] flex items-center gap-2 cursor-pointer ${
                              isActive
                                ? "bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium"
                                : "text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                            }`}
                          >
                            {renderTabIcon(t.kind)}
                            <span className="flex-1 truncate">
                              {t.title}
                              {t.dirty ? " •" : ""}
                            </span>
                            {badge && (
                              <span className="max-w-[90px] truncate px-1 rounded text-[0.65rem] bg-[var(--surface-elevated)] text-[var(--text-secondary)]">
                                {badge}
                              </span>
                            )}
                            {t.id !== "objects" && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  requestCloseTab(t.id);
                                }}
                                title="Close Tab"
                                className="p-0.5 rounded-[var(--radius-xs)] opacity-50 group-hover:opacity-100 hover:bg-[var(--surface-elevated)] cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {tabCtxMenu && (() => {
            const targetIdx = tabs.findIndex((t) => t.id === tabCtxMenu.tabId);
            const isObjects = tabCtxMenu.tabId === "objects";
            const hasClosableOthers = tabs.some(
              (t) => t.id !== "objects" && t.id !== tabCtxMenu.tabId
            );
            const hasTabsToRight = targetIdx !== -1 && targetIdx < tabs.length - 1;
            const hasClosableAny = tabs.some((t) => t.id !== "objects");

            return (
              <ContextMenu
                x={tabCtxMenu.x}
                y={tabCtxMenu.y}
                onClose={() => setTabCtxMenu(null)}
                className="w-48"
              >
                <button
                  type="button"
                  disabled={isObjects}
                  onClick={() => {
                    requestCloseTab(tabCtxMenu.tabId);
                    setTabCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={!hasClosableOthers}
                  onClick={() => {
                    requestCloseOtherTabs(tabCtxMenu.tabId);
                    setTabCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Close Others
                </button>
                <button
                  type="button"
                  disabled={!hasTabsToRight}
                  onClick={() => {
                    requestCloseTabsToRight(tabCtxMenu.tabId);
                    setTabCtxMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Close Tabs to the Right
                </button>
                <div className="my-1 border-t border-[var(--border-subtle)]" />
                <button
                  type="button"
                  disabled={!hasClosableAny}
                  onClick={() => {
                    requestCloseAllTabs();
                    setTabCtxMenu(null);
                  }}
                  className="w-full px-2.5 py-1.5 text-left text-[var(--status-danger-text)] hover:bg-[var(--status-danger-subtle)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  Close All
                </button>
              </ContextMenu>
            );
          })()}

          {/* Keep-Alive Tab Container (CSS hidden, 0 unmount on tab switch) */}
          <div
            className={`flex-1 flex min-h-0 overflow-hidden ${
              splitMode === "horizontal" ? "flex-col" : "flex-row"
            }`}
          >
            <div className="flex-1 min-w-0 min-h-0 overflow-hidden relative">
              {tabs.map((t) => {
                const isVisible = t.id === activeTab?.id;
                return (
                  <div
                    key={t.id}
                    className={isVisible ? "block h-full w-full" : "hidden"}
                  >
                    <ErrorBoundary
                      variant="tab"
                      title={t.title}
                      resetKey={`${t.id}:${t.kind}`}
                      onCloseTab={t.id !== "objects" ? () => closeTab(t.id) : undefined}
                      onError={(err) => {
                        try {
                          useWorkbenchStore
                            .getState()
                            .addLog("error", `Tab "${t.title}" crashed: ${err.message}`);
                        } catch {
                          // ignore logging error
                        }
                      }}
                    >
                      <TabContent tab={t} />
                    </ErrorBoundary>
                  </div>
                );
              })}
            </div>

            {splitMode !== "none" && (
              <div
                className={`flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden ${
                  splitMode === "horizontal"
                    ? "border-t border-[var(--border-default)]"
                    : "border-l border-[var(--border-default)]"
                }`}
              >
                <div className="h-8 px-2.5 bg-[var(--surface-panel)] border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs shrink-0">
                  <span className="text-[var(--text-muted)] font-medium">Split Pane</span>
                  <Select
                    value={secondaryTabId ?? ""}
                    onValueChange={(val) => setSecondaryTab(val || null)}
                  >
                    <SelectTrigger size="xs" className="w-52">
                      <SelectValue placeholder="Select tab..." />
                    </SelectTrigger>
                    <SelectContent>
                      {tabs.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex-1 min-h-0 overflow-hidden">
                  {secondaryTab && secondaryTab.id === activeTab?.id ? (
                    <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)] p-4 text-center">
                      Select a different tab to compare side-by-side
                    </div>
                  ) : secondaryTab ? (
                    <ErrorBoundary
                      key={`split-eb-${secondaryTab.id}`}
                      variant="tab"
                      title={secondaryTab.title}
                      resetKey={`split:${secondaryTab.id}:${secondaryTab.kind}`}
                      onCloseTab={
                        secondaryTab.id !== "objects"
                          ? () => closeTab(secondaryTab.id)
                          : undefined
                      }
                      onError={(err) => {
                        try {
                          useWorkbenchStore
                            .getState()
                            .addLog(
                              "error",
                              `Split tab "${secondaryTab.title}" crashed: ${err.message}`
                            );
                        } catch {
                          // ignore logging error
                        }
                      }}
                    >
                      <TabContent key={`split-${secondaryTab.id}`} tab={secondaryTab} />
                    </ErrorBoundary>
                  ) : (
                    <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)] p-4 text-center">
                      Open another tab to compare side-by-side
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {bottomDrawerOpen && (
            <div
              role="separator"
              aria-orientation="horizontal"
              onPointerDown={(e) => startPanelResize(e, "bottom")}
              className="h-1 -my-[2px] shrink-0 z-20 cursor-row-resize bg-transparent hover:bg-[var(--accent)]/60 active:bg-[var(--accent)] transition-colors"
            />
          )}
          <BottomDrawer />
        </main>

        {rightInspectorOpen && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              onPointerDown={(e) => startPanelResize(e, "right")}
              className="w-1 -mx-[2px] shrink-0 z-20 cursor-col-resize bg-transparent hover:bg-[var(--accent)]/60 active:bg-[var(--accent)] transition-colors"
            />
            <RightInspector />
          </>
        )}
      </div>

      {/* Unsaved Changes Confirmation Dialog */}
      <Dialog
        open={Boolean(unsavedCloseModal)}
        onOpenChange={(open) => {
          if (!open) closeUnsavedCloseModal();
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[var(--status-warning-text)] shrink-0" />
              <span>{unsavedCloseModal?.title}</span>
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-2 text-xs text-[var(--text-secondary)]">
            <p>{unsavedCloseModal?.message}</p>
            {unsavedCloseModal && unsavedCloseModal.dirtyTabTitles.length > 1 && (
              <ul className="list-disc pl-5 text-[var(--text-muted)] space-y-0.5 max-h-32 overflow-y-auto">
                {unsavedCloseModal.dirtyTabTitles.map((title, idx) => (
                  <li key={idx} className="truncate">
                    {title}
                  </li>
                ))}
              </ul>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={closeUnsavedCloseModal}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => unsavedCloseModal?.onConfirm()}
            >
              Discard &amp; Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Suspense fallback={null}>
        {connectionModalOpen && <ConnectionModal />}
        {executeRoutineModal && <ExecuteRoutineModal />}
        {shortcutsOpen && (
          <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        )}
        {updateModalOpen && <UpdateModal />}
      </Suspense>
      <CommandPalette />
      <SafetyConfirmModal />
      {inputPromptModal && (
        <InputPromptModal
          open={true}
          {...inputPromptModal}
          onClose={closeInputPromptModal}
        />
      )}
      <ToastContainer />
    </div>
  );
}

export default App;
