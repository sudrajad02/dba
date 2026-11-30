import { useEffect, useState } from "react";
import type { ThemeMode } from "../store/useWorkbenchStore";

export function resolveMonacoTheme(theme: ThemeMode): "light" | "vs-dark" {
  if (theme === "light") return "light";
  if (theme === "dark") return "vs-dark";
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return "vs-dark";
  }
  return "light";
}

export function useMonacoTheme(theme: ThemeMode): "light" | "vs-dark" {
  const [resolved, setResolved] = useState<"light" | "vs-dark">(() =>
    resolveMonacoTheme(theme)
  );

  useEffect(() => {
    setResolved(resolveMonacoTheme(theme));
    if (theme !== "system" || typeof window === "undefined" || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => {
      setResolved(e.matches ? "vs-dark" : "light");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme]);

  return resolved;
}
