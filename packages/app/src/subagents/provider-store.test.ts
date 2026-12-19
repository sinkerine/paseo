import { createHistoryStartPagination } from "@/agent-stream/history-start-pagination";
import { DaemonConnectionError } from "@getpaseo/client/internal/daemon-client";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { ProviderSubagentDescriptorPayload } from "@getpaseo/protocol/messages";
import {
  archiveProviderSubagentsOptimistic,
  loadOlderProviderSubagentTimeline,
  observeProviderSubagentTimeline,
  providerSubagentKey,
  refreshProviderSubagents,
  resyncProviderSubagents,
  useProviderSubagentStore,
} from "./provider-store";

const SERVER_ID = "server-1";
const PARENT_ID = "parent-1";
const SUBAGENT_ID = "child-1";

/** The pane's history load is what opens a child's transcript. */
function openTimeline(provider: "codex" | "claude" = "codex") {
  useProviderSubagentStore.getState().replaceTimeline(SERVER_ID, {
    projection: "projected",
    requestId: "open-1",
    parentAgentId: PARENT_ID,
    subagentId: SUBAGENT_ID,
    provider,
    direction: "tail",
    epoch: "epoch-1",
    reset: false,
    staleCursor: false,
    gap: false,
    window: { minSeq: 0, maxSeq: 0, nextSeq: 1 },
    hasOlder: false,
    hasNewer: false,
    rows: [],
    error: null,
  });
}

afterEach(() => {
  useProviderSubagentStore.setState({
    descriptors: new Map(),
    timelines: new Map(),
    hiddenFromTrack: new Set(),
    trackExpansion: new Map(),
    pendingArchivedIds: new Set(),
    archiveFenceByParent: new Map(),
    trackedParents: new Set(),
  });
});

describe("track expansion overrides", () => {
  const descriptor: ProviderSubagentDescriptorPayload = {
    id: SUBAGENT_ID,
    parentAgentId: PARENT_ID,
    provider: "codex",
    title: "Workflow",
    toolCallId: null,
    description: null,
    status: "running",
    createdAt: "2026-10-07T10:00:00.000Z",
    updatedAt: "2026-10-07T10:00:00.000Z",
  };
  const key = providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID);

  test("retains true and false overrides across track subscriptions", () => {
    const store = useProviderSubagentStore.getState();
    store.replaceList(SERVER_ID, PARENT_ID, [descriptor]);
    expect(useProviderSubagentStore.getState().trackExpansion.has(key)).toBe(false);
    const initialExpansion = useProviderSubagentStore.getState().trackExpansion;

    store.toggleTrackExpansion(key, true);
    const expanded = useProviderSubagentStore.getState().trackExpansion;
    expect(expanded).toEqual(new Map([[key, true]]));
    expect(initialExpansion).toEqual(new Map());
    const stop = useProviderSubagentStore.subscribe(() => undefined);
    stop();
    expect(useProviderSubagentStore.getState().trackExpansion.get(key)).toBe(true);

    store.toggleTrackExpansion(key, false);
    expect(useProviderSubagentStore.getState().trackExpansion).toEqual(new Map([[key, false]]));
    expect(expanded).toEqual(new Map([[key, true]]));
    const stopReopened = useProviderSubagentStore.subscribe(() => undefined);
    expect(useProviderSubagentStore.getState().trackExpansion.get(key)).toBe(false);
    stopReopened();
  });

  test("preserves overrides through descriptor updates and authoritative list refreshes", () => {
    const store = useProviderSubagentStore.getState();
    store.replaceList(SERVER_ID, PARENT_ID, [descriptor]);
    store.toggleTrackExpansion(key, false);
    store.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: { ...descriptor, status: "completed", title: "Finished workflow" },
    });
    expect(useProviderSubagentStore.getState().trackExpansion.get(key)).toBe(false);
    store.replaceList(SERVER_ID, PARENT_ID, [descriptor]);
    expect(useProviderSubagentStore.getState().trackExpansion.get(key)).toBe(false);

    store.toggleTrackExpansion(key, true);
    store.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: { ...descriptor, title: "Updated workflow" },
    });
    store.replaceList(SERVER_ID, PARENT_ID, [{ ...descriptor, status: "completed" }]);
    expect(useProviderSubagentStore.getState().trackExpansion).toEqual(new Map([[key, true]]));
  });

  test("clears only the removed descriptor's override across hosts and parents", () => {
    const store = useProviderSubagentStore.getState();
    const otherHostKey = providerSubagentKey("server-2", PARENT_ID, SUBAGENT_ID);
    const otherParentKey = providerSubagentKey(SERVER_ID, "parent-10", SUBAGENT_ID);
    store.replaceList(SERVER_ID, PARENT_ID, [descriptor]);
    store.replaceList("server-2", PARENT_ID, [descriptor]);
    store.replaceList(SERVER_ID, "parent-10", [{ ...descriptor, parentAgentId: "parent-10" }]);
    store.toggleTrackExpansion(key, true);
    store.toggleTrackExpansion(otherHostKey, false);
    store.toggleTrackExpansion(otherParentKey, true);
    const previousExpansion = useProviderSubagentStore.getState().trackExpansion;

    store.applyUpdate(SERVER_ID, {
      kind: "remove",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
    });
    store.applyUpdate(SERVER_ID, { kind: "upsert", subagent: descriptor });

    expect(useProviderSubagentStore.getState().trackExpansion).toEqual(
      new Map([
        [otherHostKey, false],
        [otherParentKey, true],
      ]),
    );
    expect(previousExpansion.get(key)).toBe(true);
  });

  test("cleans absent descriptors from authoritative lists while retaining other overrides", () => {
    const store = useProviderSubagentStore.getState();
    const retained = { ...descriptor, id: "retained-child" };
    const retainedKey = providerSubagentKey(SERVER_ID, PARENT_ID, retained.id);
    const otherHostKey = providerSubagentKey("server-2", PARENT_ID, SUBAGENT_ID);
    const otherParentKey = providerSubagentKey(SERVER_ID, "parent-10", SUBAGENT_ID);
    store.replaceList(SERVER_ID, PARENT_ID, [descriptor, retained]);
    store.replaceList("server-2", PARENT_ID, [descriptor]);
    store.replaceList(SERVER_ID, "parent-10", [{ ...descriptor, parentAgentId: "parent-10" }]);
    store.toggleTrackExpansion(key, false);
    store.toggleTrackExpansion(retainedKey, true);
    store.toggleTrackExpansion(otherHostKey, true);
    store.toggleTrackExpansion(otherParentKey, false);
    const previousExpansion = useProviderSubagentStore.getState().trackExpansion;

    store.replaceList(SERVER_ID, PARENT_ID, [retained]);
    store.replaceList(SERVER_ID, PARENT_ID, [descriptor, retained]);
    expect(useProviderSubagentStore.getState().trackExpansion).toEqual(
      new Map([
        [retainedKey, true],
        [otherHostKey, true],
        [otherParentKey, false],
      ]),
    );
    expect(previousExpansion.get(key)).toBe(false);

    store.replaceList(SERVER_ID, PARENT_ID, []);
    expect(useProviderSubagentStore.getState().trackExpansion).toEqual(
      new Map([
        [otherHostKey, true],
        [otherParentKey, false],
      ]),
    );
  });
});

