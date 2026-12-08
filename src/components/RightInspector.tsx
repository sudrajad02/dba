import React, { useMemo, useState } from "react";
import {
  Braces,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  CornerDownLeft,
  Edit3,
  FileCode2,
  Info,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  CodePreview,
  EmptyState,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@/components/ui";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore } from "../store/useWorkbenchStore";
import type { CodeSnippet, DbEngine } from "../types/dba";

interface SectionProps {
  title: string;
  count?: number;
  icon?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

const InfoSection: React.FC<SectionProps> = ({
  title,
  count,
  icon,
  defaultOpen = true,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border border-[var(--border-subtle)] rounded-[var(--radius-md)] overflow-hidden bg-[var(--surface-card)]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-2.5 py-1.5 bg-[var(--surface-elevated)] flex items-center gap-1.5 text-left text-[0.74rem] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer select-none"
      >
        {open ? (
          <ChevronDown className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
        ) : (
          <ChevronRight className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
        )}
        {icon}
        <span className="truncate">{title}</span>
        {count !== undefined && (
          <span className="ml-auto text-[0.68rem] font-mono tabular-nums text-[var(--text-muted)]">
            {count}
          </span>
        )}
      </button>
      {open && <div className="p-2">{children}</div>}
    </div>
  );
};

export const RightInspector: React.FC = () => {
  const {
    inspectedCell,
    inspectedTableMeta,
    inspectedObject,
    inspectedRedisKey,
    connections,
    snippets,
    refreshSnippets,
    tabs,
    activeTabId,
    openTab,
    activeConnectionId,
    toggleRightInspector,
    rightInspectorWidth,
    addLog,
  } = useWorkbenchStore();

  const [tab, setTab] = useState<"meta" | "cell" | "snippets">("meta");
  const [snippetSearch, setSnippetSearch] = useState("");
  const [editingSnippet, setEditingSnippet] = useState<{
    id: string;
    name: string;
    description: string;
    engine: DbEngine | "";
    body: string;
  } | null>(null);
  const [savingSnippet, setSavingSnippet] = useState(false);

  const filteredSnippets = useMemo(() => {
    const q = snippetSearch.trim().toLowerCase();
    if (!q) return snippets;
    return snippets.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.body.toLowerCase().includes(q)
    );
  }, [snippets, snippetSearch]);

  const handleInsertSnippetAtCursor = (sn: CodeSnippet) => {
    const activeTab = tabs.find((t) => t.id === activeTabId);
    if (activeTab && activeTab.kind === "query") {
      window.dispatchEvent(
        new CustomEvent("dba:insert-snippet", { detail: { text: sn.body } })
      );
      addLog("info", `Inserted snippet "${sn.name}" at cursor`);
      return;
    }
    openTab({
      kind: "query",
      title: sn.name,
      connectionId: activeConnectionId ?? undefined,
      sql: sn.body,
    });
  };

  const handleSaveSnippet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSnippet || !editingSnippet.name.trim() || !editingSnippet.body.trim()) {
      return;
    }
    setSavingSnippet(true);
    try {
      await api.saveSnippet({
        id: editingSnippet.id,
        name: editingSnippet.name.trim(),
        description: editingSnippet.description.trim(),
        engine: editingSnippet.engine ? editingSnippet.engine : null,
        body: editingSnippet.body,
      });
      await refreshSnippets();
      addLog(
        "success",
        `${editingSnippet.id ? "Updated" : "Created"} snippet "${editingSnippet.name.trim()}"`,
        undefined,
        true
      );
      setEditingSnippet(null);
    } catch (err) {
      addLog("error", `Failed to save snippet: ${formatApiError(err)}`);
    } finally {
      setSavingSnippet(false);
    }
  };

  const handleDeleteSnippet = async (sn: CodeSnippet) => {
    try {
      await api.deleteSnippet(sn.id);
      await refreshSnippets();
      addLog("warn", `Deleted snippet "${sn.name}"`, undefined, true);
    } catch (err) {
      addLog("error", `Failed to delete snippet: ${formatApiError(err)}`);
    }
  };

  const renderCellContent = () => {
    if (!inspectedCell) {
      return (
        <EmptyState
          compact
          icon={<Braces className="w-5 h-5" />}
          title="No Cell Selected"
          description="Click any cell in Data Viewer or Query Results to inspect JSON, long text, or binary values."
        />
      );
    }

    let formatted = "";
    let isJson = false;
    const raw = inspectedCell.value;
    if (raw === null || raw === undefined) {
      formatted = "NULL";
    } else if (typeof raw === "object") {
      formatted = JSON.stringify(raw, null, 2);
      isJson = true;
    } else {
      const str = String(raw);
      if (
        (str.startsWith("{") && str.endsWith("}")) ||
        (str.startsWith("[") && str.endsWith("]"))
      ) {
        try {
          formatted = JSON.stringify(JSON.parse(str), null, 2);
          isJson = true;
        } catch {
          formatted = str;
        }
      } else {
        formatted = str;
      }
    }

    return (
      <div className="p-3 space-y-2.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold text-[var(--text-primary)] truncate">
              {inspectedCell.column}
            </div>
            <div className="text-[0.72rem] font-mono text-[var(--text-muted)]">
              {inspectedCell.dataType} {isJson ? "• JSON" : ""}
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={async () => {
              await navigator.clipboard.writeText(formatted);
              addLog("info", `Copied value of "${inspectedCell.column}"`);
            }}
          >
            <Copy className="w-3 h-3" /> Copy
          </Button>
        </div>
        <CodePreview
          code={formatted}
          language={isJson ? "JSON" : "TEXT"}
          maxHeightClassName="max-h-[calc(100vh-220px)]"
        />
      </div>
    );
  };

  const renderInfoPane = () => {
    const activeTab = tabs.find((t) => t.id === activeTabId);
    if (activeTab?.kind === "redis_browser" && inspectedRedisKey) {
      const kd = inspectedRedisKey.detail;
      const rConn = connections.find((c) => c.id === inspectedRedisKey.connectionId);
      return (
        <div className="p-2.5 space-y-2.5 text-xs">
          <InfoSection
            title="Redis Key Metadata"
            icon={<KeyRound className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400 shrink-0" />}
            defaultOpen={true}
          >
            <div className="space-y-1.5 text-[0.75rem]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Connection</span>
                <span className="font-medium text-[var(--text-primary)] truncate">
                  {rConn?.name ?? inspectedRedisKey.connectionId}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Logical DB</span>
                <span className="font-mono text-[var(--accent-text)]">db{kd.db}</span>
              </div>
              <div className="flex items-start justify-between gap-2">
                <span className="text-[var(--text-muted)] shrink-0">Key</span>
                <span className="font-mono font-semibold text-[var(--text-primary)] break-all text-right">
                  {kd.key}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Type</span>
                <Badge variant="accent" className="uppercase font-mono text-[0.65rem]">
                  {kd.keyType}
                </Badge>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">TTL</span>
                <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                  {kd.ttlSeconds < 0 ? "Persistent (-1)" : `${kd.ttlSeconds.toLocaleString()}s`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Encoding</span>
                <span className="font-mono text-[var(--text-secondary)]">
                  {kd.encoding ?? "—"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Memory</span>
                <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                  {kd.memoryBytes !== null && kd.memoryBytes !== undefined
                    ? `${kd.memoryBytes.toLocaleString()} B`
                    : "—"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">
                  {kd.keyType === "string" ? "Bytes" : "Items"}
                </span>
                <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                  {kd.length !== null && kd.length !== undefined
                    ? kd.length.toLocaleString()
                    : "—"}
                </span>
              </div>
            </div>
          </InfoSection>
        </div>
      );
    }

    const meta = inspectedObject?.tableMeta ?? inspectedTableMeta;
    const obj = inspectedObject?.object ?? null;
    const ddl = inspectedObject?.ddl ?? meta?.ddl ?? null;
    const loading = inspectedObject?.loading ?? false;

    if (!obj && !meta) {
      return (
        <EmptyState
          compact
          icon={<Info className="w-5 h-5" />}
          title="Object Inspector"
          description="Single-click any table, view, function, procedure, or trigger in the sidebar or Objects Browser to inspect its columns, indexes, foreign keys, check constraints, and DDL."
        />
      );
    }

    const displayName = obj?.name ?? meta?.name ?? "Object";
    const displayKind = obj?.kind ?? "table";
    const displaySchema = inspectedObject?.schema ?? meta?.schema ?? null;
    const displayDb = inspectedObject?.database ?? null;
    const rowEstimate = obj?.rowEstimate ?? meta?.rowEstimate ?? null;
    const comment = obj?.comment ?? null;

    return (
      <div className="p-2.5 space-y-2.5 text-xs">
        {/* General */}
        <InfoSection
          title="General"
          icon={<Info className="w-3.5 h-3.5 text-[var(--status-info-text)] shrink-0" />}
          defaultOpen={true}
        >
          <div className="space-y-1.5 text-[0.75rem]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Name</span>
              <span className="font-mono font-semibold text-[var(--text-primary)] truncate">
                {displayName}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Type</span>
              <Badge variant="info" className="uppercase font-mono text-[0.65rem]">
                {displayKind.replace("_", " ")}
              </Badge>
            </div>
            {displayDb && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Database</span>
                <span className="font-mono text-[var(--text-secondary)] truncate">
                  {displayDb}
                </span>
              </div>
            )}
            {displaySchema && displaySchema !== displayDb && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Schema</span>
                <span className="font-mono text-[var(--text-secondary)] truncate">
                  {displaySchema}
                </span>
              </div>
            )}
            {rowEstimate != null && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Rows (Est.)</span>
                <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                  {rowEstimate.toLocaleString()}
                </span>
              </div>
            )}
            {comment && (
              <div className="pt-1 border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                {comment}
              </div>
            )}
          </div>
          {loading && (
            <div className="mt-2 flex items-center gap-1.5 text-[0.72rem] text-[var(--accent-text)]">
              <Loader2 className="w-3 h-3 animate-spin" /> Loading object details...
            </div>
          )}
        </InfoSection>

        {/* Columns */}
        {meta && meta.columns.length > 0 && (
          <InfoSection
            title="Columns"
            count={meta.columns.length}
            icon={<Table2 className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />}
            defaultOpen={true}
          >
            <div className="space-y-1">
              {meta.columns.map((c) => (
                <div
                  key={c.name}
                  className="px-2 py-1 rounded-[var(--radius-xs)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono font-medium text-[var(--text-primary)] truncate">
                      {c.name}
                    </span>
                    <span className="text-[0.7rem] font-mono text-[var(--text-muted)] shrink-0">
                      {c.dataType}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 text-[0.65rem]">
                    {c.isPrimaryKey && (
                      <span className="px-1 rounded bg-[var(--status-warning-subtle)] text-[var(--status-warning-text)] font-semibold">
                        PK
                      </span>
                    )}
                    {!c.nullable && (
                      <span className="px-1 rounded bg-[var(--status-info-subtle)] text-[var(--status-info-text)] font-semibold">
                        NN
                      </span>
                    )}
                    {c.isAutoIncrement && (
                      <span className="px-1 rounded bg-[var(--status-success-subtle)] text-[var(--status-success-text)] font-semibold">
                        AI
                      </span>
                    )}
                    {c.defaultValue != null && c.defaultValue !== "" && (
                      <span
                        title={`Default: ${c.defaultValue}`}
                        className="font-mono text-[var(--text-muted)] truncate max-w-full"
                      >
                        = {c.defaultValue}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </InfoSection>
        )}

        {/* Indexes */}
        {meta && (
          <InfoSection
            title="Indexes"
            count={meta.indexes.length}
            icon={<KeyRound className="w-3.5 h-3.5 text-[var(--status-success-text)] shrink-0" />}
            defaultOpen={meta.indexes.length > 0}
          >
            {meta.indexes.length === 0 ? (
              <div className="text-[0.74rem] text-[var(--text-muted)] italic">No indexes</div>
            ) : (
              <div className="space-y-1">
                {meta.indexes.map((idx) => (
                  <div
                    key={idx.name}
                    className="px-2 py-1.5 rounded-[var(--radius-xs)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] space-y-0.5"
                  >
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-medium text-[var(--text-primary)] truncate">
                        {idx.name}
                      </span>
                      {idx.isPrimary && (
                        <span className="px-1 rounded bg-[var(--status-warning-subtle)] text-[var(--status-warning-text)] text-[0.64rem] font-semibold">
                          PRIMARY
                        </span>
                      )}
                      {idx.isUnique && !idx.isPrimary && (
                        <span className="px-1 rounded bg-[var(--accent-subtle)] text-[var(--accent-text)] text-[0.64rem] font-semibold">
                          UNIQUE
                        </span>
                      )}
                      {idx.method && (
                        <span className="ml-auto text-[0.66rem] font-mono text-[var(--text-muted)] uppercase">
                          {idx.method}
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[0.7rem] text-[var(--text-secondary)] truncate">
                      ({idx.columns.join(", ")})
                    </div>
                  </div>
                ))}
              </div>
            )}
          </InfoSection>
        )}

        {/* Foreign Keys */}
        {meta && (
          <InfoSection
            title="Foreign Keys"
            count={meta.foreignKeys.length}
            icon={<Link2 className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />}
            defaultOpen={meta.foreignKeys.length > 0}
          >
            {meta.foreignKeys.length === 0 ? (
              <div className="text-[0.74rem] text-[var(--text-muted)] italic">No foreign keys</div>
            ) : (
              <div className="space-y-1">
                {meta.foreignKeys.map((fk) => (
                  <div
                    key={fk.name}
                    className="px-2 py-1.5 rounded-[var(--radius-xs)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] space-y-0.5"
                  >
                    <div className="font-mono font-medium text-[var(--text-primary)] truncate">
                      {fk.name}
                    </div>
                    <div className="font-mono text-[0.7rem] text-[var(--status-info-text)] break-all">
                      ({fk.columns.join(", ")}) →{" "}
                      {fk.refSchema ? `${fk.refSchema}.` : ""}
                      {fk.refTable}({fk.refColumns.join(", ")})
                    </div>
                    <div className="text-[0.66rem] text-[var(--text-muted)]">
                      ON UPDATE {fk.onUpdate} • ON DELETE {fk.onDelete}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </InfoSection>
        )}

        {/* Check Constraints */}
        {meta && (
          <InfoSection
            title="Check Constraints"
            count={meta.checks.length}
            icon={<ShieldCheck className="w-3.5 h-3.5 text-[var(--status-warning-text)] shrink-0" />}
            defaultOpen={meta.checks.length > 0}
          >
            {meta.checks.length === 0 ? (
              <div className="text-[0.74rem] text-[var(--text-muted)] italic">
                No check constraints
              </div>
            ) : (
              <div className="space-y-1">
                {meta.checks.map((chk) => (
                  <div
                    key={chk.name}
                    className="px-2 py-1.5 rounded-[var(--radius-xs)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] space-y-0.5"
                  >
                    <div className="font-mono font-medium text-[var(--text-primary)] truncate">
                      {chk.name}
                    </div>
                    <div className="font-mono text-[0.7rem] text-[var(--text-secondary)] break-all">
                      {chk.expression}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </InfoSection>
        )}

        {/* DDL Preview */}
        <InfoSection
          title="DDL Preview"
          icon={<Code2 className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />}
          defaultOpen={true}
        >
          {ddl ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={async () => {
                    await navigator.clipboard.writeText(ddl);
                    addLog("success", `Copied DDL for "${displayName}"`, undefined, true);
                  }}
                >
                  <Copy className="w-3 h-3" /> Copy DDL
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  onClick={() =>
                    openTab({
                      kind: "query",
                      title: `${displayName} DDL`,
                      connectionId: inspectedObject?.connectionId ?? activeConnectionId ?? undefined,
                      database: displayDb ?? undefined,
                      schema: displaySchema ?? undefined,
                      sql: ddl,
                    })
                  }
                >
                  <FileCode2 className="w-3 h-3" /> Open
                </Button>
              </div>
              <CodePreview code={ddl} language="SQL" maxHeightClassName="max-h-64" copyable={false} />
            </div>
          ) : (
            <div className="text-[0.74rem] text-[var(--text-muted)] italic">
              {loading ? "Fetching DDL..." : "DDL preview unavailable for this object."}
            </div>
          )}
        </InfoSection>
      </div>
    );
  };

  return (
    <aside
      style={{ width: rightInspectorWidth }}
      className="shrink-0 h-full flex flex-col border-l border-[var(--border-subtle)] bg-[var(--surface-sidebar)]"
    >
      <div className="h-9 px-2 border-b border-[var(--border-subtle)] flex items-center gap-1 text-xs shrink-0 select-none">
        <button
          type="button"
          onClick={() => setTab("meta")}
          className={`h-7 px-2 rounded-[var(--radius-sm)] flex items-center gap-1 transition-colors cursor-pointer ${
            tab === "meta"
              ? "bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          }`}
        >
          <Info className="w-3.5 h-3.5" /> Info
        </button>
        <button
          type="button"
          onClick={() => setTab("cell")}
          className={`h-7 px-2 rounded-[var(--radius-sm)] flex items-center gap-1 transition-colors cursor-pointer ${
            tab === "cell"
              ? "bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          }`}
        >
          <Braces className="w-3.5 h-3.5" /> Cell
        </button>
        <button
          type="button"
          onClick={() => setTab("snippets")}
          className={`h-7 px-2 rounded-[var(--radius-sm)] flex items-center gap-1 transition-colors cursor-pointer ${
            tab === "snippets"
              ? "bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" /> Snippets
        </button>

        <button
          type="button"
          onClick={toggleRightInspector}
          title="Close Object Inspector"
          aria-label="Close Object Inspector"
          className="ml-auto p-1 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {tab === "meta" && renderInfoPane()}
        {tab === "cell" && renderCellContent()}

        {tab === "snippets" && (
          <div className="p-2.5 space-y-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              <Input
                inputSize="sm"
                value={snippetSearch}
                onChange={(e) => setSnippetSearch(e.target.value)}
                placeholder="Filter snippets..."
                leftIcon={<Search className="w-3.5 h-3.5" />}
                className="flex-1"
              />
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  setEditingSnippet({
                    id: "",
                    name: "",
                    description: "",
                    engine: "",
                    body: "",
                  })
                }
                title="New Snippet"
              >
                <Plus className="w-3.5 h-3.5" /> New
              </Button>
            </div>

            {editingSnippet && (
              <form
                onSubmit={handleSaveSnippet}
                className="p-2.5 rounded-[var(--radius-md)] border border-[var(--accent-border)] bg-[var(--surface-card)] space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--accent-text)]">
                    {editingSnippet.id ? "Edit Snippet" : "New Snippet"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditingSnippet(null)}
                    className="p-0.5 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <Input
                  autoFocus
                  inputSize="sm"
                  value={editingSnippet.name}
                  onChange={(e) =>
                    setEditingSnippet((prev) =>
                      prev ? { ...prev, name: e.target.value } : null
                    )
                  }
                  placeholder="Snippet name"
                />
                <Input
                  inputSize="sm"
                  value={editingSnippet.description}
                  onChange={(e) =>
                    setEditingSnippet((prev) =>
                      prev ? { ...prev, description: e.target.value } : null
                    )
                  }
                  placeholder="Short description (optional)"
                />
                <Select
                  value={editingSnippet.engine || "__all__"}
                  onValueChange={(val) =>
                    setEditingSnippet((prev) =>
                      prev
                        ? { ...prev, engine: val === "__all__" ? "" : (val as DbEngine) }
                        : null
                    )
                  }
                >
                  <SelectTrigger size="sm">
                    <SelectValue placeholder="All Engines" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">All Engines</SelectItem>
                    <SelectItem value="postgres">PostgreSQL</SelectItem>
                    <SelectItem value="mysql">MySQL / MariaDB</SelectItem>
                    <SelectItem value="mssql">SQL Server</SelectItem>
                    <SelectItem value="mongodb">MongoDB</SelectItem>
                  </SelectContent>
                </Select>
                <Textarea
                  rows={5}
                  mono
                  value={editingSnippet.body}
                  onChange={(e) =>
                    setEditingSnippet((prev) =>
                      prev ? { ...prev, body: e.target.value } : null
                    )
                  }
                  placeholder="SELECT * FROM ..."
                />
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setEditingSnippet(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="xs"
                    loading={savingSnippet}
                    disabled={!editingSnippet.name.trim() || !editingSnippet.body.trim()}
                  >
                    {savingSnippet ? "Saving..." : "Save"}
                  </Button>
                </div>
              </form>
            )}

            {filteredSnippets.length === 0 ? (
              <div className="py-6 text-center text-[var(--text-muted)] italic">
                No matching snippets
              </div>
            ) : (
              filteredSnippets.map((sn) => (
                <div
                  key={sn.id}
                  className="p-2.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-card)] space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--text-primary)] truncate">
                        {sn.name}
                      </div>
                      {sn.engine && (
                        <Badge variant="neutral" className="mt-0.5 uppercase text-[0.62rem]">
                          {sn.engine}
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        onClick={() => handleInsertSnippetAtCursor(sn)}
                        title="Insert at cursor in active Query Editor (or open new tab)"
                      >
                        <CornerDownLeft className="w-3 h-3" /> Insert
                      </Button>
                      <button
                        type="button"
                        onClick={() =>
                          openTab({
                            kind: "query",
                            title: sn.name,
                            connectionId: activeConnectionId ?? undefined,
                            sql: sn.body,
                          })
                        }
                        title="Open in New Query Tab"
                        className="h-6 w-6 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--accent-text)] flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <FileCode2 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingSnippet({
                            id: sn.id,
                            name: sn.name,
                            description: sn.description,
                            engine: sn.engine ?? "",
                            body: sn.body,
                          })
                        }
                        title="Edit Snippet"
                        className="h-6 w-6 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSnippet(sn)}
                        title="Delete Snippet"
                        className="h-6 w-6 rounded-[var(--radius-xs)] hover:bg-[var(--status-danger-subtle)] text-[var(--text-muted)] hover:text-[var(--status-danger-text)] flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  {sn.description && (
                    <div className="text-[0.74rem] text-[var(--text-secondary)]">
                      {sn.description}
                    </div>
                  )}
                  <pre className="p-1.5 rounded-[var(--radius-xs)] bg-[var(--surface-code)] border border-[var(--border-subtle)] font-mono text-[0.68rem] text-[var(--text-secondary)] max-h-20 overflow-hidden whitespace-pre-wrap">
                    {sn.body}
                  </pre>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
