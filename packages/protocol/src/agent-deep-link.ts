import { buildInternalLink, buildInternalLinkRoute, parseInternalLink } from "./internal-link.js";

export interface AgentDeepLinkTarget {
  serverId: string;
  agentId: string;
  focus?: boolean;
}

export function buildAgentDeepLinkRoute(
  target: Pick<AgentDeepLinkTarget, "serverId" | "agentId">,
): `/h/${string}/agent/${string}` {
  return buildInternalLinkRoute({
    kind: "agent",
    serverId: target.serverId,
    agentId: target.agentId,
  }) as `/h/${string}/agent/${string}`;
}

export function buildAgentDeepLink(target: AgentDeepLinkTarget): string {
  const base = buildInternalLink({
    kind: "agent",
    serverId: target.serverId,
    agentId: target.agentId,
  });
  return target.focus === false ? `${base}?focus=0` : base;
}

export function parseAgentDeepLink(input: string): AgentDeepLinkTarget | null {
  const hasBackgroundFocus = input.endsWith("?focus=0") && !input.includes("#");
  const normalizedInput = hasBackgroundFocus ? input.slice(0, -"?focus=0".length) : input;
  const target = parseInternalLink(normalizedInput);
  if (!target || target.kind !== "agent") {
    return null;
  }
  return {
    serverId: target.serverId,
    agentId: target.agentId,
    ...(hasBackgroundFocus ? { focus: false } : {}),
  };
}