describe("provider subagent client store", () => {
  test("keeps a finished subagent listed without creating a transcript nobody opened", () => {
    const store = useProviderSubagentStore.getState();
    const subagent: ProviderSubagentDescriptorPayload = {
      id: SUBAGENT_ID,
      parentAgentId: PARENT_ID,
      provider: "claude",
      title: "Explore",
      description: null,
      toolCallId: null,
      status: "running",
      createdAt: "2026-07-12T10:00:00.000Z",
      updatedAt: "2026-07-12T10:00:00.000Z",
    };
    store.applyUpdate(SERVER_ID, { kind: "upsert", subagent });
    store.applyUpdate(SERVER_ID, {
      kind: "timeline",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "claude",
      epoch: "epoch-1",
      seq: 1,
      timestamp: "2026-07-12T10:00:01.000Z",
      item: { type: "assistant_message", text: "Subagent output." },
    });
    store.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: { ...subagent, status: "completed", updatedAt: "2026-07-12T10:00:02.000Z" },
    });

    const key = providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID);
    expect(useProviderSubagentStore.getState().descriptors.get(key)?.status).toBe("completed");
    expect(useProviderSubagentStore.getState().timelines.has(key)).toBe(false);
  });

  test("keeps streaming output into a transcript that was opened", () => {
    openTimeline("claude");
    useProviderSubagentStore.getState().applyUpdate(SERVER_ID, {
      kind: "timeline",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "claude",
      epoch: "epoch-1",
      seq: 1,
      timestamp: "2026-07-12T10:00:01.000Z",
      item: { type: "assistant_message", text: "Live output." },
    });

    const timeline = useProviderSubagentStore
      .getState()
      .timelines.get(providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID));
    expect(timeline?.lastSeq).toBe(1);
  });

  test("builds a shared stream model from ordered provider updates", () => {
    openTimeline();
    const subagents = useProviderSubagentStore.getState();
    subagents.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: {
        id: SUBAGENT_ID,
        parentAgentId: PARENT_ID,
        provider: "codex",
        title: "Explore",
        description: "Inspect the repository",
        status: "running",
        createdAt: "2026-07-12T10:00:00.000Z",
        updatedAt: "2026-07-12T10:00:00.000Z",
        toolCallId: "call-1",
      },
    });
    subagents.applyUpdate(SERVER_ID, {
      kind: "timeline",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      epoch: "epoch-1",
      seq: 2,
      timestamp: "2026-07-12T10:00:02.000Z",
      item: { type: "assistant_message", text: "New live output." },
    });
    subagents.replaceTimeline(SERVER_ID, {
      projection: "projected",
      requestId: "history-1",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      direction: "tail",
      epoch: "epoch-1",
      reset: false,
      staleCursor: false,
      gap: false,
      window: { minSeq: 1, maxSeq: 1, nextSeq: 2 },
      hasOlder: false,
      hasNewer: true,
      rows: [
        {
          seq: 1,
          timestamp: "2026-07-12T10:00:01.000Z",
          item: { type: "assistant_message", text: "Older history." },
        },
      ],
      error: null,
    });
    const liveTimeline = useProviderSubagentStore
      .getState()
      .timelines.get(providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID));
    subagents.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: {
        id: SUBAGENT_ID,
        parentAgentId: PARENT_ID,
        provider: "codex",
        title: "Explore",
        description: "Inspect the repository",
        status: "running",
        createdAt: "2026-07-12T10:00:00.000Z",
        updatedAt: "2026-07-12T10:00:01.500Z",
        toolCallId: "call-1",
      },
    });
    expect(
      useProviderSubagentStore
        .getState()
        .timelines.get(providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID)),
    ).toBe(liveTimeline);
    subagents.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: {
        id: SUBAGENT_ID,
        parentAgentId: PARENT_ID,
        provider: "codex",
        title: "Explore",
        description: "Inspect the repository",
        status: "completed",
        createdAt: "2026-07-12T10:00:00.000Z",
        updatedAt: "2026-07-12T10:00:02.000Z",
        toolCallId: "call-1",
      },
    });

    const key = providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID);
    const state = useProviderSubagentStore.getState();
    expect(state.descriptors.get(key)?.status).toBe("completed");
    expect(state.timelines.get(key)?.head).toEqual([]);
    expect(
      state.timelines
        .get(key)
        ?.tail.map((item) => (item.kind === "assistant_message" ? item.text : ""))
        .join(""),
    ).toBe("Older history.New live output.");
  });

  test("removes timelines for children no longer returned by the provider", () => {
    openTimeline();
    const store = useProviderSubagentStore.getState();
    store.applyUpdate(SERVER_ID, {
      kind: "timeline",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      epoch: "epoch-1",
      seq: 1,
      timestamp: "2026-07-12T10:00:01.000Z",
      item: { type: "assistant_message", text: "Removed child output." },
    });

    store.replaceList(SERVER_ID, PARENT_ID, []);

    expect(
      useProviderSubagentStore
        .getState()
        .timelines.has(providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID)),
    ).toBe(false);
  });

  test("hides finished children locally without removing their timelines", () => {
    openTimeline();
    const store = useProviderSubagentStore.getState();
    store.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: {
        id: SUBAGENT_ID,
        parentAgentId: PARENT_ID,
        provider: "codex",
        title: "Finished child",
        description: null,
        status: "completed",
        createdAt: "2026-07-12T10:00:00.000Z",
        updatedAt: "2026-07-12T10:00:02.000Z",
        toolCallId: "call-1",
      },
    });
    store.applyUpdate(SERVER_ID, {
      kind: "timeline",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      epoch: "epoch-1",
      seq: 1,
      timestamp: "2026-07-12T10:00:01.000Z",
      item: { type: "assistant_message", text: "Finished output." },
    });

    store.hideFromTrack(SERVER_ID, PARENT_ID, [SUBAGENT_ID]);

    const state = useProviderSubagentStore.getState();
    const key = providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID);
    expect(state.descriptors.get(key)?.title).toBe("Finished child");
    expect(state.hiddenFromTrack.has(key)).toBe(true);
    expect(state.timelines.get(key)?.tail).toEqual([
      expect.objectContaining({ kind: "assistant_message", text: "Finished output." }),
    ]);
  });

  test("reveals a hidden child when the provider reports it running again", () => {
    const store = useProviderSubagentStore.getState();
    const completed = {
      id: SUBAGENT_ID,
      parentAgentId: PARENT_ID,
      provider: "codex" as const,
      title: "Finished child",
      description: null,
      status: "completed" as const,
      createdAt: "2026-07-12T10:00:00.000Z",
      updatedAt: "2026-07-12T10:00:02.000Z",
      toolCallId: "call-1",
    };
    store.applyUpdate(SERVER_ID, { kind: "upsert", subagent: completed });
    store.hideFromTrack(SERVER_ID, PARENT_ID, [SUBAGENT_ID]);
    store.replaceList(SERVER_ID, PARENT_ID, [completed]);

    const key = providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID);
    expect(useProviderSubagentStore.getState().hiddenFromTrack.has(key)).toBe(true);

    store.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: { ...completed, status: "running", updatedAt: "2026-07-12T10:01:00.000Z" },
    });

    expect(useProviderSubagentStore.getState().hiddenFromTrack.has(key)).toBe(false);
  });

  test("keeps hidden state when a child temporarily disappears from the provider list", () => {
    const store = useProviderSubagentStore.getState();
    store.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: {
        id: SUBAGENT_ID,
        parentAgentId: PARENT_ID,
        provider: "codex",
        title: "Finished child",
        description: null,
        status: "completed",
        createdAt: "2026-07-12T10:00:00.000Z",
        updatedAt: "2026-07-12T10:00:02.000Z",
        toolCallId: "call-1",
      },
    });
    store.hideFromTrack(SERVER_ID, PARENT_ID, [SUBAGENT_ID]);

    store.replaceList(SERVER_ID, PARENT_ID, []);

    const state = useProviderSubagentStore.getState();
    const key = providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID);
    expect(state.descriptors.has(key)).toBe(false);
    expect(state.hiddenFromTrack.has(key)).toBe(true);
  });

  test("keeps a finished child hidden across remove and history replay", () => {
    const store = useProviderSubagentStore.getState();
    const completed = {
      id: SUBAGENT_ID,
      parentAgentId: PARENT_ID,
      provider: "codex" as const,
      title: "Finished child",
      description: null,
      status: "completed" as const,
      createdAt: "2026-07-12T10:00:00.000Z",
      updatedAt: "2026-07-12T10:00:02.000Z",
      toolCallId: "call-1",
    };
    store.applyUpdate(SERVER_ID, { kind: "upsert", subagent: completed });
    store.hideFromTrack(SERVER_ID, PARENT_ID, [SUBAGENT_ID]);
    store.applyUpdate(SERVER_ID, {
      kind: "remove",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
    });
    store.applyUpdate(SERVER_ID, { kind: "upsert", subagent: completed });

    const key = providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID);
    expect(useProviderSubagentStore.getState().hiddenFromTrack.has(key)).toBe(true);
  });
  test("applies terminal list status to a timeline received before its descriptor", () => {
    openTimeline();
    const store = useProviderSubagentStore.getState();
    store.applyUpdate(SERVER_ID, {
      kind: "timeline",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      epoch: "epoch-1",
      seq: 1,
      timestamp: "2026-07-12T10:00:01.000Z",
      item: { type: "assistant_message", text: "Restored output." },
    });
    const key = providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID);
    expect(useProviderSubagentStore.getState().timelines.get(key)?.head).not.toEqual([]);

    store.replaceList(SERVER_ID, PARENT_ID, [
      {
        id: SUBAGENT_ID,
        parentAgentId: PARENT_ID,
        provider: "codex",
        title: "Restored child",
        description: null,
        status: "completed",
        createdAt: "2026-07-12T10:00:00.000Z",
        updatedAt: "2026-07-12T10:00:02.000Z",
        toolCallId: "call-1",
      },
    ]);

    const timeline = useProviderSubagentStore.getState().timelines.get(key);
    expect(timeline?.head).toEqual([]);
    expect(timeline?.tail).toEqual([
      expect.objectContaining({ kind: "assistant_message", text: "Restored output." }),
    ]);
  });

  test("keeps late timeline rows terminal after the descriptor completes", () => {
    openTimeline();
    const store = useProviderSubagentStore.getState();
    store.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: {
        id: SUBAGENT_ID,
        parentAgentId: PARENT_ID,
        provider: "codex",
        title: "Restored child",
        description: null,
        status: "completed",
        createdAt: "2026-07-12T10:00:00.000Z",
        updatedAt: "2026-07-12T10:00:02.000Z",
        toolCallId: "call-1",
      },
    });
    store.applyUpdate(SERVER_ID, {
      kind: "timeline",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      epoch: "epoch-1",
      seq: 1,
      timestamp: "2026-07-12T10:00:01.000Z",
      item: { type: "assistant_message", text: "Late restored output." },
    });

    const timeline = useProviderSubagentStore
      .getState()
      .timelines.get(providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID));
    expect(timeline?.head).toEqual([]);
    expect(timeline?.tail).toEqual([
      expect.objectContaining({ kind: "assistant_message", text: "Late restored output." }),
    ]);
  });

  test("merges bounded older pages and tracks whether more history remains", () => {
    const store = useProviderSubagentStore.getState();
    store.replaceTimeline(SERVER_ID, {
      projection: "projected",
      requestId: "tail-page",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      direction: "tail",
      epoch: "epoch-1",
      reset: false,
      staleCursor: false,
      gap: false,
      window: { minSeq: 2, maxSeq: 2, nextSeq: 3 },
      hasOlder: true,
      hasNewer: false,
      rows: [
        {
          seq: 2,
          timestamp: "2026-07-12T10:00:02.000Z",
          item: { type: "assistant_message", text: "Recent output." },
        },
      ],
      error: null,
    });
    store.replaceTimeline(SERVER_ID, {
      projection: "projected",
      requestId: "older-page",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      direction: "before",
      epoch: "epoch-1",
      reset: false,
      staleCursor: false,
      gap: false,
      window: { minSeq: 1, maxSeq: 2, nextSeq: 3 },
      hasOlder: false,
      hasNewer: true,
      rows: [
        {
          seq: 1,
          timestamp: "2026-07-12T10:00:01.000Z",
          item: { type: "assistant_message", text: "Older output." },
        },
      ],
      error: null,
    });

    const timeline = useProviderSubagentStore
      .getState()
      .timelines.get(providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID));
    expect(timeline?.hasOlder).toBe(false);
    expect(timeline?.cursor).toMatchObject({ startSeq: 1, endSeq: 2 });
    expect([...(timeline?.tail ?? []), ...(timeline?.head ?? [])]).toEqual([
      expect.objectContaining({ kind: "assistant_message", text: "Older output.Recent output." }),
    ]);
  });

  test("ignores delayed live updates from a stale timeline epoch", () => {
    const store = useProviderSubagentStore.getState();
    store.replaceTimeline(SERVER_ID, {
      projection: "projected",
      requestId: "current-page",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      direction: "tail",
      epoch: "epoch-current",
      reset: true,
      staleCursor: false,
      gap: false,
      window: { minSeq: 2, maxSeq: 2, nextSeq: 3 },
      hasOlder: false,
      hasNewer: false,
      rows: [
        {
          seq: 2,
          timestamp: "2026-07-12T10:00:02.000Z",
          item: { type: "assistant_message", text: "Current output." },
        },
      ],
      error: null,
    });

    store.applyUpdate(SERVER_ID, {
      kind: "timeline",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      epoch: "epoch-stale",
      seq: 3,
      timestamp: "2026-07-12T10:00:03.000Z",
      item: { type: "assistant_message", text: "Stale output." },
    });

    const timeline = useProviderSubagentStore
      .getState()
      .timelines.get(providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID));
    expect(timeline?.epoch).toBe("epoch-current");
    expect(timeline?.cursor).toMatchObject({ startSeq: 2, endSeq: 2 });
    expect([...(timeline?.tail ?? []), ...(timeline?.head ?? [])]).toEqual([
      expect.objectContaining({ kind: "assistant_message", text: "Current output." }),
    ]);
  });

  test("replaces cached rows with an authoritative tail page after a reconnect gap", () => {
    const store = useProviderSubagentStore.getState();
    store.replaceTimeline(SERVER_ID, {
      projection: "projected",
      requestId: "old-tail",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      direction: "tail",
      epoch: "epoch-1",
      reset: false,
      staleCursor: false,
      gap: false,
      window: { minSeq: 1, maxSeq: 500, nextSeq: 501 },
      hasOlder: true,
      hasNewer: false,
      rows: [
        {
          seq: 100,
          timestamp: "2026-07-12T10:00:00.000Z",
          item: { type: "assistant_message", text: "Old cached output." },
        },
      ],
      error: null,
    });
    store.replaceTimeline(SERVER_ID, {
      projection: "projected",
      requestId: "reconnect-tail",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      direction: "tail",
      epoch: "epoch-1",
      reset: false,
      staleCursor: false,
      gap: false,
      window: { minSeq: 1, maxSeq: 500, nextSeq: 501 },
      hasOlder: true,
      hasNewer: false,
      rows: [
        {
          seq: 401,
          timestamp: "2026-07-12T10:00:01.000Z",
          item: { type: "assistant_message", text: "Current tail output." },
        },
      ],
      error: null,
    });

    const timeline = useProviderSubagentStore
      .getState()
      .timelines.get(providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID));
    expect(timeline?.cursor).toMatchObject({ startSeq: 401, endSeq: 401 });
    expect([...(timeline?.tail ?? []), ...(timeline?.head ?? [])]).toEqual([
      expect.objectContaining({ kind: "assistant_message", text: "Current tail output." }),
    ]);
  });
});

