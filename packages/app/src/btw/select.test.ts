import type { ProviderSubagentDescriptorPayload } from "@getpaseo/protocol/messages";
import { useProviderSubagentStore } from "@/subagents/provider-store";
import { expect, test } from "vitest";
import {
  btwDescriptorThreadId,
  createBtwThreadSelector,
  createBtwThreadsSelector,
  selectBtwThread,
  selectBtwThreads,
} from "./select";
test("recognizes only the known presentation and preserves unknown values as ordinary rows", () => {
  const ordinary = { id: "normal", presentation: undefined };
  const future = { id: "future", presentation: "unknown" };
  const btw = { id: "btw:thread", presentation: "side_conversation" };
  expect(selectBtwThread([ordinary, future, btw])).toBe(btw);
  expect(selectBtwThread([ordinary, future])).toBeNull();
});

test("window selection never borrows another host or parent thread and follows clear", () => {
  useProviderSubagentStore.setState({ descriptors: new Map() });
  const descriptor: ProviderSubagentDescriptorPayload = {
    id: "btw:thread",
    parentAgentId: "owner",
    provider: "pi",
    presentation: "side_conversation",
    title: "Question",
    description: null,
    status: "completed",
    createdAt: "now",
    updatedAt: "now",
    toolCallId: null,
  };
  const store = useProviderSubagentStore.getState();
  store.replaceList("other-host", "owner", [descriptor]);
  store.replaceList("host", "other-owner", [{ ...descriptor, parentAgentId: "other-owner" }]);
  const select = createBtwThreadSelector("host", "owner");
  const current = () => select(useProviderSubagentStore.getState());
  expect(current()).toBeNull();
  store.replaceList("host", "owner", [descriptor]);
  expect(current()).toEqual(descriptor);
  store.replaceList("host", "owner", []);
  expect(current()).toBeNull();
});

test("multi-thread selectors return all side_conversation rows and target specific threadIds", () => {
  useProviderSubagentStore.setState({ descriptors: new Map() });
  const t1: ProviderSubagentDescriptorPayload = {
    id: "btw:11111111-1111-4111-8111-111111111111",
    parentAgentId: "owner",
    provider: "pi",
    presentation: "side_conversation",
    title: "First",
    description: null,
    status: "completed",
    createdAt: "now",
    updatedAt: "now",
    toolCallId: null,
  };
  const t2: ProviderSubagentDescriptorPayload = {
    ...t1,
    id: "btw:22222222-2222-4222-8222-222222222222",
    title: "Second",
    status: "running",
  };
  const ordinary: ProviderSubagentDescriptorPayload = {
    ...t1,
    id: "normal",
    presentation: undefined,
  };
  expect(btwDescriptorThreadId(t1.id)).toBe("11111111-1111-4111-8111-111111111111");
  expect(btwDescriptorThreadId("normal")).toBeNull();
  expect(selectBtwThreads([ordinary, t1, t2])).toEqual([t1, t2]);
  expect(selectBtwThread([ordinary, t1, t2], "22222222-2222-4222-8222-222222222222")).toBe(t2);

  useProviderSubagentStore.getState().replaceList("host", "owner", [ordinary, t1, t2]);
  const selectAll = createBtwThreadsSelector("host", "owner");
  const selectTwo = createBtwThreadSelector(
    "host",
    "owner",
    "22222222-2222-4222-8222-222222222222",
  );
  expect(selectAll(useProviderSubagentStore.getState())).toEqual([t1, t2]);
  expect(selectTwo(useProviderSubagentStore.getState())).toEqual(t2);
});
