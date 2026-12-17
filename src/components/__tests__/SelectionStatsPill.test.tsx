import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SelectionStatsPill } from "../SelectionStatsPill";
import type { SelectionStats } from "../../hooks/useTableRangeSelection";

const numericStats: SelectionStats = {
  cellCount: 8,
  rowCount: 2,
  colCount: 4,
  nonNullCount: 8,
  numericCount: 4,
  sum: 167354.45,
  avg: 41838.61,
  min: 371,
  max: 163955,
  truncated: false,
};

const textOnlyStats: SelectionStats = {
  cellCount: 2,
  rowCount: 2,
  colCount: 1,
  nonNullCount: 2,
  numericCount: 0,
  sum: 0,
  avg: 0,
  min: 0,
  max: 0,
  truncated: false,
};

describe("SelectionStatsPill", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("renders a single compact Sum pill by default for numeric selections", () => {
    render(<SelectionStatsPill stats={numericStats} />);

    const trigger = screen.getByRole("button");
    expect(trigger).toHaveTextContent(/Sum:/);
    expect(trigger).toHaveTextContent(/167,354\.45/);
    expect(trigger).not.toHaveTextContent(/Avg:/);
    expect(trigger).not.toHaveTextContent(/Min:/);
    expect(trigger).not.toHaveTextContent(/Max:/);
  });

  it("falls back to Selected when no numeric cells are selected", () => {
    render(<SelectionStatsPill stats={textOnlyStats} />);

    const trigger = screen.getByRole("button");
    expect(trigger).toHaveTextContent(/Selected:/);
    expect(trigger).toHaveTextContent(/2 cells \(2×1\)/);
  });

  it("opens all stats on click and lets user switch the displayed metric", async () => {
    render(<SelectionStatsPill stats={numericStats} />);

    const trigger = screen.getByRole("button");
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);

    expect(await screen.findByText("Avg")).toBeInTheDocument();
    expect(screen.getByText("Min")).toBeInTheDocument();
    expect(screen.getByText("Max")).toBeInTheDocument();
    expect(screen.getByText("Selected")).toBeInTheDocument();
    expect(screen.getByText("Non-Null")).toBeInTheDocument();
    expect(screen.getByText("Numeric")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Avg"));
    expect(screen.getByRole("button")).toHaveTextContent(/Avg:/);
    expect(screen.getByRole("button")).toHaveTextContent(/41,838\.61/);
  });
});