describe("projected child history", () => {
  const key = providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID);
  const timestamp = "2026-09-14T00:00:00.000Z";
  const current = () => useProviderSubagentStore.getState().timelines.get(key)!;
  const text = () =>
    [...current().tail, ...current().head]
      .map((item) => (item.kind === "assistant_message" ? item.text : ""))
      .join("");
  function stream(seq: number, value: string) {
    useProviderSubagentStore.getState().applyUpdate(SERVER_ID, {
      kind: "timeline",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      epoch: "e",
      seq,
      timestamp,
      item: { type: "assistant_message", messageId: "m", text: value },
    });
  }
  type Payload = Parameters<
    ReturnType<typeof useProviderSubagentStore.getState>["replaceTimeline"]
  >[1];
  function response(
    value: string,
    seqStart: number,
    seqEnd: number,
    direction: "tail" | "after" = "tail",
  ): Payload {
    return {
      requestId: "r",
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      provider: "codex",
      epoch: "e",
      direction,
      projection: "projected",
      reset: false,
      staleCursor: false,
      gap: false,
      window: { minSeq: 1, maxSeq: seqEnd, nextSeq: seqEnd + 1 },
      startCursor: { epoch: "e", seq: seqStart },
      endCursor: { epoch: "e", seq: seqEnd },
      hasOlder: false,
      hasNewer: false,
      error: null,
      rows: [
        {
          seq: seqEnd,
          seqStart,
          seqEnd,
          sourceSeqRanges: [{ startSeq: seqStart, endSeq: seqEnd }],
          timestamp,
          item: { type: "assistant_message", messageId: "m", text: value },
        },
      ],
    };
  }
  function page(
    value: string,
    seqStart: number,
    seqEnd: number,
    direction: "tail" | "after" = "tail",
  ) {
    useProviderSubagentStore
      .getState()
      .replaceTimeline(SERVER_ID, response(value, seqStart, seqEnd, direction));
  }
  test("older child history completes only after the delayed page is applied", async () => {
    const tail = { ...response("B", 2, 2), hasOlder: true };
    useProviderSubagentStore.getState().replaceTimeline(SERVER_ID, tail);
    let deliver!: (payload: Payload) => void;
    const client = {
      fetchProviderSubagentTimeline: () =>
        new Promise<Payload>((resolve) => {
          deliver = resolve;
        }),
    };
    let completed = false;
    const request = loadOlderProviderSubagentTimeline({
      client,
      serverId: SERVER_ID,
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      limit: 100,
    }).then((result) => {
      completed = true;
      return result;
    });
    await Promise.resolve();
    expect(completed).toBe(false);
    deliver({ ...response("A", 1, 1), direction: "before" });
    expect(await request).toBe(true);
    expect(current().cursor?.startSeq).toBe(1);
  });
  test("bounds an older child request so a timeout permits another attempt", async () => {
    vi.useFakeTimers();
    try {
      useProviderSubagentStore
        .getState()
        .replaceTimeline(SERVER_ID, { ...response("B", 2, 2), hasOlder: true });
      const timeouts: Array<number | undefined> = [];
      const client = {
        fetchProviderSubagentTimeline: (
          _parent: string,
          _child: string,
          options: { timeout?: number },
        ) => {
          timeouts.push(options.timeout);
          return new Promise<Payload>((_resolve, reject) =>
            setTimeout(() => reject(new Error("timeout")), options.timeout ?? 60_000),
          );
        },
      };
      let loading = false;
      const pagination = createHistoryStartPagination({
        initiallyVisible: true,
        read: () => ({
          distanceFromHistoryStart: 0,
          isUnderfilled: true,
          hasOlderHistory: true,
          isLoadingOlderHistory: loading,
          isReady: true,
          progressKey: "e:2",
        }),
        load: async () => {
          loading = true;
          try {
            return await loadOlderProviderSubagentTimeline({
              client,
              serverId: SERVER_ID,
              parentAgentId: PARENT_ID,
              subagentId: SUBAGENT_ID,
              limit: 100,
            });
          } catch {
            return false;
          } finally {
            loading = false;
          }
        },
        changed: () => {},
        scheduleSettle: () => {},
      });
      pagination.update();
      expect(timeouts).toEqual([10_000]);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(pagination.state.status).toBe("failed");
      pagination.rearm();
      expect(timeouts).toEqual([10_000, 10_000]);
      expect(pagination.state.status).toBe("loading");
      pagination.dispose();
      await vi.advanceTimersByTimeAsync(10_000);
    } finally {
      vi.useRealTimers();
    }
  });
  test("replaces overlapping fetched text and continues live streaming", () => {
    page("AB", 1, 2);
    stream(3, "C");
    page("ABCD", 1, 4, "after");
    expect(text()).toBe("ABCD");
    stream(5, "E");
    expect(text()).toBe("ABCDE");
  });
  test("reconciles a tail snapshot racing newer live text", () => {
    stream(1, "A");
    stream(2, "B");
    stream(3, "C");
    page("AB", 1, 2);
    page("ABC", 1, 3);
    expect(text()).toBe("ABC");
    expect(current().needsRefresh).toBe(false);
  });
  test("recovers a live sequence gap while observed and stops fetching when closed", async () => {
    let calls = 0;
    const client = {
      async fetchProviderSubagentTimeline() {
        calls++;
        return calls === 1 ? response("A", 1, 1) : response("ABC", 1, 3);
      },
    };
    const errors: unknown[] = [];
    const stop = observeProviderSubagentTimeline({
      client,
      serverId: SERVER_ID,
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      limit: 100,
      reportError: (error) => {
        errors.push(error);
      },
    });
    try {
      await expect.poll(() => current()?.cursor?.endSeq).toBe(1);
      stream(3, "C");
      await expect.poll(text).toBe("ABC");
      expect(calls).toBe(2);
      expect(current().needsRefresh).toBe(false);
    } finally {
      stop();
    }
    stream(5, "E");
    await Promise.resolve();
    expect(calls).toBe(2);
    expect(errors).toEqual([]);
  });
  test("retries a disconnected history read on the next stream update", async () => {
    let calls = 0;
    const errors: unknown[] = [];
    const stop = observeProviderSubagentTimeline({
      client: {
        async fetchProviderSubagentTimeline() {
          calls++;
          if (calls === 2) throw new DaemonConnectionError("Connection lost");
          return calls === 1 ? response("A", 1, 1) : response("ABCD", 1, 4);
        },
      },
      serverId: SERVER_ID,
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      limit: 100,
      reportError: (error) => {
        errors.push(error);
      },
    });
    try {
      await expect.poll(() => current()?.cursor?.endSeq).toBe(1);
      stream(3, "C");
      await expect.poll(() => calls).toBe(2);
      expect(current().needsRefresh).toBe(true);
      stream(4, "D");
      await expect.poll(text).toBe("ABCD");
      expect(current().needsRefresh).toBe(false);
      expect(errors).toEqual([]);
    } finally {
      stop();
    }
  });
  test("reports unexpected child history failures", async () => {
    const failure = new TypeError("Invalid child timeline response");
    const errors: unknown[] = [];
    const stop = observeProviderSubagentTimeline({
      client: {
        async fetchProviderSubagentTimeline() {
          throw failure;
        },
      },
      serverId: SERVER_ID,
      parentAgentId: PARENT_ID,
      subagentId: SUBAGENT_ID,
      limit: 100,
      reportError: (error) => {
        errors.push(error);
      },
    });
    try {
      await expect.poll(() => errors).toEqual([failure]);
    } finally {
      stop();
    }
  });
  test("keeps a completed tool at its original position after fetching its latest update", () => {
    const payload = response("Answer", 1, 5);
    payload.rows = [
      {
        seq: 5,
        seqStart: 1,
        seqEnd: 5,
        sourceSeqRanges: [
          { startSeq: 1, endSeq: 1 },
          { startSeq: 5, endSeq: 5 },
        ],
        timestamp,
        item: {
          type: "tool_call",
          callId: "t",
          name: "shell",
          status: "completed",
          error: null,
          detail: { type: "plain_text", label: "work" },
        },
      },
      {
        seq: 4,
        seqStart: 2,
        seqEnd: 4,
        sourceSeqRanges: [{ startSeq: 2, endSeq: 4 }],
        timestamp,
        item: { type: "assistant_message", text: "Answer", messageId: "m" },
      },
    ];
    useProviderSubagentStore.getState().replaceTimeline(SERVER_ID, payload);
    expect([...current().tail, ...current().head].map((item) => item.kind)).toEqual([
      "tool_call",
      "assistant_message",
    ]);
  });
  test("retains projected display state rather than cumulative tool snapshots", () => {
    openTimeline();
    for (let seq = 1; seq <= 2000; seq++) {
      useProviderSubagentStore.getState().applyUpdate(SERVER_ID, {
        kind: "timeline",
        parentAgentId: PARENT_ID,
        subagentId: SUBAGENT_ID,
        provider: "codex",
        epoch: "epoch-1",
        seq,
        timestamp,
        item: {
          type: "tool_call",
          callId: "tool",
          name: "task",
          status: "running",
          error: null,
          detail: { type: "sub_agent", description: "Child", log: "x".repeat(seq * 128) },
        },
      });
    }
    expect([...current().tail, ...current().head]).toHaveLength(1);
    expect(JSON.stringify(current()).length).toBeLessThan(1_000_000);
    expect(current().lastSeq).toBe(2000);
  });
});

