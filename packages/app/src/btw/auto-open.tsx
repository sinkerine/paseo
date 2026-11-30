import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { View } from "react-native";
import { btwConversationKey, useBtwConversationStore } from "./conversation-store";
import { useBtwSelectionTarget } from "./selection-target";
import { useSessionStore } from "@/stores/session-store";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { useProviderSubagentStore } from "@/subagents/provider-store";
import { buildWorkspaceTabPersistenceKey } from "@/workspace-tabs/model";
import { showWorkspaceTargetBeside } from "@/workspace-tabs/open-beside";
import { btwDescriptorThreadId, selectBtwThread, selectBtwThreads, useBtwThreads } from "./select";
import {
  btwTabTarget,
  revealBtwTab,
  selectBtwTab,
  selectBtwTabs,
  type SelectedBtwTab,
} from "./tab";
import { createBtwDiscovery } from "./discovery";
import { refreshBtwOnConnect } from "./refresh-on-connect";

export type BtwAutoOpenAction =
  | { kind: "retarget"; tabId: string; fromThreadId: string; toThreadId: string }
  | { kind: "open"; threadId: string };

export function planBtwAutoOpen(input: {
  discovered: readonly string[];
  liveThreadIds: ReadonlySet<string>;
  existingTabs: readonly SelectedBtwTab[];
  hasSeen(threadId: string): boolean;
  isClearedPlaceholder(threadId: string): boolean;
  legacyOwnedThreadId: string | null;
}): BtwAutoOpenAction[] {
  const actions: BtwAutoOpenAction[] = [];
  const claimedTabIds = new Set<string>();
  const hasLegacyTab = input.existingTabs.some((tab) => tab.threadId === undefined);
  for (const threadId of input.discovered) {
    if (input.existingTabs.some((tab) => tab.threadId === threadId)) {
      continue;
    }
    if (hasLegacyTab && input.legacyOwnedThreadId === threadId) {
      continue;
    }
    const canRetarget = (tab: SelectedBtwTab): tab is SelectedBtwTab & { threadId: string } =>
      Boolean(
        tab.threadId &&
        !claimedTabIds.has(tab.tabId) &&
        !input.liveThreadIds.has(tab.threadId) &&
        (input.hasSeen(tab.threadId) || input.isClearedPlaceholder(tab.threadId)),
      );
    const candidate =
      input.existingTabs.find((tab) => tab.visible && canRetarget(tab)) ??
      input.existingTabs.find((tab) => canRetarget(tab));
    if (candidate && candidate.threadId) {
      claimedTabIds.add(candidate.tabId);
      actions.push({
        kind: "retarget",
        tabId: candidate.tabId,
        fromThreadId: candidate.threadId,
        toThreadId: threadId,
      });
    } else {
      actions.push({ kind: "open", threadId });
    }
  }
  return actions;
}

function collectThreadIds(rows: readonly { id: string; presentation?: string | null }[]): string[] {
  return selectBtwThreads(rows)
    .map((row) => btwDescriptorThreadId(row.id) ?? row.id)
    .filter((id) => id.length > 0);
}

export function BtwAutoOpen({
  serverId,
  workspaceId,
  agentId,
  selectionTarget,
}: {
  serverId: string;
  workspaceId: string;
  agentId: string;
  selectionTarget: RefObject<View | null>;
}): null {
  const client = useSessionStore((state) => state.sessions[serverId]?.client ?? null);
  const threads = useBtwThreads(serverId, agentId);
  const insert = useCallback(
    (text: string) => {
      const workspaceKey = buildWorkspaceTabPersistenceKey({ serverId, workspaceId });
      const tabs = workspaceKey
        ? selectBtwTabs(useWorkspaceLayoutStore.getState(), workspaceKey, agentId)
        : [];
      const activeTab = tabs.find((tab) => tab.visible) ?? tabs[0];
      const latestThread = threads[threads.length - 1];
      const targetThreadId =
        activeTab?.threadId ??
        (latestThread ? btwDescriptorThreadId(latestThread.id) : null) ??
        undefined;
      if (
        !useBtwConversationStore
          .getState()
          .insert(btwConversationKey(serverId, agentId, targetThreadId), text)
      ) {
        return false;
      }
      revealBtwTab({
        workspaceKey,
        agentId,
        threadId: targetThreadId,
      });
      return true;
    },
    [serverId, workspaceId, agentId, threads],
  );
  useBtwSelectionTarget({
    target: threads.length > 0 ? selectionTarget : undefined,
    onInsert: insert,
  });
  const discovery = useRef(createBtwDiscovery());
  useEffect(() => {
    if (!client) return;
    return refreshBtwOnConnect(
      client,
      serverId,
      agentId,
      () => {
        // Existing threads at the first successful list are a baseline, not new conversations.
        const prefix = `${serverId}\0${agentId}\0`;
        const rows = [...useProviderSubagentStore.getState().descriptors]
          .filter(([key]) => key.startsWith(prefix))
          .map(([, row]) => row);
        discovery.current.baseline(collectThreadIds(rows));
      },
      () => {},
    );
  }, [client, serverId, agentId]);
  useEffect(() => {
    const workspaceKey = buildWorkspaceTabPersistenceKey({ serverId, workspaceId });
    const liveThreadIds = collectThreadIds(threads);
    const liveThreadIdSet = new Set(liveThreadIds);
    const discovered = discovery.current.observe(liveThreadIds);
    if (discovered.length === 0) return;
    const layoutState = useWorkspaceLayoutStore.getState();
    const conversationState = useBtwConversationStore.getState();
    const existingTabs = workspaceKey ? selectBtwTabs(layoutState, workspaceKey, agentId) : [];
    const primaryLegacyThread = existingTabs.some((tab) => tab.threadId === undefined)
      ? selectBtwThread(threads)
      : null;
    const legacyOwnedThreadId = primaryLegacyThread
      ? (btwDescriptorThreadId(primaryLegacyThread.id) ?? primaryLegacyThread.id)
      : null;
    const actions = planBtwAutoOpen({
      discovered,
      liveThreadIds: liveThreadIdSet,
      existingTabs,
      hasSeen: (id) => discovery.current.hasSeen(id),
      isClearedPlaceholder: (id) =>
        conversationState.byParent[btwConversationKey(serverId, agentId, id)]
          ?.clearedPlaceholder === true,
      legacyOwnedThreadId,
    });
    for (const action of actions) {
      if (action.kind === "retarget" && workspaceKey) {
        conversationState.moveConversationDraft(
          btwConversationKey(serverId, agentId, action.fromThreadId),
          btwConversationKey(serverId, agentId, action.toThreadId),
        );
        layoutState.replaceTab(
          workspaceKey,
          action.tabId,
          btwTabTarget(agentId, action.toThreadId),
        );
        continue;
      }
      const targetThreadId = action.kind === "retarget" ? action.toThreadId : action.threadId;
      if (workspaceKey && selectBtwTab(layoutState, workspaceKey, agentId, targetThreadId)) {
        continue;
      }
      showWorkspaceTargetBeside({
        workspaceKey,
        target: btwTabTarget(agentId, targetThreadId),
      });
    }
  }, [threads, serverId, workspaceId, agentId]);
  return null;
}
