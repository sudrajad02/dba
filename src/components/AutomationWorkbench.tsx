import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bell,
  CalendarClock,
  CheckCircle2,
  Clock,
  Play,
  Plus,
  RefreshCw,
  Save,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import { EngineIcon } from "./EngineIcon";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  CodePreview,
  Combobox,
  EmptyState,
  Input,
  Label,
  SectionPanel,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusPill,
  Textarea,
  type ComboboxOption,
} from "@/components/ui";
import type {
  BatchJob,
  BatchStep,
  BatchStepKind,
  JobExecutionLog,
  SchedulePreset,
  SystemdTimerStatus,
} from "../types/dba";

function makeId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const STEP_KIND_LABELS: Record<BatchStepKind, string> = {
  run_query: "Run SQL Query",
  sql_dump: "SQL Dump / Backup",
  export_table: "Export Table",
  data_transfer: "Data Transfer",
  structure_sync: "Structure Sync",
  data_sync: "Data Sync",
  data_gen: "Data Generation",
};

const PRESET_CALENDAR: Record<SchedulePreset, string> = {
  manual: "",
  hourly: "hourly",
  daily: "*-*-* 02:00:00",
  weekly: "Mon *-*-* 03:00:00",
  custom: "*-*-* 00:00:00",
};

function createEmptyJob(): BatchJob {
  return {
    id: makeId(),
    name: "New Batch Job",
    description: "",
    stopOnError: true,
    steps: [],
    schedule: {
      enabled: false,
      preset: "manual",
      onCalendar: "*-*-* 02:00:00",
      notifyOnSuccess: true,
      notifyOnFailure: true,
    },
    updatedAt: new Date().toISOString(),
  };
}

