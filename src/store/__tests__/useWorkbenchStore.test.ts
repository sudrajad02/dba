import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/tauri", () => ({
  api: {
    listConnections: vi.fn().mockResolvedValue([]),
    listConnectedIds: vi.fn().mockResolvedValue([]),
    listSavedQueries: vi.fn().mockResolvedValue([]),
    listSnippets: vi.fn().mockResolvedValue([]),
    loadRecoveryState: vi.fn().mockResolvedValue(null),
    saveRecoveryState: vi.fn().mockResolvedValue(undefined),
    searchHistory: vi.fn().mockResolvedValue([]),
    checkForUpdates: vi.fn(),
  },
  formatApiError: (e: unknown) => String(e),
  isTauriRuntime: () => false,
}));

vi.mock("../../lib/updater", () => ({
  checkAppUpdate: vi.fn().mockResolvedValue({ status: "up-to-date" }),
  downloadAndInstallUpdate: vi.fn(),
  getCurrentAppVersion: vi.fn().mockResolvedValue("0.3.1"),
  relaunchApp: vi.fn(),
}));

import { hasActiveDbContext, useWorkbenchStore } from "../useWorkbenchStore";

describe("useWorkbenchStore", () => {
  beforeEach(() => {
    useWorkbenchStore.setState({
      tabs: [{ id: "objects", kind: "objects", title: "Objects" }],
      activeTabId: "objects",
      secondaryTabId: null,
      splitMode: "none",
      unsavedCloseModal: null,
      inputPromptModal: null,
    });
  });

  it("opens, reorders, and closes clean tabs", () => {
    const store = useWorkbenchStore.getState();
    const id1 = store.openTab({ kind: "query", title: "Query 1", sql: "SELECT 1;" });
    const id2 = store.openTab({ kind: "query", title: "Query 2", sql: "SELECT 2;" });

    expect(useWorkbenchStore.getState().tabs).toHaveLength(3);
    expect(useWorkbenchStore.getState().activeTabId).toBe(id2);

    store.reorderTabs(id2, 1);
    const ids = useWorkbenchStore.getState().tabs.map((t) => t.id);
    expect(ids).toEqual(["objects", id2, id1]);

    store.requestCloseTab(id2);
    expect(useWorkbenchStore.getState().tabs.map((t) => t.id)).toEqual(["objects", id1]);
  });

  it("prompts before closing dirty tabs and discards when confirmed", () => {
    const store = useWorkbenchStore.getState();
    const dirtyId = store.openTab({
      kind: "query",
      title: "Unsaved.sql",
      sql: "DELETE FROM temp;",
      dirty: true,
    });

    store.requestCloseTab(dirtyId);
    const modal = useWorkbenchStore.getState().unsavedCloseModal;
    expect(modal).not.toBeNull();
    expect(modal?.dirtyTabTitles).toEqual(["Unsaved.sql"]);
    expect(useWorkbenchStore.getState().tabs.some((t) => t.id === dirtyId)).toBe(true);

    modal?.onConfirm();
    expect(useWorkbenchStore.getState().unsavedCloseModal).toBeNull();
    expect(useWorkbenchStore.getState().tabs.some((t) => t.id === dirtyId)).toBe(false);
  });

  it("evaluates active DB context and InputPromptModal state", () => {
    expect(
      hasActiveDbContext({ connectionId: null, database: null }, new Set())
    ).toBe(false);
    expect(
      hasActiveDbContext(
        { connectionId: "c1", database: "app" },
        new Set(["c1"])
      )
    ).toBe(true);
    expect(
      hasActiveDbContext(
        { connectionId: "c1", database: "app" },
        new Set()
      )
    ).toBe(false);

    const onSubmit = vi.fn();
    useWorkbenchStore.getState().openInputPromptModal({
      title: "Duplicate Table",
      label: "Target Name",
      initialValue: "users_copy",
      onSubmit,
    });
    expect(useWorkbenchStore.getState().inputPromptModal?.initialValue).toBe("users_copy");
    useWorkbenchStore.getState().closeInputPromptModal();
    expect(useWorkbenchStore.getState().inputPromptModal).toBeNull();
  });
});
