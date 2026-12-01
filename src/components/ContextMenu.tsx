import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface ContextMenuProps {
  x: number;
  y: number;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}

const VIEWPORT_PADDING = 8;

const getFocusableItems = (container: HTMLElement | null): HTMLButtonElement[] => {
  if (!container) return [];
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")
  ).filter((el) => el.offsetParent !== null);
};

export const ContextMenu: React.FC<ContextMenuProps> = ({
  x,
  y,
  onClose,
  className = "w-56",
  children,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({
    left: x,
    top: y,
    ready: false,
  });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Vertical: auto-flip upward if overflowing bottom edge
    let top = y;
    if (y + rect.height > vh - VIEWPORT_PADDING) {
      const flippedTop = y - rect.height;
      if (flippedTop >= VIEWPORT_PADDING) {
        top = flippedTop;
      } else {
        top = Math.max(VIEWPORT_PADDING, vh - rect.height - VIEWPORT_PADDING);
      }
    } else if (top < VIEWPORT_PADDING) {
      top = VIEWPORT_PADDING;
    }

    // Horizontal: auto-flip left if overflowing right edge
    let left = x;
    if (x + rect.width > vw - VIEWPORT_PADDING) {
      left = x - rect.width;
    }
    left = Math.max(VIEWPORT_PADDING, Math.min(left, vw - rect.width - VIEWPORT_PADDING));

    setPos({ left, top, ready: true });
  }, [x, y, children]);

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      const items = getFocusableItems(menuRef.current);
      if (items.length === 0) return;

      const activeIdx = items.findIndex((item) => item === document.activeElement);

      if (e.key === "ArrowDown") {
        e.preventDefault();
        const nextIdx = activeIdx < 0 ? 0 : (activeIdx + 1) % items.length;
        items[nextIdx]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prevIdx =
          activeIdx < 0 ? items.length - 1 : (activeIdx - 1 + items.length) % items.length;
        items[prevIdx]?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        items[0]?.focus();
      } else if (e.key === "End") {
        e.preventDefault();
        items[items.length - 1]?.focus();
      } else if (e.key === "Enter" && activeIdx >= 0) {
        e.preventDefault();
        items[activeIdx]?.click();
      }
    };
    const onResize = () => onClose();

    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      style={{
        left: pos.left,
        top: pos.top,
        visibility: pos.ready ? "visible" : "hidden",
      }}
      onContextMenu={(e) => e.preventDefault()}
      className={`fixed z-50 p-1 rounded-[var(--radius-lg)] shadow-[var(--shadow-popover)] border border-[var(--border-default)] bg-[var(--surface-card)] text-[var(--text-primary)] text-xs max-h-[calc(100vh-16px)] overflow-y-auto select-none animate-in fade-in-0 zoom-in-95 duration-100 [&_button]:rounded-[var(--radius-xs)] [&_button:focus-visible]:outline-none [&_button:focus-visible]:bg-[var(--surface-hover)] ${className}`}
    >
      {children}
    </div>,
    document.body
  );
};
