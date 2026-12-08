import React from "react";
import { AlertTriangle, Check, Copy, RotateCcw, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui";

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  variant?: "app" | "tab";
  title?: string;
  resetKey?: string;
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
  onCloseTab?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  componentStack: string | null;
  copied: boolean;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  private copyTimer: number | null = null;

  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    componentStack: null,
    copied: false,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      error,
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("[DBa ErrorBoundary]", error, errorInfo);
    this.setState({
      componentStack: errorInfo.componentStack ?? null,
    });
    try {
      this.props.onError?.(error, errorInfo);
    } catch {
      // Never throw from inside error reporter
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (
      this.state.hasError &&
      this.props.resetKey !== undefined &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.handleReset();
    }
  }

  componentWillUnmount() {
    if (this.copyTimer !== null) {
      window.clearTimeout(this.copyTimer);
      this.copyTimer = null;
    }
  }

  private handleReset = () => {
    this.setState({
      hasError: false,
      error: null,
      componentStack: null,
      copied: false,
    });
  };

  private handleReloadApp = () => {
    window.location.reload();
  };

  private handleCopyDetails = async () => {
    const { error, componentStack } = this.state;
    const { variant = "app", title } = this.props;
    const details = [
      `DBa ${variant === "tab" ? `Tab (${title ?? "Unknown"})` : "Application"} Error`,
      `Message: ${error?.message ?? "Unknown error"}`,
      error?.stack ? `\nStack:\n${error.stack}` : "",
      componentStack ? `\nComponent Stack:${componentStack}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    try {
      await navigator.clipboard.writeText(details);
      this.setState({ copied: true });
      if (this.copyTimer !== null) {
        window.clearTimeout(this.copyTimer);
      }
      this.copyTimer = window.setTimeout(() => {
        this.setState({ copied: false });
      }, 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { variant = "app", title, onCloseTab } = this.props;
    const { error, componentStack, copied } = this.state;
    const isTab = variant === "tab";
    const errorMessage = error?.message?.trim() || "An unexpected rendering error occurred.";

    return (
      <div
        role="alert"
        className={
          isTab
            ? "h-full w-full flex items-center justify-center p-6 bg-[var(--surface-canvas)] overflow-auto"
            : "min-h-screen w-full flex items-center justify-center p-6 bg-[var(--surface-canvas)] text-[var(--text-primary)] overflow-auto"
        }
      >
        <div className="w-full max-w-lg rounded-[var(--radius-lg)] border border-[var(--status-danger)]/35 bg-[var(--surface-card)] shadow-[var(--shadow-modal)] overflow-hidden">
          <div className="px-4 py-3 bg-[var(--status-danger-subtle)] border-b border-[var(--status-danger)]/25 flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[var(--status-danger-text)] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[var(--status-danger-text)] truncate">
                {isTab
                  ? `Tab "${title ?? "View"}" encountered an error`
                  : "DBa encountered an unexpected error"}
              </h2>
              <p className="text-[0.72rem] text-[var(--text-secondary)]">
                {isTab
                  ? "Other open tabs and unsaved work remain unaffected."
                  : "You can retry rendering or reload the application window."}
              </p>
            </div>
          </div>

          <div className="p-4 space-y-3 text-xs">
            <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-2 font-mono text-[0.75rem] text-[var(--text-primary)] break-words">
              {errorMessage}
            </div>

            {(error?.stack || componentStack) && (
              <details className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]">
                <summary className="px-3 py-1.5 cursor-pointer select-none text-[0.72rem] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                  Technical Stack Trace
                </summary>
                <pre className="px-3 pb-2.5 pt-1 text-[0.68rem] font-mono text-[var(--text-muted)] overflow-auto max-h-44 whitespace-pre-wrap break-words border-t border-[var(--border-subtle)]">
                  {[error?.stack, componentStack].filter(Boolean).join("\n")}
                </pre>
              </details>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={this.handleCopyDetails}
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[var(--status-success-text)]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Error Details
                  </>
                )}
              </Button>

              {isTab ? (
                <>
                  {onCloseTab && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onCloseTab}
                    >
                      <X className="w-3.5 h-3.5" />
                      Close Tab
                    </Button>
                  )}
                  <Button type="button" size="sm" onClick={this.handleReset}>
                    <RotateCcw className="w-3.5 h-3.5" />
                    Retry Tab
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={this.handleReset}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Try Again
                  </Button>
                  <Button type="button" size="sm" onClick={this.handleReloadApp}>
                    <RefreshCw className="w-3.5 h-3.5" />
                    Reload Application
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }
}
