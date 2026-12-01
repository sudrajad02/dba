import React, { useLayoutEffect, useState } from "react";
import {
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@/components/ui";

export interface InputPromptModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  label: string;
  initialValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  checkboxLabel?: string;
  initialCheckbox?: boolean;
  onClose: () => void;
  onSubmit: (value: string, checked: boolean) => Promise<void> | void;
}

export const InputPromptModal: React.FC<InputPromptModalProps> = ({
  open,
  title,
  subtitle,
  label,
  initialValue = "",
  placeholder = "",
  confirmLabel = "Confirm",
  checkboxLabel,
  initialCheckbox = true,
  onClose,
  onSubmit,
}) => {
  const [value, setValue] = useState(initialValue);
  const [checked, setChecked] = useState(initialCheckbox);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    if (open) {
      setValue(initialValue);
      setChecked(initialCheckbox);
      setSubmitting(false);
      setError(null);
    }
  }, [open, initialValue, initialCheckbox]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) {
      setError(`${label} is required.`);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(trimmed, checked);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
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
            <DialogTitle className="truncate">{title}</DialogTitle>
            {subtitle && (
              <DialogDescription className="truncate">{subtitle}</DialogDescription>
            )}
          </DialogHeader>

          <DialogBody className="space-y-3 text-xs">
            <div className="space-y-1.5">
              <Label htmlFor="input-prompt-field">{label}</Label>
              <Input
                id="input-prompt-field"
                autoFocus
                mono
                inputSize="md"
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  setError(null);
                }}
                placeholder={placeholder}
              />
            </div>

            {checkboxLabel && (
              <label className="flex items-center gap-2 text-[var(--text-primary)] cursor-pointer select-none">
                <Checkbox
                  checked={checked}
                  onCheckedChange={(v) => setChecked(v === true)}
                />
                <span>{checkboxLabel}</span>
              </label>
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
              size="md"
              loading={submitting}
              disabled={!value.trim()}
            >
              {submitting ? "Working..." : confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
