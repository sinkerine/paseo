import {
  collectAllTabs,
  findPaneContainingTab,
  selectExplorerSidebarPaneId,
  useWorkspaceLayoutStore,
  type WorkspaceLayoutStore,
} from "@/stores/workspace-layout-store";
import { revealWorkspaceTab } from "@/workspace-tabs/navigation";
import { openWorkspaceTargetAtLocation } from "@/workspace-tabs/open-beside";
import { btwConversationKey, useBtwConversationStore } from "./conversation-store";

export function createBtwThreadId(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid) return randomUuid.toLowerCase();
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function btwTabTarget(
  agentId: string,
  threadId?: string | null,
): { kind: "btw"; agentId: string; threadId?: string } {
  return threadId ? { kind: "btw", agentId, threadId } : { kind: "btw", agentId };
}

export interface SelectedBtwTab {
  tabId: string;
  threadId?: string;
  visible: boolean;
}

export function selectBtwTabs(
  state: Pick<
    WorkspaceLayoutStore,
    "layoutMode" | "layoutByWorkspace" | "sheetsByWorkspace" | "explorerSidebarPaneIdByWorkspace"
  >,
  workspaceKey: string,
  agentId: string,
): SelectedBtwTab[] {
  const results: SelectedBtwTab[] = [];
  for (const item of state.sheetsByWorkspace[workspaceKey] ?? []) {
    if (item.tab.target.kind === "btw" && item.tab.target.agentId === agentId) {
      results.push({
        tabId: item.tab.tabId,
        threadId: item.tab.target.threadId,
        visible: true,
      });
    }
  }
  const layout = state.layoutByWorkspace[workspaceKey];
  if (!layout) return results;
  for (const tab of collectAllTabs(layout.root)) {
    if (tab.target.kind !== "btw" || tab.target.agentId !== agentId) continue;
    const pane = findPaneContainingTab(layout.root, tab.tabId);
    const shown =
      state.layoutMode === "split-panes" ||
      pane?.id === layout.focusedPaneId ||
      (state.layoutMode === "single-pane" &&
        pane?.id === selectExplorerSidebarPaneId(state, workspaceKey));
    results.push({
      tabId: tab.tabId,
      threadId: tab.target.threadId,
      visible: !!pane && pane.hidden !== true && pane.focusedTabId === tab.tabId && shown,
    });
  }
  return results;
}

export function selectBtwTab(
  state: Pick<
    WorkspaceLayoutStore,
    "layoutMode" | "layoutByWorkspace" | "sheetsByWorkspace" | "explorerSidebarPaneIdByWorkspace"
  >,
  workspaceKey: string,
  agentId: string,
  threadId?: string | null,
): SelectedBtwTab | null {
  const tabs = selectBtwTabs(state, workspaceKey, agentId);
  if (threadId) {
    return tabs.find((tab) => tab.threadId === threadId) ?? null;
  }
  return tabs[0] ?? null;
}

export function openNewBtwTab(input: {
  workspaceKey: string | null;
  serverId: string;
  agentId: string;
  paneId?: string | null;
  threadId?: string;
}): string | null {
  if (!input.workspaceKey) return null;
  const threadId = input.threadId ?? createBtwThreadId();
  useBtwConversationStore
    .getState()
    .requestComposerFocus(btwConversationKey(input.serverId, input.agentId, threadId));
  const target = btwTabTarget(input.agentId, threadId);
  if (input.paneId) {
    return revealWorkspaceTab(
      input.workspaceKey,
      useWorkspaceLayoutStore.getState().openTab({
        workspaceKey: input.workspaceKey,
        target,
        intent: "reveal",
        placement: { mode: "pane", paneId: input.paneId },
      }),
    );
  }
  return openWorkspaceTargetAtLocation({
    workspaceKey: input.workspaceKey,
    target,
    location: "side",
  });
}

export function revealBtwTab(input: {
  workspaceKey: string | null;
  agentId: string;
  threadId?: string | null;
}): string | null {
  if (!input.workspaceKey) return null;
  return openWorkspaceTargetAtLocation({
    workspaceKey: input.workspaceKey,
    target: btwTabTarget(input.agentId, input.threadId),
    location: "side",
  });
}

export function toggleBtwTab(input: {
  workspaceKey: string | null;
  agentId: string;
  threadId?: string | null;
}): void {
  if (!input.workspaceKey) return;
  const store = useWorkspaceLayoutStore.getState();
  const tab = selectBtwTab(store, input.workspaceKey, input.agentId, input.threadId);
  if (tab?.visible) store.closeTab(input.workspaceKey, tab.tabId);
  else revealBtwTab(input);
}
