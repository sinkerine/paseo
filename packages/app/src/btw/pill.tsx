import { useCallback } from "react";
import { Text, View, type PressableStateCallbackType } from "react-native";
import { useTranslation } from "react-i18next";
import Plus from "lucide-react-native/icons/plus";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { ProviderSubagentDescriptorPayload } from "@getpaseo/protocol/messages";
import { MenuSeparator } from "@/components/ui/menu";
import { PressHighlight } from "@/components/ui/press-highlight";
import {
  ComposerTrackMark,
  ComposerTrackPill,
  ComposerTrackRow,
  type ComposerTrackPillSegment,
} from "@/composer/tracks";
import { pillStyles as composerPillStyles } from "@/components/ui/pill";
import { buildWorkspaceTabPersistenceKey } from "@/workspace-tabs/model";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { btwDescriptorThreadId, useBtwThreads } from "./select";
import { openNewBtwTab, revealBtwTab, selectBtwTab, toggleBtwTab } from "./tab";

const PANE_FOCUS_EXEMPT = { "paseo-pane-focus-exempt": "true" };
const ThemedPlus = withUnistyles(Plus);
const mutedIconMapping = (theme: { colors: { foregroundMuted: string } }) => ({
  color: theme.colors.foregroundMuted,
});

export interface BtwPillPresentation {
  mode: "hidden" | "single" | "multi";
  count: number;
  anyRunning: boolean;
  segments: readonly ComposerTrackPillSegment[];
}

export function deriveBtwPillPresentation(
  threads: readonly Pick<ProviderSubagentDescriptorPayload, "status">[],
  label: string,
): BtwPillPresentation {
  if (threads.length === 0) {
    return { mode: "hidden", count: 0, anyRunning: false, segments: [] };
  }
  const anyRunning = threads.some((thread) => thread.status === "running");
  if (threads.length === 1) {
    return {
      mode: "single",
      count: 1,
      anyRunning,
      segments: [{ bucket: anyRunning ? "running" : null, text: label }],
    };
  }
  return {
    mode: "multi",
    count: threads.length,
    anyRunning,
    segments: [{ bucket: anyRunning ? "running" : null, text: `${label} (${threads.length})` }],
  };
}

export function BtwPill({
  serverId,
  workspaceId,
  agentId,
}: {
  serverId: string;
  workspaceId: string;
  agentId: string;
}) {
  const { t } = useTranslation();
  const threads = useBtwThreads(serverId, agentId);
  const workspaceKey = buildWorkspaceTabPersistenceKey({ serverId, workspaceId });
  const singleThreadId = threads.length === 1 ? btwDescriptorThreadId(threads[0].id) : null;
  const open = useWorkspaceLayoutStore((state) =>
    workspaceKey && threads.length === 1
      ? selectBtwTab(state, workspaceKey, agentId, singleThreadId)?.visible === true
      : false,
  );
  const onSinglePress = useCallback(
    () => toggleBtwTab({ workspaceKey, agentId, threadId: singleThreadId }),
    [workspaceKey, agentId, singleThreadId],
  );
  const onNewPress = useCallback(
    () => openNewBtwTab({ workspaceKey, serverId, agentId }),
    [workspaceKey, serverId, agentId],
  );
  const style = useCallback(
    ({ pressed }: PressableStateCallbackType) => [
      composerPillStyles.body,
      (open || pressed) && composerPillStyles.bodyActive,
    ],
    [open],
  );
  const presentation = deriveBtwPillPresentation(threads, t("btw.label"));
  if (presentation.mode === "hidden") return null;

  if (presentation.mode === "single") {
    return (
      <PressHighlight
        testID="btw-chip"
        accessibilityRole="button"
        dataSet={PANE_FOCUS_EXEMPT}
        accessibilityLabel={t(open ? "btw.hide" : "btw.show")}
        aria-expanded={open}
        onPress={onSinglePress}
        style={style}
        highlightStyle={composerPillStyles.bodyActive}
      >
        <ComposerTrackMark bucket={presentation.anyRunning ? "running" : null} />
        <Text style={composerPillStyles.label}>{t("btw.label")}</Text>
      </PressHighlight>
    );
  }

  return (
    <ComposerTrackPill
      testID="btw-chip"
      panelTitle={t("btw.label")}
      segments={presentation.segments}
      accessibilityLabel={`${t("btw.label")} (${presentation.count})`}
    >
      {threads.map((thread) => (
        <BtwPillThreadRow
          key={thread.id}
          thread={thread}
          workspaceKey={workspaceKey}
          agentId={agentId}
          fallbackTitle={t("btw.title")}
        />
      ))}
      <MenuSeparator />
      <ComposerTrackRow testID="btw-chip-new" onPress={onNewPress}>
        <View style={styles.rowContent}>
          <ThemedPlus size={14} uniProps={mutedIconMapping} />
          <Text style={styles.newLabel} numberOfLines={1}>
            {t("workspace.tabs.actions.newBtw")}
          </Text>
        </View>
      </ComposerTrackRow>
    </ComposerTrackPill>
  );
}

function BtwPillThreadRow({
  thread,
  workspaceKey,
  agentId,
  fallbackTitle,
}: {
  thread: ProviderSubagentDescriptorPayload;
  workspaceKey: string | null;
  agentId: string;
  fallbackTitle: string;
}) {
  const threadId = btwDescriptorThreadId(thread.id);
  const onPress = useCallback(
    () => revealBtwTab({ workspaceKey, agentId, threadId }),
    [workspaceKey, agentId, threadId],
  );
  return (
    <ComposerTrackRow
      testID={threadId ? `btw-chip-thread-${threadId}` : undefined}
      onPress={onPress}
    >
      <View style={styles.rowContent}>
        <ComposerTrackMark bucket={thread.status === "running" ? "running" : null} />
        <Text style={styles.rowLabel} numberOfLines={1}>
          {thread.title || fallbackTitle}
        </Text>
      </View>
    </ComposerTrackRow>
  );
}

const styles = StyleSheet.create((theme) => ({
  rowContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    minWidth: 0,
    flex: 1,
  },
  rowLabel: {
    fontSize: theme.fontSize.sm,
    lineHeight: Math.round(theme.fontSize.sm * 1.35),
    color: theme.colors.foreground,
    flexShrink: 1,
  },
  newLabel: {
    fontSize: theme.fontSize.sm,
    lineHeight: Math.round(theme.fontSize.sm * 1.35),
    color: theme.colors.foregroundMuted,
    flexShrink: 1,
  },
}));
