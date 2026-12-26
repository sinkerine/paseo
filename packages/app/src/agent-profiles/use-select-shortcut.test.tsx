/** @vitest-environment jsdom */
import React from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentProfile } from "@getpaseo/protocol/messages";
import { ActionRegistryProvider, createActionRegistry, createActionScopeStore } from "@/actions";
import { createKeybindingRegistry, KeybindingRegistryProvider } from "@/keyboard";
import { daemonConfigQueryKey } from "@/data/daemon-config";
import type { AgentProfilePickerRow } from "./internal/use-agent-profile-picker";
import { agentProfileActionId } from "./shortcuts";
import { useAgentProfileSelectShortcut } from "./use-select-shortcut";

const boundary = vi.hoisted(() => ({
  profiles: null as AgentProfile[] | null,
  profilesA: [{ id: "profile-a", name: "Saved", provider: "claude" }] as AgentProfile[],
  rows: [] as AgentProfilePickerRow[],
  apply: vi.fn(),
  show: vi.fn(),
}));
const scopes = createActionScopeStore();
const actions = createActionRegistry({ scopes });
const SAVED_ACTION = agentProfileActionId("agent-profile.select", "saved");
const keybindings = createKeybindingRegistry({ actions, scopes });
keybindings.registerBinding({ id: "saved", actionId: SAVED_ACTION, combo: "" });

vi.mock("./internal/use-agent-profiles", () => ({
  useAgentProfiles: (serverId: string) => ({
    isSupported: true,
    profiles: serverId === "host-b" ? boundary.profiles : boundary.profilesA,
  }),
}));
vi.mock("@/runtime/host-runtime", () => ({
  useHosts: () => [{ serverId: "host-b", label: "sachi" }],
}));
vi.mock("@/contexts/toast-context", () => ({ useToast: () => ({ show: boundary.show }) }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, values: { name: string; host: string }) =>
      `No agent profile named ${values.name} on ${values.host}`,
  }),
}));
const queryClient = new QueryClient();
function Probe({ enabled = true }: { enabled?: boolean }) {
  useAgentProfileSelectShortcut({
    serverId: "host-b",
    agentProfiles: {
      rows: boundary.rows,
      applyProfile: boundary.apply,
      target: "agent",
    },
    onApplyAgentProfile: boundary.apply,
    enabled,
  });
  return null;
}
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
function row(profile: AgentProfile): AgentProfilePickerRow {
  return {
    id: profile.id,
    name: profile.name,
    provider: profile.provider,
    modelId: typeof profile.modelId === "string" ? profile.modelId : "",
    icon: "",
    color: "",
    summary: "",
  };
}

describe("useAgentProfileSelectShortcut", () => {
  beforeEach(() => {
    queryClient.clear();
    queryClient.setQueryData(daemonConfigQueryKey("host-a"), {
      config: { agentProfiles: boundary.profilesA },
    });
    boundary.profiles = null;
    boundary.rows = [];
    boundary.apply.mockReset();
    boundary.show.mockReset();
  });
  afterEach(() => {
    cleanup();
  });

  it("applies a matching profile on the active host", () => {
    const profile: AgentProfile = { id: "profile-b", name: "Saved", provider: "claude" };
    boundary.profiles = [profile];
    boundary.rows = [row(profile)];
    render(<TestProbe />);

    expect(actions.dispatch(SAVED_ACTION)).toBe(true);
    expect(boundary.apply).toHaveBeenCalledWith("profile-b");
  });
});
