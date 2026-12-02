import React, { useEffect, useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import { useWorkbenchStore } from "../store/useWorkbenchStore";

export const ToastContainer: React.FC = () => {
  const toasts = useWorkbenchStore((s) => s.toasts);
  const activities = useWorkbenchStore((s) => s.activities);
  const dismissToast = useWorkbenchStore((s) => s.dismissToast);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (activities.length === 0) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [activities.length]);

  if (toasts.length === 0 && activities.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-md pointer-events-none">
      {activities.map((a) => {
        const elapsedSec = Math.max(0, Math.floor((now - a.startedAt) / 1000));
        return (
          <div
            key={a.id}
            role="status"
            aria-live="polite"
            className="pointer-events-auto relative overflow-hidden flex items-center gap-2.5 pl-3.5 pr-3 py-2.5 rounded-[var(--radius-lg)] border border-[var(--accent-border)] bg-[var(--surface-card)] shadow-[var(--shadow-popover)] text-xs text-[var(--text-primary)]"
          >
            <div className="absolute inset-y-0 left-0 w-1 bg-[var(--accent)]" />
            <Loader2 className="w-4 h-4 text-[var(--accent-text)] animate-spin shrink-0" />
            <div className="flex-1 min-w-0 break-words leading-snug font-medium">
              {a.label}
            </div>
            {elapsedSec >= 1 && (
              <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                {elapsedSec}s
              </span>
            )}
            <div className="absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-[var(--accent-subtle)]">
              <div className="h-full bg-[var(--accent)] dba-activity-bar" />
            </div>
          </div>
        );
      })}
      {toasts.map((t) => {
        const tone =
          t.level === "error"
            ? "border-[var(--status-danger)]/35 bg-[var(--surface-card)]"
            : t.level === "warn"
            ? "border-[var(--status-warning)]/35 bg-[var(--surface-card)]"
            : t.level === "success"
            ? "border-[var(--status-success)]/35 bg-[var(--surface-card)]"
            : "border-[var(--border-default)] bg-[var(--surface-card)]";

        const strip =
          t.level === "error"
            ? "bg-[var(--status-danger)]"
            : t.level === "warn"
            ? "bg-[var(--status-warning)]"
            : t.level === "success"
            ? "bg-[var(--status-success)]"
            : "bg-[var(--status-info)]";

        return (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto relative overflow-hidden flex items-start gap-2.5 pl-3.5 pr-3 py-2.5 rounded-[var(--radius-lg)] border shadow-[var(--shadow-popover)] text-xs text-[var(--text-primary)] dba-toast-in ${tone}`}
          >
            <div className={`absolute inset-y-0 left-0 w-1 ${strip}`} />
            {t.level === "error" ? (
              <AlertCircle className="w-4 h-4 text-[var(--status-danger-text)] shrink-0 mt-0.5" />
            ) : t.level === "warn" ? (
              <AlertTriangle className="w-4 h-4 text-[var(--status-warning-text)] shrink-0 mt-0.5" />
            ) : t.level === "success" ? (
              <CheckCircle2 className="w-4 h-4 text-[var(--status-success-text)] shrink-0 mt-0.5" />
            ) : (
              <Info className="w-4 h-4 text-[var(--status-info-text)] shrink-0 mt-0.5" />
            )}
            <div className="flex-1 min-w-0 break-words leading-snug">{t.message}</div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="p-0.5 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] transition-colors shrink-0 cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
