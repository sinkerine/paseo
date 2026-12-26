import type { AgentProfile } from "@getpaseo/protocol/messages";
import type { ShortcutOverrides } from "@/keyboard/shortcut-override-store";

export interface ParsedShortcutBinding {
  id: string;
  action: AgentProfileShortcutAction;
  combo: string;
  parsedChord: unknown[];
  repeat: boolean;
  when?: { commandCenter?: boolean };
  payload: { type: "agent-profile"; profileKey: string };
}

// Profile shortcuts are keyed by name; the active surface supplies the host at dispatch.
export const AGENT_PROFILE_SHORTCUT_ACTIONS = [
  "agent-profile.select",
  "agent-profile.start",
] as const;
export type AgentProfileShortcutAction = (typeof AGENT_PROFILE_SHORTCUT_ACTIONS)[number];

export function agentProfileShortcutKey(name: string): string {
  return name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function agentProfileShortcutId(
  action: AgentProfileShortcutAction,
  profileKey: string,
): string {
  return JSON.stringify([action, profileKey]);
}

function encodeProfileKeyForActionId(profileKey: string): string {
  const bytes = new TextEncoder().encode(profileKey);
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex || "00";
}

function decodeProfileKeyFromActionId(encoded: string): string | null {
  if (!encoded || encoded.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(encoded)) return null;
  const bytes = new Uint8Array(encoded.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(encoded.slice(i * 2, i * 2 + 2), 16);
  }
  return new TextDecoder().decode(bytes);
}

export function agentProfileActionId(
  action: AgentProfileShortcutAction,
  profileKey: string,
): string {
  const verb = action === "agent-profile.select" ? "select" : "start";
  return `agent-profile/${verb}.${encodeProfileKeyForActionId(profileKey)}`;
}

export function parseAgentProfileActionId(
  actionId: string,
): { action: AgentProfileShortcutAction; profileKey: string } | null {
  const match = /^agent-profile\/(select|start)\.([0-9a-f]+)$/i.exec(actionId);
  if (!match) return null;
  const profileKey = decodeProfileKeyFromActionId(match[2]);
  if (profileKey === null) return null;
  return {
    action: match[1] === "select" ? "agent-profile.select" : "agent-profile.start",
    profileKey,
  };
}

function parseProfileShortcutId(id: string): unknown[] | null {
  if (!id.startsWith('["agent-profile.')) return null;
  try {
    const value: unknown = JSON.parse(id);
    if (!Array.isArray(value)) return null;
    if (value[0] !== "agent-profile.select" && value[0] !== "agent-profile.start") return null;
    return value;
  } catch {
    return null;
  }
}

export function agentProfileShortcutBinding(id: string): ParsedShortcutBinding | null {
  const value = parseProfileShortcutId(id);
  if (!value || value.length !== 2) return null;
  const [action, profileKey] = value;
  if (action !== "agent-profile.select" && action !== "agent-profile.start") return null;
  if (typeof profileKey !== "string" || !profileKey.trim()) return null;
  return {
    id,
    action,
    combo: "",
    parsedChord: [],
    repeat: false,
    when: { commandCenter: false },
    payload: { type: "agent-profile", profileKey },
  };
}

export function findAgentProfileForShortcut<T extends { name: string }>(
  profiles: readonly T[] | null | undefined,
  profileKey: string,
): T | null {
  if (!profileKey) return null;
  return profiles?.find((profile) => agentProfileShortcutKey(profile.name) === profileKey) ?? null;
}

// COMPAT(sharedProfileShortcuts): added 2026-10-31, remove after 2027-04-30
interface LegacyProfileShortcut {
  action: AgentProfileShortcutAction;
  profileId: string;
}

// COMPAT(sharedProfileShortcuts): added 2026-10-31, remove after 2027-04-30
function legacyProfileShortcut(id: string, serverId: string): LegacyProfileShortcut | null {
  const value = parseProfileShortcutId(id);
  if (!value || value.length !== 3) return null;
  const [action, host, profileId] = value;
  if (action !== "agent-profile.select" && action !== "agent-profile.start") return null;
  if (host !== serverId || typeof profileId !== "string") return null;
  return { action, profileId };
}

// COMPAT(sharedProfileShortcuts): added 2026-10-31, remove after 2027-04-30
export function hasLegacyAgentProfileShortcuts(
  overrides: ShortcutOverrides,
  serverId: string,
): boolean {
  return Object.keys(overrides).some((id) => legacyProfileShortcut(id, serverId) !== null);
}

// COMPAT(sharedProfileShortcuts): added 2026-10-31, remove after 2027-04-30
export function migrateLegacyAgentProfileShortcuts(
  overrides: ShortcutOverrides,
  serverId: string,
  profiles: readonly AgentProfile[],
): ShortcutOverrides {
  const legacy = Object.entries(overrides).flatMap(([id, combo]) => {
    const parsed = legacyProfileShortcut(id, serverId);
    return parsed ? [{ id, combo, ...parsed }] : [];
  });
  if (!legacy.length) return overrides;
  const next = { ...overrides };
  for (const { id } of legacy) delete next[id];
  for (const profile of profiles) {
    const key = agentProfileShortcutKey(profile.name);
    if (!key) continue;
    for (const entry of legacy) {
      if (entry.profileId !== profile.id || entry.combo === null) continue;
      const id = agentProfileShortcutId(entry.action, key);
      if (!Object.hasOwn(next, id)) next[id] = entry.combo;
    }
  }
  return next;
}
