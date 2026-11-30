import type { ProviderSubagentDescriptorPayload } from "@getpaseo/protocol/messages";
import { useMemo } from "react";
import { useStoreWithEqualityFn } from "zustand/traditional";
import equal from "fast-deep-equal";
import { useProviderSubagentStore } from "@/subagents/provider-store";

interface PresentationRow {
  id?: string;
  presentation?: string | null;
}

export function btwDescriptorThreadId(subagentId: string): string | null {
  return subagentId.startsWith("btw:") && subagentId.length > 4 ? subagentId.slice(4) : null;
}

export function selectBtwThreads<T extends PresentationRow>(rows: readonly T[]): T[] {
  return rows.filter((row) => row.presentation === "side_conversation");
}

export function selectBtwThread<T extends PresentationRow>(
  rows: readonly T[],
  threadId?: string | null,
): T | null {
  if (threadId) {
    return (
      rows.find(
        (row) =>
          row.presentation === "side_conversation" &&
          (row.id === threadId || row.id === `btw:${threadId}`),
      ) ?? null
    );
  }
  return rows.find((row) => row.presentation === "side_conversation") ?? null;
}

export function createBtwThreadsSelector(serverId: string, agentId: string) {
  let descriptors: ReturnType<typeof useProviderSubagentStore.getState>["descriptors"] | null =
    null;
  let threads: ProviderSubagentDescriptorPayload[] = [];
  const prefix = `${serverId}\0${agentId}\0`;
  return (state: Pick<ReturnType<typeof useProviderSubagentStore.getState>, "descriptors">) => {
    if (descriptors === state.descriptors) return threads;
    descriptors = state.descriptors;
    const next: ProviderSubagentDescriptorPayload[] = [];
    for (const [key, descriptor] of descriptors) {
      if (key.startsWith(prefix) && descriptor.presentation === "side_conversation") {
        next.push(descriptor);
      }
    }
    threads = next;
    return threads;
  };
}

export function useBtwThreads(
  serverId: string,
  agentId: string,
): ProviderSubagentDescriptorPayload[] {
  const select = useMemo(() => createBtwThreadsSelector(serverId, agentId), [serverId, agentId]);
  return useStoreWithEqualityFn(useProviderSubagentStore, select, equal);
}

export function createBtwThreadSelector(
  serverId: string,
  agentId: string,
  threadId?: string | null,
) {
  let descriptors: ReturnType<typeof useProviderSubagentStore.getState>["descriptors"] | null =
    null;
  let thread: ProviderSubagentDescriptorPayload | null = null;
  const prefix = `${serverId}\0${agentId}\0`;
  return (state: Pick<ReturnType<typeof useProviderSubagentStore.getState>, "descriptors">) => {
    if (descriptors === state.descriptors) return thread;
    descriptors = state.descriptors;
    thread = null;
    for (const [key, descriptor] of descriptors) {
      if (!key.startsWith(prefix) || descriptor.presentation !== "side_conversation") continue;
      if (!threadId || descriptor.id === threadId || descriptor.id === `btw:${threadId}`) {
        thread = descriptor;
        break;
      }
    }
    return thread;
  };
}

export function useBtwThread(serverId: string, agentId: string, threadId?: string | null) {
  const select = useMemo(
    () => createBtwThreadSelector(serverId, agentId, threadId),
    [serverId, agentId, threadId],
  );
  return useStoreWithEqualityFn(useProviderSubagentStore, select, equal);
}
