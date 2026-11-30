import { beforeEach, expect, test } from "vitest";
import { collectAllTabs, useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { btwConversationKey, useBtwConversationStore } from "./conversation-store";
import { openNewBtwTab, selectBtwTab, selectBtwTabs } from "./tab";

const workspaceKey = "host:workspace";

beforeEach(() => {
  useWorkspaceLayoutStore.setState({
    layoutMode: "split-panes",
    layoutByWorkspace: {},
    sheetsByWorkspace: {},
    sidePaneIdByWorkspace: {},
    focusRequest: null,
  });
  useBtwConversationStore.setState({ byParent: {} });
  useWorkspaceLayoutStore
    .getState()
    .openTab({ workspaceKey, target: { kind: "agent", agentId: "parent" }, intent: "reveal" });
});

test("openNewBtwTab opens distinct concurrent BTW tabs in the side pane and requests composer focus", () => {
  const firstTabId = openNewBtwTab({
    workspaceKey,
    serverId: "host",
    agentId: "parent",
    threadId: "t1",
  });
  const secondTabId = openNewBtwTab({
    workspaceKey,
    serverId: "host",
    agentId: "parent",
    threadId: "t2",
  });

  expect(firstTabId).toBe("btw_6_parent_t1");
  expect(secondTabId).toBe("btw_6_parent_t2");

  const state = useWorkspaceLayoutStore.getState();
  const sidePaneId = state.sidePaneIdByWorkspace[workspaceKey];
  expect(sidePaneId).toBeTruthy();

  const tabs = selectBtwTabs(state, workspaceKey, "parent");
  expect(tabs).toEqual([
    { tabId: "btw_6_parent_t1", threadId: "t1", visible: false },
    { tabId: "btw_6_parent_t2", threadId: "t2", visible: true },
  ]);
  expect(selectBtwTab(state, workspaceKey, "parent", "t1")).toEqual({
    tabId: "btw_6_parent_t1",
    threadId: "t1",
    visible: false,
  });
  expect(
    useBtwConversationStore.getState().byParent[btwConversationKey("host", "parent", "t2")]
      ?.pendingComposerFocus,
  ).toBe(true);
});

test("openNewBtwTab places the tab in a requested paneId when provided", () => {
  const sidePaneId = useWorkspaceLayoutStore.getState().ensureSidePane(workspaceKey);
  if (!sidePaneId) throw new Error("Expected side pane");
  const tabId = openNewBtwTab({
    workspaceKey,
    serverId: "host",
    agentId: "parent",
    paneId: sidePaneId,
    threadId: "t3",
  });
  expect(tabId).toBe("btw_6_parent_t3");
  const allTabs = collectAllTabs(
    useWorkspaceLayoutStore.getState().layoutByWorkspace[workspaceKey].root,
  );
  expect(allTabs).toContainEqual(
    expect.objectContaining({
      tabId: "btw_6_parent_t3",
      target: { kind: "btw", agentId: "parent", threadId: "t3" },
    }),
  );
});
