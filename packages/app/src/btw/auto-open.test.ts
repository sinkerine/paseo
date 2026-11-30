import { afterEach, expect, test } from "vitest";
import type { ProviderSubagentDescriptorPayload } from "@getpaseo/protocol/messages";
import { useProviderSubagentStore } from "@/subagents/provider-store";
import { createBtwDiscovery } from "./discovery";
import { planBtwAutoOpen } from "./auto-open";
import { refreshBtwOnConnect } from "./refresh-on-connect";
import { createBtwThreadSelector } from "./select";
import { btwTestConnection } from "./test-connection";

function thread(id: string): ProviderSubagentDescriptorPayload {
  return {
    id,
    parentAgentId: "parent",
    provider: "pi",
    presentation: "side_conversation",
    title: "Question",
    description: null,
    status: "completed",
    hasTimeline: false,
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
    toolCallId: null,
  };
}
afterEach(() =>
  useProviderSubagentStore.setState({
    descriptors: new Map(),
    timelines: new Map(),
    trackedParents: new Set(),
  }),
);
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test("existing threads at baseline do not open; later IDs open only once even after removal", () => {
  const discovery = createBtwDiscovery();
  expect(discovery.observe(["before-success"])).toEqual([]);
  discovery.baseline(["existing"]);
  expect(discovery.observe(["existing"])).toEqual([]);
  expect(discovery.observe(["new"])).toEqual(["new"]);
  expect(discovery.observe([])).toEqual([]);
  expect(discovery.observe(["new", "second"])).toEqual(["second"]);
  discovery.baseline(["later-list"]);
  expect(discovery.observe(["later-list"])).toEqual(["later-list"]);
});

test("empty baseline admits the first new thread", () => {
  const discovery = createBtwDiscovery();
  discovery.baseline([]);
  expect(discovery.observe(["first"])).toEqual(["first"]);
  expect(discovery.observe(["first"])).toEqual([]);
});

test.each(["transport", "reported"] as const)(
  "failed %s list establishes no baseline; same-client reconnect retries and preserves subsequent discovery",
  async (failure) => {
    const connection = btwTestConnection();
    connection.setRead(async (parentAgentId) => {
      if (failure === "transport") throw new Error("offline");
      return { requestId: "failed", parentAgentId, subagents: [], error: "offline" };
    });
    const discovery = createBtwDiscovery();
    const select = createBtwThreadSelector("host", "parent");
    const errors: string[] = [];
    const detach = refreshBtwOnConnect(
      connection.client,
      "host",
      "parent",
      () => {
        const current = select(useProviderSubagentStore.getState());
        discovery.baseline(current ? [current.id] : []);
      },
      (error) => errors.push(String(error)),
    );
    await settle();
    expect(errors).toEqual(["Error: offline"]);
    expect(discovery.observe(["arrived-before-list"])).toEqual([]);
    connection.setRead(async (parentAgentId) => ({
      requestId: "list",
      parentAgentId,
      subagents: [thread("arrived-before-list")],
      error: null,
    }));
    connection.status({ status: "connected" });
    await settle();
    expect(discovery.observe(["arrived-before-list"])).toEqual([]);
    expect(discovery.observe(["next"])).toEqual(["next"]);
    connection.status({ status: "disconnected" });
    connection.status({ status: "connected" });
    await settle();
    expect(discovery.observe(["next"])).toEqual([]);
    expect(connection.calls).toEqual(["parent", "parent", "parent"]);
    detach();
    connection.status({ status: "disconnected" });
    connection.status({ status: "connected" });
    await settle();
    expect(connection.calls).toHaveLength(3);
    expect(connection.listeners.size).toBe(0);
  },
);

