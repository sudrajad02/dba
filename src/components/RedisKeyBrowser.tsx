import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor from "@monaco-editor/react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  Folder,
  FolderOpen,
  KeyRound,
  List,
  ListTree,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  Checkbox,
  CodePreview,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  Label,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@/components/ui";
import { api, formatApiError } from "../lib/tauri";
import { registerDbaMonacoThemes, useMonacoTheme } from "../lib/monacoTheme";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import { ContextMenu } from "./ContextMenu";
import { EngineIcon } from "./EngineIcon";
import type {
  RedisCollectionMutation,
  RedisHashEntry,
  RedisKeyDetail,
  RedisKeySummary,
} from "../types/dba";

interface TreeNode {
  id: string;
  name: string;
  fullPath: string;
  isFolder: boolean;
  keyItem?: RedisKeySummary;
  children: TreeNode[];
  totalKeys: number;
}

const TYPE_BADGE_META: Record<
  string,
  { short: string; variant: "accent" | "success" | "info" | "warning" | "destructive" | "neutral" }
> = {
  string: { short: "STR", variant: "info" },
  hash: { short: "HASH", variant: "accent" },
  list: { short: "LIST", variant: "success" },
  set: { short: "SET", variant: "warning" },
  zset: { short: "ZSET", variant: "destructive" },
  stream: { short: "STRM", variant: "neutral" },
};

function getTypeMeta(keyType: string) {
  const lower = keyType.toLowerCase();
  return (
    TYPE_BADGE_META[lower] ?? {
      short: keyType.slice(0, 6).toUpperCase(),
      variant: "neutral" as const,
    }
  );
}

function formatTtlShort(seconds: number): string {
  if (seconds < 0) return "∞";
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

function formatTtlFull(seconds: number): string {
  if (seconds < 0) return "Persistent (No TTL)";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0 || d > 0) parts.push(`${String(h).padStart(2, "0")}h`);
  parts.push(`${String(m).padStart(2, "0")}m`);
  parts.push(`${String(s).padStart(2, "0")}s`);
  return `${parts.join(" ")} (${seconds.toLocaleString()}s)`;
}

function formatBytes(bytes?: number | null): string {
  if (bytes === null || bytes === undefined) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isJsonLike(val?: string | null): boolean {
  if (!val) return false;
  const t = val.trim();
  if (!(t.startsWith("{") && t.endsWith("}")) && !(t.startsWith("[") && t.endsWith("]"))) {
    return false;
  }
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}

function encodeBase64HexDump(base64: string): string {
  try {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return formatBytesHexDump(bytes);
  } catch {
    return "(Unable to decode binary payload)";
  }
}

function encodeUtf8HexDump(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return formatBytesHexDump(bytes);
}

function formatBytesHexDump(bytes: Uint8Array): string {
  const lines: string[] = [];
  const maxBytes = Math.min(bytes.length, 8192);
  for (let offset = 0; offset < maxBytes; offset += 16) {
    const slice = bytes.slice(offset, offset + 16);
    const hexParts: string[] = [];
    let ascii = "";
    for (let i = 0; i < 16; i++) {
      if (i < slice.length) {
        const b = slice[i];
        hexParts.push(b.toString(16).padStart(2, "0"));
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : ".";
      } else {
        hexParts.push("  ");
      }
      if (i === 7) hexParts.push("");
    }
    lines.push(
      `${offset.toString(16).padStart(8, "0")}  ${hexParts.join(" ")}  |${ascii}|`
    );
  }
  if (bytes.length > maxBytes) {
    lines.push(`... (${(bytes.length - maxBytes).toLocaleString()} more bytes truncated)`);
  }
  return lines.join("\n");
}

function buildKeyTree(keys: RedisKeySummary[], separator: string): TreeNode[] {
  const sep = separator || ":";
  interface MutableNode {
    id: string;
    name: string;
    fullPath: string;
    isFolder: boolean;
    keyItem?: RedisKeySummary;
    children: Map<string, MutableNode>;
  }

  const root: Map<string, MutableNode> = new Map();

  for (const item of keys) {
    const parts = sep ? item.key.split(sep) : [item.key];
    // Handle empty split segments cleanly while preserving leaf key
    const segments = parts.length > 1 ? parts : [item.key];
    let currentMap = root;
    let accPath = "";

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i] === "" ? "(empty)" : segments[i];
      const isLast = i === segments.length - 1;
      accPath = i === 0 ? seg : `${accPath}${sep}${seg}`;
      const nodeKey = isLast ? `leaf:${item.key}` : `dir:${accPath}`;

      let node = currentMap.get(nodeKey);
      if (!node) {
        node = {
          id: nodeKey,
          name: seg,
          fullPath: isLast ? item.key : accPath,
          isFolder: !isLast,
          keyItem: isLast ? item : undefined,
          children: new Map(),
        };
        currentMap.set(nodeKey, node);
      }
      currentMap = node.children;
    }
  }

  const finalize = (map: Map<string, MutableNode>): TreeNode[] => {
    const arr: TreeNode[] = [];
    for (const m of map.values()) {
      const children = finalize(m.children);
      const totalKeys = m.isFolder
        ? children.reduce((acc, ch) => acc + ch.totalKeys, 0)
        : 1;
      arr.push({
        id: m.id,
        name: m.name,
        fullPath: m.fullPath,
        isFolder: m.isFolder,
        keyItem: m.keyItem,
        children,
        totalKeys,
      });
    }
    arr.sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return arr;
  };

  return finalize(root);
}

