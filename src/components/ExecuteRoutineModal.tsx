import React, { useEffect, useLayoutEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  FunctionSquare,
  Loader2,
  Play,
  Plus,
  Trash2,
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
  Input,
  SegmentedControl,
} from "@/components/ui";
import { api, formatApiError } from "../lib/tauri";
import { useWorkbenchStore } from "../store/useWorkbenchStore";
import type {
  DbEngine,
  QueryExecutionResponse,
  RoutineParameter,
  RoutineSignature,
} from "../types/dba";

interface ParamInputValue {
  key: string;
  name: string;
  mode: string;
  dataType: string;
  value: string;
  isNull: boolean;
  isRawExpr: boolean;
}

function isNumericOrBoolType(dataType: string): boolean {
  const lower = dataType.toLowerCase();
  return (
    /\b(int|integer|bigint|smallint|tinyint|mediumint|decimal|numeric|float|double|real|bit|bool|boolean|money|smallmoney|serial|bigserial)\b/.test(
      lower
    ) && !lower.includes("[]")
  );
}

function formatParamValue(p: ParamInputValue): string {
  if (p.isNull) return "NULL";
  const raw = p.value;
  if (p.isRawExpr) return raw.trim() || "NULL";
  if (isNumericOrBoolType(p.dataType)) {
    const trimmed = raw.trim();
    if (trimmed === "") return "NULL";
    if (
      /^-?\d+(\.\d+)?$/.test(trimmed) ||
      trimmed.toLowerCase() === "true" ||
      trimmed.toLowerCase() === "false"
    ) {
      return trimmed;
    }
  }
  return `'${raw.replace(/'/g, "''")}'`;
}

function quoteIdent(engine: DbEngine, ident: string): string {
  if (engine === "mysql") return `\`${ident.replace(/`/g, "``")}\``;
  if (engine === "mssql") return `[${ident.replace(/\]/g, "]]")}]`;
  return `"${ident.replace(/"/g, '""')}"`;
}

