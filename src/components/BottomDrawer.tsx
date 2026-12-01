import React, { useState } from "react";
import { Clock, Search, Terminal, Trash2, X } from "lucide-react";
import { Input } from "@/components/ui";
import { useWorkbenchStore } from "../store/useWorkbenchStore";

export const BottomDrawer: React.FC = () => {
  const {
    bottomDrawerOpen,
    bottomDrawerTab,
    bottomDrawerHeight,
    setBottomDrawerTab,
    toggleBottomDrawer,
    consoleLogs,
    clearLogs,
    queryHistory,
    refreshHistory,
    openTab,
  } = useWorkbenchStore();

  const [historySearch, setHistorySearch] = useState("");

  if (!bottomDrawerOpen) return null;

  return (
    <div
      style={{ height: bottomDrawerHeight }}
      className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-col text-xs"
    >
      <div className="h-8 px-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between select-none">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setBottomDrawerTab("console")}
            className={`h-6 px-2.5 rounded-[var(--radius-xs)] flex items-center gap-1.5 transition-colors cursor-pointer ${
              bottomDrawerTab === "console"
                ? "bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span className="tabular-nums">Console ({consoleLogs.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setBottomDrawerTab("history");
              refreshHistory(historySearch);
            }}
            className={`h-6 px-2.5 rounded-[var(--radius-xs)] flex items-center gap-1.5 transition-colors cursor-pointer ${
              bottomDrawerTab === "history"
                ? "bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span className="tabular-nums">Query History ({queryHistory.length})</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {bottomDrawerTab === "history" && (
            <Input
              inputSize="xs"
              value={historySearch}
              onChange={(e) => {
                setHistorySearch(e.target.value);
                refreshHistory(e.target.value);
              }}
              placeholder="Search history..."
              leftIcon={<Search className="w-3 h-3" />}
              className="w-48"
            />
          )}
          {bottomDrawerTab === "console" && (
            <button
              type="button"
              onClick={clearLogs}
              title="Clear Console"
              aria-label="Clear Console"
              className="p-1 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={toggleBottomDrawer}
            title="Close Drawer"
            aria-label="Close Drawer"
            className="p-1 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 bg-[var(--surface-code)] font-mono text-[0.78rem]">
        {bottomDrawerTab === "console" ? (
          consoleLogs.length === 0 ? (
            <div className="text-[var(--text-muted)] p-2 font-sans text-xs">
              No console output yet.
            </div>
          ) : (
            <div className="space-y-1">
              {consoleLogs.map((log) => (
                <div key={log.id} className="flex items-start gap-2 leading-relaxed">
                  <span className="text-[var(--text-muted)] shrink-0 tabular-nums">
                    [{log.timestamp}]
                  </span>
                  <span
                    className={
                      log.level === "error"
                        ? "text-[var(--status-danger-text)]"
                        : log.level === "warn"
                        ? "text-[var(--status-warning-text)]"
                        : log.level === "success"
                        ? "text-[var(--status-success-text)]"
                        : "text-[var(--text-primary)]"
                    }
                  >
                    {log.message}
                  </span>
                </div>
              ))}
            </div>
          )
        ) : queryHistory.length === 0 ? (
          <div className="text-[var(--text-muted)] p-2 font-sans text-xs">
            No query history yet.
          </div>
        ) : (
          <div className="space-y-1">
            {queryHistory.map((h) => (
              <div
                key={h.id}
                onClick={() =>
                  openTab({
                    kind: "query",
                    title: `History (${h.connectionName})`,
                    connectionId: h.connectionId,
                    database: h.database ?? undefined,
                    sql: h.sql,
                  })
                }
                className="px-2 py-1.5 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] cursor-pointer flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      h.status === "ok"
                        ? "bg-[var(--status-success)]"
                        : "bg-[var(--status-danger)]"
                    }`}
                  />
                  <span className="text-[var(--accent-text)] shrink-0 font-medium">
                    {h.connectionName}
                  </span>
                  <span className="truncate text-[var(--text-primary)]">{h.sql}</span>
                </div>
                <span className="text-[var(--text-muted)] shrink-0 tabular-nums">
                  {h.durationMs}ms • {new Date(h.executedAt).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
