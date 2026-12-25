import { describe, expect, it } from "vitest";
import type { PendingCreateAttempt } from "@/stores/create-flow-store";
import type { WorkspaceDescriptor } from "@/stores/session-store";
import type { WorkspaceAgentActivity } from "@/utils/workspace-agent-activity";
import { deriveEffectiveWorkspaceStatus } from "./index";

const SERVER_ID = "srv_test";
const WORKSPACE_ID = "wks_test";

function workspace(overrides: Partial<WorkspaceDescriptor> = {}): WorkspaceDescriptor {
  return {
    id: WORKSPACE_ID,
    projectId: "prj_test",
    projectDisplayName: "nixfiles",
    projectCustomName: null,
    projectCustomIconRevision: null,
    projectRootPath: "/nixfiles",
    projectKind: "git",
    workspaceDirectory: "/nixfiles",
    workspaceKind: "local_checkout",
    name: "Automate Paseo worktree merge workflow",
    title: null,
    pinnedAt: null,
    labels: [],
    background: false,
    archivingAt: null,
    status: "done",
    statusEnteredAt: new Date("2026-12-25T05:39:46.919Z"),
    createdAt: new Date("2026-12-25T05:35:59.158Z"),
    lastUserMessageAt: new Date("2026-12-25T05:38:52.699Z"),
    diffStat: null,
    scripts: [],
    branch: "main",
    ...overrides,
  };
}

function pendingAttempt(overrides: Partial<PendingCreateAttempt> = {}): PendingCreateAttempt {
  return {
    draftId: "draft-1",
    serverId: SERVER_ID,
    workspaceId: WORKSPACE_ID,
    agentId: null,
    clientMessageId: "draft-1:initial-message",
    text: "Initial prompt",
    timestamp: Date.parse("2026-12-25T05:35:59.200Z"),
    lifecycle: "active",
    ...overrides,
  };
}

describe("deriveEffectiveWorkspaceStatus", () => {
  it("shows running while an initial agent create attempt is active and no root agent exists yet", () => {
    const attempt = pendingAttempt({ lifecycle: "active" });

    expect(
      deriveEffectiveWorkspaceStatus({
        serverId: SERVER_ID,
        workspace: workspace({ status: "done" }),
        pendingCreateAttempts: { [attempt.draftId]: attempt },
        workspaceAgentActivity: new Map(),
      }),
    ).toEqual({
      status: "running",
      enteredAt: new Date(attempt.timestamp),
    });
  });

  it("does not keep a done workspace running after the create attempt transitions to sent", () => {
    const sent = pendingAttempt({ lifecycle: "sent", agentId: "agent-1" });
    const ws = workspace({ status: "done" });

    expect(
      deriveEffectiveWorkspaceStatus({
        serverId: SERVER_ID,
        workspace: ws,
        pendingCreateAttempts: { [sent.draftId]: sent },
        workspaceAgentActivity: new Map(),
      }),
    ).toEqual({
      status: "done",
      enteredAt: ws.statusEnteredAt,
    });
  });

  it("does not let a stale active create attempt override a workspace whose root agent is done", () => {
    const staleActive = pendingAttempt({ lifecycle: "active", agentId: null });
    const ws = workspace({ status: "done" });
    const activity = new Map<string, WorkspaceAgentActivity>([
      [
        WORKSPACE_ID,
        {
          agentId: "agent-1",
          status: "done",
          enteredAt: new Date("2026-12-25T05:39:46.919Z"),
        },
      ],
    ]);

    expect(
      deriveEffectiveWorkspaceStatus({
        serverId: SERVER_ID,
        workspace: ws,
        pendingCreateAttempts: { [staleActive.draftId]: staleActive },
        workspaceAgentActivity: activity,
      }),
    ).toEqual({
      status: "done",
      enteredAt: ws.statusEnteredAt,
    });
  });

  it("uses root agent activity over a pending create attempt when the root agent is non-done", () => {
    const active = pendingAttempt({ lifecycle: "active" });
    const attentionAt = new Date("2026-12-25T05:39:46.919Z");
    const activity = new Map<string, WorkspaceAgentActivity>([
      [
        WORKSPACE_ID,
        {
          agentId: "agent-1",
          status: "attention",
          enteredAt: attentionAt,
        },
      ],
    ]);

    expect(
      deriveEffectiveWorkspaceStatus({
        serverId: SERVER_ID,
        workspace: workspace({ status: "done" }),
        pendingCreateAttempts: { [active.draftId]: active },
        workspaceAgentActivity: activity,
      }),
    ).toEqual({
      agentId: "agent-1",
      status: "attention",
      enteredAt: attentionAt,
    });
  });
});
