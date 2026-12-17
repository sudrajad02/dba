import React, { useCallback, useEffect, useState } from "react";
import { Check, KeyRound, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import {
  Button,
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@/components/ui";
import { api, formatApiError } from "../lib/tauri";
import { isShortcutHandled, markShortcutHandled } from "../lib/keyboardShortcuts";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import type { MongoCollectionMetadata } from "../types/dba";

export const MongoCollectionDesigner: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
  const { connections, activeTabId, openTab, openSafetyModal, addLog } = useWorkbenchStore();
  const conn = connections.find((c) => c.id === tab.connectionId);
  const database = tab.database ?? conn?.database ?? "admin";
  const collection = tab.collection ?? tab.table ?? "";

  const [section, setSection] = useState<"indexes" | "validation">("indexes");
  const [meta, setMeta] = useState<MongoCollectionMetadata | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create index form
  const [idxName, setIdxName] = useState("");
  const [idxKeys, setIdxKeys] = useState('{ "field": 1 }');
  const [idxUnique, setIdxUnique] = useState(false);
  const [idxSparse, setIdxSparse] = useState(false);
  const [idxTtl, setIdxTtl] = useState("");
  const [idxPartial, setIdxPartial] = useState("");

  // Validation schema form
  const [validatorJson, setValidatorJson] = useState(
    '{\n  "$jsonSchema": {\n    "bsonType": "object",\n    "required": [],\n    "properties": {}\n  }\n}'
  );
  const [validationLevel, setValidationLevel] = useState("moderate");
  const [validationAction, setValidationAction] = useState("error");

  const loadMeta = useCallback(async () => {
    if (!tab.connectionId || !collection) return;
    setLoading(true);
    setError(null);
    try {
      const m = await api.mongoGetCollectionMetadata(tab.connectionId, database, collection);
      setMeta(m);
      if (m.options.validator) {
        setValidatorJson(JSON.stringify(m.options.validator, null, 2));
      }
      if (m.options.validationLevel) setValidationLevel(m.options.validationLevel);
      if (m.options.validationAction) setValidationAction(m.options.validationAction);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [tab.connectionId, database, collection]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    if (activeTabId !== tab.id) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isShortcutHandled(e)) return;
      const mod = e.ctrlKey || e.metaKey;
      const lowerKey = e.key.toLowerCase();

      if (mod && !e.shiftKey && !e.altKey && lowerKey === "o" && tab.connectionId && collection) {
        e.preventDefault();
        openTab({
          kind: "mongo_collection",
          title: collection,
          connectionId: tab.connectionId,
          database,
          collection,
        });
        return;
      }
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
      if (e.key === "F5" || (mod && !e.shiftKey && !e.altKey && lowerKey === "r")) {
        markShortcutHandled(e);
        void loadMeta();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTabId, tab.id, tab.connectionId, database, collection, openTab, loadMeta]);

  const executeCreateIndex = async (confirmedProduction = false) => {
    if (!tab.connectionId || !collection) return;
    setError(null);
    try {
      const created = await api.mongoCreateIndex({
        connectionId: tab.connectionId,
        database,
        collection,
        name: idxName.trim() || null,
        keysJson: idxKeys,
        unique: idxUnique,
        sparse: idxSparse,
        ttlSeconds: idxTtl.trim() ? Number(idxTtl) : null,
        partialFilterJson: idxPartial.trim() || null,
        confirmedProduction,
      });
      addLog("success", `Created index "${created}" on ${collection}`);
      setIdxName("");
      await loadMeta();
    } catch (err) {
      setError(formatApiError(err));
    }
  };

  const handleCreateIndex = async () => {
    if (!tab.connectionId || !collection) return;
    if (conn?.environment === "production") {
      openSafetyModal({
        title: `Create MongoDB Index on "${collection}"`,
        warnings: [
          `You are about to CREATE an index on PRODUCTION collection "${database}.${collection}".`,
        ],
        sqlPreview: `db.getCollection("${collection}").createIndex(${idxKeys})`,
        onConfirm: () => {
          executeCreateIndex(true);
        },
      });
      return;
    }
    await executeCreateIndex(false);
  };

  const executeDropIndex = async (name: string) => {
    if (!tab.connectionId || !collection) return;
    try {
      await api.mongoDropIndex(tab.connectionId, database, collection, name, true);
      addLog("warn", `Dropped index "${name}" on ${collection}`);
      await loadMeta();
    } catch (err) {
      setError(formatApiError(err));
    }
  };

  const handleDropIndex = (name: string) => {
    if (!tab.connectionId || !collection) return;
    openSafetyModal({
      title: `Drop MongoDB Index "${name}"`,
      warnings: [
        conn?.environment === "production"
          ? `You are about to DROP index "${name}" on PRODUCTION collection "${database}.${collection}".`
          : `You are about to DROP index "${name}" on collection "${database}.${collection}".`,
      ],
      sqlPreview: `db.getCollection("${collection}").dropIndex("${name}")`,
      onConfirm: () => {
        executeDropIndex(name);
      },
    });
  };

  const applyValidation = async (confirmedProduction = false) => {
    if (!tab.connectionId || !collection) return;
    setError(null);
    try {
      await api.mongoUpdateValidation({
        connectionId: tab.connectionId,
        database,
        collection,
        validatorJson: validatorJson.trim() || null,
        validationLevel,
        validationAction,
        confirmedProduction,
      });
      addLog("success", `Updated JSON Schema validation for ${collection}`);
      await loadMeta();
    } catch (err) {
      setError(formatApiError(err));
    }
  };

  const handleSaveValidation = () => {
    if (conn?.environment === "production") {
      openSafetyModal({
        title: `Update Validation on ${collection}`,
        warnings: [`Target MongoDB connection "${conn.name}" is PRODUCTION!`],
        sqlPreview: validatorJson,
        onConfirm: () => applyValidation(true),
      });
    } else {
      applyValidation(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--surface-canvas)] text-xs">
      <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="font-mono font-semibold text-emerald-400">
            {database}.{collection}
          </span>
          {meta && (
            <span className="text-zinc-500">
              {meta.documentCount.toLocaleString()} docs
              {meta.options.capped ? " • CAPPED" : ""}
            </span>
          )}
          <div className="flex items-center gap-1 ml-2">
            <button
              onClick={() => setSection("indexes")}
              className={`h-7 px-2.5 rounded flex items-center gap-1.5 ${
                section === "indexes"
                  ? "bg-emerald-600 text-white font-medium"
                  : "text-zinc-500 hover:bg-[var(--surface-hover)]"
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" /> Indexes ({meta?.indexes.length ?? 0})
            </button>
            <button
              onClick={() => setSection("validation")}
              className={`h-7 px-2.5 rounded flex items-center gap-1.5 ${
                section === "validation"
                  ? "bg-emerald-600 text-white font-medium"
                  : "text-zinc-500 hover:bg-[var(--surface-hover)]"
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" /> JSON Schema Validation
            </button>
          </div>
        </div>
        <button
          onClick={loadMeta}
          className="h-7 px-2 rounded border border-[var(--border-strong)] hover:bg-[var(--surface-hover)]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {error && (
        <div className="px-3 py-2 bg-red-500/10 border-b border-red-500/30 text-red-400 font-mono">
          {error}
        </div>
      )}

      <div className="flex-1 overflow-auto p-4 space-y-4">
        {section === "indexes" ? (
          <>
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-zinc-500">
                  <th className="py-1.5 px-2">Index Name</th>
                  <th className="py-1.5 px-2">Keys</th>
                  <th className="py-1.5 px-2">Flags</th>
                  <th className="py-1.5 px-2">TTL (s)</th>
                  <th className="py-1.5 px-2 w-12" />
                </tr>
              </thead>
              <tbody>
                {meta?.indexes.map((idx) => (
                  <tr
                    key={idx.name}
                    className="border-b border-[var(--border-subtle)]"
                  >
                    <td className="py-1.5 px-2 font-mono font-medium">{idx.name}</td>
                    <td className="py-1.5 px-2 font-mono text-emerald-400">
                      {JSON.stringify(idx.keys)}
                    </td>
                    <td className="py-1.5 px-2 space-x-1">
                      {idx.unique && (
                        <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-400 text-[0.7rem]">
                          UNIQUE
                        </span>
                      )}
                      {idx.sparse && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 text-[0.7rem]">
                          SPARSE
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-2 font-mono text-zinc-500">
                      {idx.ttlSeconds ?? "—"}
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      {idx.name !== "_id_" && (
                        <button
                          onClick={() => handleDropIndex(idx.name)}
                          className="text-zinc-500 hover:text-red-400"
                          title="Drop Index"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Create Index Panel */}
            <div className="p-3.5 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] space-y-2.5">
              <div className="font-semibold text-[var(--text-primary)]">Create New Index</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <Input
                  inputSize="sm"
                  mono
                  value={idxName}
                  onChange={(e) => setIdxName(e.target.value)}
                  placeholder="Index name (optional)"
                />
                <Input
                  inputSize="sm"
                  mono
                  value={idxKeys}
                  onChange={(e) => setIdxKeys(e.target.value)}
                  placeholder='{ "email": 1 }'
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <Input
                  inputSize="sm"
                  mono
                  value={idxTtl}
                  onChange={(e) => setIdxTtl(e.target.value)}
                  placeholder="TTL expireAfterSeconds (optional)"
                />
                <Input
                  inputSize="sm"
                  mono
                  value={idxPartial}
                  onChange={(e) => setIdxPartial(e.target.value)}
                  placeholder="Partial Filter JSON (optional)"
                />
              </div>
              <div className="flex items-center justify-between pt-1">
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer select-none text-[var(--text-primary)]">
                    <Checkbox
                      checked={idxUnique}
                      onCheckedChange={(v) => setIdxUnique(v === true)}
                    />
                    Unique
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer select-none text-[var(--text-primary)]">
                    <Checkbox
                      checked={idxSparse}
                      onCheckedChange={(v) => setIdxSparse(v === true)}
                    />
                    Sparse
                  </label>
                </div>
                <Button type="button" size="sm" onClick={handleCreateIndex}>
                  <Plus className="w-3.5 h-3.5" /> Create Index
                </Button>
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1 w-44">
                <Label>Validation Level</Label>
                <Select value={validationLevel} onValueChange={setValidationLevel}>
                  <SelectTrigger size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="off">off</SelectItem>
                    <SelectItem value="moderate">moderate</SelectItem>
                    <SelectItem value="strict">strict</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 w-44">
                <Label>Validation Action</Label>
                <Select value={validationAction} onValueChange={setValidationAction}>
                  <SelectTrigger size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="error">error</SelectItem>
                    <SelectItem value="warn">warn</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1">
              <Label>Validator ($jsonSchema / Query)</Label>
              <Textarea
                mono
                value={validatorJson}
                onChange={(e) => setValidatorJson(e.target.value)}
                rows={14}
                className="bg-[var(--surface-code)]"
              />
            </div>

            <Button type="button" size="md" onClick={handleSaveValidation}>
              <Check className="w-3.5 h-3.5" /> Save Validation Rules (collMod)
            </Button>
          </div>
        )}
      </div>
    </div>
  );
};
