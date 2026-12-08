import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "../ErrorBoundary";

const CrashOnce: React.FC<{ shouldThrow: boolean }> = ({ shouldThrow }) => {
  if (shouldThrow) {
    throw new Error("boom in child render");
  }
  return <div>Healthy child content</div>;
};

describe("ErrorBoundary", () => {
  it("renders children normally when no error occurs", () => {
    render(
      <ErrorBoundary variant="tab" title="Query 1">
        <CrashOnce shouldThrow={false} />
      </ErrorBoundary>
    );
    expect(screen.getByText("Healthy child content")).toBeInTheDocument();
  });

  it("catches render errors and supports Retry and Close Tab actions", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onCloseTab = vi.fn();
    const onError = vi.fn();

    let shouldThrow = true;
    const DynamicChild = () => <CrashOnce shouldThrow={shouldThrow} />;

    render(
      <ErrorBoundary
        variant="tab"
        title="Broken Tab"
        onCloseTab={onCloseTab}
        onError={onError}
      >
        <DynamicChild />
      </ErrorBoundary>
    );

    expect(screen.getByText(/Tab "Broken Tab" encountered an error/)).toBeInTheDocument();
    expect(screen.getByText("boom in child render")).toBeInTheDocument();
    expect(onError).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Close Tab/i }));
    expect(onCloseTab).toHaveBeenCalledTimes(1);

    shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: /Retry Tab/i }));
    expect(screen.getByText("Healthy child content")).toBeInTheDocument();

    spy.mockRestore();
  });
});
