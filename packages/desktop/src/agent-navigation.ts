import { parseAgentDeepLink } from "@getpaseo/protocol/agent-deep-link";
import { parseInternalLink, type PaseoInternalLinkTarget } from "@getpaseo/protocol/internal-link";

export type DesktopNavigationTarget = PaseoInternalLinkTarget & { focus?: boolean };

export function parseInternalLinkFromArgv(argv: string[]): DesktopNavigationTarget | null {
  for (const arg of argv) {
    const agentTarget = parseAgentDeepLink(arg);
    if (agentTarget) {
      return {
        kind: "agent",
        serverId: agentTarget.serverId,
        agentId: agentTarget.agentId,
        ...(agentTarget.focus === false ? { focus: false } : {}),
      };
    }
    const target = parseInternalLink(arg);
    if (target) {
      return target;
    }
  }
  return null;
}

function targetIdentity(target: unknown): string | null {
  if (!target || typeof target !== "object") return null;
  const record = target as Record<string, unknown>;
  if (typeof record.serverId === "string" && typeof record.agentId === "string") {
    return `agent:${record.serverId}:${record.agentId}`;
  }
  if (typeof record.serverId === "string" && typeof record.workspaceId === "string") {
    return `workspace:${record.serverId}:${record.workspaceId}`;
  }
  if (typeof record.route === "string") {
    return `route:${record.route}`;
  }
  return null;
}

function isBackgroundTarget(target: unknown): boolean {
  return Boolean(
    target && typeof target === "object" && (target as { focus?: unknown }).focus === false,
  );
}

export class InternalNavigationInbox<TTarget = DesktopNavigationTarget> {
  private readonly readyWindows = new Set<number>();
  private readonly pendingForegroundByWindow = new Map<number, TTarget>();
  private readonly pendingBackgroundByWindow = new Map<number, TTarget[]>();

  drainBackground(webContentsId: number): TTarget[] {
    const pending = this.pendingBackgroundByWindow.get(webContentsId) ?? [];
    this.pendingBackgroundByWindow.delete(webContentsId);
    return pending;
  }

  windowLoading(webContentsId: number): void {
    this.readyWindows.delete(webContentsId);
  }

  windowReady(webContentsId: number): TTarget | null {
    this.readyWindows.add(webContentsId);
    const pending = this.pendingForegroundByWindow.get(webContentsId) ?? null;
    this.pendingForegroundByWindow.delete(webContentsId);
    if (pending) {
      const pendingKey = targetIdentity(pending);
      const background = this.pendingBackgroundByWindow.get(webContentsId) ?? [];
      this.pendingBackgroundByWindow.set(
        webContentsId,
        pendingKey === null
          ? background
          : background.filter((target) => targetIdentity(target) !== pendingKey),
      );
    }
    return pending;
  }

  deliverOrQueue(webContentsId: number, target: TTarget): TTarget | null {
    if (this.readyWindows.has(webContentsId)) {
      return target;
    }
    if (isBackgroundTarget(target)) {
      const targetKey = targetIdentity(target);
      const background = this.pendingBackgroundByWindow.get(webContentsId) ?? [];
      if (
        targetKey === null ||
        !background.some((candidate) => targetIdentity(candidate) === targetKey)
      ) {
        this.pendingBackgroundByWindow.set(webContentsId, [...background, target]);
      }
    } else {
      this.pendingForegroundByWindow.set(webContentsId, target);
    }
    return null;
  }

  removeWindow(webContentsId: number): void {
    this.readyWindows.delete(webContentsId);
    this.pendingForegroundByWindow.delete(webContentsId);
    this.pendingBackgroundByWindow.delete(webContentsId);
  }
}

export const AgentNavigationInbox = InternalNavigationInbox;
