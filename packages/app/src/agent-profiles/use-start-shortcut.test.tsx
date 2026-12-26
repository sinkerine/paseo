/** @vitest-environment jsdom */
import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentProfile } from "@getpaseo/protocol/messages";
import { ActionRegistryProvider, createActionRegistry, createActionScopeStore } from "@/actions";
import { createKeybindingRegistry, KeybindingRegistryProvider } from "@/keyboard";
import { daemonConfigQueryKey } from "@/data/daemon-config";
import { agentProfileActionId } from "./shortcuts";
import { useAgentProfileStartShortcut } from "./use-start-shortcut";

const boundary = vi.hoisted(() => ({
  createAgent: vi.fn(),
  createAgentA: vi.fn(),
  profiles: null as AgentProfile[] | null,
  profilesA: [{ id: "profile-a", name: "Saved", provider: "claude" }] as AgentProfile[],
  show: vi.fn(),
  dismiss: vi.fn(),
  onCreated: vi.fn(),
}));
const scopes = createActionScopeStore();
const actions = createActionRegistry({ scopes });
const SAVED_ACTION = agentProfileActionId("agent-profile.start", "saved");
const keybindings = createKeybindingRegistry({ actions, scopes });
keybindings.registerBinding({ id: "saved", actionId: SAVED_ACTION, combo: "" });

vi.mock("@/runtime/host-runtime", () => ({
  useHostRuntimeClient: (serverId: string) => ({
    createAgent: serverId === "host-b" ? boundary.createAgent : boundary.createAgentA,
  }),
  useHosts: () => [{ serverId: "host-b", label: "sachi" }],
}));
vi.mock("@/contexts/toast-context", () => ({ useToast: () => ({ show: boundary.show }) }));
vi.mock("./internal/use-agent-profiles", () => ({
  useAgentProfiles: (serverId: string) => ({
    isSupported: true,
    profiles: serverId === "host-b" ? boundary.profiles : boundary.profilesA,
  }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values: { name: string; host?: string }) =>
      key.endsWith("missing")
        ? `No agent profile named ${values.name} on ${values.host}`
        : `Starting agent: ${values.name}`,
  }),
}));
const queryClient = new QueryClient();
function TestProbe({ enabled = true }: { enabled?: boolean }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ActionRegistryProvider actions={actions} scopes={scopes}>
        <KeybindingRegistryProvider keybindings={keybindings}>
          <Probe enabled={enabled} />
        </KeybindingRegistryProvider>
      </ActionRegistryProvider>
    </QueryClientProvider>
  );
}

function Probe({ enabled = true }: { enabled?: boolean }) {
  useAgentProfileStartShortcut({
    serverId: "host-b",
    workspaceId: "ws-1",
    cwd: "/repo",
    enabled,
    onCreated: boundary.onCreated,
  });
  return null;
}

describe("useAgentProfileStartShortcut", () => {
  beforeEach(() => {
    queryClient.clear();
    queryClient.setQueryData(daemonConfigQueryKey("host-a"), {
      config: { agentProfiles: boundary.profilesA },
    });
    boundary.createAgent.mockReset();
    boundary.createAgentA.mockReset();
    boundary.profiles = null;
    boundary.show.mockReset().mockReturnValue(boundary.dismiss);
    boundary.dismiss.mockReset();
    boundary.onCreated.mockReset();
  });
  afterEach(() => {
    cleanup();
  });

  it("creates an agent for a matching profile on the active host", async () => {
    boundary.profiles = [{ id: "profile-b", name: "Saved", provider: "claude" }];
    boundary.createAgent.mockResolvedValue({ id: "agent-new" });
    render(<TestProbe />);

    await act(async () => {
      expect(actions.dispatch(SAVED_ACTION)).toBe(true);
    });
    expect(boundary.createAgent).toHaveBeenCalledTimes(1);
    expect(boundary.onCreated).toHaveBeenCalledWith("agent-new");
  });
});