function buildLiveRoutineSql(
  engine: DbEngine,
  schema: string | undefined,
  name: string,
  kind: "function" | "procedure",
  inputs: ParamInputValue[],
  outParams: RoutineParameter[]
): string {
  const fq =
    schema && engine !== "mysql"
      ? `${quoteIdent(engine, schema)}.${quoteIdent(engine, name)}`
      : schema && engine === "mysql"
      ? `${quoteIdent("mysql", schema)}.${quoteIdent("mysql", name)}`
      : quoteIdent(engine, name);

  if (engine === "mysql") {
    if (kind === "function") {
      const args = inputs.map(formatParamValue).join(", ");
      return `SELECT ${fq}(${args}) AS result;`;
    }
    const preamble: string[] = [];
    const callArgs: string[] = [];
    const selectOuts: string[] = [];

    const allOrdered: Array<{ pos: number; kind: "in" | "out"; input?: ParamInputValue; out?: RoutineParameter }> = [];
    inputs.forEach((inp, idx) => allOrdered.push({ pos: idx, kind: "in", input: inp }));
    outParams.forEach((op, idx) => allOrdered.push({ pos: 1000 + idx, kind: "out", out: op }));

    for (const item of allOrdered) {
      if (item.kind === "in" && item.input) {
        const inp = item.input;
        if (inp.mode === "INOUT") {
          const v = `@_dba_${inp.name.replace(/[^a-zA-Z0-9_]/g, "_")}`;
          preamble.push(`SET ${v} = ${formatParamValue(inp)};`);
          callArgs.push(v);
          selectOuts.push(`${v} AS ${quoteIdent("mysql", inp.name)}`);
        } else {
          callArgs.push(formatParamValue(inp));
        }
      } else if (item.out) {
        const v = `@_dba_${item.out.name.replace(/[^a-zA-Z0-9_]/g, "_")}`;
        callArgs.push(v);
        selectOuts.push(`${v} AS ${quoteIdent("mysql", item.out.name)}`);
      }
    }

    const lines = [...preamble, `CALL ${fq}(${callArgs.join(", ")});`];
    if (selectOuts.length > 0) {
      lines.push(`SELECT ${selectOuts.join(", ")};`);
    }
    return lines.join("\n");
  }

  if (engine === "mssql") {
    if (kind === "function") {
      const args = inputs.map(formatParamValue).join(", ");
      return `SELECT ${fq}(${args}) AS result;`;
    }
    const decls: string[] = [];
    const execArgs: string[] = [];
    const selects: string[] = [];

    for (const inp of inputs) {
      const pName = inp.name.startsWith("@") ? inp.name : `@${inp.name}`;
      if (inp.mode === "INOUT") {
        decls.push(`DECLARE ${pName} ${inp.dataType} = ${formatParamValue(inp)};`);
        execArgs.push(`${pName} = ${pName} OUTPUT`);
        selects.push(`${pName} AS ${quoteIdent("mssql", inp.name.replace(/^@/, ""))}`);
      } else {
        execArgs.push(`${pName} = ${formatParamValue(inp)}`);
      }
    }
    for (const op of outParams) {
      const pName = op.name.startsWith("@") ? op.name : `@${op.name}`;
      decls.push(`DECLARE ${pName} ${op.dataType};`);
      execArgs.push(`${pName} = ${pName} OUTPUT`);
      selects.push(`${pName} AS ${quoteIdent("mssql", op.name.replace(/^@/, ""))}`);
    }
    const lines = [
      ...decls,
      `EXEC ${fq}${execArgs.length > 0 ? ` ${execArgs.join(", ")}` : ""};`,
    ];
    if (selects.length > 0) {
      lines.push(`SELECT ${selects.join(", ")};`);
    }
    return lines.join("\n");
  }

  // PostgreSQL
  const args = inputs.map(formatParamValue).join(", ");
  if (kind === "procedure") {
    return `CALL ${fq}(${args});`;
  }
  return `SELECT * FROM ${fq}(${args});`;
}