describe("resyncing after the update feed resubscribes", () => {
  function child(
    id: string,
    parentAgentId: string,
    status: ProviderSubagentDescriptorPayload["status"],
  ): ProviderSubagentDescriptorPayload {
    return {
      id,
      parentAgentId,
      provider: "claude",
      title: "Explore",
      description: null,
      status,
      createdAt: "2026-10-07T10:00:00.000Z",
      updatedAt: "2026-10-07T10:00:00.000Z",
      toolCallId: id,
    };
  }

  function fakeDaemon(lists: Record<string, ProviderSubagentDescriptorPayload[]>) {
    const requested: string[] = [];
    return {
      requested,
      lists,
      client: {
        listProviderSubagents: async (parentAgentId: string) => {
          requested.push(parentAgentId);
          return {
            requestId: "list",
            parentAgentId,
            subagents: lists[parentAgentId] ?? [],
            error: null,
          };
        },
      },
    };
  }

  const status = (parentAgentId: string, subagentId: string) =>
    useProviderSubagentStore
      .getState()
      .descriptors.get(providerSubagentKey(SERVER_ID, parentAgentId, subagentId))?.status;

  test("catches up on children that finished or started while updates were not delivered", async () => {
    const daemon = fakeDaemon({ [PARENT_ID]: [child("child-1", PARENT_ID, "running")] });
    await refreshProviderSubagents(daemon.client, SERVER_ID, PARENT_ID);
    expect(status(PARENT_ID, "child-1")).toBe("running");

    // The connection dropped: the daemon finished child-1 and ran child-2 without telling us.
    daemon.lists[PARENT_ID] = [
      child("child-1", PARENT_ID, "completed"),
      child("child-2", PARENT_ID, "completed"),
    ];
    await resyncProviderSubagents(daemon.client, SERVER_ID);

    expect(status(PARENT_ID, "child-1")).toBe("completed");
    expect(status(PARENT_ID, "child-2")).toBe("completed");
  });

  test("catches up on a parent whose first list failed while disconnected", async () => {
    const daemon = fakeDaemon({});
    const disconnected = {
      listProviderSubagents: async () => {
        throw new DaemonConnectionError("Transport not connected");
      },
    };
    await expect(
      refreshProviderSubagents(disconnected, SERVER_ID, PARENT_ID),
    ).rejects.toBeInstanceOf(DaemonConnectionError);
    useProviderSubagentStore.getState().applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: child("child-1", PARENT_ID, "running"),
    });

    // The connection dropped again: the daemon finished child-1 without telling us.
    daemon.lists[PARENT_ID] = [child("child-1", PARENT_ID, "completed")];
    await resyncProviderSubagents(daemon.client, SERVER_ID);

    expect(status(PARENT_ID, "child-1")).toBe("completed");
  });

  test("reported list errors reject shared waiters, preserve cached rows and allow same-client retry", async () => {
    const cached = child("cached", PARENT_ID, "running");
    useProviderSubagentStore.getState().replaceList(SERVER_ID, PARENT_ID, [cached]);
    const listProviderSubagents = vi.fn().mockResolvedValueOnce({
      requestId: "failed",
      parentAgentId: PARENT_ID,
      subagents: [],
      error: "Provider list unavailable",
    });
    const client = { listProviderSubagents };
    const first = refreshProviderSubagents(client, SERVER_ID, PARENT_ID);
    const second = refreshProviderSubagents(client, SERVER_ID, PARENT_ID);
    expect(first).toBe(second);
    const results = await Promise.allSettled([first, second]);
    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    for (const result of results)
      if (result.status === "rejected")
        expect(result.reason.message).toBe("Provider list unavailable");
    expect(listProviderSubagents).toHaveBeenCalledTimes(1);
    expect([...useProviderSubagentStore.getState().descriptors.values()]).toEqual([cached]);
    expect(
      useProviderSubagentStore.getState().trackedParents.has(`${SERVER_ID}\0${PARENT_ID}\0`),
    ).toBe(true);
    const fresh = child("fresh", PARENT_ID, "completed");
    listProviderSubagents.mockResolvedValueOnce({
      requestId: "success",
      parentAgentId: PARENT_ID,
      subagents: [fresh],
      error: null,
    });
    await refreshProviderSubagents(client, SERVER_ID, PARENT_ID);
    expect(listProviderSubagents).toHaveBeenCalledTimes(2);
    expect([...useProviderSubagentStore.getState().descriptors.values()]).toEqual([fresh]);
  });

  test("lists again only the parents this server was showing", async () => {
    const daemon = fakeDaemon({});
    await refreshProviderSubagents(daemon.client, SERVER_ID, PARENT_ID);
    await refreshProviderSubagents(daemon.client, "server-2", "other-parent");
    daemon.requested.length = 0;

    await resyncProviderSubagents(daemon.client, SERVER_ID);

    expect(daemon.requested).toEqual([PARENT_ID]);
  });
});

