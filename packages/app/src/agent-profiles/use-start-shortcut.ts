import { useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useActionHandler } from "@/actions";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useToast } from "@/contexts/toast-context";
import { toErrorMessage } from "@/utils/error-messages";
import { buildWorkspaceDraftAgentConfig } from "@/screens/workspace/workspace-draft-agent-config";
import { materializeAgentProfile } from "./internal/materialize-profile";
import { useAgentProfiles } from "./internal/use-agent-profiles";
import {
  agentProfileActionId,
  agentProfileShortcutKey,
  findAgentProfileForShortcut,
  parseAgentProfileActionId,
} from "./shortcuts";
import { useMissingAgentProfileToast } from "./internal/use-missing-profile-toast";

interface StartShortcutInput {
  serverId: string;
  workspaceId: string;
  cwd: string | null;
  enabled: boolean;
  onCreated: (agentId: string) => void;
}

export function useAgentProfileStartShortcut(input: StartShortcutInput) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(input.serverId);
  const { profiles, isSupported } = useAgentProfiles(input.serverId);
  const pending = useRef(false);
  const showMissingProfile = useMissingAgentProfileToast(input.serverId);
  const actionIds = useMemo(
    () =>
      (profiles ?? []).map((profile) =>
        agentProfileActionId("agent-profile.start", agentProfileShortcutKey(profile.name)),
      ),
    [profiles],
  );
  useActionHandler(
    actionIds,
    (invocation) => {
      if (profiles === null) return { handled: false };
      const parsed = parseAgentProfileActionId(invocation.actionId);
      if (!parsed || parsed.action !== "agent-profile.start") {
        return { handled: false };
      }
      const { profileKey } = parsed;
      const profile = findAgentProfileForShortcut(profiles, profileKey);
      if (!profile) {
        showMissingProfile(profileKey);
        return;
      }
      if (!client || !input.cwd || !input.workspaceId) return { handled: false };
      if (pending.current) return;
      pending.current = true;
      const dismissPending = toast.show(
        t("settings.shortcuts.profiles.starting", { name: profile.name }),
        { durationMs: null },
      );
      const resolved = materializeAgentProfile(profile);
      const config = buildWorkspaceDraftAgentConfig({
        provider: resolved.provider,
        cwd: input.cwd,
        model: resolved.modelId,
        modeId: resolved.modeId,
        thinkingOptionId: resolved.thinkingOptionId,
        providerOptions: resolved.options,
      });
      void client
        .createAgent({ workspaceId: input.workspaceId, config })
        .then((agent) => {
          dismissPending();
          return input.onCreated(agent.id);
        })
        .catch((error) => {
          toast.show(toErrorMessage(error), { variant: "error", durationMs: null });
        })
        .finally(() => {
          pending.current = false;
        });
    },
    { enabled: input.enabled && isSupported },
  );
}