export const ExecuteRoutineModal: React.FC = () => {
  const {
    executeRoutineModal,
    closeExecuteRoutineModal,
    connections,
    openTab,
    openSafetyModal,
    addLog,
  } = useWorkbenchStore();

  const [loadingSig, setLoadingSig] = useState(false);
  const [signature, setSignature] = useState<RoutineSignature | null>(null);
  const [sigError, setSigError] = useState<string | null>(null);
  const [inputs, setInputs] = useState<ParamInputValue[]>([]);

  const [running, setRunning] = useState(false);
  const [execResult, setExecResult] = useState<QueryExecutionResponse | null>(null);
  const [execError, setExecError] = useState<string | null>(null);
  const [activeResultIdx, setActiveResultIdx] = useState(0);

  const conn = useMemo(
    () =>
      executeRoutineModal
        ? connections.find((c) => c.id === executeRoutineModal.connectionId) ?? null
        : null,
    [executeRoutineModal, connections]
  );

  // Synchronously reset stale routine state before paint
  useLayoutEffect(() => {
    if (!executeRoutineModal) return;
    setLoadingSig(true);
    setSigError(null);
    setSignature(null);
    setInputs([]);
    setExecResult(null);
    setExecError(null);
    setActiveResultIdx(0);
  }, [executeRoutineModal]);

  // Introspect parameters when modal opens
  useEffect(() => {
    if (!executeRoutineModal) return;
    let cancelled = false;

    api
      .getRoutineParameters(
        executeRoutineModal.connectionId,
        executeRoutineModal.name,
        executeRoutineModal.kind,
        executeRoutineModal.database,
        executeRoutineModal.schema
      )
      .then((sig) => {
        if (cancelled) return;
        setSignature(sig);
        const editable = sig.parameters.filter((p) => p.mode !== "OUT");
        setInputs(
          editable.map((p, idx) => ({
            key: `${p.position}-${idx}`,
            name: p.name,
            mode: p.mode,
            dataType: p.dataType,
            value: p.defaultValue ?? "",
            isNull: false,
            isRawExpr: false,
          }))
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setSigError(formatApiError(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingSig(false);
      });

    return () => {
      cancelled = true;
    };
  }, [executeRoutineModal]);

  const outParams = useMemo(
    () => (signature?.parameters ?? []).filter((p) => p.mode === "OUT"),
    [signature]
  );

  const liveSql = useMemo(() => {
    if (!executeRoutineModal || !conn) return "";
    return buildLiveRoutineSql(
      conn.engine,
      executeRoutineModal.schema,
      executeRoutineModal.name,
      executeRoutineModal.kind,
      inputs,
      outParams
    );
  }, [executeRoutineModal, conn, inputs, outParams]);

  const open = Boolean(executeRoutineModal && conn);

  const runExecution = async (confirmedSafety: boolean) => {
    if (!executeRoutineModal) return;
    setRunning(true);
    setExecError(null);
    setExecResult(null);
    setActiveResultIdx(0);
    try {
      const qid =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `routine-${Date.now()}`;
      const res = await api.executeQuery(
        executeRoutineModal.connectionId,
        liveSql,
        executeRoutineModal.database,
        qid,
        confirmedSafety
      );
      setExecResult(res);
      addLog(
        "success",
        `Executed ${executeRoutineModal.kind} "${executeRoutineModal.name}" (${res.totalExecutionMs}ms)`,
        liveSql
      );
    } catch (err) {
      const msg = formatApiError(err);
      setExecError(msg);
      addLog("error", `Routine execution failed: ${msg}`, liveSql);
    } finally {
      setRunning(false);
    }
  };

  const handleExecute = () => {
    if (!executeRoutineModal || !conn) return;
    if (conn.environment === "production") {
      openSafetyModal({
        title: `Execute ${executeRoutineModal.kind.toUpperCase()} "${executeRoutineModal.name}" on PRODUCTION`,
        warnings: [
          `Target connection "${conn.name}" is marked PRODUCTION!`,
          `Executing a routine may modify production data.`,
        ],
        sqlPreview: liveSql,
        onConfirm: () => {
          runExecution(true);
        },
      });
      return;
    }
    runExecution(true);
  };

  const handleOpenInQueryEditor = () => {
    if (!executeRoutineModal) return;
    openTab({
      kind: "query",
      title: `Execute: ${executeRoutineModal.name}`,
      connectionId: executeRoutineModal.connectionId,
      database: executeRoutineModal.database,
      schema: executeRoutineModal.schema,
      sql: liveSql,
    });
    closeExecuteRoutineModal();
  };

  const activeSet = execResult?.resultSets[activeResultIdx] ?? null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeExecuteRoutineModal();
      }}
    >
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 flex-wrap">
            <FunctionSquare className="w-4 h-4 text-[var(--status-warning-text)] shrink-0" />
            <span className="truncate">Execute {executeRoutineModal?.name}</span>
            {executeRoutineModal && (
              <Badge variant="warning" className="uppercase font-mono text-[0.65rem]">
                {executeRoutineModal.kind}
              </Badge>
            )}
            {conn && (
              <Badge variant="neutral" className="uppercase font-mono text-[0.65rem]">
                {conn.engine}
              </Badge>
            )}
            {signature?.returnType && (
              <span className="text-xs font-mono text-[var(--accent-text)] truncate">
                → {signature.returnType}
              </span>
            )}
          </DialogTitle>
          {conn && executeRoutineModal && (
            <DialogDescription className="truncate">
              {conn.name}
              {executeRoutineModal.database ? ` / ${executeRoutineModal.database}` : ""}
              {executeRoutineModal.schema &&
              executeRoutineModal.schema !== executeRoutineModal.database
                ? `.${executeRoutineModal.schema}`
                : ""}
            </DialogDescription>
          )}
        </DialogHeader>

        <DialogBody className="space-y-4 text-xs">
          {/* Parameters Section */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--text-primary)]">
                Parameters {loadingSig ? "" : `(${inputs.length})`}
              </span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() =>
                  setInputs((prev) => [
                    ...prev,
                    {
                      key: `custom-${Date.now()}`,
                      name: `arg${prev.length + 1}`,
                      mode: "IN",
                      dataType: "text",
                      value: "",
                      isNull: false,
                      isRawExpr: false,
                    },
                  ])
                }
              >
                <Plus className="w-3 h-3" /> Add Argument
              </Button>
            </div>

            {loadingSig ? (
              <div className="py-4 flex items-center gap-2 text-[var(--text-muted)]">
                <Loader2 className="w-4 h-4 animate-spin" /> Introspecting routine parameters...
              </div>
            ) : sigError ? (
              <div className="p-2.5 rounded-[var(--radius-md)] bg-[var(--status-warning-subtle)] border border-[var(--status-warning)]/35 text-[var(--status-warning-text)] flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Could not introspect parameters ({sigError}). You can add arguments manually above.
                </span>
              </div>
            ) : inputs.length === 0 ? (
              <div className="py-2 text-[var(--text-muted)] italic">
                This routine takes no input parameters.
              </div>
            ) : (
              <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-[var(--surface-elevated)] text-[0.7rem] text-[var(--text-secondary)]">
                    <tr>
                      <th className="px-2.5 py-1.5 font-medium">Parameter</th>
                      <th className="px-2.5 py-1.5 font-medium">Type</th>
                      <th className="px-2.5 py-1.5 font-medium">Value</th>
                      <th className="px-2 py-1.5 font-medium text-center w-14">NULL</th>
                      <th
                        className="px-2 py-1.5 font-medium text-center w-14"
                        title="Treat value as raw SQL expression"
                      >
                        Raw
                      </th>
                      <th className="px-1.5 py-1.5 w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] bg-[var(--surface-canvas)]">
                    {inputs.map((inp) => (
                      <tr key={inp.key}>
                        <td className="px-2.5 py-1.5 font-mono font-medium text-[var(--text-primary)] whitespace-nowrap">
                          <span>{inp.name}</span>
                          {inp.mode !== "IN" && (
                            <span className="ml-1.5 px-1 rounded bg-[var(--status-info-subtle)] text-[var(--status-info-text)] text-[0.64rem]">
                              {inp.mode}
                            </span>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono text-[0.72rem] text-[var(--text-muted)] whitespace-nowrap">
                          {inp.dataType}
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            inputSize="sm"
                            mono
                            disabled={inp.isNull}
                            value={inp.isNull ? "NULL" : inp.value}
                            onChange={(e) =>
                              setInputs((prev) =>
                                prev.map((x) =>
                                  x.key === inp.key ? { ...x, value: e.target.value } : x
                                )
                              )
                            }
                            placeholder={isNumericOrBoolType(inp.dataType) ? "0" : "value"}
                          />
                        </td>
                        <td className="px-2 py-1.5 text-center">
                          <div className="flex justify-center">
                            <Checkbox
                              checked={inp.isNull}
                              onCheckedChange={(v) =>
                                setInputs((prev) =>
                                  prev.map((x) =>
                                    x.key === inp.key ? { ...x, isNull: v === true } : x
                                  )
                                )
                              }
                            />
                          </div>
                        </td>
                        <td className="px-2 py-1.5 text-center">
                          <div className="flex justify-center">
                            <Checkbox
                              disabled={inp.isNull}
                              checked={inp.isRawExpr}
                              onCheckedChange={(v) =>
                                setInputs((prev) =>
                                  prev.map((x) =>
                                    x.key === inp.key ? { ...x, isRawExpr: v === true } : x
                                  )
                                )
                              }
                            />
                          </div>
                        </td>
                        <td className="px-1.5 py-1.5 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setInputs((prev) => prev.filter((x) => x.key !== inp.key))
                            }
                            aria-label="Remove argument"
                            className="p-1 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--status-danger-text)] hover:bg-[var(--status-danger-subtle)] transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {outParams.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[0.72rem] text-[var(--text-muted)]">
                <span>OUT parameters:</span>
                {outParams.map((op) => (
                  <Badge key={op.position} variant="accent" className="font-mono">
                    {op.name}: {op.dataType}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          {/* Live SQL Preview */}
          <div className="space-y-1.5">
            <span className="font-semibold text-[var(--text-primary)]">SQL Preview</span>
            <CodePreview code={liveSql} language="SQL" maxHeightClassName="max-h-40" />
          </div>

          {/* Execution Result Pane */}
          {execError && (
            <div className="p-3 rounded-[var(--radius-md)] bg-[var(--status-danger-subtle)] border border-[var(--status-danger)]/35 text-[var(--status-danger-text)] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="font-mono whitespace-pre-wrap break-words">{execError}</div>
            </div>
          )}

          {execResult && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <CheckCircle2 className="w-4 h-4 text-[var(--status-success-text)]" />
                <span className="font-semibold text-[var(--status-success-text)] tabular-nums">
                  Executed in {execResult.totalExecutionMs} ms
                </span>
                {execResult.resultSets.length > 1 && (
                  <SegmentedControl
                    size="xs"
                    value={String(activeResultIdx)}
                    onValueChange={(v) => setActiveResultIdx(Number(v))}
                    options={execResult.resultSets.map((_, idx) => ({
                      value: String(idx),
                      label: `Result ${idx + 1}`,
                    }))}
                  />
                )}
              </div>

              {activeSet && activeSet.columns.length > 0 ? (
                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] overflow-auto max-h-60 bg-[var(--surface-canvas)]">
                  <table className="w-full text-left border-collapse font-mono text-[0.74rem]">
                    <thead className="sticky top-0 bg-[var(--surface-elevated)] border-b border-[var(--border-subtle)]">
                      <tr>
                        {activeSet.columns.map((c, idx) => (
                          <th
                            key={idx}
                            className="px-2.5 py-1.5 font-semibold text-[var(--text-secondary)] whitespace-nowrap"
                          >
                            {c.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {activeSet.rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={activeSet.columns.length}
                            className="px-3 py-3 text-center text-[var(--text-muted)] italic"
                          >
                            0 rows returned
                          </td>
                        </tr>
                      ) : (
                        activeSet.rows.map((row, rIdx) => (
                          <tr key={rIdx} className="hover:bg-[var(--surface-hover)]">
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className="px-2.5 py-1 whitespace-nowrap max-w-[260px] truncate text-[var(--text-primary)]"
                              >
                                {cell === null || cell === undefined ? (
                                  <span className="text-[var(--text-muted)] italic">(Null)</span>
                                ) : typeof cell === "object" ? (
                                  JSON.stringify(cell)
                                ) : (
                                  String(cell)
                                )}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-2.5 rounded-[var(--radius-md)] bg-[var(--surface-panel)] border border-[var(--border-subtle)] text-[var(--text-secondary)] font-mono">
                  OK — {activeSet?.rowsAffected ?? 0} row(s) affected.
                </div>
              )}
            </div>
          )}
        </DialogBody>

        <DialogFooter className="justify-between">
          <Button type="button" variant="outline" size="sm" onClick={handleOpenInQueryEditor}>
            <FileCode2 className="w-3.5 h-3.5" /> Open in Query Editor
          </Button>

          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={closeExecuteRoutineModal}>
              Close
            </Button>
            <Button
              type="button"
              size="sm"
              loading={running}
              disabled={loadingSig}
              onClick={handleExecute}
            >
              {!running && <Play className="w-3.5 h-3.5" />}
              Execute
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
