import type { View } from "react-native";
import { useBtwSelectionTarget } from "./selection-target";
import { btwTabTarget, createBtwThreadId, revealBtwTab } from "./tab";
import { buildWorkspaceTabPersistenceKey } from "@/workspace-tabs/model";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import MessagesSquare from "lucide-react-native/icons/messages-square";
import invariant from "tiny-invariant";
import { useIsCompactFormFactor } from "@/constants/layout";
import { usePaneContext } from "@/panels/pane-context";
import { definePanel, type PanelDescriptorContext } from "@/panels/panel-registry";
import { useSessionStore } from "@/stores/session-store";
import { deriveSubagentStatusBucket } from "@/subagents";
import {
  providerSubagentKey,
  providerSubagentLifecycleStatus,
  useProviderSubagentStore,
} from "@/subagents/provider-store";
import type { AgentStreamViewHandle } from "@/agent-stream/view";
import { btwDescriptorThreadId, useBtwThread } from "./select";
import { useSendBtwCommand, type BtwCommand } from "./send";
import {
  btwConversationKey,
  useBtwConversation,
  useBtwConversationStore,
} from "./conversation-store";
import { findBtwSubmittedQuestionIndex } from "./draft";
import { BtwPanelContent } from "./panel-content";
import { observeBtwPanelReads } from "./panel-reads";

function useBtwDescriptor(
  target: { kind: "btw"; agentId: string; threadId?: string },
  context: PanelDescriptorContext,
) {
  const { t } = useTranslation();
  const thread = useBtwThread(context.serverId, target.agentId, target.threadId);
  const label = thread?.title ? `${t("btw.label")}: ${thread.title}` : t("btw.label");
  const tooltip = thread?.title ? `${t("btw.label")}: ${thread.title}` : t("btw.title");
  return {
    label,
    subtitle: thread?.title || t("btw.title"),
    tooltip,
    titleState: "ready" as const,
    icon: MessagesSquare,
    statusBucket: thread
      ? deriveSubagentStatusBucket(providerSubagentLifecycleStatus(thread.status))
      : null,
  };
}

