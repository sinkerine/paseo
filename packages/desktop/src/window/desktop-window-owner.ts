import { PendingOpenProjectStore } from "../pending-open-project-store.js";

export interface DesktopActiveWorkspaceSelection {
  serverId: string;
  workspaceId: string;
}

export interface OwnedDesktopWindow<TNavigationTarget> {
  webContentsId: number;
  isDestroyed(): boolean;
  isVisible(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  sendNavigation(target: TNavigationTarget): void;
}

export interface DesktopWindowOwnerPort<TNavigationTarget> {
  create(input: {
    initialRoute: string | null;
    restoreWindowState: boolean;
    showInactive?: boolean;
    onCreated(webContentsId: number): void;
    onClosed(webContentsId: number): void;
  }): Promise<OwnedDesktopWindow<TNavigationTarget>>;
  windows(): OwnedDesktopWindow<TNavigationTarget>[];
  focusedWindow(): OwnedDesktopWindow<TNavigationTarget> | null;
  navigationRoute(target: TNavigationTarget): string;
  deliverNavigation(webContentsId: number, target: TNavigationTarget): TNavigationTarget | null;
  resolveAgentWorkspace?(target: { serverId: string; agentId: string }): Promise<string | null>;
}

export interface DesktopWindowOwner<TNavigationTarget> {
  openPrimary(input?: {
    initialRoute?: string | null;
    pendingProjectPath?: string | null;
    showInactive?: boolean;
  }): Promise<void>;
  openAdditional(input?: { pendingProjectPath?: string | null }): Promise<void>;
  openOrFocusNavigation(
    target: TNavigationTarget,
    options?: { preferredWindow?: OwnedDesktopWindow<TNavigationTarget> | null },
  ): Promise<void>;
  restoreWhenActivated(): Promise<void>;
  setActiveWorkspace(
    webContentsId: number,
    selection: DesktopActiveWorkspaceSelection | null,
  ): void;
  takePendingProject(webContentsId: number): string | null;
}

function getAgentIdentity(target: unknown): { serverId: string; agentId: string } | null {
  if (!target || typeof target !== "object") return null;
  const record = target as Record<string, unknown>;
  if (typeof record.serverId === "string" && typeof record.agentId === "string") {
    return { serverId: record.serverId, agentId: record.agentId };
  }
  return null;
}

function pickWindow<T>(
  candidates: OwnedDesktopWindow<T>[],
  preferred: OwnedDesktopWindow<T> | null | undefined,
  focused: OwnedDesktopWindow<T> | null,
): OwnedDesktopWindow<T> | undefined {
  if (
    preferred &&
    !preferred.isDestroyed() &&
    candidates.some((candidate) => candidate.webContentsId === preferred.webContentsId)
  ) {
    return preferred;
  }
  return (
    candidates.find((candidate) => candidate.webContentsId === focused?.webContentsId) ??
    candidates.find((candidate) => candidate.isVisible()) ??
    candidates[0]
  );
}

async function selectNavigationTargetWindow<T>(input: {
  target: T;
  preferred: OwnedDesktopWindow<T> | null | undefined;
  initialWindowCount: number;
  port: DesktopWindowOwnerPort<T>;
  activeWorkspaceByWindow: ReadonlyMap<number, DesktopActiveWorkspaceSelection>;
}): Promise<{ matching: OwnedDesktopWindow<T>[]; window: OwnedDesktopWindow<T> | undefined }> {
  const agentIdentity = getAgentIdentity(input.target);
  const workspaceId =
    agentIdentity && input.initialWindowCount > 1
      ? ((await input.port.resolveAgentWorkspace?.(agentIdentity).catch(() => null)) ?? null)
      : null;
  const liveWindows = input.port.windows().filter((candidate) => !candidate.isDestroyed());
  const matching =
    agentIdentity && workspaceId
      ? liveWindows.filter((candidate) => {
          const selection = input.activeWorkspaceByWindow.get(candidate.webContentsId);
          return (
            selection?.serverId === agentIdentity.serverId && selection.workspaceId === workspaceId
          );
        })
      : [];
  const focused = input.port.focusedWindow();
  return {
    matching,
    window:
      pickWindow(matching, input.preferred, focused) ??
      pickWindow(liveWindows, input.preferred, focused),
  };
}

function deliverBackgroundNavigation<T>(
  port: DesktopWindowOwnerPort<T>,
  recipients: readonly OwnedDesktopWindow<T>[],
  target: T,
): void {
  for (const recipient of recipients) {
    const deliverable = port.deliverNavigation(recipient.webContentsId, target);
    if (deliverable) recipient.sendNavigation(deliverable);
  }
}

function isBackgroundNavigation(target: unknown): boolean {
  return Boolean(
    target && typeof target === "object" && (target as { focus?: unknown }).focus === false,
  );
}

export function createDesktopWindowOwner<TNavigationTarget>(
  port: DesktopWindowOwnerPort<TNavigationTarget>,
): DesktopWindowOwner<TNavigationTarget> {
  const pendingProjects = new PendingOpenProjectStore();
  const activeWorkspaceByWindow = new Map<number, DesktopActiveWorkspaceSelection>();
  let navigationWindowCreation: Promise<void> | null = null;

  const open = async (input: {
    initialRoute: string | null;
    pendingProjectPath: string | null;
    restoreWindowState: boolean;
    showInactive?: boolean;
  }): Promise<void> => {
    await port.create({
      initialRoute: input.initialRoute,
      restoreWindowState: input.restoreWindowState,
      ...(input.showInactive ? { showInactive: true } : {}),
      onCreated: (webContentsId) => {
        pendingProjects.set(webContentsId, input.pendingProjectPath);
      },
      onClosed: (webContentsId) => {
        pendingProjects.delete(webContentsId);
        activeWorkspaceByWindow.delete(webContentsId);
      },
    });
  };

  const owner: DesktopWindowOwner<TNavigationTarget> = {
    openPrimary: (input = {}) =>
      open({
        initialRoute: input.initialRoute ?? null,
        pendingProjectPath: input.pendingProjectPath ?? null,
        restoreWindowState: true,
        ...(input.showInactive ? { showInactive: true } : {}),
      }),
    openAdditional: (input = {}) =>
      open({
        initialRoute: null,
        pendingProjectPath: input.pendingProjectPath ?? null,
        restoreWindowState: false,
      }),
    async openOrFocusNavigation(target, options) {
      const background = isBackgroundNavigation(target);
      const preferred = options?.preferredWindow;
      const windows = port.windows().filter((candidate) => !candidate.isDestroyed());
      if (!windows.length) {
        if (navigationWindowCreation) {
          await navigationWindowCreation;
          return owner.openOrFocusNavigation(target, options);
        }
        navigationWindowCreation = owner
          .openPrimary(
            background
              ? { initialRoute: null, showInactive: true }
              : { initialRoute: port.navigationRoute(target) },
          )
          .finally(() => {
            navigationWindowCreation = null;
          });
        await navigationWindowCreation;
        if (background) await owner.openOrFocusNavigation(target, options);
        return;
      }

      const { matching, window } = await selectNavigationTargetWindow({
        target,
        preferred,
        initialWindowCount: windows.length,
        port,
        activeWorkspaceByWindow,
      });
      if (!window || window.isDestroyed()) {
        return owner.openOrFocusNavigation(target, options);
      }
      if (background) {
        deliverBackgroundNavigation(port, matching.length ? matching : [window], target);
        return;
      }
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
      const deliverable = port.deliverNavigation(window.webContentsId, target);
      if (deliverable) window.sendNavigation(deliverable);
    },
    async restoreWhenActivated() {
      if (port.windows().length === 0) await owner.openPrimary();
    },
    setActiveWorkspace: (id, selection) => {
      if (selection) activeWorkspaceByWindow.set(id, selection);
      else activeWorkspaceByWindow.delete(id);
    },
    takePendingProject: (webContentsId) => pendingProjects.take(webContentsId),
  };
  return owner;
}
