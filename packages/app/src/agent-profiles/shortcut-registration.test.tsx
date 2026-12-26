/** @vitest-environment jsdom */
import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentProfile } from "@getpaseo/protocol/messages";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionRegistryProvider, createActionRegistry, createActionScopeStore } from "@/actions";
import { createKeybindingRegistry, KeybindingRegistryProvider } from "@/keyboard";
import type { ShortcutOverrides } from "@/keyboard/shortcut-override-store";
import type { AgentProfilePicker } from "./internal/use-agent-profile-picker";
import { AgentProfileShortcuts } from "./shortcut-registration";
import { useAgentProfileSelectShortcut } from "./use-select-shortcut";
import { useAgentProfileStartShortcut } from "./use-start-shortcut";

const boundary = vi.hoisted(() => ({
  profiles: {} as Record<string, AgentProfile[]>,
  overrides: {} as ShortcutOverrides,
  createAgent: vi.fn(),
  show: vi.fn(),
}));

vi.mock("@/runtime/host-runtime", () => ({
  useHostRuntimeClient: () => ({ createAgent: boundary.createAgent }),
  useHosts: () => [
    { serverId: "host-a", label: "asako" },
    { serverId: "host-b", label: "sachi" },
  ],
}));
vi.mock("@/contexts/toast-context", () => ({ useToast: () => ({ show: boundary.show }) }));
vi.mock("@/hooks/use-keyboard-shortcut-overrides", () => ({
  useKeyboardShortcutOverrides: () => ({ overrides: boundary.overrides }),
}));
vi.mock("./internal/use-agent-profiles", () => ({
  useAgentProfiles: (serverId: string) => ({
    isSupported: true,
    profiles: boundary.profiles[serverId] ?? [],
  }),
  useAgentProfilesForHosts: (serverIds: string[]) =>
    serverIds.map((serverId) => ({ serverId, profiles: boundary.profiles[serverId] ?? [] })),
}));
vi.mock("react-i18next", () => {
  const t = (key: string, values: { name: string; host?: string }) =>
    `${key.split(".").at(-1)}: ${values.name}${values.host ? ` on ${values.host}` : ""}`;
  return { useTranslation: () => ({ t }) };
});

const START_PI = JSON.stringify(["agent-profile.start", "pi opus"]);
const SELECT_PI = JSON.stringify(["agent-profile.select", "pi opus"]);
const PI: AgentProfile = { id: "pi", name: "Pi Opus", provider: "claude" };
const applyProfile = vi.fn();

function Surface({ serverId }: { serverId: string }) {
  useAgentProfileStartShortcut({
    serverId,
    workspaceId: "ws",
    cwd: "/repo",
    enabled: true,
    onCreated: vi.fn(),
  });
  const agentProfiles = {
    rows: (boundary.profiles[serverId] ?? []).map(({ id }) => ({ id })),
    applyProfile,
    target: "agent",
  } as unknown as AgentProfilePicker;
  useAgentProfileSelectShortcut({
    serverId,
    agentProfiles,
    onApplyAgentProfile: applyProfile,
    enabled: true,
  });
  return null;
}

function mount(serverId: string) {
  const scopes = createActionScopeStore();
  const actions = createActionRegistry({ scopes });
  const keybindings = createKeybindingRegistry({
    actions,
    scopes,
    initialOverrides: boundary.overrides,
  });
  const queryClient = new QueryClient();
  const tree = () => (
    <QueryClientProvider client={queryClient}>
      <ActionRegistryProvider actions={actions} scopes={scopes}>
        <KeybindingRegistryProvider keybindings={keybindings}>
          <AgentProfileShortcuts />
          <Surface serverId={serverId} />
        </KeybindingRegistryProvider>
      </ActionRegistryProvider>
    </QueryClientProvider>
  );
  const view = render(tree());
  async function press(shiftKey: boolean) {
    let handled = false;
    await act(async () => {
      handled = keybindings.dispatchKeyDown(
        {
          key: shiftKey ? "M" : "m",
          code: "KeyM",
          altKey: true,
          shiftKey,
          ctrlKey: false,
          metaKey: false,
          repeat: false,
        },
        {
          isMac: false,
          usesDesktopBindings: true,
          focusScope: "message-input",
          commandCenterOpen: false,
        },
      ).handled;
    });
    return handled;
  }
  return { keybindings, press, rerender: () => view.rerender(tree()), unmount: view.unmount };
}

describe("AgentProfileShortcuts", () => {
  beforeEach(() => {
    boundary.profiles = { "host-a": [PI] };
    boundary.overrides = { [START_PI]: "Alt+M", [SELECT_PI]: "Alt+Shift+M" };
    boundary.createAgent.mockReset().mockResolvedValue({ id: "new" });
    boundary.show.mockReset().mockReturnValue(vi.fn());
    applyProfile.mockReset();
  });
  afterEach(cleanup);

  it("runs saved start and select shortcuts", async () => {
    const { press } = mount("host-a");
    expect(await press(false)).toBe(true);
    expect(boundary.createAgent).toHaveBeenCalledTimes(1);
    expect(await press(true)).toBe(true);
    expect(applyProfile).toHaveBeenCalledWith("pi");
  });

  it("warns when only another host has the profile", async () => {
    const { press } = mount("host-b");
    expect(await press(false)).toBe(true);
    expect(boundary.createAgent).not.toHaveBeenCalled();
    expect(boundary.show).toHaveBeenCalledWith("missing: pi opus on sachi", {
      variant: "warning",
    });
  });

  it("warns when a saved shortcut names a profile no host has", async () => {
    boundary.profiles = {};
    const { press } = mount("host-a");
    expect(await press(false)).toBe(true);
    expect(boundary.show).toHaveBeenCalledTimes(1);
  });

  it("follows added and removed profiles, one pair of unassigned bindings per name", () => {
    boundary.overrides = {};
    boundary.profiles = { "host-a": [PI], "host-b": [{ ...PI, id: "other", name: " pi  OPUS " }] };
    const { keybindings, rerender, unmount } = mount("host-a");
    const ids = () => keybindings.getBindings().map(({ id }) => id);
    expect(ids()).toEqual([SELECT_PI, START_PI]);
    expect(keybindings.getBindings().every(({ combo }) => combo === "")).toBe(true);

    boundary.profiles = { "host-a": [{ ...PI, name: "Codex" }] };
    rerender();
    expect(ids()).toEqual([
      JSON.stringify(["agent-profile.select", "codex"]),
      JSON.stringify(["agent-profile.start", "codex"]),
    ]);
    unmount();
    expect(ids()).toEqual([]);
  });
});
