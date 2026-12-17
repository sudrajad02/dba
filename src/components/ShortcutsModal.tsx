import React, { useMemo, useState } from "react";
import { Keyboard, Search } from "lucide-react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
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
      { keys: ["Ctrl", "Q"], label: "New Query Tab (also Ctrl+T)" },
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
      { keys: ["F6"], label: "Toggle Console Drawer (also Ctrl+J / Ctrl+`)" },
      { keys: ["Esc"], label: "Close Modal / Clear or Blur Search" },
    ],
  },
  {
    title: "Objects & Designers (Navicat-style)",
    items: [
      { keys: ["Ctrl", "D"], label: "Design / Open Object Structure (Table, View, Collection)" },
      { keys: ["Ctrl", "O"], label: "Open Object Data (also Enter)" },
      { keys: ["Ctrl", "N"], label: "New Object / Add Field / New Record" },
      { keys: ["F2"], label: "Rename Selected Object / Edit Cell" },
      { keys: ["Ctrl", "Shift", "D"], label: "Duplicate Table / Saved Query / Row" },
      { keys: ["Del"], label: "Drop Selected Object(s) / Set Cell NULL" },
      { keys: ["Ctrl", "C"], label: "Copy Selected Cells / Object(s) (with headers if col selected)" },
      { keys: ["Ctrl", "Shift", "C"], label: "Copy Selected Cells with Column Headers" },
      { keys: ["Ctrl", "V"], label: "Paste Cells / Multi-cell Block / Copied Object(s)" },
    ],
  },
  {
    title: "SQL, MongoDB & Data Grid",
    items: [
      { keys: ["Ctrl", "Enter"], label: "Run Query / Selected Text (also Ctrl+R)" },
      { keys: ["Ctrl", "Shift", "Enter"], label: "Run Current Statement at Cursor" },
      { keys: ["Ctrl", "Shift", "R"], label: "Run Selected Query Only" },
      { keys: ["Ctrl", "Shift", "F"], label: "Format SQL / JSON" },
      { keys: ["Ctrl", "S"], label: "Save Query / Apply Changes / Save Design" },
      { keys: ["F5"], label: "Refresh Data / Objects / Metadata (also Ctrl+R)" },
      { keys: ["Ctrl", "Del"], label: "Stage / Undo Delete Active Row (Data Grid)" },
      { keys: ["Ctrl", "Shift", "N"], label: "Set Active Cell / Range to NULL (Data Grid)" },
      { keys: ["Esc"], label: "Cancel Running Query (also Ctrl+.)" },
      { keys: ["Ctrl", "+", "or", "-", "or", "0"], label: "Zoom In / Out / Reset (ER Diagram)" },
    ],
  },
];

export const ShortcutsModal: React.FC<{
  open: boolean;
  onClose: () => void;
}> = ({ open, onClose }) => {
  const [search, setSearch] = useState("");

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return SHORTCUT_GROUPS;
    return SHORTCUT_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.keys.join(" ").toLowerCase().includes(q) ||
          group.title.toLowerCase().includes(q)
      ),
    })).filter((group) => group.items.length > 0);
  }, [search]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setSearch("");
          onClose();
        }
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <Keyboard className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
              <span>Keyboard Shortcuts</span>
            </span>
            <div className="relative w-56 font-normal">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter shortcuts..."
                className="h-7 pl-8 text-xs"
              />
            </div>
          </DialogTitle>
        </DialogHeader>

        <DialogBody className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
          {filteredGroups.length === 0 ? (
            <div className="col-span-full py-8 text-center text-[var(--text-muted)]">
              No shortcuts match &ldquo;{search}&rdquo;
            </div>
          ) : (
            filteredGroups.map((group) => (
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
                          k === "or" ? (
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
            ))
          )}
        </DialogBody>

        <DialogFooter className="justify-between">
          <span className="text-[0.72rem] text-[var(--text-muted)]">
            Tip: On macOS, use Cmd instead of Ctrl.
          </span>
          <Button
            size="sm"
            onClick={() => {
              setSearch("");
              onClose();
            }}
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
