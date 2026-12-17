import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QueryResultSet } from "../../types/dba";

const {
  mockFetchTableData,
  mockGetTableMetadata,
  mockPreviewStagedChanges,
  mockApplyStagedChanges,
} = vi.hoisted(() => ({
  mockFetchTableData: vi.fn(),
  mockGetTableMetadata: vi.fn(),
  mockPreviewStagedChanges: vi.fn(),
  mockApplyStagedChanges: vi.fn(),
}));

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) =>
    React.useMemo(
      () => ({
        getVirtualItems: () =>
          Array.from({ length: count }, (_, index) => ({
            key: index,
            index,
            start: index * 26,
            size: 26,
          })),
        scrollToIndex: vi.fn(),
      }),
      [count]
    ),
}));

vi.mock("../../lib/tauri", () => ({
  api: {
    fetchTableData: mockFetchTableData,
    getTableMetadata: mockGetTableMetadata,
    previewStagedChanges: mockPreviewStagedChanges,
    applyStagedChanges: mockApplyStagedChanges,
    listConnections: vi.fn().mockResolvedValue([]),
    listConnectedIds: vi.fn().mockResolvedValue([]),
    listSavedQueries: vi.fn().mockResolvedValue([]),
    listSnippets: vi.fn().mockResolvedValue([]),
    loadRecoveryState: vi.fn().mockResolvedValue(null),
    saveRecoveryState: vi.fn().mockResolvedValue(undefined),
  },
  formatApiError: (e: unknown) => String(e),
  isTauriRuntime: () => false,
}));

vi.mock("../../lib/updater", () => ({
  checkAppUpdate: vi.fn().mockResolvedValue({ status: "up-to-date" }),
  downloadAndInstallUpdate: vi.fn(),
  getCurrentAppVersion: vi.fn().mockResolvedValue("0.4.0"),
  relaunchAfterUpdate: vi.fn(),
  getSkippedUpdateVersion: vi.fn().mockReturnValue(null),
  setSkippedUpdateVersion: vi.fn(),
  formatUpdaterError: (e: unknown) => String(e),
}));

import { DataViewer } from "../DataViewer";
import { preventBrowserDefaultOnly } from "../../lib/keyboardShortcuts";
import { useWorkbenchStore, type WorkbenchTab } from "../../store/useWorkbenchStore";

function deferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const SAMPLE_RESULT: QueryResultSet = {
  columns: [
    { name: "id", dataType: "int", isPrimaryKey: true, fkTarget: null },
    { name: "name", dataType: "varchar", isPrimaryKey: false, fkTarget: null },
  ],
  rows: [
    [1, "Alice"],
    [2, "Bob"],
  ],
  totalCount: 2,
  executionMs: 12,
  statement: "SELECT * FROM users LIMIT 100 OFFSET 0",
};

const TAB: WorkbenchTab = {
  id: "tab-users",
  kind: "table",
  title: "users",
  connectionId: "conn-1",
  database: "app",
  schema: "public",
  table: "users",
};

