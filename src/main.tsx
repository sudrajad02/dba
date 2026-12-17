import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { preventBrowserDefaultOnly } from "./lib/keyboardShortcuts";
import App from "./App";
import "./index.css";

if (import.meta.env.PROD) {
  // Disable default WebView browser context menu (Back/Forward/Stop/Reload/Inspect)
  // in production desktop builds while keeping Cut/Copy/Paste on editable fields
  // and preserving all custom app context menus.
  window.addEventListener("contextmenu", (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, [contenteditable="true"]')) {
      return;
    }
    e.preventDefault();
  });

  // Disable browser DevTools, View Source, history navigation, and accidental full-page reload
  // in production builds (tab-level F5/Ctrl+R refresh handlers still execute normally).
  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;

    const isDevToolsShortcut =
      e.key === "F12" ||
      (mod && e.shiftKey && (key === "i" || key === "j")) ||
      (e.metaKey && e.altKey && (key === "i" || key === "j" || key === "c" || key === "u")) ||
      (mod && key === "u") ||
      (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight"));

    const isAppOverridableBrowserShortcut =
      e.key === "F5" ||
      (mod && key === "r") ||
      (mod && e.shiftKey && key === "c");

    if (isDevToolsShortcut) {
      e.preventDefault();
    } else if (isAppOverridableBrowserShortcut) {
      preventBrowserDefaultOnly(e);
    }
  });
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary variant="app">
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);

// Reveal the initially-hidden Tauri window only after the first rendered frame
// to eliminate blank/black startup flashes on Linux WebKit2GTK.
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    try {
      const win = getCurrentWindow();
      void win.show().then(() => win.setFocus()).catch(() => {});
    } catch {
      // Running outside Tauri (e.g. plain browser dev)
    }
  });
});
