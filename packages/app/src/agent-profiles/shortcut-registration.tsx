import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useActionRegistry } from "@/actions";
import { useKeyboardShortcutOverrides } from "@/hooks/use-keyboard-shortcut-overrides";
import { useKeybindingRegistry, useKeybindings } from "@/keyboard";
import type { ShortcutOverrides } from "@/keyboard/shortcut-override-store";
import { useHosts } from "@/runtime/host-runtime";
import { useAgentProfilesForHosts, type HostAgentProfiles } from "./internal/use-agent-profiles";
import {
  AGENT_PROFILE_SHORTCUT_ACTIONS,
  agentProfileActionId,
  agentProfileShortcutBinding,
  agentProfileShortcutId,
  agentProfileShortcutKey,
  parseAgentProfileActionId,
  type AgentProfileShortcutAction,
} from "./shortcuts";

/**
 * Every profile name a shortcut can target, by key. Saved shortcuts count even when no connected
 * host has the profile, so pressing one says the profile is missing.
 */
function profileNamesByKey(
  hosts: readonly HostAgentProfiles[],
  overrides: ShortcutOverrides,
): [key: string, name: string][] {
  const names = new Map<string, string>();
  for (const { profiles } of hosts) {
    for (const { name } of profiles) {
      const key = agentProfileShortcutKey(name);
      if (key && !names.has(key)) names.set(key, name);
    }
  }
  for (const id of Object.keys(overrides)) {
    const key = agentProfileShortcutBinding(id)?.payload.profileKey;
    if (key && !names.has(key)) names.set(key, key);
  }
  return [...names];
}

/**
 * Registers the select and start actions of every agent profile, with bindings that ship without
 * keys. Mount it once, inside `CoreActionsProvider`.
 */
export function AgentProfileShortcuts(): null {
  const { t } = useTranslation();
  const actions = useActionRegistry();
  const keybindings = useKeybindingRegistry();
  const hosts = useHosts();
  const serverIds = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  const hostProfiles = useAgentProfilesForHosts(serverIds);
  const { overrides } = useKeyboardShortcutOverrides();
  // A string, so unrelated config and override changes do not re-register anything.
  const namesJson = JSON.stringify(profileNamesByKey(hostProfiles, overrides));

  useEffect(() => {
    const names = JSON.parse(namesJson) as [key: string, name: string][];
    const targets = names.flatMap(([key, name]) =>
      AGENT_PROFILE_SHORTCUT_ACTIONS.map((action) => ({ action, key, name })),
    );
    const disposers = targets.map(({ action, key, name }) =>
      actions.registerAction({
        id: agentProfileActionId(action, key),
        title: t(
          action === "agent-profile.select"
            ? "settings.shortcuts.profiles.select"
            : "settings.shortcuts.profiles.start",
          { name },
        ),
      }),
    );
    disposers.push(
      keybindings.registerBindings(
        targets.map(({ action, key }) => ({
          id: agentProfileShortcutId(action, key),
          actionId: agentProfileActionId(action, key),
          combo: "",
          repeat: false,
          when: { commandCenter: false },
        })),
      ),
    );
    return () => {
      for (const dispose of disposers) dispose();
    };
  }, [actions, keybindings, namesJson, t]);

  return null;
}

/** The registered action ids for `action`, across every host's profiles. */
export function useAgentProfileActionIds(action: AgentProfileShortcutAction): string[] {
  const bindings = useKeybindings();
  return useMemo(
    () =>
      bindings.flatMap(({ actionId }) =>
        parseAgentProfileActionId(actionId)?.action === action ? [actionId] : [],
      ),
    [action, bindings],
  );
}