describe("optimistic provider subagent archival and descriptor hydration", () => {
  function descriptor(
    id: string,
    overrides: Partial<ProviderSubagentDescriptorPayload> = {},
  ): ProviderSubagentDescriptorPayload {
    return {
      id,
      parentAgentId: PARENT_ID,
      provider: "claude",
      title: "Explore",
      description: `Task ${id}`,
      status: "completed",
      createdAt: "2026-12-16T10:00:00.000Z",
      updatedAt: "2026-12-16T10:00:01.000Z",
      toolCallId: `call-${id}`,
      ...overrides,
    };
  }

  test("marks finished children pending archive synchronously, fences stale list/upsert responses, and clears on confirm or resume", async () => {
    const store = useProviderSubagentStore.getState();
    const childA = descriptor("child-a");
    const childB = descriptor("child-b");
    const childRunning = descriptor("child-running", { status: "running" });

    store.applyUpdate(SERVER_ID, { kind: "upsert", subagent: childA });
    store.applyUpdate(SERVER_ID, { kind: "upsert", subagent: childB });
    store.applyUpdate(SERVER_ID, { kind: "upsert", subagent: childRunning });

    let resolveStaleList!: (value: {
      requestId: string;
      parentAgentId: string;
      subagents: ProviderSubagentDescriptorPayload[];
      error: null;
    }) => void;
    const staleListPromise = refreshProviderSubagents(
      {
        listProviderSubagents: () =>
          new Promise((resolve) => {
            resolveStaleList = resolve;
          }),
      },
      SERVER_ID,
      PARENT_ID,
    );

    store.markPendingArchive(SERVER_ID, PARENT_ID, ["child-a", "child-b", "child-running"]);

    const keyA = providerSubagentKey(SERVER_ID, PARENT_ID, "child-a");
    const keyB = providerSubagentKey(SERVER_ID, PARENT_ID, "child-b");
    const keyRunning = providerSubagentKey(SERVER_ID, PARENT_ID, "child-running");

    expect(useProviderSubagentStore.getState().pendingArchivedIds.has(keyA)).toBe(true);
    expect(useProviderSubagentStore.getState().pendingArchivedIds.has(keyB)).toBe(true);
    expect(useProviderSubagentStore.getState().pendingArchivedIds.has(keyRunning)).toBe(false);

    // Stale pre-archive list response (even showing child-a as running) must NOT clear pendingArchivedIds.
    resolveStaleList({
      requestId: "stale-list",
      parentAgentId: PARENT_ID,
      subagents: [{ ...childA, status: "running", archivedAt: null }, childB, childRunning],
      error: null,
    });
    await staleListPromise;

    expect(useProviderSubagentStore.getState().pendingArchivedIds.has(keyA)).toBe(true);
    expect(useProviderSubagentStore.getState().pendingArchivedIds.has(keyB)).toBe(true);

    // Stale terminal upsert without archivedAt must NOT clear pendingArchivedIds.
    store.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: { ...childA, updatedAt: "2026-12-16T10:00:02.000Z", archivedAt: null },
    });
    expect(useProviderSubagentStore.getState().pendingArchivedIds.has(keyA)).toBe(true);

    // Daemon confirming archivedAt clears pendingArchivedIds and persists archivedAt on the descriptor.
    store.confirmArchived(SERVER_ID, PARENT_ID, [
      { subagentId: "child-a", archivedAt: "2026-12-16T10:01:00.000Z" },
    ]);
    expect(useProviderSubagentStore.getState().pendingArchivedIds.has(keyA)).toBe(false);
    expect(useProviderSubagentStore.getState().descriptors.get(keyA)?.archivedAt).toBe(
      "2026-12-16T10:01:00.000Z",
    );

    // Partial failure rollback restores ONLY child-b while child-a remains archived.
    store.rollbackPendingArchive(SERVER_ID, PARENT_ID, ["child-b"]);
    expect(useProviderSubagentStore.getState().pendingArchivedIds.has(keyB)).toBe(false);
    expect(useProviderSubagentStore.getState().descriptors.get(keyA)?.archivedAt).toBe(
      "2026-12-16T10:01:00.000Z",
    );

    // Provider resuming child-a clears archivedAt so it reappears.
    store.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: {
        ...childA,
        status: "running",
        archivedAt: null,
        updatedAt: "2026-12-16T10:02:00.000Z",
      },
    });
    expect(useProviderSubagentStore.getState().descriptors.get(keyA)?.archivedAt).toBeNull();
    expect(useProviderSubagentStore.getState().descriptors.get(keyA)?.status).toBe("running");
  });

  test("fresh replaceList clears archivedAt when a child resumed and finished while disconnected", () => {
    const store = useProviderSubagentStore.getState();
    const key = providerSubagentKey(SERVER_ID, PARENT_ID, "resumed-child");

    store.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: descriptor("resumed-child", {
        status: "completed",
        archivedAt: "2026-12-16T10:01:00.000Z",
        updatedAt: "2026-12-16T10:00:00.000Z",
      }),
    });
    expect(useProviderSubagentStore.getState().descriptors.get(key)?.archivedAt).toBe(
      "2026-12-16T10:01:00.000Z",
    );

    const currentFence =
      useProviderSubagentStore
        .getState()
        .archiveFenceByParent.get(`${SERVER_ID}\0${PARENT_ID}\0`) ?? 0;
    store.replaceList(
      SERVER_ID,
      PARENT_ID,
      [
        descriptor("resumed-child", {
          status: "completed",
          archivedAt: null,
          updatedAt: "2026-12-16T10:05:00.000Z",
        }),
      ],
      { expectedArchiveFence: currentFence },
    );

    expect(useProviderSubagentStore.getState().descriptors.get(key)?.archivedAt).toBeNull();
  });

  test("replaceTimeline ignores an older archived descriptor after the child resumed running", () => {
    const store = useProviderSubagentStore.getState();
    const key = providerSubagentKey(SERVER_ID, PARENT_ID, "child-race");

    store.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: descriptor("child-race", {
        status: "completed",
        archivedAt: "2026-12-16T10:01:00.000Z",
        updatedAt: "2026-12-16T10:00:00.000Z",
      }),
    });
    store.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: descriptor("child-race", {
        status: "running",
        archivedAt: null,
        updatedAt: "2026-12-16T10:02:00.000Z",
      }),
    });

    // Late timeline.get.response read before the resume arrived.
    store.replaceTimeline(SERVER_ID, {
      projection: "projected",
      requestId: "timeline-stale",
      parentAgentId: PARENT_ID,
      subagentId: "child-race",
      provider: "claude",
      direction: "tail",
      epoch: "epoch-1",
      reset: true,
      staleCursor: false,
      gap: false,
      window: { minSeq: 1, maxSeq: 1, nextSeq: 2 },
      hasOlder: false,
      hasNewer: false,
      descriptor: descriptor("child-race", {
        status: "completed",
        archivedAt: "2026-12-16T10:01:00.000Z",
        updatedAt: "2026-12-16T10:00:00.000Z",
      }),
      rows: [],
      error: null,
    });

    expect(useProviderSubagentStore.getState().descriptors.get(key)).toMatchObject({
      status: "running",
      archivedAt: null,
      updatedAt: "2026-12-16T10:02:00.000Z",
    });

    // At the same updatedAt, an un-archived terminal snapshot does not clear local archivedAt,
    // whereas a strictly newer un-archived descriptor replaces it.
    const sameTsKey = providerSubagentKey(SERVER_ID, PARENT_ID, "child-same-ts");
    store.applyUpdate(SERVER_ID, {
      kind: "upsert",
      subagent: descriptor("child-same-ts", {
        status: "completed",
        archivedAt: "2026-12-16T10:01:00.000Z",
        updatedAt: "2026-12-16T10:00:00.000Z",
      }),
    });
    store.replaceTimeline(SERVER_ID, {
      projection: "projected",
      requestId: "timeline-same-ts",
      parentAgentId: PARENT_ID,
      subagentId: "child-same-ts",
      provider: "claude",
      direction: "tail",
      epoch: "epoch-1",
      reset: true,
      staleCursor: false,
      gap: false,
      window: { minSeq: 1, maxSeq: 1, nextSeq: 2 },
      hasOlder: false,
      hasNewer: false,
      descriptor: descriptor("child-same-ts", {
        status: "completed",
        archivedAt: null,
        updatedAt: "2026-12-16T10:00:00.000Z",
      }),
      rows: [],
      error: null,
    });
    expect(useProviderSubagentStore.getState().descriptors.get(sameTsKey)?.archivedAt).toBe(
      "2026-12-16T10:01:00.000Z",
    );

    store.replaceTimeline(SERVER_ID, {
      projection: "projected",
      requestId: "timeline-newer",
      parentAgentId: PARENT_ID,
      subagentId: "child-same-ts",
      provider: "claude",
      direction: "tail",
      epoch: "epoch-2",
      reset: true,
      staleCursor: false,
      gap: false,
      window: { minSeq: 1, maxSeq: 2, nextSeq: 3 },
      hasOlder: false,
      hasNewer: false,
      descriptor: descriptor("child-same-ts", {
        status: "completed",
        archivedAt: null,
        updatedAt: "2026-12-16T10:05:00.000Z",
      }),
      rows: [],
      error: null,
    });
    expect(useProviderSubagentStore.getState().descriptors.get(sameTsKey)?.archivedAt).toBeNull();
  });

  test("hydrates descriptor from timeline.get.response.descriptor and retains archived descriptors across default list refresh", () => {
    const store = useProviderSubagentStore.getState();
    const archivedDescriptor = descriptor("archived-child", {
      title: "Researcher",
      description: "Archived task",
      subtitle: "Claude · 1.2k tokens",
      status: "completed",
      archivedAt: "2026-12-16T10:05:00.000Z",
    });

    store.replaceTimeline(SERVER_ID, {
      projection: "projected",
      requestId: "timeline-1",
      parentAgentId: PARENT_ID,
      subagentId: "archived-child",
      provider: "claude",
      direction: "tail",
      epoch: "epoch-1",
      reset: true,
      staleCursor: false,
      gap: false,
      window: { minSeq: 1, maxSeq: 1, nextSeq: 2 },
      hasOlder: false,
      hasNewer: false,
      descriptor: archivedDescriptor,
      rows: [
        {
          seq: 1,
          timestamp: "2026-12-16T10:00:01.000Z",
          item: { type: "assistant_message", text: "Preserved transcript" },
        },
      ],
      error: null,
    });

    const key = providerSubagentKey(SERVER_ID, PARENT_ID, "archived-child");
    expect(useProviderSubagentStore.getState().descriptors.get(key)).toEqual(archivedDescriptor);

    // Default list omits archived subagents: descriptor and timeline must stay intact for open/reopened tabs.
    store.replaceList(SERVER_ID, PARENT_ID, [descriptor("active-child", { status: "running" })]);

    expect(useProviderSubagentStore.getState().descriptors.get(key)).toEqual(archivedDescriptor);
    expect(useProviderSubagentStore.getState().timelines.get(key)?.tail).toEqual([
      expect.objectContaining({ kind: "assistant_message", text: "Preserved transcript" }),
    ]);
  });

  test("archiveProviderSubagentsOptimistic marks pending synchronously, passes parentSubagentId, falls back on older daemons, and rolls back failures", async () => {
    const store = useProviderSubagentStore.getState();
    const childA = descriptor("child-a", { parentSubagentId: "nested-parent" });
    const childB = descriptor("child-b", { parentSubagentId: "nested-parent" });
    store.applyUpdate(SERVER_ID, { kind: "upsert", subagent: childA });
    store.applyUpdate(SERVER_ID, { kind: "upsert", subagent: childB });

    // Older daemon fallback: uses hideFromTrack without setting pendingArchivedIds or calling RPC.
    const olderCalls: unknown[] = [];
    const fallback = await archiveProviderSubagentsOptimistic({
      client: {
        archiveProviderSubagents: async (...args) => {
          olderCalls.push(args);
          return {
            requestId: "r",
            parentAgentId: PARENT_ID,
            archived: [],
            skippedIds: [],
            error: null,
          };
        },
      },
      supportsProviderSubagentArchive: false,
      serverId: SERVER_ID,
      parentAgentId: PARENT_ID,
      subagentIds: ["child-a"],
      parentSubagentId: "nested-parent",
    });
    expect(fallback).toEqual({
      archivedIds: [],
      skippedIds: [],
      dismissedIds: ["child-a"],
      failures: [],
    });
    expect(olderCalls).toEqual([]);
    expect(
      useProviderSubagentStore
        .getState()
        .hiddenFromTrack.has(providerSubagentKey(SERVER_ID, PARENT_ID, "child-a")),
    ).toBe(true);

    // Capable daemon: marks pending synchronously, sends parentSubagentId, confirms archived & skips skippedIds.
    const calls: unknown[] = [];
    let resolveArchive!: (value: {
      requestId: string;
      parentAgentId: string;
      archived: Array<{ subagentId: string; archivedAt: string }>;
      skippedIds: string[];
      error: null;
    }) => void;
    const capablePromise = archiveProviderSubagentsOptimistic({
      client: {
        archiveProviderSubagents: async (parentId, options) => {
          calls.push({ parentId, options });
          return new Promise((resolve) => {
            resolveArchive = resolve;
          });
        },
      },
      supportsProviderSubagentArchive: true,
      serverId: SERVER_ID,
      parentAgentId: PARENT_ID,
      subagentIds: ["child-a", "child-b"],
      parentSubagentId: "nested-parent",
    });

    expect(
      useProviderSubagentStore
        .getState()
        .pendingArchivedIds.has(providerSubagentKey(SERVER_ID, PARENT_ID, "child-a")),
    ).toBe(true);
    expect(
      useProviderSubagentStore
        .getState()
        .pendingArchivedIds.has(providerSubagentKey(SERVER_ID, PARENT_ID, "child-b")),
    ).toBe(true);
    expect(calls).toEqual([
      {
        parentId: PARENT_ID,
        options: { subagentIds: ["child-a", "child-b"], parentSubagentId: "nested-parent" },
      },
    ]);

    resolveArchive({
      requestId: "r-1",
      parentAgentId: PARENT_ID,
      archived: [{ subagentId: "child-a", archivedAt: "2026-12-16T10:10:00.000Z" }],
      skippedIds: ["child-b"],
      error: null,
    });
    expect(await capablePromise).toEqual({
      archivedIds: ["child-a"],
      skippedIds: ["child-b"],
      dismissedIds: [],
      failures: [],
    });
    expect(
      useProviderSubagentStore
        .getState()
        .descriptors.get(providerSubagentKey(SERVER_ID, PARENT_ID, "child-a"))?.archivedAt,
    ).toBe("2026-12-16T10:10:00.000Z");
    expect(
      useProviderSubagentStore
        .getState()
        .pendingArchivedIds.has(providerSubagentKey(SERVER_ID, PARENT_ID, "child-b")),
    ).toBe(false);

    // Server error rolls back only the failed subagentIds.
    const error = new Error("archive rejected");
    const failed = await archiveProviderSubagentsOptimistic({
      client: {
        archiveProviderSubagents: async () => {
          throw error;
        },
      },
      supportsProviderSubagentArchive: true,
      serverId: SERVER_ID,
      parentAgentId: PARENT_ID,
      subagentIds: ["child-b"],
    });
    expect(failed.failures).toEqual([{ id: "child-b", error }]);
    expect(
      useProviderSubagentStore
        .getState()
        .pendingArchivedIds.has(providerSubagentKey(SERVER_ID, PARENT_ID, "child-b")),
    ).toBe(false);
    expect(
      useProviderSubagentStore
        .getState()
        .descriptors.get(providerSubagentKey(SERVER_ID, PARENT_ID, "child-a"))?.archivedAt,
    ).toBe("2026-12-16T10:10:00.000Z");
  });
});
