import { useEffect, useState } from "react";
import { loader, type Monaco } from "@monaco-editor/react";
import type { ThemeMode } from "../store/useWorkbenchStore";

export type DbaMonacoTheme = "dba-light" | "dba-dark";

let themesRegistered = false;
let registrationPromise: Promise<void> | null = null;

export function registerDbaMonacoThemes(monaco: Monaco): void {
  if (themesRegistered) return;

  monaco.editor.defineTheme("dba-light", {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "6b7280", fontStyle: "italic" },
      { token: "keyword", foreground: "4338ca", fontStyle: "bold" },
      { token: "string", foreground: "047857" },
      { token: "number", foreground: "b45309" },
      { token: "operator", foreground: "4b5563" },
    ],
    colors: {
      "editor.background": "#ffffff",
      "editor.foreground": "#111827",
      "editorGutter.background": "#f7f8fa",
      "editorLineNumber.foreground": "#9ca3af",
      "editorLineNumber.activeForeground": "#4b5563",
      "editor.lineHighlightBackground": "#f3f4f7",
      "editor.selectionBackground": "#4f46e529",
      "editor.inactiveSelectionBackground": "#4f46e517",
      "editorCursor.foreground": "#4f46e5",
      "editorIndentGuide.background1": "#e4e7ec",
      "editorIndentGuide.activeBackground1": "#bcc2cf",
      "editorWidget.background": "#ffffff",
      "editorWidget.border": "#d4d8e1",
      "editorSuggestWidget.background": "#ffffff",
      "editorSuggestWidget.border": "#d4d8e1",
      "editorSuggestWidget.foreground": "#111827",
      "editorSuggestWidget.selectedBackground": "#4f46e524",
      "editorSuggestWidget.selectedForeground": "#111827",
      "editorSuggestWidget.selectedIconForeground": "#4338ca",
      "editorSuggestWidget.highlightForeground": "#4338ca",
      "editorSuggestWidget.focusHighlightForeground": "#4338ca",
    },
  });

  monaco.editor.defineTheme("dba-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "7b8290", fontStyle: "italic" },
      { token: "keyword", foreground: "a5b4fc", fontStyle: "bold" },
      { token: "string", foreground: "34d399" },
      { token: "number", foreground: "fbbf24" },
      { token: "operator", foreground: "a1a7b3" },
    ],
    colors: {
      "editor.background": "#16171a",
      "editor.foreground": "#f3f4f6",
      "editorGutter.background": "#1a1b1f",
      "editorLineNumber.foreground": "#525763",
      "editorLineNumber.activeForeground": "#a1a7b3",
      "editor.lineHighlightBackground": "#1e2025",
      "editor.selectionBackground": "#6366f13d",
      "editor.inactiveSelectionBackground": "#6366f124",
      "editorCursor.foreground": "#6366f1",
      "editorIndentGuide.background1": "#282a30",
      "editorIndentGuide.activeBackground1": "#40444f",
      "editorWidget.background": "#1e2025",
      "editorWidget.border": "#32353d",
      "editorSuggestWidget.background": "#1e2025",
      "editorSuggestWidget.border": "#32353d",
      "editorSuggestWidget.foreground": "#f3f4f6",
      "editorSuggestWidget.selectedBackground": "#6366f129",
      "editorSuggestWidget.selectedForeground": "#f3f4f6",
      "editorSuggestWidget.selectedIconForeground": "#a5b4fc",
      "editorSuggestWidget.highlightForeground": "#a5b4fc",
      "editorSuggestWidget.focusHighlightForeground": "#a5b4fc",
    },
  });

  themesRegistered = true;
}

function ensureMonacoThemesRegistered(): Promise<void> {
  if (themesRegistered) return Promise.resolve();
  if (!registrationPromise) {
    registrationPromise = loader
      .init()
      .then((monaco) => {
        registerDbaMonacoThemes(monaco);
      })
      .catch(() => {
        registrationPromise = null;
      });
  }
  return registrationPromise;
}

function isDarkMode(theme: ThemeMode): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return true;
  }
  return false;
}

export function resolveMonacoTheme(
  theme: ThemeMode,
  useCustom = themesRegistered
): "light" | "vs-dark" | DbaMonacoTheme {
  const dark = isDarkMode(theme);
  if (useCustom) {
    return dark ? "dba-dark" : "dba-light";
  }
  return dark ? "vs-dark" : "light";
}

export function useMonacoTheme(
  theme: ThemeMode
): "light" | "vs-dark" | DbaMonacoTheme {
  const [ready, setReady] = useState<boolean>(themesRegistered);
  const [resolved, setResolved] = useState<
    "light" | "vs-dark" | DbaMonacoTheme
  >(() => resolveMonacoTheme(theme, themesRegistered));

  useEffect(() => {
    let active = true;
    if (!themesRegistered) {
      ensureMonacoThemesRegistered().then(() => {
        if (active && themesRegistered) {
          setReady(true);
        }
      });
    }
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setResolved(resolveMonacoTheme(theme, ready));
    if (
      theme !== "system" ||
      typeof window === "undefined" ||
      !window.matchMedia
    ) {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => {
      setResolved(
        ready
          ? e.matches
            ? "dba-dark"
            : "dba-light"
          : e.matches
            ? "vs-dark"
            : "light"
      );
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme, ready]);

  return resolved;
}
