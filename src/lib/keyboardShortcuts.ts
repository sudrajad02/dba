type GuardedKeyboardEvent = KeyboardEvent & {
  __dbaBrowserGuard?: boolean;
};

/**
 * Prevents the WebView's default browser action (e.g. full-page reload on F5/Ctrl+R
 * or DevTools inspector on Ctrl+Shift+C) without blocking downstream app-level
 * window keydown handlers that check `isShortcutHandled(e)`.
 */
export function preventBrowserDefaultOnly(e: KeyboardEvent): void {
  if (!e.defaultPrevented) {
    e.preventDefault();
    (e as GuardedKeyboardEvent).__dbaBrowserGuard = true;
  }
}

/**
 * Returns true if an app/component handler has already consumed this keyboard event.
 * Ignores browser-default-only guards set by `preventBrowserDefaultOnly`.
 */
export function isShortcutHandled(e: KeyboardEvent): boolean {
  return e.defaultPrevented && !(e as GuardedKeyboardEvent).__dbaBrowserGuard;
}

/**
 * Marks a keyboard event as consumed by an app/component shortcut handler.
 */
export function markShortcutHandled(e: KeyboardEvent): void {
  e.preventDefault();
  (e as GuardedKeyboardEvent).__dbaBrowserGuard = false;
}
