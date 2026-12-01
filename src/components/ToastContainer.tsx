import React from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { useWorkbenchStore } from "../store/useWorkbenchStore";

export const ToastContainer: React.FC = () => {
  const toasts = useWorkbenchStore((s) => s.toasts);
  const dismissToast = useWorkbenchStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-md pointer-events-none">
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
            className={`pointer-events-auto relative overflow-hidden flex items-start gap-2.5 pl-3.5 pr-3 py-2.5 rounded-[var(--radius-lg)] border shadow-[var(--shadow-popover)] text-xs text-[var(--text-primary)] animate-in fade-in-0 slide-in-from-bottom-2 duration-150 ${tone}`}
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
