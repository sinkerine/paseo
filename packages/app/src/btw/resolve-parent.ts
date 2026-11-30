import type { Agent } from "@/stores/session-store";
import {
  collectAllPanes,
  collectAllTabs,
  DEFAULT_PANE_ID,
  findPaneById,
  type SplitPane,
  type WorkspaceLayout,
} from "@/stores/workspace-layout-actions";

export interface ResolveBtwParentAgentInput {
  layout: WorkspaceLayout | undefined;
  explorerSidebarPaneId: string | null;
  lastMainPaneId: string | null;
  activeAgentIds: ReadonlySet<string>;
  getAgent(
    agentId: string,
  ): Pick<Agent, "id" | "provider" | "lastActivityAt" | "createdAt"> | undefined;
}

function orderVisibleOrdinaryPanes(
  layout: WorkspaceLayout,
  explorerSidebarPaneId: string | null,
  lastMainPaneId: string | null,
): SplitPane[] {
  const visible = collectAllPanes(layout.root).filter(
    (pane) => pane.hidden !== true && pane.id !== explorerSidebarPaneId,
  );
  const ordered: SplitPane[] = [];
  const seen = new Set<string>();
  const push = (pane: SplitPane | undefined) => {
    if (!pane || seen.has(pane.id)) return;
    seen.add(pane.id);
    ordered.push(pane);
  };
  if (lastMainPaneId) {
    push(visible.find((pane) => pane.id === lastMainPaneId));
  }
  push(visible.find((pane) => pane.id === DEFAULT_PANE_ID));
  for (const pane of visible) push(pane);
  return ordered;
}

function pickMostRecentEligibleAgent(
  candidateIds: Iterable<string>,
  isEligible: (agentId: string | null | undefined) => string | null,
  activityTime: (agentId: string) => number,
): string | null {
  let bestId: string | null = null;
  let bestTime = -Infinity;
  for (const rawId of candidateIds) {
    const candidate = isEligible(rawId);
    if (!candidate) continue;
    const time = activityTime(candidate);
    if (time > bestTime) {
      bestTime = time;
      bestId = candidate;
    }
  }
  return bestId;
}

export function resolveBtwParentAgentId(input: ResolveBtwParentAgentInput): string | null {
  const isEligible = (agentId: string | null | undefined): string | null => {
    if (!agentId || !input.activeAgentIds.has(agentId)) return null;
    const agent = input.getAgent(agentId);
    return agent && agent.provider === "pi" ? agent.id : null;
  };
  const activityTime = (agentId: string): number => {
    const agent = input.getAgent(agentId);
    return agent ? agent.lastActivityAt.getTime() || agent.createdAt.getTime() : -1;
  };

  if (input.layout) {
    const allTabs = collectAllTabs(input.layout.root);
    const tabById = new Map(allTabs.map((tab) => [tab.tabId, tab]));
    const activeTarget = (pane: SplitPane | null | undefined) =>
      pane?.focusedTabId ? (tabById.get(pane.focusedTabId)?.target ?? null) : null;
    const activePaneAgentId = (pane: SplitPane | null | undefined): string | null => {
      const target = activeTarget(pane);
      return target?.kind === "agent" || target?.kind === "btw" ? isEligible(target.agentId) : null;
    };

    // 1. Focused pane's active agent tab or active btw tab's parent.
    const fromFocused = activePaneAgentId(
      findPaneById(input.layout.root, input.layout.focusedPaneId),
    );
    if (fromFocused) return fromFocused;

    // 2. Visible ordinary panes: active agent tab first, then active btw tab's parent.
    const ordinaryPanes = orderVisibleOrdinaryPanes(
      input.layout,
      input.explorerSidebarPaneId,
      input.lastMainPaneId,
    );
    for (const kind of ["agent", "btw"] as const) {
      for (const pane of ordinaryPanes) {
        const target = activeTarget(pane);
        if (target?.kind !== kind) continue;
        const match = isEligible(target.agentId);
        if (match) return match;
      }
    }

    // 3. Visible Explorer pane's active agent or btw tab.
    if (input.explorerSidebarPaneId) {
      const explorerPane = findPaneById(input.layout.root, input.explorerSidebarPaneId);
      if (explorerPane && explorerPane.hidden !== true) {
        const fromExplorer = activePaneAgentId(explorerPane);
        if (fromExplorer) return fromExplorer;
      }
    }

    // 4. Most recently active open agent tab in the workspace layout.
    const openAgentIds = allTabs.flatMap((tab) =>
      tab.target.kind === "agent" ? [tab.target.agentId] : [],
    );
    const fromOpenTabs = pickMostRecentEligibleAgent(openAgentIds, isEligible, activityTime);
    if (fromOpenTabs) return fromOpenTabs;
  }

  // 5. Most recently active live Pi agent in the workspace.
  return pickMostRecentEligibleAgent(input.activeAgentIds, isEligible, activityTime);
}