describe("DataViewer processing indicators", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTableMetadata.mockResolvedValue(null);
    mockFetchTableData.mockResolvedValue(SAMPLE_RESULT);
    useWorkbenchStore.setState({
      connections: [
        {
          id: "conn-1",
          name: "Local PG",
          engine: "postgres",
          environment: "local",
          readOnly: false,
          host: "localhost",
          port: 5432,
          database: "app",
          username: "postgres",
        } as never,
      ],
      connectedIds: new Set(["conn-1"]),
      databasesByConn: { "conn-1": [{ name: "app" } as never] },
      schemasByConnDb: { "conn-1::app": [{ name: "public" } as never] },
      objectsByKey: {},
      tabs: [TAB],
      activeTabId: TAB.id,
      activities: [],
      toasts: [],
      consoleLogs: [],
    });
  });

  it("shows loading bar, button spinner, status label, and activity while applying edits with Ctrl+S", async () => {
    const applyGate = deferred<number>();
    mockPreviewStagedChanges.mockResolvedValue({
      requiresConfirmation: false,
      safetyWarnings: [],
      statements: ["UPDATE users SET name = 'Alicia' WHERE id = 1;"],
    });
    mockApplyStagedChanges.mockReturnValue(applyGate.promise);

    render(<DataViewer tab={TAB} />);

    // Wait for initial data load
    const aliceCell = await screen.findByText("Alice");
    const cellTd = aliceCell.closest("td")!;

    // Double-click cell to enter inline edit mode, modify value, and press Ctrl+S
    fireEvent.doubleClick(cellTd);
    const input = await screen.findByDisplayValue("Alice");
    fireEvent.change(input, { target: { value: "Alicia" } });
    fireEvent.keyDown(input, { key: "s", ctrlKey: true });

    // Processing indicators appear while applyStagedChanges is in flight
    await waitFor(() => {
      expect(screen.getByRole("progressbar")).toBeInTheDocument();
      expect(screen.getByText("Applying changes...")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Applying\.\.\./i })).toBeDisabled();
      expect(
        useWorkbenchStore
          .getState()
          .activities.some((a) => a.label.includes("Applying 1 change to users"))
      ).toBe(true);
    });

    // Resolve DB apply -> loaders clear and success toast appears
    applyGate.resolve(1);

    await waitFor(() => {
      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
      expect(screen.queryByText("Applying changes...")).not.toBeInTheDocument();
      expect(useWorkbenchStore.getState().activities).toHaveLength(0);
      expect(
        useWorkbenchStore
          .getState()
          .toasts.some((t) => t.level === "success" && t.message.includes("Applied 1 change(s)"))
      ).toBe(true);
    });
  });

  it("shows sort spinner, progress bar, status label, and activity when clicking column sort arrow icon", async () => {
    const sortGate = deferred<QueryResultSet>();
    mockFetchTableData
      .mockResolvedValueOnce(SAMPLE_RESULT)
      .mockReturnValueOnce(sortGate.promise);

    render(<DataViewer tab={TAB} />);

    await screen.findByText("Alice");

    const sortBtn = screen.getByRole("button", { name: "Sort by name" });
    fireEvent.click(sortBtn);

    // Sorting loader indicators appear while sorted query runs
    await waitFor(() => {
      expect(screen.getByRole("progressbar")).toBeInTheDocument();
      expect(screen.getByText("Sorting by name ASC...")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Sorting by name" })).toBeInTheDocument();
      expect(
        useWorkbenchStore
          .getState()
          .activities.some((a) => a.label.includes("Sorting users by name ASC"))
      ).toBe(true);
    });

    // Resolve sorted query -> spinner stops and icon switches to ASC state
    sortGate.resolve({
      ...SAMPLE_RESULT,
      statement: 'SELECT * FROM users ORDER BY "name" ASC LIMIT 100 OFFSET 0',
    });

    await waitFor(() => {
      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
      expect(screen.queryByText("Sorting by name ASC...")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Sorted name ASC" })).toBeInTheDocument();
      expect(useWorkbenchStore.getState().activities).toHaveLength(0);
    });
  });

  it("opens table structure designer on Ctrl+D and adds a blank record on Ctrl+N", async () => {
    render(<DataViewer tab={TAB} />);
    await screen.findByText("Alice");

    fireEvent.keyDown(window, { key: "n", ctrlKey: true });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Apply Staged Changes" })).not.toBeDisabled();
    });

    fireEvent.keyDown(window, { key: "d", ctrlKey: true });
    await waitFor(() => {
      const designerTab = useWorkbenchStore
        .getState()
        .tabs.find((t) => t.kind === "designer" && t.table === "users");
      expect(designerTab).toBeDefined();
      expect(designerTab?.title).toBe("Design: users");
      expect(useWorkbenchStore.getState().activeTabId).toBe(designerTab?.id);
    });
  });

  it("refreshes table data on Ctrl+R even when production browser-reload guard runs first", async () => {
    const prodGuard = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r") {
        preventBrowserDefaultOnly(e);
      }
    };
    window.addEventListener("keydown", prodGuard);
    try {
      render(<DataViewer tab={TAB} />);
      await screen.findByText("Alice");
      expect(mockFetchTableData).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(window, { key: "r", ctrlKey: true });
      await waitFor(() => {
        expect(mockFetchTableData).toHaveBeenCalledTimes(2);
      });
    } finally {
      window.removeEventListener("keydown", prodGuard);
    }
  });
});
