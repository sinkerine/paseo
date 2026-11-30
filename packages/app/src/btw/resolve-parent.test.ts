import { describe, expect, it } from "vitest";
import {
  DEFAULT_PANE_ID,
  type SplitPane,
  type WorkspaceLayout,
} from "@/stores/workspace-layout-actions";
import type { WorkspaceTab, WorkspaceTabTarget } from "@/workspace-tabs/model";
import { resolveBtwParentAgentId } from "./resolve-parent";

function pane(
  id: string,
  targets: WorkspaceTabTarget[],
  focusedIndex = 0,
  hidden = false,
): SplitPane {
  const tabs: WorkspaceTab[] = targets.map((target, index) => ({
    tabId: `${id}-tab-${index}`,
    target,
    createdAt: index + 1,
  }));
  return {
    id,
    tabIds: tabs.map((tab) => tab.tabId),
    tabs,
    focusedTabId: tabs[focusedIndex]?.tabId ?? null,
    hidden,
  } as SplitPane;
}

function makeAgent(id: string, provider: "pi" | "claude" | "codex", activityMs: number) {
  const date = new Date(activityMs);
  return { id, provider, lastActivityAt: date, createdAt: date };
}

describe("resolveBtwParentAgentId", () => {
  it("1. prefers the focused pane's active Pi agent or active btw tab's parent", () => {
    const main = pane(DEFAULT_PANE_ID, [{ kind: "agent", agentId: "pi-1" }]);
    const side = pane("side", [{ kind: "btw", agentId: "pi-2" }]);
    const layout: WorkspaceLayout = {
      root: {
        kind: "group",
        group: {
          id: "g1",
          direction: "horizontal",
          sizes: [0.5, 0.5],
          children: [
            { kind: "pane", pane: main },
            { kind: "pane", pane: side },
          ],
        },
      },
      focusedPaneId: "side",
    };
    const agents = new Map([
      ["pi-1", makeAgent("pi-1", "pi", 100)],
      ["pi-2", makeAgent("pi-2", "pi", 200)],
    ]);
    expect(
      resolveBtwParentAgentId({
        layout,
        explorerSidebarPaneId: null,
        lastMainPaneId: DEFAULT_PANE_ID,
        activeAgentIds: new Set(["pi-1", "pi-2"]),
        getAgent: (id) => agents.get(id),
      }),
    ).toBe("pi-2");
  });

  it("2. falls back to visible ordinary pane active agent tab (preferring lastMainPaneId / DEFAULT_PANE_ID), then active btw tab", () => {
    const main = pane(DEFAULT_PANE_ID, [{ kind: "agent", agentId: "pi-main" }]);
    const side = pane("side", [{ kind: "terminal", terminalId: "term-1" }]);
    const layout: WorkspaceLayout = {
      root: {
        kind: "group",
        group: {
          id: "g1",
          direction: "horizontal",
          sizes: [0.5, 0.5],
          children: [
            { kind: "pane", pane: main },
            { kind: "pane", pane: side },
          ],
        },
      },
      focusedPaneId: "side",
    };
    const agents = new Map([["pi-main", makeAgent("pi-main", "pi", 100)]]);
    expect(
      resolveBtwParentAgentId({
        layout,
        explorerSidebarPaneId: null,
        lastMainPaneId: DEFAULT_PANE_ID,
        activeAgentIds: new Set(["pi-main"]),
        getAgent: (id) => agents.get(id),
      }),
    ).toBe("pi-main");
  });

  it("3. checks visible Explorer pane's active agent or btw tab when ordinary panes have none", () => {
    const main = pane(DEFAULT_PANE_ID, [{ kind: "terminal", terminalId: "term-1" }]);
    const explorer = pane("explorer", [{ kind: "agent", agentId: "pi-exp" }]);
    const layout: WorkspaceLayout = {
      root: {
        kind: "group",
        group: {
          id: "g1",
          direction: "horizontal",
          sizes: [0.3, 0.7],
          children: [
            { kind: "pane", pane: explorer },
            { kind: "pane", pane: main },
          ],
        },
      },
      focusedPaneId: DEFAULT_PANE_ID,
    };
    const agents = new Map([["pi-exp", makeAgent("pi-exp", "pi", 100)]]);
    expect(
      resolveBtwParentAgentId({
        layout,
        explorerSidebarPaneId: "explorer",
        lastMainPaneId: DEFAULT_PANE_ID,
        activeAgentIds: new Set(["pi-exp"]),
        getAgent: (id) => agents.get(id),
      }),
    ).toBe("pi-exp");
  });

  it("4. falls back to most recently active open agent tab in the layout", () => {
    const main = pane(
      DEFAULT_PANE_ID,
      [
        { kind: "agent", agentId: "pi-old" },
        { kind: "agent", agentId: "pi-recent" },
        { kind: "terminal", terminalId: "term-1" },
      ],
      2,
    );
    const layout: WorkspaceLayout = {
      root: { kind: "pane", pane: main },
      focusedPaneId: DEFAULT_PANE_ID,
    };
    const agents = new Map([
      ["pi-old", makeAgent("pi-old", "pi", 100)],
      ["pi-recent", makeAgent("pi-recent", "pi", 500)],
    ]);
    expect(
      resolveBtwParentAgentId({
        layout,
        explorerSidebarPaneId: null,
        lastMainPaneId: DEFAULT_PANE_ID,
        activeAgentIds: new Set(["pi-old", "pi-recent"]),
        getAgent: (id) => agents.get(id),
      }),
    ).toBe("pi-recent");
  });

  it("5. falls back to most recently active live Pi agent in activeAgentIds and excludes non-Pi & archived agents", () => {
    const main = pane(DEFAULT_PANE_ID, [{ kind: "agent", agentId: "claude-1" }]);
    const layout: WorkspaceLayout = {
      root: { kind: "pane", pane: main },
      focusedPaneId: DEFAULT_PANE_ID,
    };
    const agents = new Map([
      ["claude-1", makeAgent("claude-1", "claude", 900)],
      ["pi-archived", makeAgent("pi-archived", "pi", 800)],
      ["pi-live-1", makeAgent("pi-live-1", "pi", 200)],
      ["pi-live-2", makeAgent("pi-live-2", "pi", 400)],
    ]);
    expect(
      resolveBtwParentAgentId({
        layout,
        explorerSidebarPaneId: null,
        lastMainPaneId: DEFAULT_PANE_ID,
        activeAgentIds: new Set(["claude-1", "pi-live-1", "pi-live-2"]),
        getAgent: (id) => agents.get(id),
      }),
    ).toBe("pi-live-2");

    expect(
      resolveBtwParentAgentId({
        layout,
        explorerSidebarPaneId: null,
        lastMainPaneId: DEFAULT_PANE_ID,
        activeAgentIds: new Set(["claude-1"]),
        getAgent: (id) => agents.get(id),
      }),
    ).toBeNull();
  });
});
