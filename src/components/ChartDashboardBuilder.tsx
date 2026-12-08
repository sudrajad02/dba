import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Download,
  FileImage,
  FolderOpen,
  Play,
  Plus,
  RefreshCw,
  Save,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { api, formatApiError } from "../lib/tauri";
import { exportPngNative, exportSvgNative } from "../lib/nativeExport";
import { useWorkbenchStore, type WorkbenchTab } from "../store/useWorkbenchStore";
import { EngineIcon } from "./EngineIcon";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Combobox,
  EmptyState,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  type ComboboxOption,
} from "@/components/ui";
import type {
  ChartCardConfig,
  ChartDashboard,
  ChartType,
  QueryResultSet,
} from "../types/dba";

const SERIES_COLORS = [
  "#6366f1",
  "#10b981",
  "#f59e0b",
  "#ec4899",
  "#06b6d4",
  "#8b5cf6",
  "#ef4444",
  "#84cc16",
];

function makeId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function toNum(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "string") {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function escXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildChartSvgString(
  chart: ChartCardConfig,
  rs: QueryResultSet
): string {
  const w = 640;
  const h = 300;
  const padL = 56;
  const padR = 20;
  const padT = 26;
  const padB = 46;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const colIdx = new Map(rs.columns.map((c, i) => [c.name, i]));
  const xIdx = colIdx.get(chart.xColumn) ?? 0;
  const yCols =
    chart.yColumns.length > 0
      ? chart.yColumns
      : rs.columns.slice(1, 2).map((c) => c.name);
  const yIdxs = yCols.map((y) => colIdx.get(y) ?? 1);
  const rows = rs.rows.slice(0, 60);

  if (rows.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="#18191c"/><text x="${w / 2}" y="${h / 2}" text-anchor="middle" fill="#a1a1aa" font-family="sans-serif" font-size="13">No rows returned</text></svg>`;
  }

  if (chart.chartType === "kpi") {
    const val = rows[0]?.[yIdxs[0] ?? 0] ?? rows[0]?.[0] ?? 0;
    const label = yCols[0] || rs.columns[0]?.name || "Value";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="100%" height="100%" fill="#18191c"/>
      <text x="${w / 2}" y="${h / 2 - 14}" text-anchor="middle" fill="#a1a1aa" font-family="sans-serif" font-size="14">${escXml(label)}</text>
      <text x="${w / 2}" y="${h / 2 + 34}" text-anchor="middle" fill="#34d399" font-family="monospace" font-weight="bold" font-size="48">${escXml(String(val))}</text>
    </svg>`;
  }

  if (chart.chartType === "pie" || chart.chartType === "donut") {
    const cx = w * 0.36;
    const cy = h * 0.52;
    const r = Math.min(w, h) * 0.36;
    const innerR = chart.chartType === "donut" ? r * 0.52 : 0;
    const items = rows.slice(0, 12).map((row, idx) => ({
      label: String(row[xIdx] ?? `#${idx + 1}`),
      value: Math.max(0, toNum(row[yIdxs[0] ?? 1])),
      color: SERIES_COLORS[idx % SERIES_COLORS.length],
    }));
    const total = items.reduce((acc, it) => acc + it.value, 0) || 1;
    let angle = -Math.PI / 2;
    const slices = items
      .map((it) => {
        const sweep = (it.value / total) * Math.PI * 2;
        const a1 = angle;
        const a2 = angle + sweep;
        angle = a2;
        const x1 = cx + r * Math.cos(a1);
        const y1 = cy + r * Math.sin(a1);
        const x2 = cx + r * Math.cos(a2);
        const y2 = cy + r * Math.sin(a2);
        const large = sweep > Math.PI ? 1 : 0;
        if (innerR > 0) {
          const ix1 = cx + innerR * Math.cos(a2);
          const iy1 = cy + innerR * Math.sin(a2);
          const ix2 = cx + innerR * Math.cos(a1);
          const iy2 = cy + innerR * Math.sin(a1);
          return `<path d="M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${innerR} ${innerR} 0 ${large} 0 ${ix2} ${iy2} Z" fill="${it.color}"><title>${escXml(it.label)}: ${it.value}</title></path>`;
        }
        return `<path d="M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z" fill="${it.color}"><title>${escXml(it.label)}: ${it.value}</title></path>`;
      })
      .join("\n");

    const legend = items
      .map((it, i) => {
        const ly = 36 + i * 20;
        const pct = ((it.value / total) * 100).toFixed(1);
        return `<rect x="${w * 0.68}" y="${ly - 9}" width="10" height="10" rx="2" fill="${it.color}"/>
        <text x="${w * 0.68 + 16}" y="${ly}" fill="#e4e4e7" font-family="sans-serif" font-size="11">${escXml(it.label.slice(0, 18))} (${pct}%)</text>`;
      })
      .join("\n");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="100%" height="100%" fill="#18191c"/>
      ${slices}
      ${legend}
    </svg>`;
  }

  // Cartesian charts: bar, stacked_bar, line, area, scatter
  let maxVal = 1;
  if (chart.chartType === "stacked_bar") {
    for (const row of rows) {
      const sum = yIdxs.reduce((acc, yi) => acc + Math.max(0, toNum(row[yi])), 0);
      if (sum > maxVal) maxVal = sum;
    }
  } else {
    for (const row of rows) {
      for (const yi of yIdxs) {
        const v = toNum(row[yi]);
        if (v > maxVal) maxVal = v;
      }
    }
  }

  // Gridlines & Y labels
  const ticks = 4;
  let grid = "";
  for (let i = 0; i <= ticks; i++) {
    const val = (maxVal / ticks) * i;
    const y = padT + plotH - (i / ticks) * plotH;
    grid += `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#2e3038" stroke-width="1"/>`;
    grid += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="#a1a1aa" font-family="monospace" font-size="10">${Math.round(val * 100) / 100}</text>`;
  }

  // X labels
  const stepX = plotW / Math.max(rows.length, 1);
  const labelEvery = Math.max(1, Math.ceil(rows.length / 8));
  let xLabels = "";
  rows.forEach((row, i) => {
    if (i % labelEvery === 0) {
      const x = padL + i * stepX + stepX / 2;
      const txt = String(row[xIdx] ?? "").slice(0, 12);
      xLabels += `<text x="${x}" y="${h - 14}" text-anchor="middle" fill="#a1a1aa" font-family="monospace" font-size="10">${escXml(txt)}</text>`;
    }
  });

  let shapes = "";
  if (chart.chartType === "bar") {
    const groupW = stepX * 0.78;
    const barW = Math.max(3, groupW / Math.max(yIdxs.length, 1));
    rows.forEach((row, i) => {
      const gx = padL + i * stepX + (stepX - groupW) / 2;
      yIdxs.forEach((yi, si) => {
        const val = Math.max(0, toNum(row[yi]));
        const bh = (val / maxVal) * plotH;
        const bx = gx + si * barW;
        const by = padT + plotH - bh;
        shapes += `<rect x="${bx}" y="${by}" width="${Math.max(2, barW - 2)}" height="${bh}" rx="2" fill="${SERIES_COLORS[si % SERIES_COLORS.length]}"><title>${escXml(String(row[xIdx] ?? ""))} · ${escXml(yCols[si] ?? "")}: ${val}</title></rect>`;
      });
    });
  } else if (chart.chartType === "stacked_bar") {
    const barW = Math.max(4, stepX * 0.65);
    rows.forEach((row, i) => {
      const bx = padL + i * stepX + (stepX - barW) / 2;
      let accH = 0;
      yIdxs.forEach((yi, si) => {
        const val = Math.max(0, toNum(row[yi]));
        const bh = (val / maxVal) * plotH;
        const by = padT + plotH - accH - bh;
        accH += bh;
        shapes += `<rect x="${bx}" y="${by}" width="${barW}" height="${bh}" fill="${SERIES_COLORS[si % SERIES_COLORS.length]}"><title>${escXml(String(row[xIdx] ?? ""))} · ${escXml(yCols[si] ?? "")}: ${val}</title></rect>`;
      });
    });
  } else if (chart.chartType === "scatter") {
    rows.forEach((row, i) => {
      const cx = padL + i * stepX + stepX / 2;
      yIdxs.forEach((yi, si) => {
        const val = toNum(row[yi]);
        const cy = padT + plotH - (val / maxVal) * plotH;
        shapes += `<circle cx="${cx}" cy="${cy}" r="4.5" fill="${SERIES_COLORS[si % SERIES_COLORS.length]}" opacity="0.85"><title>${escXml(String(row[xIdx] ?? ""))}: ${val}</title></circle>`;
      });
    });
  } else {
    // Line / Area
    yIdxs.forEach((yi, si) => {
      const color = SERIES_COLORS[si % SERIES_COLORS.length];
      const pts = rows.map((row, i) => {
        const x = padL + i * stepX + stepX / 2;
        const y = padT + plotH - (toNum(row[yi]) / maxVal) * plotH;
        return [x, y] as const;
      });
      const d = pts.map(([x, y], idx) => `${idx === 0 ? "M" : "L"} ${x} ${y}`).join(" ");
      if (chart.chartType === "area" && pts.length > 0) {
        const areaD = `${d} L ${pts[pts.length - 1][0]} ${padT + plotH} L ${pts[0][0]} ${padT + plotH} Z`;
        shapes += `<path d="${areaD}" fill="${color}" fill-opacity="0.22"/>`;
      }
      shapes += `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.2"/>`;
      pts.forEach(([x, y], i) => {
        shapes += `<circle cx="${x}" cy="${y}" r="3" fill="${color}"><title>${escXml(String(rows[i][xIdx] ?? ""))} · ${escXml(yCols[si] ?? "")}: ${toNum(rows[i][yi])}</title></circle>`;
      });
    });
  }

  // Top legend
  const legend = yCols
    .map(
      (col, si) =>
        `<rect x="${padL + si * 115}" y="6" width="10" height="10" rx="2" fill="${SERIES_COLORS[si % SERIES_COLORS.length]}"/>
        <text x="${padL + si * 115 + 14}" y="15" fill="#d4d4d8" font-family="sans-serif" font-size="11">${escXml(col.slice(0, 14))}</text>`
    )
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="100%" height="100%" fill="#18191c"/>
    ${grid}
    ${shapes}
    ${xLabels}
    ${legend}
  </svg>`;
}

export const ChartDashboardBuilder: React.FC<{ tab: WorkbenchTab }> = ({ tab }) => {
  const { connections, connectedIds, savedQueries, connectTo, addLog } =
    useWorkbenchStore();

  const [dashboards, setDashboards] = useState<ChartDashboard[]>([]);
  const [dashboard, setDashboard] = useState<ChartDashboard>({
    id: makeId(),
    name: "Analytics Dashboard",
    description: "",
    charts: [],
    updatedAt: new Date().toISOString(),
  });
  const [resultsByChart, setResultsByChart] = useState<Record<string, QueryResultSet>>({});
  const [errorsByChart, setErrorsByChart] = useState<Record<string, string>>({});
  const [loadingIds, setLoadingIds] = useState<Set<string>>(new Set());
  const [editingChartId, setEditingChartId] = useState<string | null>(null);
  const [showDrawer, setShowDrawer] = useState(false);

  const refreshDashboards = useCallback(async () => {
    try {
      const list = await api.listDashboards();
      setDashboards(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    refreshDashboards();
  }, [refreshDashboards]);

  const runChart = async (chart: ChartCardConfig) => {
    if (!chart.connectionId || !chart.sql.trim()) return;
    setLoadingIds((s) => new Set(s).add(chart.id));
    setErrorsByChart((prev) => {
      const next = { ...prev };
      delete next[chart.id];
      return next;
    });
    try {
      if (!connectedIds.has(chart.connectionId)) {
        await connectTo(chart.connectionId);
      }
      const res = await api.executeQuery(
        chart.connectionId,
        chart.sql,
        chart.database || undefined,
        undefined,
        false
      );
      const rs = res.resultSets[0];
      if (rs) {
        setResultsByChart((prev) => ({ ...prev, [chart.id]: rs }));
        // Auto-select X/Y columns if unset
        if (!chart.xColumn && rs.columns.length > 0) {
          const xCol = rs.columns[0].name;
          const yCol = rs.columns[1]?.name ?? rs.columns[0].name;
          setDashboard((d) => ({
            ...d,
            charts: d.charts.map((c) =>
              c.id === chart.id
                ? { ...c, xColumn: xCol, yColumns: c.yColumns.length ? c.yColumns : [yCol] }
                : c
            ),
          }));
        }
      }
    } catch (e) {
      setErrorsByChart((prev) => ({ ...prev, [chart.id]: formatApiError(e) }));
    } finally {
      setLoadingIds((s) => {
        const next = new Set(s);
        next.delete(chart.id);
        return next;
      });
    }
  };

  const handleRefreshAll = async () => {
    for (const c of dashboard.charts) {
      await runChart(c);
    }
    addLog("info", `Refreshed ${dashboard.charts.length} chart(s) in "${dashboard.name}".`);
  };

  const handleAddChart = () => {
    const defaultConn =
      connections.find((c) => c.id === tab.connectionId) ?? connections[0];
    const newChart: ChartCardConfig = {
      id: makeId(),
      title: `Chart #${dashboard.charts.length + 1}`,
      chartType: "bar",
      connectionId: defaultConn?.id ?? "",
      database: tab.database ?? defaultConn?.database ?? null,
      savedQueryPath: null,
      sql: "SELECT 'Jan' AS month, 120 AS sales, 80 AS profit\nUNION ALL SELECT 'Feb', 180, 110\nUNION ALL SELECT 'Mar', 240, 155;",
      xColumn: "month",
      yColumns: ["sales", "profit"],
      seriesColumn: null,
      colSpan: 1,
    };
    setDashboard((d) => ({ ...d, charts: [...d.charts, newChart] }));
    setEditingChartId(newChart.id);
  };

  const handleSaveDashboard = async () => {
    try {
      const saved = await api.saveDashboard(dashboard);
      setDashboard(saved);
      await refreshDashboards();
      addLog("success", `Saved dashboard "${saved.name}" to workspace/charts/.`);
    } catch (e) {
      addLog("error", formatApiError(e));
    }
  };

  const exportChartSvg = async (chart: ChartCardConfig) => {
    const rs = resultsByChart[chart.id];
    if (!rs) return;
    try {
      const svg = buildChartSvgString(chart, rs);
      const savedPath = await exportSvgNative(svg, chart.title || "chart");
      if (savedPath) {
        addLog("success", `Exported chart SVG to ${savedPath}`);
      }
    } catch (e) {
      addLog("error", formatApiError(e));
    }
  };

  const exportChartPng = async (chart: ChartCardConfig) => {
    const rs = resultsByChart[chart.id];
    if (!rs) return;
    try {
      const svg = buildChartSvgString(chart, rs);
      const savedPath = await exportPngNative(svg, chart.title || "chart");
      if (savedPath) {
        addLog("success", `Exported chart PNG to ${savedPath}`);
      }
    } catch (e) {
      addLog("error", formatApiError(e));
    }
  };

  const editingChart =
    dashboard.charts.find((c) => c.id === editingChartId) ?? null;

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
    () => [
      { value: "", label: "-- Custom SQL --" },
      ...savedQueries.map((q) => ({
        value: q.path,
        label: q.folder ? `${q.folder}/${q.name}` : q.name,
        keywords: [q.name, q.folder ?? "", q.path],
      })),
    ],
    [savedQueries]
  );

  const editingResult = editingChart ? resultsByChart[editingChart.id] : undefined;
  const xColumnOptions: ComboboxOption[] = useMemo(
    () =>
      (editingResult?.columns ?? []).map((c) => ({
        value: c.name,
        label: c.name,
        badge: c.dataType || undefined,
      })),
    [editingResult]
  );

  const updateChart = (id: string, patch: Partial<ChartCardConfig>) => {
    setDashboard((d) => ({
      ...d,
      charts: d.charts.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
  };

  return (
    <div className="h-full flex flex-col bg-[var(--surface-canvas)] text-xs text-[var(--text-primary)] overflow-hidden">
      {/* Top Bar */}
      <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2">
          <BarChart3 className="size-4 text-[var(--accent-text)]" />
          <Input
            inputSize="sm"
            value={dashboard.name}
            onChange={(e) => setDashboard((d) => ({ ...d, name: e.target.value }))}
            className="w-56 font-semibold"
          />
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={handleAddChart}
          >
            <Plus /> Add Chart
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleRefreshAll}
            disabled={dashboard.charts.length === 0}
          >
            <RefreshCw /> Refresh All
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleSaveDashboard}
          >
            <Save /> Save
          </Button>
          <Button
            type="button"
            variant={showDrawer ? "secondary" : "outline"}
            size="sm"
            onClick={() => setShowDrawer((v) => !v)}
          >
            <FolderOpen /> Dashboards ({dashboards.length})
          </Button>
        </div>
      </div>

      {/* Main Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Saved Dashboards Drawer */}
        {showDrawer && (
          <div className="w-60 border-r border-[var(--border-subtle)] bg-[var(--surface-panel)] p-2.5 overflow-y-auto shrink-0 space-y-2">
            <div className="flex items-center justify-between font-semibold text-[var(--text-primary)]">
              <span>Saved Dashboards</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Close dashboards drawer"
                onClick={() => setShowDrawer(false)}
              >
                <X />
              </Button>
            </div>
            {dashboards.length === 0 ? (
              <EmptyState
                compact
                title="No saved dashboards"
                description="Save your current dashboard to reuse it later."
              />
            ) : (
              dashboards.map((d) => (
                <Card
                  key={d.id}
                  className="p-2 flex items-center justify-between gap-1 hover:bg-[var(--surface-hover)] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setDashboard(d);
                      setShowDrawer(false);
                      setEditingChartId(null);
                    }}
                    className="text-left flex-1 min-w-0 cursor-pointer"
                  >
                    <div className="font-semibold truncate text-[var(--text-primary)]">
                      {d.name}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {d.charts.length} chart(s)
                    </div>
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Delete dashboard"
                    onClick={async () => {
                      await api.deleteDashboard(d.id);
                      refreshDashboards();
                    }}
                    className="text-[var(--text-muted)] hover:text-[var(--status-danger-text)]"
                  >
                    <Trash2 />
                  </Button>
                </Card>
              ))
            )}
          </div>
        )}

        {/* Chart Grid */}
        <div className="flex-1 overflow-y-auto p-4 bg-[var(--surface-canvas)]">
          {dashboard.charts.length === 0 ? (
            <EmptyState
              icon={<BarChart3 />}
              title="Multi-Chart Analytics Dashboard"
              description="Bind SQL queries to Bar, Line, Area, Pie/Donut, Scatter, or KPI visualizations."
              action={
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onClick={handleAddChart}
                >
                  <Plus /> Add Chart
                </Button>
              }
              className="h-full"
            />
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {dashboard.charts.map((chart) => {
                const rs = resultsByChart[chart.id];
                const err = errorsByChart[chart.id];
                const isBusy = loadingIds.has(chart.id);
                const svgHtml = rs ? buildChartSvgString(chart, rs) : null;
                return (
                  <Card
                    key={chart.id}
                    className={`overflow-hidden flex flex-col ${
                      editingChartId === chart.id
                        ? "border-[var(--accent-border)] ring-1 ring-[var(--accent)]/40"
                        : ""
                    } ${chart.colSpan === 2 ? "xl:col-span-2" : ""}`}
                  >
                    <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)]/70 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold truncate text-[var(--text-primary)]">
                          {chart.title}
                        </span>
                        <Badge variant="info" className="uppercase text-[10px]">
                          {chart.chartType.replace("_", " ")}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => runChart(chart)}
                          disabled={isBusy}
                          title="Run Query & Refresh Chart"
                          className="text-[var(--status-success-text)]"
                        >
                          <Play />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => exportChartSvg(chart)}
                          disabled={!rs}
                          title="Export SVG"
                        >
                          <Download />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => exportChartPng(chart)}
                          disabled={!rs}
                          title="Export PNG"
                        >
                          <FileImage />
                        </Button>
                        <Button
                          type="button"
                          variant={editingChartId === chart.id ? "secondary" : "ghost"}
                          size="icon-xs"
                          onClick={() =>
                            setEditingChartId(
                              editingChartId === chart.id ? null : chart.id
                            )
                          }
                          title="Configure Chart"
                          className="text-[var(--status-info-text)]"
                        >
                          <Settings2 />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => {
                            setDashboard((d) => ({
                              ...d,
                              charts: d.charts.filter((c) => c.id !== chart.id),
                            }));
                            if (editingChartId === chart.id) setEditingChartId(null);
                          }}
                          title="Remove Chart"
                          className="text-[var(--text-muted)] hover:text-[var(--status-danger-text)]"
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </div>

                    <div className="p-2 min-h-[260px] flex items-center justify-center bg-[var(--surface-code)]">
                      {err ? (
                        <div className="p-3 text-[var(--status-danger-text)] text-center max-w-md">
                          {err}
                        </div>
                      ) : isBusy ? (
                        <div className="text-[var(--text-secondary)] flex items-center gap-2">
                          <RefreshCw className="size-4 animate-spin" /> Running query...
                        </div>
                      ) : svgHtml ? (
                        <div
                          className="w-full"
                          dangerouslySetInnerHTML={{ __html: svgHtml }}
                        />
                      ) : (
                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          onClick={() => runChart(chart)}
                        >
                          <Play className="fill-current" /> Run Query to Render Chart
                        </Button>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Chart Config Inspector */}
        {editingChart && (
          <div className="w-80 border-l border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5 overflow-y-auto shrink-0 space-y-3">
            <div className="flex items-center justify-between font-semibold text-sm text-[var(--text-primary)]">
              <span>Chart Settings</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Close chart settings"
                onClick={() => setEditingChartId(null)}
              >
                <X />
              </Button>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="chart-title">Title</Label>
              <Input
                id="chart-title"
                inputSize="sm"
                value={editingChart.title}
                onChange={(e) => updateChart(editingChart.id, { title: e.target.value })}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label>Chart Type</Label>
                <Select
                  value={editingChart.chartType}
                  onValueChange={(val) =>
                    updateChart(editingChart.id, {
                      chartType: val as ChartType,
                    })
                  }
                >
                  <SelectTrigger size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="bar">Bar</SelectItem>
                    <SelectItem value="stacked_bar">Stacked Bar</SelectItem>
                    <SelectItem value="line">Line</SelectItem>
                    <SelectItem value="area">Area</SelectItem>
                    <SelectItem value="pie">Pie</SelectItem>
                    <SelectItem value="donut">Donut</SelectItem>
                    <SelectItem value="scatter">Scatter</SelectItem>
                    <SelectItem value="kpi">KPI Card</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Card Width</Label>
                <Select
                  value={String(editingChart.colSpan)}
                  onValueChange={(val) =>
                    updateChart(editingChart.id, { colSpan: Number(val) })
                  }
                >
                  <SelectTrigger size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">Half Width (1 col)</SelectItem>
                    <SelectItem value="2">Full Width (2 cols)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Connection</Label>
              <Combobox
                size="sm"
                options={connectionOptions}
                value={editingChart.connectionId}
                onValueChange={(val) =>
                  updateChart(editingChart.id, { connectionId: val })
                }
                placeholder="Select connection..."
                searchPlaceholder="Search connections..."
                emptyText="No connections found."
              />
            </div>

            <div className="space-y-1.5">
              <Label>Bind Saved Query (Optional)</Label>
              <Combobox
                size="sm"
                options={savedQueryOptions}
                value={editingChart.savedQueryPath ?? ""}
                onValueChange={(val) => {
                  if (!val) {
                    updateChart(editingChart.id, { savedQueryPath: null });
                    return;
                  }
                  const sq = savedQueries.find((q) => q.path === val);
                  if (sq) {
                    updateChart(editingChart.id, {
                      savedQueryPath: sq.path,
                      sql: sq.sql,
                      title: sq.name,
                    });
                  }
                }}
                placeholder="-- Custom SQL --"
                searchPlaceholder="Search saved queries..."
                emptyText="No saved queries."
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="chart-sql">SQL Query</Label>
              <Textarea
                id="chart-sql"
                rows={5}
                mono
                value={editingChart.sql}
                onChange={(e) => updateChart(editingChart.id, { sql: e.target.value })}
                className="bg-[var(--surface-code)] text-xs"
              />
            </div>

            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => runChart(editingChart)}
              className="w-full"
            >
              <Play className="fill-current" /> Execute &amp; Preview
            </Button>

            {/* Axis mapping */}
            {editingResult && (
              <div className="space-y-2.5 pt-2.5 border-t border-[var(--border-subtle)]">
                <div className="space-y-1.5">
                  <Label>X-Axis / Category Column</Label>
                  <Combobox
                    size="sm"
                    options={xColumnOptions}
                    value={editingChart.xColumn}
                    onValueChange={(val) =>
                      updateChart(editingChart.id, { xColumn: val })
                    }
                    placeholder="Select X column..."
                    searchPlaceholder="Search columns..."
                    emptyText="No columns."
                  />
                </div>

                <div className="space-y-1.5">
                  <Label>Y-Axis / Value Series</Label>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto p-2 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--surface-card)]">
                    {editingResult.columns.map((c) => {
                      const checked = editingChart.yColumns.includes(c.name);
                      return (
                        <label
                          key={c.name}
                          className="flex items-center gap-2 cursor-pointer font-mono text-xs text-[var(--text-primary)] select-none"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(v) => {
                              const next =
                                v === true
                                  ? [...editingChart.yColumns, c.name]
                                  : editingChart.yColumns.filter((y) => y !== c.name);
                              updateChart(editingChart.id, { yColumns: next });
                            }}
                          />
                          <span className="truncate">{c.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
