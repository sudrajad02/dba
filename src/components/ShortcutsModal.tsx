import React from "react";
import { Keyboard } from "lucide-react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui";

interface ShortcutItem {
  keys: string[];
  label: string;
}

interface ShortcutGroup {
  title: string;
  items: ShortcutItem[];
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "Global & Tabs",
    items: [
      { keys: ["Ctrl", "K"], label: "Quick Jump / Command Palette" },
      { keys: ["Ctrl", "T"], label: "New SQL Query Tab" },
      { keys: ["Ctrl", "W"], label: "Close Active Tab" },
      { keys: ["Ctrl", "Shift", "W"], label: "Close All Tabs" },
      { keys: ["Ctrl", "Tab"], label: "Next Tab" },
      { keys: ["Ctrl", "Shift", "Tab"], label: "Previous Tab" },
      { keys: ["Ctrl", "1–9"], label: "Jump to Tab 1–9 (9 = Last)" },
      { keys: ["Ctrl", "/"], label: "Show Keyboard Shortcuts" },
    ],
  },
  {
    title: "Panels & Search",
    items: [
      { keys: ["Ctrl", "F"], label: "Find / Filter in Active View" },
      { keys: ["Ctrl", "Shift", "E"], label: "Focus Sidebar Explorer Search" },
      { keys: ["Ctrl", "B"], label: "Toggle Navigation Sidebar" },
      { keys: ["Ctrl", "I"], label: "Toggle Object Inspector" },
      { keys: ["Ctrl", "J"], label: "Toggle Console / History Drawer (also Ctrl+`)" },
      { keys: ["Esc"], label: "Close Modal / Clear or Blur Search" },
    ],
  },
  {
    title: "SQL & MongoDB Query Editor",
    items: [
      { keys: ["Ctrl", "Enter"], label: "Run Query / Selected Text (also Ctrl+R)" },
      { keys: ["Ctrl", "Shift", "Enter"], label: "Run Current Statement at Cursor" },
      { keys: ["Ctrl", "Shift", "R"], label: "Run Selected Query Only" },
      { keys: ["Ctrl", "Shift", "F"], label: "Format SQL / JSON" },
      { keys: ["Ctrl", "S"], label: "Save Query" },
      { keys: ["Esc"], label: "Cancel Running Query (also Ctrl+.)" },
    ],
  },
  {
    title: "Data Grid, Objects & Designers",
    items: [
      { keys: ["F5"], label: "Refresh Data / Objects / Table Metadata (also Ctrl+R)" },
      { keys: ["Ctrl", "S"], label: "Apply Staged Changes / Save DDL" },
      { keys: ["Ctrl", "C"], label: "Copy Selected Cells / Object" },
      { keys: ["Ctrl", "V"], label: "Paste Copied Object (Objects Browser)" },
      { keys: ["Ctrl", "Shift", "N"], label: "Set Active Cell to NULL (Data Grid)" },
      { keys: ["Ctrl", "+", "/", "-", "/", "0"], label: "Zoom In / Out / Reset (ER Diagram)" },
    ],
  },
];

export const ShortcutsModal: React.FC<{
  open: boolean;
  onClose: () => void;
}> = ({ open, onClose }) => {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
            <span>Keyboard Shortcuts</span>
          </DialogTitle>
        </DialogHeader>

        <DialogBody className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
          {SHORTCUT_GROUPS.map((group) => (
            <div
              key={group.title}
              className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3 space-y-2"
            >
              <div className="font-semibold text-[0.72rem] text-[var(--accent-text)] uppercase tracking-wider">
                {group.title}
              </div>
              <div className="space-y-1.5">
                {group.items.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-2 py-0.5"
                  >
                    <span className="text-[var(--text-secondary)]">{item.label}</span>
                    <span className="flex items-center gap-0.5 shrink-0">
                      {item.keys.map((k, idx) =>
                        k === "/" ? (
                          <span key={idx} className="text-[var(--text-muted)] px-0.5">
                            /
                          </span>
                        ) : (
                          <kbd
                            key={idx}
                            className="px-1.5 py-0.5 rounded-[var(--radius-xs)] bg-[var(--surface-card)] border border-[var(--border-default)] font-mono text-[0.68rem] text-[var(--text-primary)]"
                          >
                            {k}
                          </kbd>
                        )
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </DialogBody>

        <DialogFooter className="justify-between">
          <span className="text-[0.72rem] text-[var(--text-muted)]">
            Tip: On macOS, use Cmd instead of Ctrl.
          </span>
          <Button size="sm" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