export const RedisKeyBrowser: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
  const {
    connections,
    redisDatabasesByConn,
    theme,
    tabs,
    activeTabId,
    openTab,
    updateTab,
    loadDatabases,
    openSafetyModal,
    setInspectedRedisKey,
    addLog,
  } = useWorkbenchStore();

  const monacoTheme = useMonacoTheme(theme);
  const conn = connections.find((c) => c.id === tab.connectionId);

  const initialDb = useMemo(() => {
    const raw = tab.database ?? conn?.database ?? `db${conn?.redis?.dbIndex ?? 0}`;
    const parsed = Number(raw.replace(/^db/i, ""));
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }, [tab.database, conn]);

  const [dbIndex, setDbIndex] = useState<number>(initialDb);
  const [masterWidth, setMasterWidth] = useState<number>(330);
  const [viewMode, setViewMode] = useState<"tree" | "flat">("tree");
  const [separator, setSeparator] = useState<string>(
    conn?.redis?.keySeparator || ":"
  );
  const [pattern, setPattern] = useState<string>("*");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [scanBatchSize] = useState<number>(conn?.redis?.scanCount || 200);

  // Key list & cursor state
  const [keys, setKeys] = useState<RedisKeySummary[]>([]);
  const [scanCursor, setScanCursor] = useState<number>(0);
  const [scanFinished, setScanFinished] = useState<boolean>(false);
  const [dbSize, setDbSize] = useState<number | null>(null);
  const [scanning, setScanning] = useState<boolean>(false);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());

  // Selected key & detail editor state
  const [selectedKey, setSelectedKey] = useState<string | null>(
    tab.redisInitialKey ?? null
  );
  const [detail, setDetail] = useState<RedisKeyDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [liveTtlSeconds, setLiveTtlSeconds] = useState<number>(-1);

  // String editor state (Explicit Save + Dirty indicator)
  const [stringFormat, setStringFormat] = useState<"auto" | "plain" | "hex">("auto");
  const [stringDraft, setStringDraft] = useState<string>("");
  const [savingString, setSavingString] = useState<boolean>(false);

  // Collection filter/sort/pagination
  const [itemPattern, setItemPattern] = useState<string>("");
  const [zsetReverse, setZsetReverse] = useState<boolean>(false);
  const [streamReverse, setStreamReverse] = useState<boolean>(true);

  // Context menu & Modals
  const [keyCtxMenu, setKeyCtxMenu] = useState<{
    x: number;
    y: number;
    item: RedisKeySummary;
  } | null>(null);
  const [newKeyOpen, setNewKeyOpen] = useState<boolean>(false);
  const [newKeyForm, setNewKeyForm] = useState({
    key: "",
    keyType: "string",
    ttl: "",
    stringValue: "",
    hashField: "",
    hashValue: "",
    listValue: "",
    setMember: "",
    zsetScore: "0",
    zsetMember: "",
    streamId: "*",
    streamField: "",
    streamValue: "",
  });
  const [ttlModalOpen, setTtlModalOpen] = useState<boolean>(false);
  const [ttlTargetKey, setTtlTargetKey] = useState<string>("");
  const [ttlInput, setTtlInput] = useState<string>("");

  const [renameModalOpen, setRenameModalOpen] = useState<boolean>(false);
  const [renameSourceKey, setRenameSourceKey] = useState<string>("");
  const [renameTargetKey, setRenameTargetKey] = useState<string>("");
  const [renameOverwrite, setRenameOverwrite] = useState<boolean>(false);

  const [collectionModal, setCollectionModal] = useState<{
    mode: "hash" | "list" | "set" | "zset" | "stream";
    isEdit: boolean;
    originalField?: string;
    originalIndex?: number;
    originalMember?: string;
    field: string;
    value: string;
    score: string;
    pushHead: boolean;
    streamId: string;
    streamFields: RedisHashEntry[];
  } | null>(null);

  const [inlineZsetEdit, setInlineZsetEdit] = useState<{
    member: string;
    score: string;
  } | null>(null);

  const isStringDirty = useMemo(() => {
    if (!detail || detail.keyType !== "string" || detail.isBinary) return false;
    return stringDraft !== (detail.stringValue ?? "");
  }, [detail, stringDraft]);

  useEffect(() => {
    if (Boolean(tab.dirty) !== isStringDirty) {
      updateTab(tab.id, { dirty: isStringDirty });
    }
  }, [isStringDirty, tab.dirty, tab.id, updateTab]);

  // Live TTL countdown every 1s
  useEffect(() => {
    setLiveTtlSeconds(detail?.ttlSeconds ?? -1);
  }, [detail?.key, detail?.ttlSeconds]);

  useEffect(() => {
    if (liveTtlSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLiveTtlSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [liveTtlSeconds > 0]);

  const executeGuarded = useCallback(
    (
      title: string,
      warnings: string[],
      preview: string,
      action: (confirmedProduction: boolean) => Promise<void>
    ) => {
      if (!conn) return;
      if (conn.readOnly) {
        addLog(
          "warn",
          `Blocked by Read-Only Mode on "${conn.name}"`,
          preview,
          true
        );
        return;
      }
      if (conn.environment === "production") {
        openSafetyModal({
          title,
          warnings: [
            `Target Redis connection "${conn.name}" is tagged as PRODUCTION.`,
            ...warnings,
          ],
          sqlPreview: preview,
          onConfirm: () => {
            void action(true);
          },
        });
        return;
      }
      void action(false);
    },
    [conn, addLog, openSafetyModal]
  );

  const runScan = useCallback(
    async (reset: boolean, targetDb = dbIndex) => {
      if (!conn) return;
      setScanning(true);
      try {
        const res = await api.redisScanKeys({
          connectionId: conn.id,
          db: targetDb,
          cursor: reset ? 0 : scanCursor,
          pattern: pattern.trim() || "*",
          count: scanBatchSize,
          keyType: typeFilter === "all" ? null : typeFilter,
        });
        setKeys((prev) => {
          if (reset) return res.keys;
          const existing = new Set(prev.map((k) => k.key));
          const merged = [...prev];
          for (const k of res.keys) {
            if (!existing.has(k.key)) merged.push(k);
          }
          return merged;
        });
        setScanCursor(res.nextCursor);
        setScanFinished(res.finished);
        setDbSize(res.dbSize ?? null);
      } catch (err) {
        addLog("error", `Redis SCAN failed: ${formatApiError(err)}`);
      } finally {
        setScanning(false);
      }
    },
    [conn, dbIndex, scanCursor, pattern, scanBatchSize, typeFilter, addLog]
  );

  const loadKeyDetail = useCallback(
    async (
      keyName: string,
      opts?: {
        append?: boolean;
        cursor?: number;
        offset?: number;
        pat?: string;
        rev?: boolean;
        targetDb?: number;
      }
    ) => {
      if (!conn || !keyName) return;
      setLoadingDetail(true);
      try {
        const res = await api.redisGetKeyDetail({
          connectionId: conn.id,
          db: opts?.targetDb ?? dbIndex,
          key: keyName,
          cursor: opts?.cursor ?? 0,
          offset: opts?.offset ?? 0,
          count: 100,
          pattern: opts?.pat ?? (itemPattern.trim() || null),
          reverse: opts?.rev,
        });

        setDetail((prev) => {
          if (opts?.append && prev && prev.key === res.key && prev.keyType === res.keyType) {
            return {
              ...res,
              hashEntries: [...prev.hashEntries, ...res.hashEntries],
              listItems: [...prev.listItems, ...res.listItems],
              setMembers: [...prev.setMembers, ...res.setMembers],
              zsetEntries: [...prev.zsetEntries, ...res.zsetEntries],
              streamEntries: [...prev.streamEntries, ...res.streamEntries],
            };
          }
          return res;
        });

        if (!opts?.append) {
          if (res.keyType === "string") {
            if (res.isBinary) {
              setStringFormat("hex");
              setStringDraft("");
            } else {
              const txt = res.stringValue ?? "";
              setStringDraft(txt);
              setStringFormat("auto");
            }
          }
        }
        setInspectedRedisKey({ connectionId: conn.id, detail: res });
      } catch (err) {
        addLog("error", `Failed to inspect key "${keyName}": ${formatApiError(err)}`);
        setDetail(null);
      } finally {
        setLoadingDetail(false);
      }
    },
    [conn, dbIndex, itemPattern, addLog, setInspectedRedisKey]
  );

  // Initial scan on mount / DB switch
  useEffect(() => {
    if (!conn) return;
    setKeys([]);
    setScanCursor(0);
    setScanFinished(false);
    void runScan(true, dbIndex);
  }, [conn?.id, dbIndex]);

  useEffect(() => {
    if (tab.redisInitialKey) {
      setSelectedKey(tab.redisInitialKey);
      void loadKeyDetail(tab.redisInitialKey);
    }
  }, [tab.redisInitialKey]);

  // Listen to global new-key / refresh events
  useEffect(() => {
    const onNewKey = (e: Event) => {
      const det = (e as CustomEvent<{ connectionId?: string; database?: string }>).detail;
      if (!conn || det?.connectionId !== conn.id) return;
      if (det?.database && det.database !== `db${dbIndex}`) return;
      setNewKeyOpen(true);
    };
    const onDbChanged = (e: Event) => {
      const det = (e as CustomEvent<{ connectionId?: string; db?: number }>).detail;
      if (!conn || det?.connectionId !== conn.id) return;
      if (det?.db !== undefined && det.db !== dbIndex) return;
      void runScan(true, dbIndex);
      if (selectedKey) void loadKeyDetail(selectedKey);
    };
    window.addEventListener("dba:redis-new-key", onNewKey);
    window.addEventListener("dba:redis-db-changed", onDbChanged);
    return () => {
      window.removeEventListener("dba:redis-new-key", onNewKey);
      window.removeEventListener("dba:redis-db-changed", onDbChanged);
    };
  }, [conn, dbIndex, runScan, selectedKey, loadKeyDetail]);

  const handleSaveString = useCallback(() => {
    if (!conn || !detail || detail.keyType !== "string" || detail.isBinary) return;
    executeGuarded(
      `Save String Key "${detail.key}"`,
      [`Update string value for "${detail.key}" in db${dbIndex}.`],
      `SELECT ${dbIndex}\nSET ${JSON.stringify(detail.key)} <${stringDraft.length} chars> KEEPTTL`,
      async (confirmedProduction) => {
        setSavingString(true);
        try {
          await api.redisSetString({
            connectionId: conn.id,
            db: dbIndex,
            key: detail.key,
            value: stringDraft,
            keepTtl: true,
            confirmedProduction,
          });
          addLog("success", `Saved key "${detail.key}" (TTL preserved)`, undefined, true);
          await loadKeyDetail(detail.key);
        } catch (err) {
          addLog("error", `Failed to save key: ${formatApiError(err)}`);
        } finally {
          setSavingString(false);
        }
      }
    );
  }, [conn, detail, dbIndex, stringDraft, executeGuarded, addLog, loadKeyDetail]);

  // Ctrl+S & Menu Save support when active
  useEffect(() => {
    const isActive = tabs.some((t) => t.id === activeTabId && t.id === tab.id);
    if (!isActive) return;

    const onMenuAction = (e: Event) => {
      const action = (e as CustomEvent<{ action?: string }>).detail?.action;
      if (action === "save" && isStringDirty) {
        handleSaveString();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        if (isStringDirty) {
          e.preventDefault();
          handleSaveString();
        }
      }
    };
    window.addEventListener("dba:menu-action", onMenuAction);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("dba:menu-action", onMenuAction);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeTabId, tabs, tab.id, isStringDirty, handleSaveString]);

  const handleSelectKey = (keyName: string) => {
    setSelectedKey(keyName);
    setItemPattern("");
    setInlineZsetEdit(null);
    void loadKeyDetail(keyName, { pat: "", offset: 0, cursor: 0 });
  };

  const handleDeleteKey = (keyName: string) => {
    if (!conn) return;
    executeGuarded(
      `Delete Redis Key "${keyName}"`,
      [`Permanently delete key "${keyName}" from db${dbIndex}.`],
      `SELECT ${dbIndex}\nUNLINK ${JSON.stringify(keyName)}`,
      async (confirmedProduction) => {
        try {
          await api.redisDeleteKeys({
            connectionId: conn.id,
            db: dbIndex,
            keys: [keyName],
            confirmedProduction,
          });
          setKeys((prev) => prev.filter((k) => k.key !== keyName));
          if (selectedKey === keyName) {
            setSelectedKey(null);
            setDetail(null);
            setInspectedRedisKey(null);
          }
          addLog("warn", `Deleted key "${keyName}" from db${dbIndex}`, undefined, true);
          void loadDatabases(conn.id);
        } catch (err) {
          addLog("error", `Delete failed: ${formatApiError(err)}`);
        }
      }
    );
  };

  const handleApplyTtl = (seconds: number | null) => {
    if (!conn || !ttlTargetKey) return;
    const cmd =
      seconds === null || seconds < 0
        ? `PERSIST ${JSON.stringify(ttlTargetKey)}`
        : `EXPIRE ${JSON.stringify(ttlTargetKey)} ${seconds}`;
    executeGuarded(
      `Update TTL for "${ttlTargetKey}"`,
      [seconds === null ? "Remove expiration (make persistent)." : `Set TTL to ${seconds}s.`],
      `SELECT ${dbIndex}\n${cmd}`,
      async (confirmedProduction) => {
        try {
          await api.redisSetTtl({
            connectionId: conn.id,
            db: dbIndex,
            key: ttlTargetKey,
            ttlSeconds: seconds,
            confirmedProduction,
          });
          setTtlModalOpen(false);
          addLog(
            "success",
            seconds === null
              ? `Removed TTL from "${ttlTargetKey}"`
              : `Updated TTL on "${ttlTargetKey}" to ${seconds}s`,
            undefined,
            true
          );
          void runScan(true, dbIndex);
          if (selectedKey === ttlTargetKey) void loadKeyDetail(ttlTargetKey);
        } catch (err) {
          addLog("error", `Update TTL failed: ${formatApiError(err)}`);
        }
      }
    );
  };

  const handleApplyRename = (e: React.FormEvent) => {
    e.preventDefault();
    if (!conn || !renameSourceKey || !renameTargetKey.trim()) return;
    const target = renameTargetKey.trim();
    executeGuarded(
      `Rename Key "${renameSourceKey}"`,
      [`Rename "${renameSourceKey}" -> "${target}" in db${dbIndex}.`],
      `SELECT ${dbIndex}\n${renameOverwrite ? "RENAME" : "RENAMENX"} ${JSON.stringify(renameSourceKey)} ${JSON.stringify(target)}`,
      async (confirmedProduction) => {
        try {
          await api.redisRenameKey({
            connectionId: conn.id,
            db: dbIndex,
            oldKey: renameSourceKey,
            newKey: target,
            overwrite: renameOverwrite,
            confirmedProduction,
          });
          setRenameModalOpen(false);
          addLog("success", `Renamed "${renameSourceKey}" -> "${target}"`, undefined, true);
          await runScan(true, dbIndex);
          if (selectedKey === renameSourceKey) {
            setSelectedKey(target);
            await loadKeyDetail(target);
          }
        } catch (err) {
          addLog("error", `Rename failed: ${formatApiError(err)}`);
        }
      }
    );
  };

  const handleMutateCollection = (
    targetKey: string,
    mutation: RedisCollectionMutation,
    previewCmd: string
  ) => {
    if (!conn) return;
    executeGuarded(
      `Modify Key "${targetKey}"`,
      [`Apply mutation to "${targetKey}" in db${dbIndex}.`],
      `SELECT ${dbIndex}\n${previewCmd}`,
      async (confirmedProduction) => {
        try {
          await api.redisMutateCollection({
            connectionId: conn.id,
            db: dbIndex,
            key: targetKey,
            mutation,
            confirmedProduction,
          });
          setCollectionModal(null);
          setInlineZsetEdit(null);
          addLog("success", `Updated "${targetKey}"`, undefined, true);
          await loadKeyDetail(targetKey);
        } catch (err) {
          addLog("error", `Update failed: ${formatApiError(err)}`);
        }
      }
    );
  };

  const handleCreateKeySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!conn || !newKeyForm.key.trim()) return;
    const ttl = newKeyForm.ttl.trim() ? Number(newKeyForm.ttl.trim()) : null;
    const k = newKeyForm.key.trim();
    const kt = newKeyForm.keyType;

    executeGuarded(
      `Create Redis Key "${k}"`,
      [`Create new ${kt.toUpperCase()} key "${k}" in db${dbIndex}.`],
      `SELECT ${dbIndex}\n-- CREATE ${kt.toUpperCase()} ${JSON.stringify(k)}`,
      async (confirmedProduction) => {
        try {
          await api.redisCreateKey({
            connectionId: conn.id,
            db: dbIndex,
            key: k,
            keyType: kt,
            ttlSeconds: ttl && Number.isFinite(ttl) && ttl > 0 ? ttl : null,
            stringValue: kt === "string" ? newKeyForm.stringValue : null,
            hashEntries:
              kt === "hash"
                ? [{ field: newKeyForm.hashField, value: newKeyForm.hashValue }]
                : [],
            listItems: kt === "list" ? [newKeyForm.listValue] : [],
            setMembers: kt === "set" ? [newKeyForm.setMember] : [],
            zsetEntries:
              kt === "zset"
                ? [{ score: Number(newKeyForm.zsetScore) || 0, member: newKeyForm.zsetMember }]
                : [],
            streamId: kt === "stream" ? newKeyForm.streamId || "*" : null,
            streamFields:
              kt === "stream"
                ? [{ field: newKeyForm.streamField, value: newKeyForm.streamValue }]
                : [],
            overwrite: false,
            confirmedProduction,
          });
          setNewKeyOpen(false);
          setNewKeyForm({
            key: "",
            keyType: "string",
            ttl: "",
            stringValue: "",
            hashField: "",
            hashValue: "",
            listValue: "",
            setMember: "",
            zsetScore: "0",
            zsetMember: "",
            streamId: "*",
            streamField: "",
            streamValue: "",
          });
          addLog("success", `Created ${kt} key "${k}" in db${dbIndex}`, undefined, true);
          await runScan(true, dbIndex);
          void loadDatabases(conn.id);
          handleSelectKey(k);
        } catch (err) {
          addLog("error", `Create key failed: ${formatApiError(err)}`);
        }
      }
    );
  };

  const treeNodes = useMemo(
    () => buildKeyTree(keys, separator),
    [keys, separator]
  );

  // Auto-expand top folders when search pattern is active or folder count is small
  useEffect(() => {
    if (treeNodes.length > 0 && treeNodes.length <= 15) {
      setExpandedFolders((prev) => {
        const next = new Set(prev);
        for (const n of treeNodes) {
          if (n.isFolder) next.add(n.id);
        }
        return next;
      });
    }
  }, [treeNodes.length]);

  const dbOptions = useMemo(() => {
    const list = conn ? redisDatabasesByConn[conn.id] ?? [] : [];
    if (list.length > 0) return list;
    return Array.from({ length: 16 }, (_, idx) => ({
      dbIndex: idx,
      name: `db${idx}`,
      keyCount: null,
    }));
  }, [conn, redisDatabasesByConn]);

  // Split pane resize handler
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const initial = masterWidth;
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(240, Math.min(620, initial + (ev.clientX - startX)));
      setMasterWidth(next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  if (!conn) {
    return (
      <EmptyState
        icon={<KeyRound className="w-6 h-6" />}
        title="Connection Not Found"
        description="This Redis connection profile is no longer available."
      />
    );
  }

  const effectiveStringFormat =
    detail?.keyType === "string"
      ? detail.isBinary
        ? "hex"
        : stringFormat === "auto"
        ? isJsonLike(stringDraft)
          ? "json"
          : "plain"
        : stringFormat
      : "plain";

  const renderTreeNode = (node: TreeNode, depth: number): React.ReactNode => {
    if (node.isFolder) {
      const isOpen = expandedFolders.has(node.id) || pattern.trim() !== "*";
      return (
        <div key={node.id}>
          <button
            type="button"
            onClick={() =>
              setExpandedFolders((prev) => {
                const next = new Set(prev);
                if (next.has(node.id)) next.delete(node.id);
                else next.add(node.id);
                return next;
              })
            }
            style={{ paddingLeft: 8 + depth * 14 }}
            className="w-full h-7 pr-2 flex items-center gap-1.5 text-left text-xs rounded-[var(--radius-xs)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer select-none"
          >
            {isOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            )}
            {isOpen ? (
              <FolderOpen className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
            ) : (
              <Folder className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
            )}
            <span className="truncate font-medium">{node.name}</span>
            <span className="ml-auto text-[0.68rem] font-mono tabular-nums text-[var(--text-muted)]">
              {node.totalKeys}
            </span>
          </button>
          {isOpen && node.children.map((ch) => renderTreeNode(ch, depth + 1))}
        </div>
      );
    }

    const item = node.keyItem!;
    const meta = getTypeMeta(item.keyType);
    const active = selectedKey === item.key;

    return (
      <button
        key={node.id}
        type="button"
        onClick={() => handleSelectKey(item.key)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setKeyCtxMenu({ x: e.clientX, y: e.clientY, item });
        }}
        style={{ paddingLeft: 12 + depth * 14 }}
        className={`w-full h-7 pr-2 flex items-center gap-1.5 text-left text-xs rounded-[var(--radius-xs)] transition-colors cursor-pointer select-none ${
          active
            ? "bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium"
            : "text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
        }`}
      >
        <Badge
          variant={meta.variant}
          className="px-1 py-0 text-[0.6rem] font-mono uppercase shrink-0"
        >
          {meta.short}
        </Badge>
        <span className="truncate font-mono text-[0.76rem]">{node.name}</span>
        {item.ttlSeconds >= 0 && (
          <span className="ml-auto text-[0.66rem] font-mono tabular-nums text-[var(--text-muted)] shrink-0">
            {formatTtlShort(item.ttlSeconds)}
          </span>
        )}
      </button>
    );
  };

  return (
    <div
      className="h-full flex flex-col bg-[var(--surface-canvas)] text-[var(--text-primary)]"
      onClick={() => keyCtxMenu && setKeyCtxMenu(null)}
    >
      {/* Top Workspace Bar */}
      <div className="h-10 px-3 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between gap-2 shrink-0 select-none">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--surface-card)] min-w-0">
            <EngineIcon engine="redis" connected={true} size="sm" />
            <span className="font-medium text-xs truncate max-w-[160px]">{conn.name}</span>
          </div>

          <Select
            value={String(dbIndex)}
            onValueChange={(v) => {
              const nextDb = Number(v);
              setDbIndex(nextDb);
              setSelectedKey(null);
              setDetail(null);
              updateTab(tab.id, {
                database: `db${nextDb}`,
                title: `db${nextDb} — ${conn.name}`,
              });
            }}
          >
            <SelectTrigger size="sm" className="w-[140px] font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {dbOptions.map((d) => (
                <SelectItem key={d.dbIndex} value={String(d.dbIndex)}>
                  {d.name}
                  {d.keyCount !== null && d.keyCount !== undefined
                    ? ` (${d.keyCount.toLocaleString()})`
                    : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {conn.readOnly && <Badge variant="info">Read-Only</Badge>}
          {conn.environment === "production" && (
            <Badge variant="destructive">Production</Badge>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            size="sm"
            disabled={conn.readOnly}
            title={conn.readOnly ? "Disabled in Read-Only Mode" : "Create new Redis key"}
            onClick={() => setNewKeyOpen(true)}
          >
            <Plus className="w-3.5 h-3.5" /> New Key
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              openTab({
                kind: "redis_console",
                title: `Redis CLI — ${conn.name} (db${dbIndex})`,
                connectionId: conn.id,
                database: `db${dbIndex}`,
                redisMode: "repl",
              })
            }
          >
            <Terminal className="w-3.5 h-3.5" /> Redis CLI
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
          <Button
            size="sm"
            variant="ghost"
            loading={scanning}
            onClick={() => void runScan(true, dbIndex)}
            title="Rescan keyspace with SCAN"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>
          {dbSize !== null && (
            <Badge variant="neutral" className="font-mono tabular-nums">
              Keys: {dbSize.toLocaleString()}
            </Badge>
          )}
        </div>
      </div>

      {/* Master-Detail Split Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Master Pane: Key Explorer */}
        <div
          style={{ width: masterWidth }}
          className="shrink-0 h-full flex flex-col border-r border-[var(--border-subtle)] bg-[var(--surface-sidebar)]"
        >
          {/* Filter Controls */}
          <div className="p-2 border-b border-[var(--border-subtle)] space-y-2 shrink-0">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runScan(true, dbIndex);
              }}
              className="flex items-center gap-1.5"
            >
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  inputSize="sm"
                  mono
                  value={pattern}
                  onChange={(e) => setPattern(e.target.value)}
                  placeholder="Pattern (e.g. user:*)"
                  className="pl-7"
                />
              </div>
              <Select
                value={typeFilter}
                onValueChange={(v) => {
                  setTypeFilter(v);
                }}
              >
                <SelectTrigger size="sm" className="w-[88px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="string">String</SelectItem>
                  <SelectItem value="hash">Hash</SelectItem>
                  <SelectItem value="list">List</SelectItem>
                  <SelectItem value="set">Set</SelectItem>
                  <SelectItem value="zset">ZSet</SelectItem>
                  <SelectItem value="stream">Stream</SelectItem>
                </SelectContent>
              </Select>
              <Button type="submit" size="sm" variant="secondary" loading={scanning}>
                Scan
              </Button>
            </form>

            <div className="flex items-center justify-between gap-2 text-[0.7rem]">
              <SegmentedControl
                size="xs"
                value={viewMode}
                onValueChange={(v) => setViewMode(v as "tree" | "flat")}
                options={[
                  {
                    value: "tree",
                    label: "Tree",
                    icon: <ListTree className="w-3 h-3" />,
                  },
                  {
                    value: "flat",
                    label: "Flat",
                    icon: <List className="w-3 h-3" />,
                  },
                ]}
              />

              <div className="flex items-center gap-1.5">
                {viewMode === "tree" && (
                  <div className="flex items-center gap-1">
                    <span className="text-[var(--text-muted)]">Sep</span>
                    <Input
                      inputSize="xs"
                      mono
                      value={separator}
                      onChange={(e) => setSeparator(e.target.value)}
                      className="w-8 text-center px-1"
                      title="Key hierarchy delimiter (default ':')"
                    />
                  </div>
                )}
                <span className="text-[var(--text-muted)] font-mono tabular-nums">
                  {keys.length} loaded
                </span>
              </div>
            </div>
          </div>

          {/* Key List / Tree */}
          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {keys.length === 0 ? (
              <EmptyState
                compact
                icon={<KeyRound className="w-5 h-5" />}
                title={scanning ? "Scanning keys..." : "No Keys Found"}
                description={
                  scanning
                    ? `Running non-blocking SCAN on db${dbIndex}...`
                    : `No keys matched "${pattern || "*"}" in db${dbIndex}.`
                }
                action={
                  !scanning && !conn.readOnly ? (
                    <Button size="xs" onClick={() => setNewKeyOpen(true)}>
                      <Plus className="w-3 h-3" /> New Key
                    </Button>
                  ) : undefined
                }
              />
            ) : viewMode === "tree" ? (
              treeNodes.map((node) => renderTreeNode(node, 0))
            ) : (
              keys.map((item) => {
                const meta = getTypeMeta(item.keyType);
                const active = selectedKey === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleSelectKey(item.key)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setKeyCtxMenu({ x: e.clientX, y: e.clientY, item });
                    }}
                    className={`w-full h-7 px-2 flex items-center gap-1.5 text-left text-xs rounded-[var(--radius-xs)] transition-colors cursor-pointer select-none ${
                      active
                        ? "bg-[var(--accent-subtle)] text-[var(--accent-text)] font-medium"
                        : "text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                    }`}
                  >
                    <Badge
                      variant={meta.variant}
                      className="px-1 py-0 text-[0.6rem] font-mono uppercase shrink-0"
                    >
                      {meta.short}
                    </Badge>
                    <span className="truncate font-mono text-[0.76rem]">{item.key}</span>
                    {item.ttlSeconds >= 0 && (
                      <span className="ml-auto text-[0.66rem] font-mono tabular-nums text-[var(--text-muted)] shrink-0">
                        {formatTtlShort(item.ttlSeconds)}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* SCAN Cursor Pagination Footer */}
          <div className="p-2 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between gap-2 text-[0.72rem] shrink-0">
            <span className="text-[var(--text-muted)] font-mono tabular-nums">
              {scanFinished ? "SCAN complete" : `Cursor: ${scanCursor}`}
            </span>
            {!scanFinished && (
              <Button
                size="xs"
                variant="secondary"
                loading={scanning}
                onClick={() => void runScan(false, dbIndex)}
              >
                Load More (SCAN)
              </Button>
            )}
          </div>
        </div>

        {/* Drag Divider */}
        <div
          role="separator"
          aria-orientation="vertical"
          onPointerDown={startResize}
          className="w-1 -mx-[2px] shrink-0 z-10 cursor-col-resize bg-transparent hover:bg-[var(--accent)]/60 active:bg-[var(--accent)] transition-colors"
        />

        {/* Right Detail Pane: Value Editor */}
        <div className="flex-1 min-w-0 h-full flex flex-col bg-[var(--surface-canvas)] overflow-hidden">
          {!detail ? (
            <EmptyState
              icon={<KeyRound className="w-6 h-6 text-[var(--accent-text)]" />}
              title={loadingDetail ? "Loading Key..." : "Select a Redis Key"}
              description={
                loadingDetail
                  ? `Fetching metadata and payload for "${selectedKey}"...`
                  : "Pick any key from the left explorer to inspect or edit String, Hash, List, Set, Sorted Set, or Stream values."
              }
            />
          ) : (
            <>
              {/* Key Header & Metadata */}
              <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <Badge variant={getTypeMeta(detail.keyType).variant} className="uppercase font-mono">
                    {detail.keyType}
                  </Badge>
                  <code className="font-mono text-sm font-semibold text-[var(--text-primary)] truncate select-all">
                    {detail.key}
                  </code>
                  <Button
                    size="xs"
                    variant="ghost"
                    title="Copy key name"
                    onClick={async () => {
                      await navigator.clipboard.writeText(detail.key);
                      addLog("info", `Copied key "${detail.key}"`);
                    }}
                  >
                    <Copy className="w-3 h-3" />
                  </Button>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    disabled={conn.readOnly}
                    onClick={() => {
                      setTtlTargetKey(detail.key);
                      setTtlInput(liveTtlSeconds >= 0 ? String(liveTtlSeconds) : "");
                      setTtlModalOpen(true);
                    }}
                    className="h-7 px-2 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-input)] hover:bg-[var(--surface-hover)] text-xs font-mono tabular-nums flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    title="Edit TTL / Expiration"
                  >
                    <Clock
                      className={`w-3.5 h-3.5 ${
                        liveTtlSeconds >= 0
                          ? "text-[var(--status-warning-text)]"
                          : "text-[var(--text-muted)]"
                      }`}
                    />
                    <span>{formatTtlFull(liveTtlSeconds)}</span>
                  </button>

                  {liveTtlSeconds >= 0 && !conn.readOnly && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setTtlTargetKey(detail.key);
                        handleApplyTtl(null);
                      }}
                      title="Remove expiration (PERSIST)"
                    >
                      Persist
                    </Button>
                  )}

                  <Button
                    size="sm"
                    variant="outline"
                    disabled={conn.readOnly}
                    onClick={() => {
                      setRenameSourceKey(detail.key);
                      setRenameTargetKey(detail.key);
                      setRenameOverwrite(false);
                      setRenameModalOpen(true);
                    }}
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Rename
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={loadingDetail}
                    onClick={() => void loadKeyDetail(detail.key)}
                    title="Reload key"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive-outline"
                    disabled={conn.readOnly}
                    onClick={() => handleDeleteKey(detail.key)}
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </Button>
                </div>
              </div>

              {/* Technical Metadata Strip */}
              <div className="px-4 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--surface-canvas)] flex items-center gap-4 text-[0.72rem] text-[var(--text-secondary)] font-mono tabular-nums shrink-0">
                <span>
                  Encoding:{" "}
                  <strong className="text-[var(--text-primary)]">
                    {detail.encoding ?? "—"}
                  </strong>
                </span>
                <span>
                  Memory:{" "}
                  <strong className="text-[var(--text-primary)]">
                    {formatBytes(detail.memoryBytes)}
                  </strong>
                </span>
                <span>
                  {detail.keyType === "string" ? "Size:" : "Items:"}{" "}
                  <strong className="text-[var(--text-primary)]">
                    {detail.keyType === "string"
                      ? formatBytes(detail.length)
                      : detail.length?.toLocaleString() ?? "—"}
                  </strong>
                </span>
              </div>

              {/* Type-Specific Value Editor */}
              {detail.keyType === "string" && (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2">
                      <SegmentedControl
                        size="xs"
                        value={stringFormat}
                        onValueChange={(v) => setStringFormat(v as "auto" | "plain" | "hex")}
                        options={[
                          {
                            value: "auto",
                            label: isJsonLike(stringDraft) ? "Auto (JSON)" : "Auto",
                          },
                          { value: "plain", label: "Plain Text" },
                          { value: "hex", label: "Hex" },
                        ]}
                      />
                      {effectiveStringFormat === "json" && !detail.isBinary && (
                        <>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              try {
                                setStringDraft(
                                  JSON.stringify(JSON.parse(stringDraft), null, 2)
                                );
                              } catch {
                                addLog("warn", "Value is not valid JSON");
                              }
                            }}
                          >
                            Format JSON
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => {
                              try {
                                setStringDraft(JSON.stringify(JSON.parse(stringDraft)));
                              } catch {
                                addLog("warn", "Value is not valid JSON");
                              }
                            }}
                          >
                            Minify
                          </Button>
                        </>
                      )}
                      {detail.isBinary && (
                        <Badge variant="warning">
                          Binary Payload (Read-Only Hex View)
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {isStringDirty && (
                        <Badge variant="warning">Unsaved</Badge>
                      )}
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={!isStringDirty}
                        onClick={() => setStringDraft(detail.stringValue ?? "")}
                      >
                        <RotateCcw className="w-3 h-3" /> Revert
                      </Button>
                      <Button
                        size="sm"
                        disabled={!isStringDirty || conn.readOnly || detail.isBinary}
                        loading={savingString}
                        onClick={handleSaveString}
                      >
                        <Save className="w-3.5 h-3.5" /> Save (Ctrl+S)
                      </Button>
                    </div>
                  </div>

                  <div className="flex-1 min-h-0 overflow-hidden">
                    {effectiveStringFormat === "hex" ? (
                      <div className="h-full overflow-auto p-4">
                        <CodePreview
                          code={
                            detail.isBinary && detail.rawBase64
                              ? encodeBase64HexDump(detail.rawBase64)
                              : encodeUtf8HexDump(stringDraft)
                          }
                          language="HEX DUMP"
                          maxHeightClassName="max-h-none"
                        />
                      </div>
                    ) : (
                      <Editor
                        height="100%"
                        language={effectiveStringFormat === "json" ? "json" : "plaintext"}
                        value={stringDraft}
                        theme={monacoTheme}
                        beforeMount={registerDbaMonacoThemes}
                        onChange={(val) => setStringDraft(val ?? "")}
                        options={{
                          readOnly: conn.readOnly || detail.isBinary,
                          minimap: { enabled: false },
                          fontSize: 13,
                          wordWrap: "on",
                          scrollBeyondLastLine: false,
                          automaticLayout: true,
                        }}
                      />
                    )}
                  </div>
                </div>
              )}

              {detail.keyType === "hash" && (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between gap-2 shrink-0">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void loadKeyDetail(detail.key, { cursor: 0, pat: itemPattern });
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <Input
                        inputSize="sm"
                        mono
                        value={itemPattern}
                        onChange={(e) => setItemPattern(e.target.value)}
                        placeholder="Filter field (e.g. email*)"
                        className="w-56"
                      />
                      <Button type="submit" size="sm" variant="secondary">
                        Filter
                      </Button>
                    </form>
                    <Button
                      size="sm"
                      disabled={conn.readOnly}
                      onClick={() =>
                        setCollectionModal({
                          mode: "hash",
                          isEdit: false,
                          field: "",
                          value: "",
                          score: "0",
                          pushHead: false,
                          streamId: "*",
                          streamFields: [],
                        })
                      }
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Field
                    </Button>
                  </div>
                  <div className="flex-1 overflow-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead className="sticky top-0 bg-[var(--surface-elevated)] border-b border-[var(--border-subtle)] text-left select-none">
                        <tr>
                          <th className="px-3 py-2 font-semibold w-1/3 border-r border-[var(--border-subtle)]">
                            Field
                          </th>
                          <th className="px-3 py-2 font-semibold">Value</th>
                          <th className="px-3 py-2 font-semibold w-28 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.hashEntries.map((entry) => (
                          <tr
                            key={entry.field}
                            className="border-b border-[var(--border-subtle)] hover:bg-[var(--surface-hover)]"
                          >
                            <td className="px-3 py-1.5 font-mono font-medium border-r border-[var(--border-subtle)] align-top break-all">
                              {entry.field}
                            </td>
                            <td className="px-3 py-1.5 font-mono align-top break-all whitespace-pre-wrap">
                              {entry.value}
                            </td>
                            <td className="px-3 py-1.5 text-right align-top whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  title="Copy value"
                                  onClick={() => void navigator.clipboard.writeText(entry.value)}
                                >
                                  <Copy className="w-3 h-3" />
                                </Button>
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  disabled={conn.readOnly}
                                  title="Edit field"
                                  onClick={() =>
                                    setCollectionModal({
                                      mode: "hash",
                                      isEdit: true,
                                      originalField: entry.field,
                                      field: entry.field,
                                      value: entry.value,
                                      score: "0",
                                      pushHead: false,
                                      streamId: "*",
                                      streamFields: [],
                                    })
                                  }
                                >
                                  <Edit3 className="w-3 h-3" />
                                </Button>
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  disabled={conn.readOnly}
                                  title="Delete field (HDEL)"
                                  className="text-[var(--status-danger-text)]"
                                  onClick={() =>
                                    handleMutateCollection(
                                      detail.key,
                                      { kind: "hash_del", fields: [entry.field] },
                                      `HDEL ${JSON.stringify(detail.key)} ${JSON.stringify(entry.field)}`
                                    )
                                  }
                                >
                                  <Trash2 className="w-3 h-3" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {detail.hasMore && detail.nextCursor !== null && detail.nextCursor !== undefined && (
                      <div className="p-3 flex justify-center">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            void loadKeyDetail(detail.key, {
                              append: true,
                              cursor: detail.nextCursor ?? 0,
                            })
                          }
                        >
                          Load More Fields (HSCAN)
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {detail.keyType === "list" && (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between gap-2 shrink-0">
                    <span className="text-xs text-[var(--text-secondary)]">
                      Ordered elements (<code className="font-mono">LRANGE</code>)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={conn.readOnly}
                        onClick={() =>
                          setCollectionModal({
                            mode: "list",
                            isEdit: false,
                            field: "",
                            value: "",
                            score: "0",
                            pushHead: true,
                            streamId: "*",
                            streamFields: [],
                          })
                        }
                      >
                        <Plus className="w-3.5 h-3.5" /> LPUSH (Head)
                      </Button>
                      <Button
                        size="sm"
                        disabled={conn.readOnly}
                        onClick={() =>
                          setCollectionModal({
                            mode: "list",
                            isEdit: false,
                            field: "",
                            value: "",
                            score: "0",
                            pushHead: false,
                            streamId: "*",
                            streamFields: [],
                          })
                        }
                      >
                        <Plus className="w-3.5 h-3.5" /> RPUSH (Tail)
                      </Button>
                    </div>
                  </div>
                  <div className="flex-1 overflow-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead className="sticky top-0 bg-[var(--surface-elevated)] border-b border-[var(--border-subtle)] text-left select-none">
                        <tr>
                          <th className="px-3 py-2 font-semibold w-20 border-r border-[var(--border-subtle)]">
                            Index
                          </th>
                          <th className="px-3 py-2 font-semibold">Value</th>
                          <th className="px-3 py-2 font-semibold w-28 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.listItems.map((item) => (
                          <tr
                            key={item.index}
                            className="border-b border-[var(--border-subtle)] hover:bg-[var(--surface-hover)]"
                          >
                            <td className="px-3 py-1.5 font-mono tabular-nums text-[var(--text-muted)] border-r border-[var(--border-subtle)]">
                              {item.index}
                            </td>
                            <td className="px-3 py-1.5 font-mono break-all whitespace-pre-wrap">
                              {item.value}
                            </td>
                            <td className="px-3 py-1.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => void navigator.clipboard.writeText(item.value)}
                                >
                                  <Copy className="w-3 h-3" />
                                </Button>
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  disabled={conn.readOnly}
                                  onClick={() =>
                                    setCollectionModal({
                                      mode: "list",
                                      isEdit: true,
                                      originalIndex: item.index,
                                      field: "",
                                      value: item.value,
                                      score: "0",
                                      pushHead: false,
                                      streamId: "*",
                                      streamFields: [],
                                    })
                                  }
                                >
                                  <Edit3 className="w-3 h-3" />
                                </Button>
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  disabled={conn.readOnly}
                                  className="text-[var(--status-danger-text)]"
                                  onClick={() =>
                                    handleMutateCollection(
                                      detail.key,
                                      { kind: "list_rem", value: item.value, count: 1 },
                                      `LREM ${JSON.stringify(detail.key)} 1 ${JSON.stringify(item.value)}`
                                    )
                                  }
                                >
                                  <Trash2 className="w-3 h-3" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {detail.hasMore && (
                      <div className="p-3 flex justify-center">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            void loadKeyDetail(detail.key, {
                              append: true,
                              offset: detail.listItems.length,
                            })
                          }
                        >
                          Load More Items (LRANGE)
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {detail.keyType === "set" && (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between gap-2 shrink-0">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void loadKeyDetail(detail.key, { cursor: 0, pat: itemPattern });
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <Input
                        inputSize="sm"
                        mono
                        value={itemPattern}
                        onChange={(e) => setItemPattern(e.target.value)}
                        placeholder="Filter member (SSCAN)"
                        className="w-56"
                      />
                      <Button type="submit" size="sm" variant="secondary">
                        Filter
                      </Button>
                    </form>
                    <Button
                      size="sm"
                      disabled={conn.readOnly}
                      onClick={() =>
                        setCollectionModal({
                          mode: "set",
                          isEdit: false,
                          field: "",
                          value: "",
                          score: "0",
                          pushHead: false,
                          streamId: "*",
                          streamFields: [],
                        })
                      }
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Member (SADD)
                    </Button>
                  </div>
                  <div className="flex-1 overflow-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead className="sticky top-0 bg-[var(--surface-elevated)] border-b border-[var(--border-subtle)] text-left select-none">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Member</th>
                          <th className="px-3 py-2 font-semibold w-24 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.setMembers.map((member) => (
                          <tr
                            key={member}
                            className="border-b border-[var(--border-subtle)] hover:bg-[var(--surface-hover)]"
                          >
                            <td className="px-3 py-1.5 font-mono break-all whitespace-pre-wrap">
                              {member}
                            </td>
                            <td className="px-3 py-1.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => void navigator.clipboard.writeText(member)}
                                >
                                  <Copy className="w-3 h-3" />
                                </Button>
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  disabled={conn.readOnly}
                                  className="text-[var(--status-danger-text)]"
                                  onClick={() =>
                                    handleMutateCollection(
                                      detail.key,
                                      { kind: "set_rem", members: [member] },
                                      `SREM ${JSON.stringify(detail.key)} ${JSON.stringify(member)}`
                                    )
                                  }
                                >
                                  <Trash2 className="w-3 h-3" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {detail.hasMore && detail.nextCursor !== null && detail.nextCursor !== undefined && (
                      <div className="p-3 flex justify-center">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            void loadKeyDetail(detail.key, {
                              append: true,
                              cursor: detail.nextCursor ?? 0,
                            })
                          }
                        >
                          Load More Members (SSCAN)
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {detail.keyType === "zset" && (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex flex-wrap items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void loadKeyDetail(detail.key, {
                            cursor: 0,
                            offset: 0,
                            pat: itemPattern,
                            rev: zsetReverse,
                          });
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <Input
                          inputSize="sm"
                          mono
                          value={itemPattern}
                          onChange={(e) => setItemPattern(e.target.value)}
                          placeholder="Filter member (ZSCAN)"
                          className="w-52"
                        />
                        <Button type="submit" size="sm" variant="secondary">
                          Filter
                        </Button>
                      </form>
                      <SegmentedControl
                        size="xs"
                        value={zsetReverse ? "desc" : "asc"}
                        onValueChange={(v) => {
                          const rev = v === "desc";
                          setZsetReverse(rev);
                          void loadKeyDetail(detail.key, {
                            offset: 0,
                            cursor: 0,
                            rev,
                          });
                        }}
                        options={[
                          { value: "asc", label: "Score ASC" },
                          { value: "desc", label: "Score DESC" },
                        ]}
                      />
                    </div>
                    <Button
                      size="sm"
                      disabled={conn.readOnly}
                      onClick={() =>
                        setCollectionModal({
                          mode: "zset",
                          isEdit: false,
                          field: "",
                          value: "",
                          score: "0",
                          pushHead: false,
                          streamId: "*",
                          streamFields: [],
                        })
                      }
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Member (ZADD)
                    </Button>
                  </div>
                  <div className="flex-1 overflow-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead className="sticky top-0 bg-[var(--surface-elevated)] border-b border-[var(--border-subtle)] text-left select-none">
                        <tr>
                          <th className="px-3 py-2 font-semibold w-16 border-r border-[var(--border-subtle)]">
                            #
                          </th>
                          <th className="px-3 py-2 font-semibold w-36 border-r border-[var(--border-subtle)]">
                            Score
                          </th>
                          <th className="px-3 py-2 font-semibold">Member</th>
                          <th className="px-3 py-2 font-semibold w-28 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.zsetEntries.map((entry, idx) => {
                          const isInline = inlineZsetEdit?.member === entry.member;
                          return (
                            <tr
                              key={entry.member}
                              className="border-b border-[var(--border-subtle)] hover:bg-[var(--surface-hover)]"
                            >
                              <td className="px-3 py-1.5 font-mono tabular-nums text-[var(--text-muted)] border-r border-[var(--border-subtle)]">
                                {idx + 1}
                              </td>
                              <td className="px-3 py-1.5 font-mono tabular-nums border-r border-[var(--border-subtle)]">
                                {isInline ? (
                                  <form
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      const sc = Number(inlineZsetEdit.score);
                                      if (!Number.isFinite(sc)) return;
                                      handleMutateCollection(
                                        detail.key,
                                        {
                                          kind: "zset_add",
                                          entries: [{ score: sc, member: entry.member }],
                                        },
                                        `ZADD ${JSON.stringify(detail.key)} ${sc} ${JSON.stringify(entry.member)}`
                                      );
                                    }}
                                    className="flex items-center gap-1"
                                  >
                                    <Input
                                      inputSize="xs"
                                      mono
                                      type="number"
                                      step="any"
                                      autoFocus
                                      value={inlineZsetEdit.score}
                                      onChange={(e) =>
                                        setInlineZsetEdit({
                                          member: entry.member,
                                          score: e.target.value,
                                        })
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === "Escape") setInlineZsetEdit(null);
                                      }}
                                    />
                                    <Button type="submit" size="xs">
                                      OK
                                    </Button>
                                  </form>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={conn.readOnly}
                                    onClick={() =>
                                      setInlineZsetEdit({
                                        member: entry.member,
                                        score: String(entry.score),
                                      })
                                    }
                                    className="text-[var(--accent-text)] hover:underline cursor-pointer disabled:cursor-default"
                                    title="Click to edit score"
                                  >
                                    {entry.score}
                                  </button>
                                )}
                              </td>
                              <td className="px-3 py-1.5 font-mono break-all whitespace-pre-wrap">
                                {entry.member}
                              </td>
                              <td className="px-3 py-1.5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    onClick={() => void navigator.clipboard.writeText(entry.member)}
                                  >
                                    <Copy className="w-3 h-3" />
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    disabled={conn.readOnly}
                                    onClick={() =>
                                      setCollectionModal({
                                        mode: "zset",
                                        isEdit: true,
                                        originalMember: entry.member,
                                        field: "",
                                        value: entry.member,
                                        score: String(entry.score),
                                        pushHead: false,
                                        streamId: "*",
                                        streamFields: [],
                                      })
                                    }
                                  >
                                    <Edit3 className="w-3 h-3" />
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    disabled={conn.readOnly}
                                    className="text-[var(--status-danger-text)]"
                                    onClick={() =>
                                      handleMutateCollection(
                                        detail.key,
                                        { kind: "zset_rem", members: [entry.member] },
                                        `ZREM ${JSON.stringify(detail.key)} ${JSON.stringify(entry.member)}`
                                      )
                                    }
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {detail.hasMore && (
                      <div className="p-3 flex justify-center">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            void loadKeyDetail(detail.key, {
                              append: true,
                              offset: detail.zsetEntries.length,
                              cursor: detail.nextCursor ?? 0,
                              rev: zsetReverse,
                            })
                          }
                        >
                          Load More Entries
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {detail.keyType === "stream" && (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between gap-2 shrink-0">
                    <SegmentedControl
                      size="xs"
                      value={streamReverse ? "newest" : "oldest"}
                      onValueChange={(v) => {
                        const rev = v === "newest";
                        setStreamReverse(rev);
                        void loadKeyDetail(detail.key, { rev });
                      }}
                      options={[
                        { value: "newest", label: "Newest First (XREVRANGE)" },
                        { value: "oldest", label: "Oldest First (XRANGE)" },
                      ]}
                    />
                    <Button
                      size="sm"
                      disabled={conn.readOnly}
                      onClick={() =>
                        setCollectionModal({
                          mode: "stream",
                          isEdit: false,
                          field: "",
                          value: "",
                          score: "0",
                          pushHead: false,
                          streamId: "*",
                          streamFields: [{ field: "", value: "" }],
                        })
                      }
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Entry (XADD)
                    </Button>
                  </div>
                  <div className="flex-1 overflow-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead className="sticky top-0 bg-[var(--surface-elevated)] border-b border-[var(--border-subtle)] text-left select-none">
                        <tr>
                          <th className="px-3 py-2 font-semibold w-48 border-r border-[var(--border-subtle)]">
                            Entry ID
                          </th>
                          <th className="px-3 py-2 font-semibold">Fields</th>
                          <th className="px-3 py-2 font-semibold w-24 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.streamEntries.map((entry) => {
                          const obj: Record<string, string> = {};
                          for (const f of entry.fields) obj[f.field] = f.value;
                          const jsonText = JSON.stringify(obj, null, 2);
                          return (
                            <tr
                              key={entry.id}
                              className="border-b border-[var(--border-subtle)] hover:bg-[var(--surface-hover)]"
                            >
                              <td className="px-3 py-1.5 font-mono tabular-nums font-medium border-r border-[var(--border-subtle)] align-top">
                                {entry.id}
                              </td>
                              <td className="px-3 py-1.5 font-mono align-top">
                                <div className="flex flex-wrap gap-1.5">
                                  {entry.fields.map((f, idx) => (
                                    <span
                                      key={`${f.field}-${idx}`}
                                      className="inline-flex items-baseline gap-1 px-1.5 py-0.5 rounded bg-[var(--surface-elevated)] border border-[var(--border-subtle)]"
                                    >
                                      <span className="text-[var(--accent-text)]">{f.field}:</span>
                                      <span className="break-all">{f.value}</span>
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td className="px-3 py-1.5 text-right align-top whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    title="Copy JSON"
                                    onClick={() => void navigator.clipboard.writeText(jsonText)}
                                  >
                                    <Copy className="w-3 h-3" />
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    disabled={conn.readOnly}
                                    className="text-[var(--status-danger-text)]"
                                    onClick={() =>
                                      handleMutateCollection(
                                        detail.key,
                                        { kind: "stream_del", ids: [entry.id] },
                                        `XDEL ${JSON.stringify(detail.key)} ${JSON.stringify(entry.id)}`
                                      )
                                    }
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {!["string", "hash", "list", "set", "zset", "stream"].includes(detail.keyType) && (
                <div className="flex-1 flex items-center justify-center p-6">
                  <EmptyState
                    icon={<Terminal className="w-6 h-6" />}
                    title={`Redis Module / Custom Type: ${detail.keyType}`}
                    description="Direct visual editing is available for String, Hash, List, Set, ZSet, and Stream. Use the Redis CLI Console to inspect or modify custom module types."
                    action={
                      <Button
                        size="sm"
                        onClick={() =>
                          openTab({
                            kind: "redis_console",
                            title: `Redis CLI — ${conn.name} (db${dbIndex})`,
                            connectionId: conn.id,
                            database: `db${dbIndex}`,
                            redisMode: "repl",
                          })
                        }
                      >
                        <Terminal className="w-3.5 h-3.5" /> Inspect in Redis CLI
                      </Button>
                    }
                  />
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Key Context Menu */}
      {keyCtxMenu && (
        <ContextMenu
          x={keyCtxMenu.x}
          y={keyCtxMenu.y}
          onClose={() => setKeyCtxMenu(null)}
          className="w-48"
        >
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(keyCtxMenu.item.key);
              addLog("info", `Copied key "${keyCtxMenu.item.key}"`);
              setKeyCtxMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" /> Copy Key Name
          </button>
          <button
            type="button"
            disabled={conn.readOnly}
            onClick={() => {
              setRenameSourceKey(keyCtxMenu.item.key);
              setRenameTargetKey(keyCtxMenu.item.key);
              setRenameOverwrite(false);
              setRenameModalOpen(true);
              setKeyCtxMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" /> Rename Key...
          </button>
          <button
            type="button"
            disabled={conn.readOnly}
            onClick={() => {
              setTtlTargetKey(keyCtxMenu.item.key);
              setTtlInput(
                keyCtxMenu.item.ttlSeconds >= 0 ? String(keyCtxMenu.item.ttlSeconds) : ""
              );
              setTtlModalOpen(true);
              setKeyCtxMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5" /> Set TTL...
          </button>
          <div className="my-1 border-t border-[var(--border-subtle)]" />
          <button
            type="button"
            disabled={conn.readOnly}
            onClick={() => {
              handleDeleteKey(keyCtxMenu.item.key);
              setKeyCtxMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[var(--status-danger-text)] hover:bg-[var(--status-danger-subtle)] disabled:opacity-40 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete Key
          </button>
        </ContextMenu>
      )}

      {/* New Key Dialog */}
      <Dialog open={newKeyOpen} onOpenChange={setNewKeyOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New Redis Key (db{dbIndex})</DialogTitle>
            <DialogDescription>
              Create a key in {conn.name} / db{dbIndex}.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateKeySubmit}>
            <DialogBody className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2 space-y-1">
                  <Label>Key Name</Label>
                  <Input
                    inputSize="md"
                    mono
                    required
                    value={newKeyForm.key}
                    onChange={(e) =>
                      setNewKeyForm((p) => ({ ...p, key: e.target.value }))
                    }
                    placeholder="e.g. user:profile:42"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Data Type</Label>
                  <Select
                    value={newKeyForm.keyType}
                    onValueChange={(v) =>
                      setNewKeyForm((p) => ({ ...p, keyType: v }))
                    }
                  >
                    <SelectTrigger size="md">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="string">String</SelectItem>
                      <SelectItem value="hash">Hash</SelectItem>
                      <SelectItem value="list">List</SelectItem>
                      <SelectItem value="set">Set</SelectItem>
                      <SelectItem value="zset">Sorted Set</SelectItem>
                      <SelectItem value="stream">Stream</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1">
                <Label>TTL in Seconds (leave blank for persistent)</Label>
                <Input
                  inputSize="md"
                  mono
                  type="number"
                  min={1}
                  value={newKeyForm.ttl}
                  onChange={(e) =>
                    setNewKeyForm((p) => ({ ...p, ttl: e.target.value }))
                  }
                  placeholder="Optional (e.g. 3600)"
                />
              </div>

              {newKeyForm.keyType === "string" && (
                <div className="space-y-1">
                  <Label>Value</Label>
                  <Textarea
                    mono
                    rows={5}
                    value={newKeyForm.stringValue}
                    onChange={(e) =>
                      setNewKeyForm((p) => ({ ...p, stringValue: e.target.value }))
                    }
                    placeholder='{"hello":"world"}'
                  />
                </div>
              )}

              {newKeyForm.keyType === "hash" && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Initial Field</Label>
                    <Input
                      inputSize="md"
                      mono
                      required
                      value={newKeyForm.hashField}
                      onChange={(e) =>
                        setNewKeyForm((p) => ({ ...p, hashField: e.target.value }))
                      }
                      placeholder="name"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Value</Label>
                    <Input
                      inputSize="md"
                      mono
                      value={newKeyForm.hashValue}
                      onChange={(e) =>
                        setNewKeyForm((p) => ({ ...p, hashValue: e.target.value }))
                      }
                      placeholder="Alice"
                    />
                  </div>
                </div>
              )}

              {newKeyForm.keyType === "list" && (
                <div className="space-y-1">
                  <Label>Initial Element</Label>
                  <Input
                    inputSize="md"
                    mono
                    required
                    value={newKeyForm.listValue}
                    onChange={(e) =>
                      setNewKeyForm((p) => ({ ...p, listValue: e.target.value }))
                    }
                    placeholder="job-1"
                  />
                </div>
              )}

              {newKeyForm.keyType === "set" && (
                <div className="space-y-1">
                  <Label>Initial Member</Label>
                  <Input
                    inputSize="md"
                    mono
                    required
                    value={newKeyForm.setMember}
                    onChange={(e) =>
                      setNewKeyForm((p) => ({ ...p, setMember: e.target.value }))
                    }
                    placeholder="admin"
                  />
                </div>
              )}

              {newKeyForm.keyType === "zset" && (
                <div className="grid grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <Label>Score</Label>
                    <Input
                      inputSize="md"
                      mono
                      type="number"
                      step="any"
                      required
                      value={newKeyForm.zsetScore}
                      onChange={(e) =>
                        setNewKeyForm((p) => ({ ...p, zsetScore: e.target.value }))
                      }
                    />
                  </div>
                  <div className="col-span-2 space-y-1">
                    <Label>Member</Label>
                    <Input
                      inputSize="md"
                      mono
                      required
                      value={newKeyForm.zsetMember}
                      onChange={(e) =>
                        setNewKeyForm((p) => ({ ...p, zsetMember: e.target.value }))
                      }
                      placeholder="player-1"
                    />
                  </div>
                </div>
              )}

              {newKeyForm.keyType === "stream" && (
                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <Label>Entry ID (use * for auto-generated timestamp ID)</Label>
                    <Input
                      inputSize="md"
                      mono
                      value={newKeyForm.streamId}
                      onChange={(e) =>
                        setNewKeyForm((p) => ({ ...p, streamId: e.target.value }))
                      }
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>Initial Field</Label>
                      <Input
                        inputSize="md"
                        mono
                        required
                        value={newKeyForm.streamField}
                        onChange={(e) =>
                          setNewKeyForm((p) => ({ ...p, streamField: e.target.value }))
                        }
                        placeholder="event"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Value</Label>
                      <Input
                        inputSize="md"
                        mono
                        value={newKeyForm.streamValue}
                        onChange={(e) =>
                          setNewKeyForm((p) => ({ ...p, streamValue: e.target.value }))
                        }
                        placeholder="login"
                      />
                    </div>
                  </div>
                </div>
              )}
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNewKeyOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!newKeyForm.key.trim()}>
                Create Key
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Set TTL Dialog */}
      <Dialog open={ttlModalOpen} onOpenChange={setTtlModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Set Key Expiration (TTL)</DialogTitle>
            <DialogDescription className="font-mono truncate">
              {ttlTargetKey}
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const sec = ttlInput.trim() ? Number(ttlInput.trim()) : null;
              if (sec !== null && (!Number.isFinite(sec) || sec < 0)) return;
              handleApplyTtl(sec !== null ? Math.floor(sec) : null);
            }}
          >
            <DialogBody className="space-y-3 text-xs">
              <div className="space-y-1">
                <Label>TTL (seconds)</Label>
                <Input
                  inputSize="md"
                  mono
                  type="number"
                  min={1}
                  value={ttlInput}
                  onChange={(e) => setTtlInput(e.target.value)}
                  placeholder="Leave empty or click Remove Expiry for persistent"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { label: "60s", val: 60 },
                  { label: "5m", val: 300 },
                  { label: "1h", val: 3600 },
                  { label: "24h", val: 86400 },
                  { label: "7d", val: 604800 },
                ].map((preset) => (
                  <Button
                    key={preset.label}
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() => setTtlInput(String(preset.val))}
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
            </DialogBody>
            <DialogFooter className="justify-between">
              <Button
                type="button"
                variant="outline"
                onClick={() => handleApplyTtl(null)}
              >
                Remove Expiry (PERSIST)
              </Button>
              <div className="flex items-center gap-2">
                <Button type="button" variant="ghost" onClick={() => setTtlModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit">Apply TTL</Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Rename Key Dialog */}
      <Dialog open={renameModalOpen} onOpenChange={setRenameModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Rename Redis Key</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleApplyRename}>
            <DialogBody className="space-y-3 text-xs">
              <div className="space-y-1">
                <Label>Current Key</Label>
                <Input inputSize="md" mono disabled value={renameSourceKey} />
              </div>
              <div className="space-y-1">
                <Label>New Key Name</Label>
                <Input
                  inputSize="md"
                  mono
                  required
                  autoFocus
                  value={renameTargetKey}
                  onChange={(e) => setRenameTargetKey(e.target.value)}
                />
              </div>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <Checkbox
                  checked={renameOverwrite}
                  onCheckedChange={(v) => setRenameOverwrite(v === true)}
                />
                <span>Overwrite if target key already exists (RENAME vs RENAMENX)</span>
              </label>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenameModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!renameTargetKey.trim()}>
                Rename
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Collection Item Add/Edit Dialog */}
      <Dialog
        open={Boolean(collectionModal)}
        onOpenChange={(open) => {
          if (!open) setCollectionModal(null);
        }}
      >
        {collectionModal && detail && (
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>
                {collectionModal.isEdit ? "Edit" : "Add"} {collectionModal.mode.toUpperCase()} Item
              </DialogTitle>
              <DialogDescription className="font-mono truncate">
                {detail.key}
              </DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (collectionModal.mode === "hash") {
                  if (!collectionModal.field.trim()) return;
                  handleMutateCollection(
                    detail.key,
                    {
                      kind: "hash_set",
                      field: collectionModal.field,
                      value: collectionModal.value,
                      original_field: collectionModal.originalField ?? null,
                    },
                    `HSET ${JSON.stringify(detail.key)} ${JSON.stringify(collectionModal.field)} ${JSON.stringify(collectionModal.value)}`
                  );
                } else if (collectionModal.mode === "list") {
                  if (collectionModal.isEdit && collectionModal.originalIndex !== undefined) {
                    handleMutateCollection(
                      detail.key,
                      {
                        kind: "list_set",
                        index: collectionModal.originalIndex,
                        value: collectionModal.value,
                      },
                      `LSET ${JSON.stringify(detail.key)} ${collectionModal.originalIndex} ${JSON.stringify(collectionModal.value)}`
                    );
                  } else {
                    handleMutateCollection(
                      detail.key,
                      {
                        kind: "list_push",
                        value: collectionModal.value,
                        head: collectionModal.pushHead,
                      },
                      `${collectionModal.pushHead ? "LPUSH" : "RPUSH"} ${JSON.stringify(detail.key)} ${JSON.stringify(collectionModal.value)}`
                    );
                  }
                } else if (collectionModal.mode === "set") {
                  handleMutateCollection(
                    detail.key,
                    { kind: "set_add", members: [collectionModal.value] },
                    `SADD ${JSON.stringify(detail.key)} ${JSON.stringify(collectionModal.value)}`
                  );
                } else if (collectionModal.mode === "zset") {
                  const sc = Number(collectionModal.score);
                  if (!Number.isFinite(sc)) return;
                  handleMutateCollection(
                    detail.key,
                    {
                      kind: "zset_add",
                      entries: [{ score: sc, member: collectionModal.value }],
                      original_member: collectionModal.originalMember ?? null,
                    },
                    `ZADD ${JSON.stringify(detail.key)} ${sc} ${JSON.stringify(collectionModal.value)}`
                  );
                } else if (collectionModal.mode === "stream") {
                  const validFields = collectionModal.streamFields.filter((f) =>
                    f.field.trim()
                  );
                  if (validFields.length === 0) return;
                  handleMutateCollection(
                    detail.key,
                    {
                      kind: "stream_add",
                      id: collectionModal.streamId.trim() || "*",
                      fields: validFields,
                    },
                    `XADD ${JSON.stringify(detail.key)} ${collectionModal.streamId || "*"} ...`
                  );
                }
              }}
            >
              <DialogBody className="space-y-3 text-xs">
                {collectionModal.mode === "hash" && (
                  <>
                    <div className="space-y-1">
                      <Label>Field</Label>
                      <Input
                        inputSize="md"
                        mono
                        required
                        value={collectionModal.field}
                        onChange={(e) =>
                          setCollectionModal((p) =>
                            p ? { ...p, field: e.target.value } : null
                          )
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Value</Label>
                      <Textarea
                        mono
                        rows={5}
                        value={collectionModal.value}
                        onChange={(e) =>
                          setCollectionModal((p) =>
                            p ? { ...p, value: e.target.value } : null
                          )
                        }
                      />
                    </div>
                  </>
                )}

                {collectionModal.mode === "list" && (
                  <div className="space-y-1">
                    <Label>
                      {collectionModal.isEdit
                        ? `Value at Index ${collectionModal.originalIndex}`
                        : `Value (${collectionModal.pushHead ? "LPUSH Head" : "RPUSH Tail"})`}
                    </Label>
                    <Textarea
                      mono
                      rows={4}
                      value={collectionModal.value}
                      onChange={(e) =>
                        setCollectionModal((p) =>
                          p ? { ...p, value: e.target.value } : null
                        )
                      }
                    />
                  </div>
                )}

                {collectionModal.mode === "set" && (
                  <div className="space-y-1">
                    <Label>Member Value</Label>
                    <Textarea
                      mono
                      rows={4}
                      value={collectionModal.value}
                      onChange={(e) =>
                        setCollectionModal((p) =>
                          p ? { ...p, value: e.target.value } : null
                        )
                      }
                    />
                  </div>
                )}

                {collectionModal.mode === "zset" && (
                  <>
                    <div className="space-y-1">
                      <Label>Score</Label>
                      <Input
                        inputSize="md"
                        mono
                        type="number"
                        step="any"
                        required
                        value={collectionModal.score}
                        onChange={(e) =>
                          setCollectionModal((p) =>
                            p ? { ...p, score: e.target.value } : null
                          )
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Member</Label>
                      <Textarea
                        mono
                        rows={3}
                        required
                        value={collectionModal.value}
                        onChange={(e) =>
                          setCollectionModal((p) =>
                            p ? { ...p, value: e.target.value } : null
                          )
                        }
                      />
                    </div>
                  </>
                )}

                {collectionModal.mode === "stream" && (
                  <>
                    <div className="space-y-1">
                      <Label>Entry ID (* for auto)</Label>
                      <Input
                        inputSize="md"
                        mono
                        value={collectionModal.streamId}
                        onChange={(e) =>
                          setCollectionModal((p) =>
                            p ? { ...p, streamId: e.target.value } : null
                          )
                        }
                      />
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label>Fields</Label>
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          onClick={() =>
                            setCollectionModal((p) =>
                              p
                                ? {
                                    ...p,
                                    streamFields: [
                                      ...p.streamFields,
                                      { field: "", value: "" },
                                    ],
                                  }
                                : null
                            )
                          }
                        >
                          <Plus className="w-3 h-3" /> Field
                        </Button>
                      </div>
                      {collectionModal.streamFields.map((pair, idx) => (
                        <div key={idx} className="flex items-center gap-1.5">
                          <Input
                            inputSize="sm"
                            mono
                            placeholder="field"
                            value={pair.field}
                            onChange={(e) =>
                              setCollectionModal((p) => {
                                if (!p) return null;
                                const next = [...p.streamFields];
                                next[idx] = { ...next[idx], field: e.target.value };
                                return { ...p, streamFields: next };
                              })
                            }
                          />
                          <Input
                            inputSize="sm"
                            mono
                            placeholder="value"
                            value={pair.value}
                            onChange={(e) =>
                              setCollectionModal((p) => {
                                if (!p) return null;
                                const next = [...p.streamFields];
                                next[idx] = { ...next[idx], value: e.target.value };
                                return { ...p, streamFields: next };
                              })
                            }
                          />
                          {collectionModal.streamFields.length > 1 && (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              onClick={() =>
                                setCollectionModal((p) =>
                                  p
                                    ? {
                                        ...p,
                                        streamFields: p.streamFields.filter(
                                          (_, i) => i !== idx
                                        ),
                                      }
                                    : null
                                )
                              }
                            >
                              <X className="w-3 h-3" />
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </DialogBody>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCollectionModal(null)}
                >
                  Cancel
                </Button>
                <Button type="submit">Apply</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
};
