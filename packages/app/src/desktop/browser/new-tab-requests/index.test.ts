// @vitest-environment jsdom

import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceLayout } from "@/stores/workspace-layout-store";
import {
  createDefaultLayout,
  useWorkspaceLayoutStore,
  collectAllTabs,
  collectAllPanes,
} from "@/stores/workspace-layout-store";
import { FOCUSED_PANE_PLACEMENT, openTabInLayoutFocused } from "@/stores/workspace-layout-actions";
import {
  shouldFocusBrowserNewTabRequest,
  openBrowserNewTabRequest,
  useDesktopBrowserNewTabRequests,
  resolveBrowserNewTabRequest,
  type BrowserNewTabRequest,
} from ".";

function createLayoutWithBrowser(browserId: string): WorkspaceLayout {
  return openTabInLayoutFocused({
    layout: createDefaultLayout(),
    target: { kind: "browser", browserId },
    now: 1,
    placement: FOCUSED_PANE_PLACEMENT,
    explorerSidebarPaneId: null,
  })!.layout;
}

type DesktopEventHandler = (payload: unknown) => void;

// Mirrors packages/desktop/src/preload.ts: a listener is attached to ipcRenderer
// synchronously and the unsubscribe function resolves from a Promise.
function installFakeDesktopHost() {
  const activeListeners = new Set<DesktopEventHandler>();
  let peakListeners = 0;
  window.paseoDesktop = {
    events: {
      on: (_event: string, handler: DesktopEventHandler) => {
        activeListeners.add(handler);
        peakListeners = Math.max(peakListeners, activeListeners.size);
        return Promise.resolve(() => {
          activeListeners.delete(handler);
        });
      },
    },
  };
  return {
    emit(payload: unknown) {
      for (const handler of Array.from(activeListeners)) {
        handler(payload);
      }
    },
    listenerCount: () => activeListeners.size,
    peakListenerCount: () => peakListeners,
  };
}

const mountedViews: Array<{ unmount: () => void }> = [];

function mountNewTabRequestsHook(input: {
  browserId: string;
  openUrl?: (url: string, request: BrowserNewTabRequest) => void;
}) {
  const view = renderHook(() =>
    useDesktopBrowserNewTabRequests({
      enabled: true,
      workspaceLayout: createLayoutWithBrowser(input.browserId),
      openUrl: input.openUrl ?? (() => {}),
    }),
  );
  mountedViews.push(view);
  return view;
}

afterEach(async () => {
  for (const view of mountedViews.splice(0)) {
    view.unmount();
  }
  await Promise.resolve();
  await Promise.resolve();
  delete window.paseoDesktop;
});

describe("browser new-tab requests", () => {
  it("accepts desktop requests from browser tabs in the current workspace", () => {
    const request = resolveBrowserNewTabRequest({
      payload: {
        sourceBrowserId: "browser-1",
        url: "https://example.com/target",
      },
      workspaceLayout: createLayoutWithBrowser("browser-1"),
    });

    expect(request).toEqual<BrowserNewTabRequest>({
      sourceBrowserId: "browser-1",
      url: "https://example.com/target",
    });
  });

  it("ignores desktop requests from another workspace", () => {
    const request = resolveBrowserNewTabRequest({
      payload: {
        sourceBrowserId: "browser-from-other-workspace",
        url: "https://example.com/target",
      },
      workspaceLayout: createLayoutWithBrowser("browser-1"),
    });

    expect(request).toBeNull();
  });

  it("rejects unsupported desktop request URLs", () => {
    const request = resolveBrowserNewTabRequest({
      payload: {
        sourceBrowserId: "browser-1",
        url: "file:///etc/passwd",
      },
      workspaceLayout: createLayoutWithBrowser("browser-1"),
    });

    expect(request).toBeNull();
  });

  it("shares a single desktop listener across mounted workspace screens", () => {
    const host = installFakeDesktopHost();

    for (let index = 0; index < 10; index += 1) {
      mountNewTabRequestsHook({ browserId: `browser-${index}` });
    }

    expect(host.listenerCount()).toBe(1);
  });

  it("never exceeds one desktop listener while the workspace deck evicts and mounts", () => {
    const host = installFakeDesktopHost();
    const views = Array.from({ length: 10 }, (_, index) =>
      mountNewTabRequestsHook({ browserId: `browser-${index}` }),
    );

    views[0].unmount();
    mountNewTabRequestsHook({ browserId: "browser-replacement" });

    expect(host.peakListenerCount()).toBe(1);
    expect(host.listenerCount()).toBe(1);
  });

  it("routes queued requests only to the hook whose workspace owns the browser", () => {
    const host = installFakeDesktopHost();
    const openOwn = vi.fn();
    const openOther = vi.fn();
    mountNewTabRequestsHook({ browserId: "browser-1", openUrl: openOwn });
    mountNewTabRequestsHook({ browserId: "browser-2", openUrl: openOther });

    host.emit({ sourceBrowserId: "browser-1", url: "https://example.com/target" });
    host.emit({ sourceBrowserId: "browser-from-other-workspace", url: "https://example.com/x" });

    expect(openOwn).toHaveBeenCalledTimes(1);
    expect(openOwn).toHaveBeenCalledWith("https://example.com/target", {
      sourceBrowserId: "browser-1",
      url: "https://example.com/target",
    });
    expect(openOther).not.toHaveBeenCalled();
  });

  it("removes the shared desktop listener after the last screen unmounts", async () => {
    const host = installFakeDesktopHost();
    const first = mountNewTabRequestsHook({ browserId: "browser-1" });
    const second = mountNewTabRequestsHook({ browserId: "browser-2" });

    first.unmount();
    expect(host.listenerCount()).toBe(1);
    second.unmount();
    await Promise.resolve();
    await Promise.resolve();

    expect(host.listenerCount()).toBe(0);
  });
});

