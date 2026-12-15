import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import {
  CheckCircle2,
  KeyRound,
  Play,
  Save,
  Server,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  Badge,
  Button,
  Combobox,
  EmptyState,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  type ComboboxOption,
} from "@/components/ui";
import { api, formatApiError } from "../lib/tauri";
import { registerDbaMonacoThemes, useMonacoTheme } from "../lib/monacoTheme";
import { REDIS_COMMANDS, type RedisCommandMeta } from "../lib/redisCommands";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import { EngineIcon } from "./EngineIcon";
import { SaveQueryModal } from "./SaveQueryModal";
import type { RedisScriptResponse } from "../types/dba";

interface ReplEntry {
  id: string;
  db: number;
  command: string;
  output: string;
  rawResp: string;
  valueKind: string;
  executionMs: number;
  ok: boolean;
  timestamp: string;
}

export const RedisConsole: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
  const {
    connections,
    connectedIds,
    redisDatabasesByConn,
    savedQueries,
    theme,
    tabs,
    activeTabId,
    openTab,
    updateTab,
    openSafetyModal,
    refreshSavedQueries,
    refreshHistory,
    addLog,
  } = useWorkbenchStore();

  const monacoTheme = useMonacoTheme(theme);
  const redisConnections = useMemo(
    () => connections.filter((c) => c.engine === "redis"),
    [connections]
  );

  const [connId, setConnId] = useState<string>(
    tab.connectionId ?? redisConnections[0]?.id ?? ""
  );
  const conn = redisConnections.find((c) => c.id === connId);

  const initialDb = useMemo(() => {
    const raw = tab.database ?? conn?.database ?? `db${conn?.redis?.dbIndex ?? 0}`;
    const n = Number(raw.replace(/^db/i, ""));
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }, [tab.database, conn]);

  const [dbIndex, setDbIndex] = useState<number>(initialDb);
  const [mode, setMode] = useState<"repl" | "script">(tab.redisMode ?? "repl");
  const [outputMode, setOutputMode] = useState<"formatted" | "raw">("formatted");

  // REPL State
  const [input, setInput] = useState<string>("");
  const [history, setHistory] = useState<string[]>([]);
  const [historyCursor, setHistoryCursor] = useState<number>(-1);
  const [replEntries, setReplEntries] = useState<ReplEntry[]>([]);
  const [runningRepl, setRunningRepl] = useState<boolean>(false);
  const [acOpen, setAcOpen] = useState<boolean>(false);
  const [acIdx, setAcIdx] = useState<number>(0);

  // Script State
  const [scriptText, setScriptText] = useState<string>(
    tab.sql ??
      "# Redis Script (one command per line, Ctrl+Enter to execute)\nPING\nDBSIZE\n"
  );
  const [savedPath, setSavedPath] = useState<string | null>(
    tab.savedQueryPath ?? null
  );
  const [lastSavedText, setLastSavedText] = useState<string>(
    tab.savedQueryPath ? tab.sql ?? "" : ""
  );
  const [scriptResult, setScriptResult] = useState<RedisScriptResponse | null>(null);
  const [runningScript, setRunningScript] = useState<boolean>(false);
  const [saveModalMode, setSaveModalMode] = useState<"save" | "save_as" | null>(
    null
  );

  const replScrollRef = useRef<HTMLDivElement | null>(null);
  const replInputRef = useRef<HTMLInputElement | null>(null);
  const scriptEditorRef = useRef<Parameters<OnMount>[0] | null>(null);

  const isScriptDirty = useMemo(() => {
    if (mode !== "script") return false;
    if (!savedPath) return scriptText.trim().length > 0 && scriptText !== tab.sql;
    return scriptText !== lastSavedText;
  }, [mode, savedPath, scriptText, lastSavedText, tab.sql]);

  useEffect(() => {
    if (Boolean(tab.dirty) !== isScriptDirty) {
      updateTab(tab.id, { dirty: isScriptDirty });
    }
  }, [isScriptDirty, tab.dirty, tab.id, updateTab]);

  // Auto-scroll REPL output
  useEffect(() => {
    if (replScrollRef.current) {
      replScrollRef.current.scrollTop = replScrollRef.current.scrollHeight;
    }
  }, [replEntries]);

  const dbOptions = useMemo(() => {
    const list = conn ? redisDatabasesByConn[conn.id] ?? [] : [];
    if (list.length > 0) return list;
    return Array.from({ length: 16 }, (_, idx) => ({
      dbIndex: idx,
      name: `db${idx}`,
      keyCount: null,
    }));
  }, [conn, redisDatabasesByConn]);

  const connectionOptions: ComboboxOption[] = useMemo(
    () =>
      redisConnections.map((c) => ({
        value: c.id,
        label: c.name,
        badge: connectedIds.has(c.id) ? "ONLINE" : "OFFLINE",
        icon: (
          <EngineIcon
            engine={c.engine}
            connected={connectedIds.has(c.id)}
            size="sm"
          />
        ),
        keywords: [c.host, String(c.port)],
      })),
    [redisConnections, connectedIds]
  );

  // Command autocomplete matching
  const matchedCommands = useMemo<RedisCommandMeta[]>(() => {
    const trimmed = input.trimStart();
    if (!trimmed) return [];
    const upper = trimmed.toUpperCase();
    const firstToken = upper.split(/\s+/)[0] ?? "";
    // Exact command matched and space typed -> show syntax hint for exact command
    const exactTwo = REDIS_COMMANDS.find((c) => upper.startsWith(c.name + " "));
    if (exactTwo) return [exactTwo];
    const hasSpaceAfterFirst = /\s/.test(trimmed);
    if (hasSpaceAfterFirst) {
      const exactOne = REDIS_COMMANDS.find((c) => c.name === firstToken);
      return exactOne ? [exactOne] : [];
    }
    return REDIS_COMMANDS.filter((c) => c.name.startsWith(firstToken)).slice(0, 8);
  }, [input]);

  const activeHint = useMemo(() => {
    const trimmed = input.trimStart().toUpperCase();
    if (!trimmed) return null;
    const first = trimmed.split(/\s+/)[0] ?? "";
    return (
      REDIS_COMMANDS.find((c) => trimmed.startsWith(c.name + " ")) ??
      REDIS_COMMANDS.find((c) => c.name === first) ??
      null
    );
  }, [input]);

  const runSingleCommand = useCallback(
    async (cmdLine: string, confirmedProduction = false) => {
      if (!conn || !cmdLine.trim()) return;
      setRunningRepl(true);
      try {
        if (!confirmedProduction) {
          const safety = await api.redisCheckCommandSafety(conn.id, cmdLine);
          if (!safety.allowed) {
            setReplEntries((prev) => [
              ...prev,
              {
                id: `${Date.now()}-${Math.random()}`,
                db: dbIndex,
                command: cmdLine,
                output: `(error) ${safety.warnings.join("; ")}`,
                rawResp: `-ERR ${safety.warnings.join("; ")}`,
                valueKind: "error",
                executionMs: 0,
                ok: false,
                timestamp: new Date().toLocaleTimeString(),
              },
            ]);
            setRunningRepl(false);
            return;
          }
          if (safety.requiresConfirmation) {
            setRunningRepl(false);
            openSafetyModal({
              title: "Redis Command Confirmation",
              warnings: safety.warnings,
              sqlPreview: `SELECT ${dbIndex}\n${cmdLine}`,
              onConfirm: () => {
                void runSingleCommand(cmdLine, true);
              },
            });
            return;
          }
        }

        const resp = await api.redisExecuteCommand({
          connectionId: conn.id,
          db: dbIndex,
          commandLine: cmdLine,
          confirmedProduction,
        });

        if (resp.switchedDb !== null && resp.switchedDb !== undefined) {
          setDbIndex(resp.switchedDb);
          updateTab(tab.id, { database: `db${resp.switchedDb}` });
        }

        setReplEntries((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${Math.random()}`,
            db: dbIndex,
            command: cmdLine,
            output: resp.formatted,
            rawResp: resp.rawResp,
            valueKind: resp.valueKind,
            executionMs: resp.executionMs,
            ok: resp.ok,
            timestamp: new Date().toLocaleTimeString(),
          },
        ]);

        // Notify open key browsers if mutation succeeded
        if (resp.ok && !["GET", "PING", "INFO", "DBSIZE", "SCAN", "TYPE", "TTL", "PTTL", "HGETALL", "LRANGE", "SMEMBERS", "ZRANGE", "XRANGE"].includes(resp.command)) {
          window.dispatchEvent(
            new CustomEvent("dba:redis-db-changed", {
              detail: { connectionId: conn.id, db: dbIndex },
            })
          );
        }
        void refreshHistory();
      } catch (err) {
        const msg = formatApiError(err);
        setReplEntries((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${Math.random()}`,
            db: dbIndex,
            command: cmdLine,
            output: `(error) ${msg}`,
            rawResp: `-ERR ${msg}`,
            valueKind: "error",
            executionMs: 0,
            ok: false,
            timestamp: new Date().toLocaleTimeString(),
          },
        ]);
      } finally {
        setRunningRepl(false);
      }
    },
    [conn, dbIndex, openSafetyModal, updateTab, tab.id, refreshHistory]
  );

  const handleSubmitRepl = (e: React.FormEvent) => {
    e.preventDefault();
    const cmdLine = input.trim();
    if (!cmdLine || runningRepl) return;
    setAcOpen(false);
    setHistory((prev) => [cmdLine, ...prev.filter((h) => h !== cmdLine)].slice(0, 100));
    setHistoryCursor(-1);
    setInput("");
    void runSingleCommand(cmdLine, false);
  };

  const runScriptText = useCallback(
    async (textToRun: string, confirmedProduction = false) => {
      if (!conn || !textToRun.trim()) return;
      setRunningScript(true);
      try {
        if (!confirmedProduction) {
          const safety = await api.redisCheckCommandSafety(conn.id, textToRun);
          if (!safety.allowed) {
            addLog("warn", safety.warnings.join("; "), textToRun, true);
            setRunningScript(false);
            return;
          }
          if (safety.requiresConfirmation) {
            setRunningScript(false);
            openSafetyModal({
              title: "Confirm Redis Script Execution",
              warnings: safety.warnings,
              sqlPreview: textToRun,
              onConfirm: () => {
                void runScriptText(textToRun, true);
              },
            });
            return;
          }
        }

        const resp = await api.redisExecuteScript({
          connectionId: conn.id,
          db: dbIndex,
          script: textToRun,
          stopOnError: false,
          confirmedProduction,
        });
        setScriptResult(resp);
        if (resp.finalDb !== dbIndex) {
          setDbIndex(resp.finalDb);
          updateTab(tab.id, { database: `db${resp.finalDb}` });
        }
        window.dispatchEvent(
          new CustomEvent("dba:redis-db-changed", {
            detail: { connectionId: conn.id },
          })
        );
        void refreshHistory();
      } catch (err) {
        addLog("error", `Script failed: ${formatApiError(err)}`);
      } finally {
        setRunningScript(false);
      }
    },
    [conn, dbIndex, openSafetyModal, updateTab, tab.id, refreshHistory, addLog]
  );

  const getSelectedOrAllScript = useCallback(() => {
    const ed = scriptEditorRef.current;
    if (ed) {
      const sel = ed.getSelection();
      if (sel && !sel.isEmpty()) {
        const selected = ed.getModel()?.getValueInRange(sel) ?? "";
        if (selected.trim()) return selected;
      }
    }
    return scriptText;
  }, [scriptText]);

  const handleSaveDirect = useCallback(async () => {
    if (!savedPath) {
      setSaveModalMode("save");
      return;
    }
    try {
      const cleanName = tab.title.replace(/\.redis$/i, "");
      const saved = await api.saveQueryFile("", cleanName, scriptText, {
        connectionId: connId || null,
        database: `db${dbIndex}`,
        engine: "redis",
        overwritePath: savedPath,
      });
      setLastSavedText(scriptText);
      updateTab(tab.id, {
        title: `${saved.name}.redis`,
        savedQueryPath: saved.path,
        sql: scriptText,
        dirty: false,
      });
      await refreshSavedQueries();
      addLog("success", `Saved "${saved.name}.redis"`, undefined, true);
    } catch (err) {
      addLog("error", `Save failed: ${formatApiError(err)}`);
    }
  }, [savedPath, tab.title, tab.id, scriptText, connId, dbIndex, updateTab, refreshSavedQueries, addLog]);

  // Menu Save / Save As when active
  useEffect(() => {
    const isActive = tabs.some((t) => t.id === activeTabId && t.id === tab.id);
    if (!isActive) return;

    const onMenuAction = (e: Event) => {
      const action = (e as CustomEvent<{ action?: string }>).detail?.action;
      if (action === "save" && mode === "script") {
        void handleSaveDirect();
      } else if (action === "save_as" && mode === "script") {
        setSaveModalMode("save_as");
      }
    };
    window.addEventListener("dba:menu-action", onMenuAction);
    return () => window.removeEventListener("dba:menu-action", onMenuAction);
  }, [tabs, activeTabId, tab.id, mode, handleSaveDirect]);

  const handleSaveModalSubmit = async (cleanName: string) => {
    const saved = await api.saveQueryFile("", cleanName, scriptText, {
      connectionId: connId || null,
      database: `db${dbIndex}`,
      engine: "redis",
      overwritePath: null,
    });
    setSavedPath(saved.path);
    setLastSavedText(scriptText);
    updateTab(tab.id, {
      title: `${saved.name}.redis`,
      savedQueryPath: saved.path,
      sql: scriptText,
      dirty: false,
    });
    await refreshSavedQueries();
    addLog("success", `Saved "${saved.name}.redis"`, undefined, true);
  };

  if (redisConnections.length === 0) {
    return (
      <EmptyState
        icon={<Terminal className="w-6 h-6" />}
        title="No Redis Connections"
        description="Create and connect a Redis profile first to use the Redis CLI Console."
      />
    );
  }

  return (
    <div className="h-full flex flex-col bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      {/* Top Toolbar */}
      <div className="h-10 px-3 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-wrap items-center justify-between gap-2 shrink-0 select-none">
        <div className="flex items-center gap-2">
          <SegmentedControl
            size="sm"
            value={mode}
            onValueChange={(v) => setMode(v as "repl" | "script")}
            options={[
              { value: "repl", label: "Interactive Console" },
              { value: "script", label: "Script (.redis)" },
            ]}
          />

          <Combobox
            size="sm"
            className="w-48"
            value={connId}
            onValueChange={setConnId}
            options={connectionOptions}
            placeholder="Select Redis..."
          />

          <Select
            value={String(dbIndex)}
            onValueChange={(v) => setDbIndex(Number(v))}
          >
            <SelectTrigger size="sm" className="w-28 font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {dbOptions.map((d) => (
                <SelectItem key={d.dbIndex} value={String(d.dbIndex)}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {conn?.readOnly && <Badge variant="info">Read-Only</Badge>}
          {conn?.environment === "production" && (
            <Badge variant="destructive">Production</Badge>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {mode === "repl" ? (
            <>
              <SegmentedControl
                size="xs"
                value={outputMode}
                onValueChange={(v) => setOutputMode(v as "formatted" | "raw")}
                options={[
                  { value: "formatted", label: "Formatted" },
                  { value: "raw", label: "Raw RESP" },
                ]}
              />
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setReplEntries([])}
                title="Clear console output"
              >
                <Trash2 className="w-3.5 h-3.5" /> Clear
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                loading={runningScript}
                disabled={!conn || !connectedIds.has(conn.id)}
                onClick={() => void runScriptText(getSelectedOrAllScript(), false)}
              >
                <Play className="w-3.5 h-3.5" /> Run (Ctrl+Enter)
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void handleSaveDirect()}
              >
                <Save className="w-3.5 h-3.5" /> Save
              </Button>
            </>
          )}

          {conn && (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  openTab({
                    kind: "redis_browser",
                    title: `db${dbIndex} — ${conn.name}`,
                    connectionId: conn.id,
                    database: `db${dbIndex}`,
                  })
                }
              >
                <KeyRound className="w-3.5 h-3.5" /> Key Browser
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  openTab({
                    kind: "redis_info",
                    title: `Info — ${conn.name}`,
                    connectionId: conn.id,
                  })
                }
                title="Server Info"
              >
                <Server className="w-3.5 h-3.5" />
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Mode 1: Interactive REPL */}
      {mode === "repl" ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div
            ref={replScrollRef}
            onClick={() => replInputRef.current?.focus()}
            className="flex-1 overflow-y-auto p-4 font-mono text-xs space-y-3 bg-[var(--surface-code)]"
          >
            {replEntries.length === 0 ? (
              <div className="text-[var(--text-muted)] space-y-1.5 select-none">
                <div className="font-semibold text-[var(--text-secondary)]">
                  DBa Interactive Redis Console — {conn?.name} ({conn?.host}:{conn?.port})
                </div>
                <div>
                  Type any Redis command below (e.g.{" "}
                  <code className="text-[var(--accent-text)]">PING</code>,{" "}
                  <code className="text-[var(--accent-text)]">INFO server</code>,{" "}
                  <code className="text-[var(--accent-text)]">SCAN 0 COUNT 20</code>,{" "}
                  <code className="text-[var(--accent-text)]">GET mykey</code>).
                </div>
                <div>
                  Use <kbd className="px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">↑</kbd>{" "}
                  <kbd className="px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">↓</kbd> for command history and{" "}
                  <kbd className="px-1 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">Tab</kbd> for command autocomplete.
                </div>
              </div>
            ) : (
              replEntries.map((entry) => {
                const shown = outputMode === "raw" ? entry.rawResp : entry.output;
                return (
                  <div
                    key={entry.id}
                    className="space-y-1 border-b border-[var(--border-subtle)] pb-2.5 last:border-b-0"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[var(--accent-text)] font-semibold shrink-0">
                          {conn?.host}:{conn?.port}[{entry.db}]&gt;
                        </span>
                        <span className="text-[var(--text-primary)] font-semibold break-all">
                          {entry.command}
                        </span>
                      </div>
                      <span className="text-[0.68rem] text-[var(--text-muted)] tabular-nums shrink-0">
                        {entry.executionMs}ms · {entry.timestamp}
                      </span>
                    </div>
                    <pre
                      className={`whitespace-pre-wrap break-words leading-relaxed pl-3 ${
                        entry.ok
                          ? "text-[var(--text-primary)]"
                          : "text-[var(--status-danger-text)]"
                      }`}
                    >
                      {shown}
                    </pre>
                  </div>
                );
              })
            )}
          </div>

          {/* Prompt Bar + Autocomplete Popover */}
          <div className="relative border-t border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-2 shrink-0">
            {acOpen && matchedCommands.length > 0 && (
              <div className="absolute left-3 right-3 bottom-full mb-1.5 max-h-60 overflow-y-auto rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-card)] shadow-[var(--shadow-popover)] p-1 z-20">
                {matchedCommands.map((cmd, idx) => (
                  <button
                    key={cmd.name}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setInput(`${cmd.name} `);
                      setAcOpen(false);
                      replInputRef.current?.focus();
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] text-left text-xs flex items-center justify-between gap-3 cursor-pointer ${
                      idx === acIdx
                        ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                        : "hover:bg-[var(--surface-hover)] text-[var(--text-primary)]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-mono font-semibold truncate">{cmd.syntax}</div>
                      <div className="text-[0.7rem] text-[var(--text-muted)] truncate">
                        {cmd.summary}
                      </div>
                    </div>
                    <Badge
                      variant={
                        cmd.safety === "read"
                          ? "info"
                          : cmd.safety === "dangerous"
                          ? "destructive"
                          : "warning"
                      }
                      className="uppercase text-[0.62rem] shrink-0"
                    >
                      {cmd.safety}
                    </Badge>
                  </button>
                ))}
              </div>
            )}

            {activeHint && (
              <div className="mb-1.5 flex items-center gap-2 text-[0.72rem] text-[var(--text-secondary)] font-mono">
                <Badge
                  variant={
                    activeHint.safety === "read"
                      ? "info"
                      : activeHint.safety === "dangerous"
                      ? "destructive"
                      : "warning"
                  }
                  className="uppercase text-[0.6rem]"
                >
                  {activeHint.safety}
                </Badge>
                <span className="font-semibold text-[var(--accent-text)]">
                  {activeHint.syntax}
                </span>
                <span className="font-sans text-[var(--text-muted)] truncate">
                  — {activeHint.summary}
                </span>
              </div>
            )}

            <form onSubmit={handleSubmitRepl} className="flex items-center gap-2">
              <span className="font-mono text-xs font-semibold text-[var(--accent-text)] shrink-0">
                {conn?.host}:{conn?.port}[{dbIndex}]&gt;
              </span>
              <input
                ref={replInputRef}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  setAcOpen(e.target.value.trim().length > 0);
                  setAcIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp") {
                    if (acOpen && matchedCommands.length > 1) {
                      e.preventDefault();
                      setAcIdx((i) => Math.max(0, i - 1));
                      return;
                    }
                    if (history.length > 0) {
                      e.preventDefault();
                      const nextIdx = Math.min(history.length - 1, historyCursor + 1);
                      setHistoryCursor(nextIdx);
                      setInput(history[nextIdx]);
                    }
                  } else if (e.key === "ArrowDown") {
                    if (acOpen && matchedCommands.length > 1) {
                      e.preventDefault();
                      setAcIdx((i) => Math.min(matchedCommands.length - 1, i + 1));
                      return;
                    }
                    if (historyCursor > 0) {
                      e.preventDefault();
                      const nextIdx = historyCursor - 1;
                      setHistoryCursor(nextIdx);
                      setInput(history[nextIdx]);
                    } else if (historyCursor === 0) {
                      e.preventDefault();
                      setHistoryCursor(-1);
                      setInput("");
                    }
                  } else if (e.key === "Tab" && matchedCommands.length > 0) {
                    e.preventDefault();
                    const picked = matchedCommands[acIdx] ?? matchedCommands[0];
                    setInput(`${picked.name} `);
                    setAcOpen(false);
                  } else if (e.key === "Escape") {
                    setAcOpen(false);
                  }
                }}
                placeholder={
                  conn && !connectedIds.has(conn.id)
                    ? "Connect to Redis server first..."
                    : 'Enter Redis command (e.g. GET "user:1" or HSET app:cfg theme dark)...'
                }
                disabled={!conn || !connectedIds.has(conn.id)}
                className="flex-1 h-8 px-2.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface-input)] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--border-focus)] focus:shadow-[var(--ring-focus)] disabled:opacity-50"
              />
              <Button
                type="submit"
                size="md"
                loading={runningRepl}
                disabled={!conn || !connectedIds.has(conn.id) || !input.trim()}
              >
                Run
              </Button>
            </form>
          </div>
        </div>
      ) : (
        /* Mode 2: Multi-Line .redis Script Editor */
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 min-h-[180px] border-b border-[var(--border-subtle)]">
            <Editor
              height="100%"
              language="shell"
              value={scriptText}
              theme={monacoTheme}
              beforeMount={registerDbaMonacoThemes}
              onMount={(editor, monaco) => {
                scriptEditorRef.current = editor;
                editor.addCommand(
                  monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter,
                  () => {
                    void runScriptText(getSelectedOrAllScript(), false);
                  }
                );
                editor.addCommand(
                  monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS,
                  () => {
                    void handleSaveDirect();
                  }
                );
              }}
              onChange={(val) => setScriptText(val ?? "")}
              options={{
                minimap: { enabled: false },
                fontSize: 13,
                wordWrap: "on",
                scrollBeyondLastLine: false,
                automaticLayout: true,
              }}
            />
          </div>

          <div className="h-[42%] min-h-[160px] flex flex-col bg-[var(--surface-code)]">
            <div className="h-8 px-3 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between text-xs shrink-0">
              <div className="flex items-center gap-2 font-medium">
                <Terminal className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                <span>Script Output</span>
                {scriptResult && (
                  <span className="font-mono tabular-nums text-[var(--text-muted)]">
                    {scriptResult.succeeded} ok · {scriptResult.failed} failed ·{" "}
                    {scriptResult.totalExecutionMs}ms
                  </span>
                )}
              </div>
              {scriptResult && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setScriptResult(null)}
                >
                  Clear
                </Button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3 font-mono text-xs space-y-2.5">
              {!scriptResult ? (
                <div className="text-[var(--text-muted)]">
                  Write Redis commands (one per line) above and press Run or Ctrl+Enter.
                </div>
              ) : (
                scriptResult.items.map((item, idx) => (
                  <div
                    key={`${item.lineNumber}-${idx}`}
                    className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {item.ok ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--status-success-text)] shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-[var(--status-danger-text)] shrink-0" />
                        )}
                        <Badge variant="neutral" className="text-[0.62rem] tabular-nums">
                          L{item.lineNumber}
                        </Badge>
                        <span className="font-semibold truncate">{item.command}</span>
                      </div>
                      <span className="text-[0.68rem] text-[var(--text-muted)] tabular-nums shrink-0">
                        {item.executionMs}ms
                      </span>
                    </div>
                    <pre
                      className={`whitespace-pre-wrap break-words text-[0.74rem] pl-5 ${
                        item.ok
                          ? "text-[var(--text-secondary)]"
                          : "text-[var(--status-danger-text)]"
                      }`}
                    >
                      {item.formatted}
                    </pre>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {saveModalMode && (
        <SaveQueryModal
          open={true}
          mode={saveModalMode}
          initialName={tab.title.replace(/\.redis$/i, "")}
          extension=".redis"
          connectionName={conn?.name ?? null}
          databaseName={`db${dbIndex}`}
          existingNames={savedQueries
            .filter(
              (sq) =>
                sq.path !== savedPath &&
                (sq.connectionId ?? "") === (connId ?? "") &&
                (sq.database ?? "") === `db${dbIndex}`
            )
            .map((sq) => sq.name)}
          allowOverwrite={true}
          onClose={() => setSaveModalMode(null)}
          onSubmit={handleSaveModalSubmit}
        />
      )}
    </div>
  );
};
