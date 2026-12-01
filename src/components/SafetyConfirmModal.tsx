import React from "react";
import { ShieldAlert } from "lucide-react";
import {
  Button,
  CodePreview,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui";
import { useWorkbenchStore } from "../store/useWorkbenchStore";

export const SafetyConfirmModal: React.FC = () => {
  const { safetyModal, closeSafetyModal } = useWorkbenchStore();

  const open = Boolean(safetyModal?.open);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeSafetyModal();
      }}
    >
      <DialogContent className="max-w-lg border-[var(--status-danger)]/40">
        <DialogHeader className="bg-[var(--status-danger-subtle)] border-b-[var(--status-danger)]/25">
          <DialogTitle className="flex items-center gap-2 text-[var(--status-danger-text)]">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>Production Safety Guard — {safetyModal?.title}</span>
          </DialogTitle>
        </DialogHeader>

        <DialogBody className="space-y-3 text-xs">
          {safetyModal && safetyModal.warnings.length > 0 && (
            <ul className="space-y-1 text-[var(--status-warning-text)] list-disc pl-4">
              {safetyModal.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}

          {safetyModal?.sqlPreview && (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-[var(--text-secondary)]">
                SQL Statement(s) to Execute:
              </div>
              <CodePreview
                code={safetyModal.sqlPreview}
                language="SQL"
                maxHeightClassName="max-h-56"
              />
            </div>
          )}
        </DialogBody>

        <DialogFooter>
          <Button variant="outline" size="md" onClick={closeSafetyModal}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="md"
            onClick={() => {
              if (!safetyModal) return;
              const fn = safetyModal.onConfirm;
              closeSafetyModal();
              fn();
            }}
          >
            Confirm &amp; Execute
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