test("same-client reconnect preserves the baseline and discovers a new thread", async () => {
  const connection = btwTestConnection([thread("old")]);
  const select = createBtwThreadSelector("host", "parent");
  const discovery = createBtwDiscovery();
  const detach = refreshBtwOnConnect(
    connection.client,
    "host",
    "parent",
    () => {
      const current = select(useProviderSubagentStore.getState());
      discovery.baseline(current ? [current.id] : []);
    },
    () => {},
  );
  await settle();
  connection.setRead(async (parentAgentId) => ({
    requestId: "list",
    parentAgentId,
    subagents: [thread("new")],
    error: null,
  }));
  connection.status({ status: "disconnected" });
  connection.status({ status: "connected" });
  await settle();
  const nextId = select(useProviderSubagentStore.getState())?.id;
  expect(discovery.observe(nextId ? [nextId] : [])).toEqual(["new"]);
  expect(discovery.observe(["new"])).toEqual([]);
  detach();
});

test.each(["disconnect", "detach"] as const)(
  "late completion after %s cannot establish a baseline or report a stale error",
  async (retire) => {
    const connection = btwTestConnection();
    let finish = () => {};
    connection.setRead(
      (parentAgentId) =>
        new Promise((resolve) => {
          finish = () => resolve({ requestId: "list", parentAgentId, subagents: [], error: null });
        }),
    );
    const callbacks: string[] = [];
    const detach = refreshBtwOnConnect(
      connection.client,
      "host",
      "parent",
      () => callbacks.push("success"),
      () => callbacks.push("error"),
    );
    if (retire === "disconnect") connection.status({ status: "disconnected" });
    else detach();
    finish();
    await settle();
    expect(callbacks).toEqual([]);
    detach();
  },
);

test("planBtwAutoOpen retargets cleared/retired tabs, never hijacks user-opened empty tabs, and respects legacy tab ownership", () => {
  // 1. Cleared placeholder tab retargets in place when an external unqualified thread arrives.
  expect(
    planBtwAutoOpen({
      discovered: ["external-new"],
      liveThreadIds: new Set(["external-new"]),
      existingTabs: [{ tabId: "tab-cleared", threadId: "fresh-after-clear", visible: true }],
      hasSeen: () => false,
      isClearedPlaceholder: (id) => id === "fresh-after-clear",
      legacyOwnedThreadId: null,
    }),
  ).toEqual([
    {
      kind: "retarget",
      tabId: "tab-cleared",
      fromThreadId: "fresh-after-clear",
      toThreadId: "external-new",
    },
  ]);

  // 2. User-opened empty Side-pane / shortcut tab (not seen, not cleared placeholder) is NEVER hijacked.
  expect(
    planBtwAutoOpen({
      discovered: ["main-uuid"],
      liveThreadIds: new Set(["main-uuid"]),
      existingTabs: [{ tabId: "tab-side", threadId: "client-uuid", visible: true }],
      hasSeen: () => false,
      isClearedPlaceholder: () => false,
      legacyOwnedThreadId: null,
    }),
  ).toEqual([{ kind: "open", threadId: "main-uuid" }]);

  // 3. Restored legacy tab (threadId === undefined) owns the primary thread and does not duplicate it,
  //    while a second distinct sibling thread still opens in its own tab.
  expect(
    planBtwAutoOpen({
      discovered: ["t1"],
      liveThreadIds: new Set(["t1"]),
      existingTabs: [{ tabId: "btw_parent", threadId: undefined, visible: true }],
      hasSeen: () => false,
      isClearedPlaceholder: () => false,
      legacyOwnedThreadId: "t1",
    }),
  ).toEqual([]);

  expect(
    planBtwAutoOpen({
      discovered: ["t2"],
      liveThreadIds: new Set(["t1", "t2"]),
      existingTabs: [{ tabId: "btw_parent", threadId: undefined, visible: true }],
      hasSeen: () => true,
      isClearedPlaceholder: () => false,
      legacyOwnedThreadId: "t1",
    }),
  ).toEqual([{ kind: "open", threadId: "t2" }]);
});
