import { useMemo } from "react";
import { useActionHandler } from "@/actions";
import { useAgentProfiles } from "./internal/use-agent-profiles";
import type { AgentProfilePicker } from "./internal/use-agent-profile-picker";
import { useMissingAgentProfileToast } from "./internal/use-missing-profile-toast";
import {
  agentProfileActionId,
  agentProfileShortcutKey,
  findAgentProfileForShortcut,
  parseAgentProfileActionId,
} from "./shortcuts";

interface SelectShortcutInput {
  serverId: string | null;
  agentProfiles: AgentProfilePicker | null;
  onApplyAgentProfile: ((profileId: string) => void) | undefined;
  enabled: boolean;
}

export function useAgentProfileSelectShortcut(input: SelectShortcutInput) {
  const { profiles, isSupported } = useAgentProfiles(input.serverId);
  const showMissingProfile = useMissingAgentProfileToast(input.serverId);
  const actionIds = useMemo(
    () =>
      (profiles ?? []).map((profile) =>
        agentProfileActionId("agent-profile.select", agentProfileShortcutKey(profile.name)),
      ),
    [profiles],
  );
  useActionHandler(
    actionIds,
    (invocation) => {
      if (profiles === null || !input.onApplyAgentProfile || !input.agentProfiles) {
        return { handled: false };
      }
      const parsed = parseAgentProfileActionId(invocation.actionId);
      if (!parsed || parsed.action !== "agent-profile.select") {
        return { handled: false };
      }
      const { profileKey } = parsed;
      const profile = findAgentProfileForShortcut(profiles, profileKey);
      if (!profile) {
        showMissingProfile(profileKey);
        return;
      }
      if (!input.agentProfiles.rows.some((row) => row.id === profile.id)) {
        return { handled: false };
      }
      input.onApplyAgentProfile(profile.id);
    },
    { enabled: input.enabled && isSupported },
  );
}
