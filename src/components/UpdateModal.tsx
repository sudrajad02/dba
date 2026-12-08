import React from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Progress,
} from "@/components/ui";
import { formatBytes } from "../lib/updater";
import { useWorkbenchStore } from "../store/useWorkbenchStore";

export const UpdateModal: React.FC = () => {
  const {
    updateModalOpen,
    setUpdateModalOpen,
    updateStatus,
    availableUpdate,
    updateProgress,
    updateError,
    appVersion,
    checkForUpdates,
    installAvailableUpdate,
    skipAvailableUpdate,
    relaunchAppForUpdate,
  } = useWorkbenchStore();

  const isBusy =
    updateStatus === "checking" ||
    updateStatus === "downloading" ||
    updateStatus === "installing";

  const releaseDateLabel = availableUpdate?.date
    ? (() => {
        const parsed = new Date(availableUpdate.date);
        return Number.isNaN(parsed.getTime())
          ? availableUpdate.date
          : parsed.toLocaleDateString(undefined, {
              year: "numeric",
              month: "short",
              day: "numeric",
            });
      })()
    : null;

  return (
    <Dialog
      open={updateModalOpen}
      onOpenChange={(next) => {
        if (!next && !isBusy) {
          setUpdateModalOpen(false);
        }
      }}
    >
      <DialogContent className="max-w-lg" showCloseButton={!isBusy}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
            <span>Software Update</span>
          </DialogTitle>
          <DialogDescription>
            Installed version: <span className="font-mono">v{appVersion}</span>
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-3 text-xs">
          {updateStatus === "checking" && (
            <div className="flex items-center gap-3 py-4 text-[var(--text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-text)] shrink-0" />
              <span>Checking GitHub Releases for a newer version of DBa...</span>
            </div>
          )}

          {updateStatus === "up_to_date" && (
            <div className="rounded-[var(--radius-md)] border border-[var(--status-success)]/30 bg-[var(--status-success-subtle)] px-3.5 py-3 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[var(--status-success-text)] shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-medium text-[var(--status-success-text)]">
                  DBa is up to date
                </div>
                <div className="text-[var(--text-secondary)]">
                  You are running the latest available version (v{appVersion}).
                </div>
              </div>
            </div>
          )}

          {updateStatus === "available" && availableUpdate && (
            <div className="space-y-3">
              <div className="rounded-[var(--radius-md)] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-mono text-xs">
                  <span className="text-[var(--text-secondary)]">
                    v{availableUpdate.currentVersion}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                  <span className="font-semibold text-[var(--accent-text)]">
                    v{availableUpdate.version}
                  </span>
                </div>
                {releaseDateLabel && (
                  <span className="text-[0.7rem] text-[var(--text-muted)]">
                    {releaseDateLabel}
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="font-medium text-[var(--text-secondary)]">
                  Release Notes
                </div>
                <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3 max-h-56 overflow-y-auto whitespace-pre-wrap text-[var(--text-primary)] leading-relaxed">
                  {availableUpdate.body?.trim() ||
                    "Includes stability, security, and performance improvements."}
                </div>
              </div>
            </div>
          )}

          {(updateStatus === "downloading" || updateStatus === "installing") && (
            <div className="space-y-2.5 py-2">
              <div className="flex items-center justify-between text-[var(--text-secondary)]">
                <span className="flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-text)]" />
                  {updateStatus === "installing"
                    ? "Verifying signature and installing update..."
                    : `Downloading DBa v${availableUpdate?.version ?? ""}...`}
                </span>
                <span className="font-mono tabular-nums text-[var(--text-primary)]">
                  {updateProgress?.percent !== null && updateProgress?.percent !== undefined
                    ? `${updateProgress.percent}%`
                    : ""}
                </span>
              </div>
              <Progress value={updateProgress?.percent ?? 0} />
              {updateProgress && (
                <div className="text-[0.7rem] font-mono text-[var(--text-muted)] text-right tabular-nums">
                  {formatBytes(updateProgress.downloadedBytes)}
                  {updateProgress.totalBytes
                    ? ` / ${formatBytes(updateProgress.totalBytes)}`
                    : ""}
                </div>
              )}
            </div>
          )}

          {updateStatus === "ready_to_restart" && (
            <div className="rounded-[var(--radius-md)] border border-[var(--status-success)]/30 bg-[var(--status-success-subtle)] px-3.5 py-3 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[var(--status-success-text)] shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-medium text-[var(--status-success-text)]">
                  Update installed
                </div>
                <div className="text-[var(--text-secondary)]">
                  Restart DBa to finish applying version v
                  {availableUpdate?.version ?? "latest"}.
                </div>
              </div>
            </div>
          )}

          {updateStatus === "error" && (
            <div className="rounded-[var(--radius-md)] border border-[var(--status-danger)]/35 bg-[var(--status-danger-subtle)] px-3.5 py-3 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-[var(--status-danger-text)] shrink-0 mt-0.5" />
              <div className="space-y-0.5 min-w-0">
                <div className="font-medium text-[var(--status-danger-text)]">
                  Update check failed
                </div>
                <div className="text-[var(--text-secondary)] break-words">
                  {updateError || "An unknown error occurred while checking for updates."}
                </div>
              </div>
            </div>
          )}
        </DialogBody>

        <DialogFooter className="justify-between">
          <div>
            {updateStatus === "available" && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={skipAvailableUpdate}
              >
                Skip This Version
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {updateStatus === "available" && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setUpdateModalOpen(false)}
                >
                  Later
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void installAvailableUpdate()}
                >
                  <Download className="w-3.5 h-3.5" />
                  Download &amp; Install
                </Button>
              </>
            )}

            {updateStatus === "ready_to_restart" && (
              <Button
                type="button"
                size="sm"
                onClick={() => void relaunchAppForUpdate()}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Restart DBa Now
              </Button>
            )}

            {(updateStatus === "up_to_date" ||
              updateStatus === "error" ||
              updateStatus === "idle") && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void checkForUpdates(false)}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Check Again
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setUpdateModalOpen(false)}
                >
                  Close
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