export const AutomationWorkbench: React.FC<{ tab: WorkbenchTab }> = () => {
  const { connections, connectedIds, savedQueries, openSafetyModal, addLog } =
    useWorkbenchStore();

  const connectionOptions: ComboboxOption[] = useMemo(
    () =>
      connections
        .filter((c) => c.engine !== "redis")
        .map((c) => ({
        value: c.id,
        label: c.name,
        badge: c.engine.toUpperCase(),
        icon: (
          <EngineIcon
            engine={c.engine}
            connected={connectedIds.has(c.id)}
            size="sm"
          />
        ),
        keywords: [c.engine, c.host ?? "", c.database ?? ""],
      })),
    [connections, connectedIds]
  );

  const savedQueryOptions: ComboboxOption[] = useMemo(
    () =>
      savedQueries.map((q) => ({
        value: q.path,
        label: q.folder ? `${q.folder}/${q.name}` : q.name,
        keywords: [q.name, q.folder ?? "", q.path],
      })),
    [savedQueries]
  );

  const [jobs, setJobs] = useState<BatchJob[]>([]);
  const [activeJob, setActiveJob] = useState<BatchJob>(createEmptyJob());
  const [rawConfigDrafts, setRawConfigDrafts] = useState<Record<string, string>>({});
  const [rawConfigErrors, setRawConfigErrors] = useState<Record<string, string>>({});
  const [timerStatus, setTimerStatus] = useState<SystemdTimerStatus | null>(null);
  const [logs, setLogs] = useState<JobExecutionLog[]>([]);
  const [selectedLog, setSelectedLog] = useState<JobExecutionLog | null>(null);
  const [subTab, setSubTab] = useState<"steps" | "schedule" | "logs">("steps");
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshJobs = useCallback(async () => {
    try {
      const list = await api.listBatchJobs();
      setJobs(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const refreshLogs = useCallback(async (jobId?: string) => {
    try {
      const list = await api.listJobLogs(jobId, 50);
      setLogs(list);
      if (list.length > 0) setSelectedLog(list[0]);
    } catch {
      // ignore
    }
  }, []);

  const refreshTimer = useCallback(async (jobId: string) => {
    try {
      const st = await api.getSystemdTimerStatus(jobId);
      setTimerStatus(st);
    } catch {
      setTimerStatus(null);
    }
  }, []);

  useEffect(() => {
    refreshJobs().then((list) => {
      if (list.length > 0) {
        setActiveJob(list[0]);
        refreshTimer(list[0].id);
        refreshLogs(list[0].id);
      } else {
        refreshLogs();
      }
    });
  }, [refreshJobs, refreshLogs, refreshTimer]);

  const selectJob = (job: BatchJob) => {
    setActiveJob(job);
    setError(null);
    setStatusMsg(null);
    refreshTimer(job.id);
    refreshLogs(job.id);
  };

  const handleNewJob = () => {
    const fresh = createEmptyJob();
    setActiveJob(fresh);
    setTimerStatus(null);
    setError(null);
    setStatusMsg(null);
  };

  const handleSaveJob = async () => {
    setSaving(true);
    setError(null);
    setStatusMsg(null);
    try {
      const saved = await api.saveBatchJob(activeJob);
      setActiveJob(saved);
      await refreshJobs();
      setStatusMsg(`Saved batch job "${saved.name}" to workspace/jobs/.`);
      addLog("success", `Saved batch job "${saved.name}".`);
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteJob = async (id: string) => {
    try {
      await api.deleteBatchJob(id);
      const list = await refreshJobs();
      if (activeJob.id === id) {
        if (list.length > 0) selectJob(list[0]);
        else handleNewJob();
      }
      addLog("info", "Deleted batch job and removed any systemd timer.");
    } catch (e) {
      setError(formatApiError(e));
    }
  };

  const handleSyncTimer = async () => {
    setError(null);
    setStatusMsg(null);
    try {
      const saved = await api.saveBatchJob(activeJob);
      setActiveJob(saved);
      await refreshJobs();
      const st = await api.syncBatchJobTimer(saved);
      setTimerStatus(st);
      setStatusMsg(st.message);
      addLog("info", `systemd timer sync (${saved.name}): ${st.message}`);
    } catch (e) {
      setError(formatApiError(e));
    }
  };

  const handleRemoveTimer = async () => {
    setError(null);
    try {
      const st = await api.removeBatchJobTimer(activeJob.id);
      setTimerStatus(st);
      const updated: BatchJob = {
        ...activeJob,
        schedule: { ...activeJob.schedule, enabled: false, preset: "manual" },
      };
      setActiveJob(updated);
      await api.saveBatchJob(updated);
      await refreshJobs();
      setStatusMsg(st.message);
    } catch (e) {
      setError(formatApiError(e));
    }
  };

  const executeRunNow = async (confirmedProduction: boolean) => {
    setRunning(true);
    setError(null);
    setStatusMsg(null);
    try {
      const saved = await api.saveBatchJob(activeJob);
      setActiveJob(saved);
      await refreshJobs();
      const log = await api.runBatchJob(saved.id, confirmedProduction);
      await refreshLogs(saved.id);
      setSelectedLog(log);
      setSubTab("logs");
      setStatusMsg(
        log.status === "success"
          ? `Batch job "${saved.name}" completed successfully.`
          : `Batch job "${saved.name}" finished with errors.`
      );
      addLog(
        log.status === "success" ? "success" : "error",
        `Batch job "${saved.name}" ${log.status}.`
      );
    } catch (e) {
      setError(formatApiError(e));
    } finally {
      setRunning(false);
    }
  };

  const handleRunNow = () => {
    const prodConnNames = new Set<string>();
    for (const step of activeJob.steps) {
      if (!step.enabled) continue;
      for (const key of ["connectionId", "sourceConnectionId", "targetConnectionId"]) {
        const cid = step.config[key];
        if (typeof cid === "string" && cid) {
          const c = connections.find((x) => x.id === cid);
          if (c?.environment === "production") {
            prodConnNames.add(c.name);
          }
        }
      }
    }
    if (prodConnNames.size > 0) {
      openSafetyModal({
        title: `Run Automation Job "${activeJob.name}"`,
        warnings: [
          `This batch job targets PRODUCTION connection(s): ${Array.from(prodConnNames).join(", ")}.`,
          `Enabled steps: ${activeJob.steps.filter((s) => s.enabled).length}.`,
        ],
        sqlPreview: activeJob.steps
          .filter((s) => s.enabled)
          .map((s, i) => `${i + 1}. [${s.kind}] ${s.name}`)
          .join("\n"),
        onConfirm: () => {
          executeRunNow(true);
        },
      });
      return;
    }
    executeRunNow(false);
  };

  const addStep = (kind: BatchStepKind) => {
    const defaultConn = connections[0];
    let config: Record<string, unknown> = {};
    if (kind === "run_query") {
      config = {
        connectionId: defaultConn?.id ?? "",
        database: defaultConn?.database ?? "",
        sql: "SELECT 1;",
      };
    } else if (kind === "sql_dump") {
      config = {
        connectionId: defaultConn?.id ?? "",
        database: defaultConn?.database ?? "",
        schema: defaultConn?.engine === "postgres" ? "public" : "",
        tables: [],
        outputPath: `/tmp/dba-backup-${Date.now()}.sql`,
        includeStructure: true,
        includeData: true,
        dropExisting: false,
        chunkSize: 500,
      };
    } else if (kind === "export_table") {
      config = {
        connectionId: defaultConn?.id ?? "",
        database: defaultConn?.database ?? "",
        schema: defaultConn?.engine === "postgres" ? "public" : "",
        table: "",
        format: "csv",
        outputPath: `/tmp/dba-export-${Date.now()}.csv`,
        delimiter: ",",
        includeHeaders: true,
      };
    } else if (kind === "structure_sync") {
      config = {
        sourceConnectionId: defaultConn?.id ?? "",
        sourceDatabase: defaultConn?.database ?? "",
        sourceSchema: "public",
        targetConnectionId: connections[1]?.id ?? defaultConn?.id ?? "",
        targetDatabase: connections[1]?.database ?? defaultConn?.database ?? "",
        targetSchema: "public",
        includeDrops: false,
      };
    } else if (kind === "data_sync") {
      config = {
        sourceConnectionId: defaultConn?.id ?? "",
        sourceDatabase: defaultConn?.database ?? "",
        sourceSchema: "public",
        targetConnectionId: connections[1]?.id ?? defaultConn?.id ?? "",
        targetDatabase: connections[1]?.database ?? defaultConn?.database ?? "",
        targetSchema: "public",
        tables: [],
        includeDeletes: false,
      };
    } else if (kind === "data_transfer") {
      config = {
        sourceConnectionId: defaultConn?.id ?? "",
        sourceDatabase: defaultConn?.database ?? "",
        sourceSchema: "public",
        targetConnectionId: connections[1]?.id ?? defaultConn?.id ?? "",
        targetDatabase: connections[1]?.database ?? defaultConn?.database ?? "",
        targetSchema: "public",
        tables: [],
        mode: "create_if_not_exists",
        typeMappings: [],
        errorPolicy: "stop_on_error",
        confirmedProduction: true,
      };
    } else if (kind === "data_gen") {
      config = {
        connectionId: defaultConn?.id ?? "",
        database: defaultConn?.database ?? "",
        schema: "public",
        table: "",
        rowCount: 1000,
        batchSize: 500,
        truncateBefore: false,
        rules: [],
        confirmedProduction: true,
      };
    }

    const newStep: BatchStep = {
      id: makeId(),
      name: `${STEP_KIND_LABELS[kind]} #${activeJob.steps.length + 1}`,
      kind,
      enabled: true,
      config,
    };
    setActiveJob((j) => ({ ...j, steps: [...j.steps, newStep] }));
  };

  const updateStep = (id: string, patch: Partial<BatchStep>) => {
    setActiveJob((j) => ({
      ...j,
      steps: j.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  };

  const updateStepConfig = (id: string, key: string, value: unknown) => {
    setActiveJob((j) => ({
      ...j,
      steps: j.steps.map((s) =>
        s.id === id ? { ...s, config: { ...s.config, [key]: value } } : s
      ),
    }));
  };

  const removeStep = (id: string) => {
    setActiveJob((j) => ({
      ...j,
      steps: j.steps.filter((s) => s.id !== id),
    }));
  };

  return (
    <div className="h-full flex bg-[var(--surface-canvas)] text-xs text-[var(--text-primary)] overflow-hidden">
      {/* Left Sidebar: Saved Batch Jobs */}
      <div className="w-64 border-r border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-col shrink-0">
        <div className="px-3 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <span className="font-semibold flex items-center gap-1.5 text-[var(--text-primary)]">
            <Clock className="size-4 text-[var(--accent-text)]" />
            Batch Jobs ({jobs.length})
          </span>
          <Button type="button" size="xs" onClick={handleNewJob}>
            <Plus /> New
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {jobs.length === 0 ? (
            <EmptyState
              compact
              icon={<Clock />}
              title="No batch jobs yet"
              description="Create one to automate backups, queries, syncs, or transfers via Linux systemd --user timers."
            />
          ) : (
            jobs.map((j) => {
              const isSel = j.id === activeJob.id;
              return (
                <div
                  key={j.id}
                  onClick={() => selectJob(j)}
                  className={`p-2 rounded-[var(--radius-sm)] border cursor-pointer flex items-center justify-between gap-1.5 transition-colors ${
                    isSel
                      ? "border-[var(--accent-border)] bg-[var(--accent-subtle)]"
                      : "border-[var(--border-default)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)]"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-semibold truncate text-[var(--text-primary)]">
                      {j.name}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                      <span>{j.steps.length} step(s)</span>
                      {j.schedule.enabled && (
                        <Badge variant="success" className="text-[10px]">
                          {j.schedule.preset}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Delete job"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteJob(j.id);
                    }}
                    className="text-[var(--text-muted)] hover:text-[var(--status-danger-text)]"
                  >
                    <Trash2 />
                  </Button>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Right Main Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Action Bar */}
        <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between gap-3 flex-wrap shrink-0">
          <div className="flex items-center gap-3 flex-1 min-w-[220px]">
            <Input
              inputSize="sm"
              value={activeJob.name}
              onChange={(e) => setActiveJob((j) => ({ ...j, name: e.target.value }))}
              placeholder="Batch Job Name"
              className="w-60 font-semibold"
            />
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
              <Checkbox
                checked={activeJob.stopOnError}
                onCheckedChange={(v) =>
                  setActiveJob((j) => ({ ...j, stopOnError: v === true }))
                }
              />
              <span>Stop on error</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleSaveJob}
              loading={saving}
            >
              <Save />
              <span>{saving ? "Saving..." : "Save Job"}</span>
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={handleRunNow}
              disabled={running || activeJob.steps.length === 0}
              loading={running}
            >
              <Play className="fill-current" />
              <span>{running ? "Running..." : "Run Now"}</span>
            </Button>
          </div>
        </div>

        {/* Sub-Navigation Tabs */}
        <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]/50 flex items-center gap-2 shrink-0">
          <SegmentedControl
            size="sm"
            value={subTab}
            onValueChange={setSubTab}
            options={[
              {
                value: "steps",
                label: "Pipeline Steps",
                badge: activeJob.steps.length,
              },
              {
                value: "schedule",
                label: "systemd Schedule & Notifications",
              },
              {
                value: "logs",
                label: "Execution Logs",
                badge: logs.length,
              },
            ]}
          />
        </div>

        {error && (
          <div className="mx-4 mt-2.5 px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--status-danger-subtle)] border border-[var(--status-danger)]/30 text-[var(--status-danger-text)] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <XCircle className="size-4 shrink-0" />
              <span className="break-words">{error}</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setError(null)}
            >
              Dismiss
            </Button>
          </div>
        )}
        {statusMsg && (
          <div className="mx-4 mt-2.5 px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--status-success-subtle)] border border-[var(--status-success)]/30 text-[var(--status-success-text)] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="size-4 shrink-0" />
              <span className="break-words">{statusMsg}</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setStatusMsg(null)}
            >
              Dismiss
            </Button>
          </div>
        )}

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {subTab === "steps" && (
            <div className="space-y-4 max-w-4xl">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[var(--text-secondary)] font-semibold">
                  Add Step:
                </span>
                {(Object.keys(STEP_KIND_LABELS) as BatchStepKind[]).map((k) => (
                  <Button
                    key={k}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => addStep(k)}
                  >
                    <Plus className="text-[var(--status-success-text)]" />
                    <span>{STEP_KIND_LABELS[k]}</span>
                  </Button>
                ))}
              </div>

              {activeJob.steps.length === 0 ? (
                <Card className="border-dashed">
                  <EmptyState
                    compact
                    icon={<Plus />}
                    title="No pipeline steps yet"
                    description="Add one or more steps above to build your automated batch pipeline."
                  />
                </Card>
              ) : (
                <div className="space-y-3">
                  {activeJob.steps.map((step, idx) => (
                    <Card key={step.id} className="p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <Badge variant="accent" className="font-mono font-semibold">
                            #{idx + 1}
                          </Badge>
                          <Checkbox
                            checked={step.enabled}
                            onCheckedChange={(v) =>
                              updateStep(step.id, { enabled: v === true })
                            }
                          />
                          <Input
                            inputSize="sm"
                            value={step.name}
                            onChange={(e) =>
                              updateStep(step.id, { name: e.target.value })
                            }
                            className="flex-1 max-w-xs font-medium"
                          />
                          <Badge variant="neutral">
                            {STEP_KIND_LABELS[step.kind]}
                          </Badge>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label="Remove step"
                          onClick={() => removeStep(step.id)}
                          className="text-[var(--text-muted)] hover:text-[var(--status-danger-text)]"
                        >
                          <Trash2 />
                        </Button>
                      </div>

                      {/* Friendly step config editor */}
                      {step.kind === "run_query" ? (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <Combobox
                              size="sm"
                              options={connectionOptions}
                              value={String(step.config.connectionId ?? "")}
                              onValueChange={(val) =>
                                updateStepConfig(step.id, "connectionId", val)
                              }
                              placeholder="Select connection..."
                              searchPlaceholder="Search connections..."
                              emptyText="No connections found."
                            />
                            <Input
                              inputSize="sm"
                              value={String(step.config.database ?? "")}
                              onChange={(e) =>
                                updateStepConfig(step.id, "database", e.target.value)
                              }
                              placeholder="Database (optional)"
                            />
                            <Combobox
                              size="sm"
                              options={savedQueryOptions}
                              value=""
                              onValueChange={(val) => {
                                const q = savedQueries.find((x) => x.path === val);
                                if (q) updateStepConfig(step.id, "sql", q.sql);
                              }}
                              placeholder="Load saved query..."
                              searchPlaceholder="Search saved queries..."
                              emptyText="No saved queries."
                            />
                          </div>
                          <Textarea
                            rows={3}
                            mono
                            value={String(step.config.sql ?? "")}
                            onChange={(e) => updateStepConfig(step.id, "sql", e.target.value)}
                            className="bg-[var(--surface-code)] text-xs"
                          />
                        </div>
                      ) : step.kind === "sql_dump" ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <Combobox
                            size="sm"
                            options={connectionOptions}
                            value={String(step.config.connectionId ?? "")}
                            onValueChange={(val) =>
                              updateStepConfig(step.id, "connectionId", val)
                            }
                            placeholder="Select connection..."
                            searchPlaceholder="Search connections..."
                            emptyText="No connections found."
                          />
                          <Input
                            inputSize="sm"
                            value={String(step.config.database ?? "")}
                            onChange={(e) =>
                              updateStepConfig(step.id, "database", e.target.value)
                            }
                            placeholder="Database"
                          />
                          <Input
                            inputSize="sm"
                            value={String(step.config.schema ?? "")}
                            onChange={(e) =>
                              updateStepConfig(step.id, "schema", e.target.value)
                            }
                            placeholder="Schema (e.g. public)"
                          />
                          <Input
                            inputSize="sm"
                            mono
                            value={String(step.config.outputPath ?? "")}
                            onChange={(e) =>
                              updateStepConfig(step.id, "outputPath", e.target.value)
                            }
                            placeholder="/path/to/backup.sql"
                          />
                          <Input
                            inputSize="sm"
                            mono
                            value={
                              Array.isArray(step.config.tables)
                                ? (step.config.tables as string[]).join(", ")
                                : ""
                            }
                            onChange={(e) => {
                              const list = e.target.value
                                .split(",")
                                .map((t) => t.trim())
                                .filter(Boolean);
                              updateStepConfig(step.id, "tables", list);
                            }}
                            placeholder="Tables (comma-separated, e.g. users, orders)"
                            className="sm:col-span-2"
                          />
                          <label className="sm:col-span-2 flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
                            <Checkbox
                              checked={Boolean(step.config.dropExisting)}
                              onCheckedChange={(v) =>
                                updateStepConfig(step.id, "dropExisting", v === true)
                              }
                            />
                            <span>Include DROP TABLE IF EXISTS (dropExisting)</span>
                          </label>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                            <Label>Step Configuration JSON</Label>
                            {rawConfigErrors[step.id] && (
                              <span className="text-[var(--status-danger-text)] font-mono">
                                {rawConfigErrors[step.id]}
                              </span>
                            )}
                          </div>
                          <Textarea
                            rows={5}
                            mono
                            invalid={Boolean(rawConfigErrors[step.id])}
                            value={
                              rawConfigDrafts[step.id] ??
                              JSON.stringify(step.config, null, 2)
                            }
                            onChange={(e) => {
                              const raw = e.target.value;
                              setRawConfigDrafts((prev) => ({ ...prev, [step.id]: raw }));
                              try {
                                const parsed = JSON.parse(raw);
                                if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                                  updateStep(step.id, { config: parsed });
                                  setRawConfigErrors((prev) => {
                                    const next = { ...prev };
                                    delete next[step.id];
                                    return next;
                                  });
                                } else {
                                  setRawConfigErrors((prev) => ({
                                    ...prev,
                                    [step.id]: "Must be a JSON object",
                                  }));
                                }
                              } catch (err) {
                                setRawConfigErrors((prev) => ({
                                  ...prev,
                                  [step.id]: err instanceof Error ? err.message : "Invalid JSON",
                                }));
                              }
                            }}
                            className="bg-[var(--surface-code)] text-xs"
                          />
                        </div>
                      )}
                    </Card>
                  ))}
                </div>
              )}
            </div>
          )}

          {subTab === "schedule" && (
            <div className="max-w-3xl space-y-4">
              <SectionPanel
                title="Linux systemd --user Timer Schedule"
                actions={
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-[var(--text-primary)] select-none">
                    <Checkbox
                      checked={activeJob.schedule.enabled}
                      onCheckedChange={(v) => {
                        const checked = v === true;
                        setActiveJob((j) => ({
                          ...j,
                          schedule: {
                            ...j.schedule,
                            enabled: checked,
                            preset:
                              checked && j.schedule.preset === "manual"
                                ? "daily"
                                : j.schedule.preset,
                          },
                        }));
                      }}
                    />
                    <span>Enable Background Schedule</span>
                  </label>
                }
                bodyClassName="space-y-4"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Schedule Preset</Label>
                    <Select
                      value={activeJob.schedule.preset}
                      onValueChange={(val) => {
                        const preset = val as SchedulePreset;
                        setActiveJob((j) => ({
                          ...j,
                          schedule: {
                            ...j.schedule,
                            preset,
                            enabled: preset !== "manual",
                            onCalendar:
                              preset === "custom"
                                ? j.schedule.onCalendar || "*-*-* 02:00:00"
                                : PRESET_CALENDAR[preset],
                          },
                        }));
                      }}
                    >
                      <SelectTrigger size="md">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="manual">Manual Only</SelectItem>
                        <SelectItem value="hourly">Hourly (hourly)</SelectItem>
                        <SelectItem value="daily">
                          Daily at 02:00 (*-*-* 02:00:00)
                        </SelectItem>
                        <SelectItem value="weekly">
                          Weekly Monday 03:00 (Mon *-*-* 03:00:00)
                        </SelectItem>
                        <SelectItem value="custom">
                          Custom systemd OnCalendar
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="auto-oncalendar">OnCalendar Expression</Label>
                    <Input
                      id="auto-oncalendar"
                      inputSize="md"
                      mono
                      value={activeJob.schedule.onCalendar}
                      onChange={(e) =>
                        setActiveJob((j) => ({
                          ...j,
                          schedule: {
                            ...j.schedule,
                            preset: "custom",
                            onCalendar: e.target.value,
                          },
                        }))
                      }
                      placeholder="e.g. *-*-* 02:00:00 or *:0/15"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--text-primary)] select-none">
                    <Checkbox
                      checked={activeJob.schedule.notifyOnSuccess}
                      onCheckedChange={(v) =>
                        setActiveJob((j) => ({
                          ...j,
                          schedule: {
                            ...j.schedule,
                            notifyOnSuccess: v === true,
                          },
                        }))
                      }
                    />
                    <Bell className="size-3.5 text-[var(--status-success-text)]" />
                    <span>Desktop notification on success</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--text-primary)] select-none">
                    <Checkbox
                      checked={activeJob.schedule.notifyOnFailure}
                      onCheckedChange={(v) =>
                        setActiveJob((j) => ({
                          ...j,
                          schedule: {
                            ...j.schedule,
                            notifyOnFailure: v === true,
                          },
                        }))
                      }
                    />
                    <Bell className="size-3.5 text-[var(--status-danger-text)]" />
                    <span>Desktop notification on failure</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <Button
                    type="button"
                    variant="default"
                    size="md"
                    onClick={handleSyncTimer}
                  >
                    <CalendarClock />
                    <span>Install / Sync systemd Timer</span>
                  </Button>
                  <Button
                    type="button"
                    variant="destructive-outline"
                    size="md"
                    onClick={handleRemoveTimer}
                  >
                    <Trash2 />
                    <span>Remove Timer</span>
                  </Button>
                </div>
              </SectionPanel>

              {timerStatus && (
                <SectionPanel
                  title="Unit Status"
                  actions={
                    <StatusPill
                      variant={
                        timerStatus.active
                          ? "success"
                          : timerStatus.installed
                            ? "warning"
                            : "neutral"
                      }
                      pulse={timerStatus.active}
                    >
                      {timerStatus.active
                        ? "ACTIVE"
                        : timerStatus.installed
                          ? "INSTALLED"
                          : "NOT INSTALLED"}
                    </StatusPill>
                  }
                  bodyClassName="space-y-2"
                >
                  <div className="font-semibold flex items-center gap-1.5 text-[var(--text-primary)]">
                    <Terminal className="size-4 text-[var(--status-info-text)]" />
                    <code className="font-mono">{timerStatus.unitName}</code>
                  </div>
                  <div className="text-[var(--text-secondary)]">
                    {timerStatus.message}
                  </div>
                  {timerStatus.nextTrigger && (
                    <div className="text-[var(--text-primary)] font-mono text-xs">
                      Next Trigger: {timerStatus.nextTrigger}
                    </div>
                  )}
                  <div className="text-[11px] text-[var(--text-muted)] font-mono space-y-0.5">
                    <div>Service: {timerStatus.servicePath}</div>
                    <div>Timer: {timerStatus.timerPath}</div>
                  </div>
                </SectionPanel>
              )}
            </div>
          )}

          {subTab === "logs" && (
            <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4 h-full min-h-[340px]">
              <Card className="flex flex-col overflow-hidden">
                <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]/70 flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Recent Runs
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => refreshLogs(activeJob.id)}
                    >
                      <RefreshCw /> Refresh
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={async () => {
                        await api.clearJobLogs(activeJob.id);
                        setLogs([]);
                        setSelectedLog(null);
                      }}
                      className="text-[var(--text-muted)] hover:text-[var(--status-danger-text)]"
                    >
                      Clear
                    </Button>
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                  {logs.length === 0 ? (
                    <EmptyState
                      compact
                      title="No execution logs"
                      description="Run this job to record execution output."
                    />
                  ) : (
                    logs.map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => setSelectedLog(l)}
                        className={`w-full text-left p-2 rounded-[var(--radius-sm)] border cursor-pointer transition-colors ${
                          selectedLog?.id === l.id
                            ? "border-[var(--accent-border)] bg-[var(--accent-subtle)]"
                            : "border-[var(--border-subtle)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Badge
                            variant={
                              l.status === "success" ? "success" : "destructive"
                            }
                            className="uppercase text-[10px]"
                          >
                            {l.status}
                          </Badge>
                          <span className="text-[11px] text-[var(--text-muted)] font-mono">
                            {new Date(l.startedAt).toLocaleString()}
                          </span>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </Card>

              <CodePreview
                title="Execution Output"
                language="log"
                code={
                  selectedLog
                    ? selectedLog.output
                    : "-- Select a run on the left to inspect logs."
                }
                maxHeightClassName="flex-1 max-h-none"
                className="flex flex-col h-full"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
