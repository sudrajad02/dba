import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Clock,
  Copy,
  Cpu,
  Database,
  HardDrive,
  KeyRound,
  RefreshCw,
  Search,
  Server,
  Terminal,
  Users,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CodePreview,
  Combobox,
  EmptyState,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  type ComboboxOption,
} from "@/components/ui";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import { EngineIcon } from "./EngineIcon";
import type { RedisServerInfo as RedisServerInfoModel } from "../types/dba";

function formatUptime(sec: number): string {
  const days = Math.floor(sec / 86400);
  const hrs = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hrs > 0 || days > 0) parts.push(`${hrs}h`);
  parts.push(`${mins}m`);
  return parts.join(" ");
}

export const RedisServerInfo: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
  const { connections, connectedIds, openTab, addLog } = useWorkbenchStore();
  const redisConnections = useMemo(
    () => connections.filter((c) => c.engine === "redis"),
    [connections]
  );

  const [connId, setConnId] = useState<string>(
    tab.connectionId ?? redisConnections[0]?.id ?? ""
  );
  const conn = redisConnections.find((c) => c.id === connId);

  const [info, setInfo] = useState<RedisServerInfoModel | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [refreshEverySec, setRefreshEverySec] = useState<string>("0");
  const [search, setSearch] = useState<string>("");
  const [showRaw, setShowRaw] = useState<boolean>(false);

  const fetchInfo = useCallback(async () => {
    if (!conn || !connectedIds.has(conn.id)) return;
    setLoading(true);
    try {
      const res = await api.redisGetServerInfo(conn.id);
      setInfo(res);
    } catch (err) {
      addLog("error", `Failed to load Redis INFO: ${formatApiError(err)}`);
    } finally {
      setLoading(false);
    }
  }, [conn, connectedIds, addLog]);

  useEffect(() => {
    void fetchInfo();
  }, [fetchInfo]);

  useEffect(() => {
    const sec = Number(refreshEverySec);
    if (!sec || sec <= 0) return;
    const timer = window.setInterval(() => {
      void fetchInfo();
    }, sec * 1000);
    return () => window.clearInterval(timer);
  }, [refreshEverySec, fetchInfo]);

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

  const filteredSections = useMemo(() => {
    if (!info) return [];
    const q = search.trim().toLowerCase();
    if (!q) return info.sections;
    return info.sections
      .map((sec) => ({
        name: sec.name,
        entries: sec.entries.filter(
          (e) =>
            sec.name.toLowerCase().includes(q) ||
            e.key.toLowerCase().includes(q) ||
            e.value.toLowerCase().includes(q)
        ),
      }))
      .filter((sec) => sec.entries.length > 0);
  }, [info, search]);

  if (!conn) {
    return (
      <EmptyState
        icon={<Server className="w-6 h-6" />}
        title="No Redis Connection Selected"
        description="Select or connect a Redis server to inspect live telemetry and INFO sections."
      />
    );
  }

  return (
    <div className="h-full flex flex-col bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      {/* Top Toolbar */}
      <div className="h-10 px-3 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-wrap items-center justify-between gap-2 shrink-0 select-none">
        <div className="flex items-center gap-2">
          <Combobox
            size="sm"
            className="w-48"
            value={connId}
            onValueChange={setConnId}
            options={connectionOptions}
            placeholder="Select Redis..."
          />
          <div className="relative w-60">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              inputSize="sm"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter INFO properties..."
              className="pl-7"
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <Select value={refreshEverySec} onValueChange={setRefreshEverySec}>
            <SelectTrigger size="sm" className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">Auto: Off</SelectItem>
              <SelectItem value="5">Auto: 5s</SelectItem>
              <SelectItem value="15">Auto: 15s</SelectItem>
              <SelectItem value="30">Auto: 30s</SelectItem>
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="outline"
            loading={loading}
            onClick={() => void fetchInfo()}
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </Button>
          <Button
            size="sm"
            variant={showRaw ? "secondary" : "ghost"}
            onClick={() => setShowRaw((v) => !v)}
          >
            {showRaw ? "Structured View" : "Raw INFO"}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              openTab({
                kind: "redis_console",
                title: `Redis CLI — ${conn.name}`,
                connectionId: conn.id,
                database: conn.database ?? "db0",
                redisMode: "repl",
              })
            }
          >
            <Terminal className="w-3.5 h-3.5" /> CLI
          </Button>
        </div>
      </div>

      {/* Main Scroll Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {!info ? (
          <EmptyState
            icon={<Server className="w-6 h-6" />}
            title={loading ? "Loading Server Info..." : "Not Loaded"}
            description="Click Refresh to fetch Redis INFO ALL metrics."
          />
        ) : showRaw ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Raw INFO Output</h2>
              <Button
                size="xs"
                variant="outline"
                onClick={async () => {
                  await navigator.clipboard.writeText(info.rawInfo);
                  addLog("info", "Copied raw INFO output");
                }}
              >
                <Copy className="w-3 h-3" /> Copy Raw
              </Button>
            </div>
            <CodePreview
              code={info.rawInfo}
              language="REDIS INFO"
              maxHeightClassName="max-h-none"
            />
          </div>
        ) : (
          <>
            {/* 6 KPI Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
              <Card className="p-3 space-y-1">
                <div className="flex items-center justify-between text-[0.7rem] text-[var(--text-muted)]">
                  <span>Engine &amp; Mode</span>
                  <Server className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" />
                </div>
                <div className="text-base font-bold font-mono tabular-nums">
                  {info.serverName} {info.version}
                </div>
                <div className="text-[0.7rem] text-[var(--text-secondary)]">
                  {info.mode} · role: <span className="font-mono">{info.role}</span>
                </div>
              </Card>

              <Card className="p-3 space-y-1">
                <div className="flex items-center justify-between text-[0.7rem] text-[var(--text-muted)]">
                  <span>Uptime</span>
                  <Clock className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                </div>
                <div className="text-base font-bold font-mono tabular-nums">
                  {formatUptime(info.uptimeSeconds)}
                </div>
                <div className="text-[0.7rem] text-[var(--text-secondary)] truncate" title={info.os}>
                  {info.os || "Linux / POSIX"}
                </div>
              </Card>

              <Card className="p-3 space-y-1">
                <div className="flex items-center justify-between text-[0.7rem] text-[var(--text-muted)]">
                  <span>Used Memory</span>
                  <HardDrive className="w-3.5 h-3.5 text-[var(--status-warning-text)]" />
                </div>
                <div className="text-base font-bold font-mono tabular-nums">
                  {info.usedMemoryHuman}
                </div>
                <div className="text-[0.7rem] text-[var(--text-secondary)] tabular-nums">
                  Peak: {info.usedMemoryPeakHuman} · Frag: {info.memFragmentationRatio.toFixed(2)}
                </div>
              </Card>

              <Card className="p-3 space-y-1">
                <div className="flex items-center justify-between text-[0.7rem] text-[var(--text-muted)]">
                  <span>Connected Clients</span>
                  <Users className="w-3.5 h-3.5 text-[var(--status-info-text)]" />
                </div>
                <div className="text-base font-bold font-mono tabular-nums">
                  {info.connectedClients.toLocaleString()}
                </div>
                <div className="text-[0.7rem] text-[var(--text-secondary)] tabular-nums">
                  Blocked: {info.blockedClients.toLocaleString()}
                </div>
              </Card>

              <Card className="p-3 space-y-1">
                <div className="flex items-center justify-between text-[0.7rem] text-[var(--text-muted)]">
                  <span>Throughput</span>
                  <Activity className="w-3.5 h-3.5 text-[var(--status-success-text)]" />
                </div>
                <div className="text-base font-bold font-mono tabular-nums">
                  {info.instantaneousOpsPerSec.toLocaleString()} ops/s
                </div>
                <div className="text-[0.7rem] text-[var(--text-secondary)] tabular-nums">
                  Total: {info.totalCommandsProcessed.toLocaleString()} cmds
                </div>
              </Card>

              <Card className="p-3 space-y-1">
                <div className="flex items-center justify-between text-[0.7rem] text-[var(--text-muted)]">
                  <span>Cache Hit Rate</span>
                  <Cpu className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                </div>
                <div className="text-base font-bold font-mono tabular-nums">
                  {info.hitRatePercent.toFixed(1)}%
                </div>
                <div className="text-[0.7rem] text-[var(--text-secondary)] tabular-nums">
                  {info.keyspaceHits.toLocaleString()} hits / {info.keyspaceMisses.toLocaleString()} miss
                </div>
              </Card>
            </div>

            {/* Keyspace Breakdown */}
            <Card className="overflow-hidden">
              <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Database className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                  <span>Keyspace Breakdown</span>
                </div>
                <Badge variant="neutral" className="tabular-nums">
                  {info.keyspaces.length} non-empty DB(s)
                </Badge>
              </div>
              {info.keyspaces.length === 0 ? (
                <div className="p-4 text-xs text-[var(--text-muted)]">
                  No keys currently stored in any logical database.
                </div>
              ) : (
                <table className="w-full border-collapse text-xs">
                  <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] text-left select-none">
                    <tr>
                      <th className="px-3.5 py-2 font-semibold">Database</th>
                      <th className="px-3.5 py-2 font-semibold text-right">Keys</th>
                      <th className="px-3.5 py-2 font-semibold text-right">Expires</th>
                      <th className="px-3.5 py-2 font-semibold text-right">Avg TTL (ms)</th>
                      <th className="px-3.5 py-2 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {info.keyspaces.map((ks) => (
                      <tr
                        key={ks.name}
                        className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--surface-hover)]"
                      >
                        <td className="px-3.5 py-2 font-mono font-semibold">{ks.name}</td>
                        <td className="px-3.5 py-2 font-mono tabular-nums text-right">
                          {ks.keys.toLocaleString()}
                        </td>
                        <td className="px-3.5 py-2 font-mono tabular-nums text-right">
                          {ks.expires.toLocaleString()}
                        </td>
                        <td className="px-3.5 py-2 font-mono tabular-nums text-right">
                          {ks.avgTtlMs.toLocaleString()}
                        </td>
                        <td className="px-3.5 py-2 text-right">
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() =>
                              openTab({
                                kind: "redis_browser",
                                title: `${ks.name} — ${conn.name}`,
                                connectionId: conn.id,
                                database: ks.name,
                              })
                            }
                          >
                            <KeyRound className="w-3 h-3" /> Open Browser
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>

            {/* Detailed INFO Sections */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {filteredSections.map((sec) => (
                <Card key={sec.name} className="overflow-hidden flex flex-col">
                  <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] flex items-center justify-between">
                    <span className="text-xs font-semibold">{sec.name}</span>
                    <Badge variant="neutral" className="tabular-nums text-[0.65rem]">
                      {sec.entries.length}
                    </Badge>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-subtle)] text-xs">
                    {sec.entries.map((entry) => (
                      <div
                        key={entry.key}
                        className="px-3.5 py-1.5 flex items-baseline justify-between gap-4 hover:bg-[var(--surface-hover)]"
                      >
                        <span className="font-mono text-[var(--text-secondary)] shrink-0">
                          {entry.key}
                        </span>
                        <span className="font-mono text-[var(--text-primary)] break-all text-right">
                          {entry.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </Card>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
