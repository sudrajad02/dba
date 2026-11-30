import React, { useEffect } from "react";
import { Keyboard, X } from "lucide-react";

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
      { keys: ["Ctrl", "I"], label: "Toggle Information Pane" },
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
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-md border border-[var(--border-strong)] bg-[var(--surface-panel)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 font-semibold text-sm text-zinc-900 dark:text-zinc-100">
            <Keyboard className="w-4 h-4 text-indigo-400" />
            <span>Keyboard Shortcuts</span>
          </div>
          <button
            onClick={onClose}
            title="Close (Esc)"
            className="p-1 rounded hover:bg-[var(--surface-hover)] text-zinc-400 hover:text-zinc-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {SHORTCUT_GROUPS.map((group) => (
            <div
              key={group.title}
              className="rounded border border-[var(--border-subtle)] bg-[var(--surface-canvas)] p-3 space-y-2"
            >
              <div className="font-semibold text-[0.78rem] text-indigo-500 dark:text-indigo-400 uppercase tracking-wide">
                {group.title}
              </div>
              <div className="space-y-1.5">
                {group.items.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-2 py-0.5"
                  >
                    <span className="text-zinc-700 dark:text-zinc-300">{item.label}</span>
                    <span className="flex items-center gap-0.5 shrink-0">
                      {item.keys.map((k, idx) =>
                        k === "/" ? (
                          <span key={idx} className="text-zinc-500 px-0.5">
                            /
                          </span>
                        ) : (
                          <kbd
                            key={idx}
                            className="px-1.5 py-0.5 rounded bg-[var(--surface-elevated)] border border-[var(--border-strong)] font-mono text-[0.68rem] text-zinc-800 dark:text-zinc-200"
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
        </div>

        <div className="px-4 py-2 border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)] flex items-center justify-between text-[0.72rem] text-zinc-500 shrink-0">
          <span>Tip: On macOS, use Cmd instead of Ctrl.</span>
          <button
            onClick={onClose}
            className="h-6 px-3 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-medium"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