it.each([
  [false, true, "browser-1", true],
  [true, true, "browser-1", false],
  [false, false, "browser-1", false],
  [false, true, "other-browser", false],
])(
  "focus ownership background=%s route=%s source=%s",
  (background, isRouteFocused, sourceBrowserId, expected) => {
    expect(
      shouldFocusBrowserNewTabRequest({
        request: { sourceBrowserId, url: "https://example.com", background },
        workspaceLayout: createLayoutWithBrowser("browser-1"),
        isRouteFocused,
      }),
    ).toBe(expected);
  },
);
it("retains background intent in validated renderer requests", () => {
  expect(
    resolveBrowserNewTabRequest({
      payload: { sourceBrowserId: "browser-1", url: "https://example.com", background: true },
      workspaceLayout: createLayoutWithBrowser("browser-1"),
    }),
  ).toEqual({ sourceBrowserId: "browser-1", url: "https://example.com", background: true });
});

it("reads focus and source placement after synchronous unfocus before the next render", () => {
  const key = "server:browser-event-race";
  const store = useWorkspaceLayoutStore;
  store.getState().openTab({
    workspaceKey: key,
    target: { kind: "browser", browserId: "source" },
    intent: "reveal",
  });
  const staleLayout = store.getState().layoutByWorkspace[key];
  expect(staleLayout.focusedPaneId).toBe("main");
  const token = store.getState().unfocusPane(key)!;
  const parked = store.getState().focusRestorationByWorkspace[key];
  openBrowserNewTabRequest({
    request: { sourceBrowserId: "source", url: "https://example.com/queued" },
    workspaceKey: key,
    isRouteFocused: true,
    createBrowser: () => "queued",
  });
  const layout = store.getState().layoutByWorkspace[key];
  expect(layout.focusedPaneId).toBeNull();
  expect(store.getState().focusRestorationByWorkspace[key]).toBe(parked);
  const queued = collectAllTabs(layout.root).find(
    (tab) => tab.target.kind === "browser" && tab.target.browserId === "queued",
  )!;
  const pane = collectAllPanes(layout.root).find((candidate) =>
    candidate.tabIds.includes(queued.tabId),
  )!;
  expect(pane.focusedTabId).toBe("browser_source");
  store.getState().restorePaneFocus(key, token);
  expect(store.getState().layoutByWorkspace[key].focusedPaneId).toBe("main");
  store.getState().purgeWorkspace(key);
});

it("places a queued request in the source browser's current pane after a synchronous move", () => {
  const key = "server:browser-pane-race";
  const store = useWorkspaceLayoutStore;
  store.getState().openTab({
    workspaceKey: key,
    target: { kind: "browser", browserId: "source" },
    intent: "reveal",
  });
  const side = store.getState().splitPaneEmpty(key, { targetPaneId: "main", position: "right" })!;
  store.getState().moveTabToPane(key, "browser_source", side);
  openBrowserNewTabRequest({
    request: { sourceBrowserId: "source", url: "https://example.com/moved", background: true },
    workspaceKey: key,
    isRouteFocused: true,
    createBrowser: () => "moved",
  });
  const layout = store.getState().layoutByWorkspace[key];
  const sourcePane = collectAllPanes(layout.root).find((pane) => pane.id === side)!;
  expect(sourcePane.tabIds).toContain("browser_moved");
  expect(sourcePane.focusedTabId).toBe("browser_source");
  store.getState().purgeWorkspace(key);
});
