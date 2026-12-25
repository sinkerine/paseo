/**
 * @vitest-environment jsdom
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  collectAllTabs,
  findPaneById,
  useActivateWorkspaceLayout,
  usePendingWorkspaceOpen,
  useWorkspaceLayoutStore,
} from "./workspace-layout-store";

vi.mock("@react-native-async-storage/async-storage", () => {
  const storage = new Map<string, string>();
  return {
    default: {
      getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
      setItem: vi.fn(async (key: string, value: string) => {
        storage.set(key, value);
      }),
      removeItem: vi.fn(async (key: string) => {
        storage.delete(key);
      }),
    },
  };
});

function resetWorkspaceLayoutStore() {
  useWorkspaceLayoutStore.setState({
    activeWorkspaceKey: null,
    syncingWorkspaceKeys: new Set(),
    failedWorkspaceSyncKeys: new Set(),
    pendingOpenByWorkspace: {},
    layoutByWorkspace: {},
    sheetsByWorkspace: {},
    focusRequest: null,
    focusRestorationByWorkspace: {},
    reconciledWorkspaceKeys: new Set(),
    paneTabFocusHistoryByWorkspace: {},
    explorerSidebarPaneIdByWorkspace: {},
    sidePaneIdByWorkspace: {},
    pinnedAgentIdsByWorkspace: {},
    hiddenAgentIdsByWorkspace: {},
  });
}

function getFocusedTabTarget(workspaceKey: string) {
  const layout = useWorkspaceLayoutStore.getState().layoutByWorkspace[workspaceKey];
  if (!layout) return null;
  const pane = findPaneById(layout.root, layout.focusedPaneId);
  if (!pane?.focusedTabId) return null;
  return collectAllTabs(layout.root).find((tab) => tab.tabId === pane.focusedTabId)?.target ?? null;
}

describe("useActivateWorkspaceLayout", () => {
  beforeEach(async () => {
    await useWorkspaceLayoutStore.persist.rehydrate();
    resetWorkspaceLayoutStore();
  });

  afterEach(() => {
    resetWorkspaceLayoutStore();
  });

  it("activates a newly focused workspace so a deferred draft tab is consumed immediately instead of staying parked", async () => {
    await useWorkspaceLayoutStore.getState().activateWorkspace("server:previous");

    const workspaceKey = "server:new-ws";
    const deferred = useWorkspaceLayoutStore.getState().openTab({
      workspaceKey,
      target: { kind: "draft", draftId: "draft-initial" },
      intent: "reveal",
    });
    expect(deferred).toBeNull();
    expect(useWorkspaceLayoutStore.getState().pendingOpenByWorkspace[workspaceKey]).toBeDefined();

    const onOpened = vi.fn();
    const { unmount } = renderHook(() => {
      useActivateWorkspaceLayout({ workspaceKey, isFocused: true });
      return usePendingWorkspaceOpen({
        workspaceKey,
        hasHydratedWorkspaces: true,
        workspaceExists: true,
        onOpened,
      });
    });

    await waitFor(() => {
      expect(onOpened).toHaveBeenCalledWith(workspaceKey, expect.any(String));
    });
    expect(useWorkspaceLayoutStore.getState().pendingOpenByWorkspace[workspaceKey]).toBeUndefined();
    expect(getFocusedTabTarget(workspaceKey)).toEqual({
      kind: "draft",
      draftId: "draft-initial",
    });

    unmount();
    expect(useWorkspaceLayoutStore.getState().activeWorkspaceKey).toBeNull();
  });

  it("consumes a deferred agent open when returning from another route even if a draft tab was previously focused", async () => {
    const workspaceKey = "server:ws-a";
    const onOpened = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ isFocused }: { isFocused: boolean }) => {
        useActivateWorkspaceLayout({ workspaceKey, isFocused });
        return usePendingWorkspaceOpen({
          workspaceKey,
          hasHydratedWorkspaces: true,
          workspaceExists: true,
          onOpened,
        });
      },
      { initialProps: { isFocused: true } },
    );

    await waitFor(() => {
      expect(useWorkspaceLayoutStore.getState().activeWorkspaceKey).toBe(workspaceKey);
      expect(useWorkspaceLayoutStore.getState().syncingWorkspaceKeys.has(workspaceKey)).toBe(false);
    });

    // Workspace has an existing agent tab and a focused empty draft tab.
    act(() => {
      useWorkspaceLayoutStore.getState().openTab({
        workspaceKey,
        target: { kind: "agent", agentId: "agent-1" },
        intent: "reveal",
      });
      useWorkspaceLayoutStore.getState().openTab({
        workspaceKey,
        target: { kind: "draft", draftId: "empty-draft" },
        intent: "new",
      });
    });
    expect(getFocusedTabTarget(workspaceKey)).toEqual({ kind: "draft", draftId: "empty-draft" });

    // Leave workspace route (e.g., open Better Paseo plugin dashboard).
    rerender({ isFocused: false });
    expect(useWorkspaceLayoutStore.getState().activeWorkspaceKey).toBeNull();

    // Plugin calls navigation.openAgent({ agentId: "agent-1" }) -> navigateToWorkspace with target.
    const deferred = useWorkspaceLayoutStore.getState().openTab({
      workspaceKey,
      target: { kind: "agent", agentId: "agent-1" },
      intent: "reveal",
    });
    expect(deferred).toBeNull();

    // Workspace route focuses again; activation lets usePendingWorkspaceOpen focus agent-1.
    rerender({ isFocused: true });
    await waitFor(() => {
      expect(onOpened).toHaveBeenCalledWith(workspaceKey, expect.any(String));
    });
    expect(useWorkspaceLayoutStore.getState().pendingOpenByWorkspace[workspaceKey]).toBeUndefined();
    expect(getFocusedTabTarget(workspaceKey)).toEqual({ kind: "agent", agentId: "agent-1" });

    unmount();
  });
});