function BtwPanel() {
  const { workspace, target, retargetCurrentTab } = usePaneContext();
  const { serverId, workspaceId } = workspace;
  invariant(target.kind === "btw", "BtwPanel requires a BTW target");
  const agentId = target.agentId;
  const targetThreadId = target.threadId;
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const thread = useBtwThread(serverId, agentId, targetThreadId);
  const effectiveThreadId = targetThreadId ?? (thread ? btwDescriptorThreadId(thread.id) : null);
  const key = btwConversationKey(serverId, agentId, targetThreadId);
  const conversation = useBtwConversation(key);
  const selectionTarget = useRef<View>(null);
  const insert = useCallback(
    (text: string) => {
      if (!useBtwConversationStore.getState().insert(key, text)) return false;
      revealBtwTab({
        workspaceKey: buildWorkspaceTabPersistenceKey({ serverId, workspaceId }),
        agentId,
        threadId: targetThreadId,
      });
      return true;
    },
    [key, serverId, workspaceId, agentId, targetThreadId],
  );
  useBtwSelectionTarget({
    target: thread && !compact ? selectionTarget : undefined,
    onInsert: insert,
  });
  const clearComposerFocus = useCallback(
    () => useBtwConversationStore.getState().clearComposerFocus(key),
    [key],
  );
  const subagentId = thread?.id ?? null;
  const hasTimeline = thread?.hasTimeline !== false;
  const timelineKey = subagentId ? providerSubagentKey(serverId, agentId, subagentId) : null;
  const timeline = useProviderSubagentStore((state) =>
    timelineKey ? state.timelines.get(timelineKey) : undefined,
  );
  const client = useSessionStore((state) => state.sessions[serverId]?.client ?? null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const streamViewRef = useRef<AgentStreamViewHandle>(null);
  const pendingSendLanding = useRef(false);
  const cancelSendLanding = useCallback(() => {
    pendingSendLanding.current = false;
  }, []);
  const send = useSendBtwCommand(serverId, agentId, effectiveThreadId);
  useEffect(() => {
    if (!thread) return;
    useBtwConversationStore.getState().observeThread(key, {
      threadId: thread.id,
      status: thread.status,
      updatedAt: thread.updatedAt,
      items: [...(timeline?.tail ?? []), ...(timeline?.head ?? [])],
    });
  }, [key, thread, timeline]);
  useEffect(() => {
    if (!client) return;
    return observeBtwPanelReads({
      client,
      serverId,
      agentId,
      threadId: subagentId,
      expectedThreadId: targetThreadId,
      hasTimeline,
      reportError: setHistoryError,
    });
  }, [client, serverId, agentId, subagentId, targetThreadId, hasTimeline]);
  // RPC acceptance precedes Pi's question row; only this mounted explicit ask may land once.
  useEffect(() => {
    const submitted = conversation.draft.submitted;
    if (!pendingSendLanding.current || !submitted || !timeline || !thread) return;
    const rejected = thread.status === "failed" || thread.status === "canceled";
    if (rejected && Date.parse(thread.updatedAt) >= submitted.submittedAt) {
      cancelSendLanding();
      return;
    }
    if (findBtwSubmittedQuestionIndex(submitted, [...timeline.tail, ...timeline.head]) < 0) return;
    cancelSendLanding();
    streamViewRef.current?.scrollToBottom("message-sent");
  }, [conversation.draft.submitted, thread, timeline, cancelSendLanding]);
  const dispatch = useCallback(
    (command: BtwCommand) => {
      const current = timelineKey
        ? useProviderSubagentStore.getState().timelines.get(timelineKey)
        : undefined;
      if (command.kind === "new" && effectiveThreadId) {
        const nextThreadId = createBtwThreadId();
        const request = useBtwConversationStore.getState().dispatch({
          key,
          command,
          send: (cmd) =>
            send(cmd, {
              threadId: nextThreadId,
              replaceThreadId: effectiveThreadId,
            }),
          after: current?.epoch
            ? { epoch: current.epoch, seq: current.lastSeq, anchorSeq: current.lastSeq }
            : null,
        });
        if (!request) return;
        pendingSendLanding.current = false;
        void request.then((result) => {
          if (result.ok) {
            const nextKey = btwConversationKey(serverId, agentId, nextThreadId);
            const conversationStore = useBtwConversationStore.getState();
            conversationStore.moveConversationDraft(key, nextKey);
            conversationStore.requestComposerFocus(nextKey);
            retargetCurrentTab(btwTabTarget(agentId, nextThreadId));
          }
          return undefined;
        });
        return;
      }
      const request = useBtwConversationStore.getState().dispatch({
        key,
        command,
        send,
        after: current?.epoch
          ? { epoch: current.epoch, seq: current.lastSeq, anchorSeq: current.lastSeq }
          : null,
      });
      if (!request) return;
      pendingSendLanding.current = command.kind === "ask";
      void request.then((result) => {
        if (!result.ok) {
          cancelSendLanding();
          return undefined;
        }
        if (command.kind === "clear" && targetThreadId) {
          const nextThreadId = createBtwThreadId();
          const nextKey = btwConversationKey(serverId, agentId, nextThreadId);
          const conversationStore = useBtwConversationStore.getState();
          conversationStore.moveConversationDraft(key, nextKey);
          conversationStore.markClearedPlaceholder(nextKey);
          conversationStore.requestComposerFocus(nextKey);
          retargetCurrentTab(btwTabTarget(agentId, nextThreadId));
        }
        return undefined;
      });
    },
    [
      key,
      send,
      timelineKey,
      cancelSendLanding,
      effectiveThreadId,
      targetThreadId,
      serverId,
      agentId,
      retargetCurrentTab,
    ],
  );
  const edit = useCallback(
    (text: string) => useBtwConversationStore.getState().edit(key, text),
    [key],
  );
  return (
    <BtwPanelContent
      serverId={serverId}
      agentId={agentId}
      thread={thread}
      selectionTarget={selectionTarget}
      pendingComposerFocus={conversation.pendingComposerFocus}
      onComposerFocusHandled={clearComposerFocus}
      streamViewRef={streamViewRef}
      onUserScrollIntent={cancelSendLanding}
      compact={compact}
      draft={conversation.draft.text}
      onDraft={edit}
      onCommand={dispatch}
      pending={conversation.pending}
      feedback={conversation.accepted ? t("btw.accepted") : null}
      error={conversation.error ?? historyError}
    />
  );
}

export const btwPanelRegistration = definePanel("btw", {
  component: BtwPanel,
  useDescriptor: useBtwDescriptor,
});
