import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, FileCode2, Folder, Save } from "lucide-react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@/components/ui";
import { validateQueryName } from "../lib/savedQueries";

export interface SaveQueryModalProps {
  open: boolean;
  mode: "save" | "save_as" | "rename" | "duplicate";
  initialName: string;
  extension: ".sql" | ".mongodb.json" | ".redis";
  connectionName?: string | null;
  databaseName?: string | null;
  existingNames: string[];
  allowOverwrite?: boolean;
  onClose: () => void;
  onSubmit: (cleanName: string) => Promise<void>;
}

export const SaveQueryModal: React.FC<SaveQueryModalProps> = ({
  open,
  mode,
  initialName,
  extension,
  connectionName,
  databaseName,
  existingNames,
  allowOverwrite = true,
  onClose,
  onSubmit,
}) => {
  const [name, setName] = useState(initialName);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const stripped = initialName
      .replace(/\.mongodb\.json$/i, "")
      .replace(/\.redis$/i, "")
      .replace(/\.sql$/i, "");
    setName(stripped);
    setError(null);
    setSubmitting(false);
    setConfirmOverwrite(false);
    window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
  }, [open, initialName]);

  const normalizedName = useMemo(
    () =>
      name
        .trim()
        .replace(/\.mongodb\.json$/i, "")
        .replace(/\.redis$/i, "")
        .replace(/\.sql$/i, "")
        .trim(),
    [name]
  );

  const validationError = useMemo(() => validateQueryName(name), [name]);

  const alreadyExists = useMemo(() => {
    if (!normalizedName) return false;
    const lower = normalizedName.toLowerCase();
    return existingNames.some((n) => n.toLowerCase() === lower);
  }, [normalizedName, existingNames]);

  const title =
    mode === "save_as"
      ? "Save Query As"
      : mode === "rename"
      ? "Rename Saved Query"
      : mode === "duplicate"
      ? "Duplicate Saved Query"
      : "Save Query";

  const submitLabel =
    mode === "rename"
      ? "Rename"
      : mode === "duplicate"
      ? "Duplicate"
      : alreadyExists && allowOverwrite
      ? "Overwrite & Save"
      : "Save Query";

  const locationLabel = connectionName
    ? databaseName
      ? `${connectionName} / ${databaseName}`
      : connectionName
    : "Global Saved Queries";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (validationError) {
      setError(validationError);
      return;
    }
    if (alreadyExists && !allowOverwrite) {
      setError(`A query named "${normalizedName}${extension}" already exists here.`);
      return;
    }
    if (alreadyExists && allowOverwrite && !confirmOverwrite) {
      setConfirmOverwrite(true);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(normalizedName);
      onClose();
    } catch (err) {
      setError(typeof err === "string" ? err : err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !submitting) onClose();
      }}
    >
      <DialogContent className="max-w-md">
        <form onSubmit={handleSubmit} className="flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
              <span>{title}</span>
            </DialogTitle>
          </DialogHeader>

          <DialogBody className="space-y-3 text-xs">
            {/* Location preview */}
            <div className="flex items-center gap-2 px-2.5 py-2 rounded-[var(--radius-md)] bg-[var(--surface-panel)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
              <Folder className="w-3.5 h-3.5 text-[var(--status-info-text)] shrink-0" />
              <span className="truncate font-medium">{locationLabel}</span>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="save-query-name">Query Name</Label>
              <div className="flex items-center">
                <Input
                  id="save-query-name"
                  ref={inputRef}
                  mono
                  inputSize="md"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setError(null);
                    setConfirmOverwrite(false);
                  }}
                  placeholder={extension === ".mongodb.json" ? "active_users" : "report_monthly"}
                  className="rounded-r-none border-r-0 flex-1"
                />
                <span className="h-8 px-2.5 flex items-center rounded-r-[var(--radius-sm)] bg-[var(--surface-elevated)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-muted)] select-none">
                  {extension}
                </span>
              </div>
            </div>

            {alreadyExists && allowOverwrite && (
              <div className="rounded-[var(--radius-md)] border border-[var(--status-warning)]/35 bg-[var(--status-warning-subtle)] px-3 py-2 text-[var(--status-warning-text)] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <strong>
                    {normalizedName}
                    {extension}
                  </strong>{" "}
                  already exists in this location.
                  {confirmOverwrite
                    ? " Click Overwrite & Save again to confirm replacing it."
                    : " Submitting will overwrite the existing file."}
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-[var(--radius-md)] border border-[var(--status-danger)]/35 bg-[var(--status-danger-subtle)] px-3 py-2 text-[var(--status-danger-text)]">
                {error}
              </div>
            )}
          </DialogBody>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="md"
              disabled={submitting}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant={alreadyExists && allowOverwrite ? "destructive" : "default"}
              size="md"
              loading={submitting}
              disabled={!normalizedName}
            >
              <Save className="w-3.5 h-3.5" />
              {submitting ? "Saving..." : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
