export interface BtwDiscovery {
  baseline(threadIds: readonly string[]): void;
  observe(threadIds: readonly string[]): string[];
  hasSeen(threadId: string): boolean;
}

/** The first successful list is a baseline; later IDs open once for this mounted parent. */
export function createBtwDiscovery(): BtwDiscovery {
  let initialized = false;
  const seen = new Set<string>();
  return {
    baseline(threadIds) {
      if (initialized) return;
      for (const threadId of threadIds) {
        if (threadId) seen.add(threadId);
      }
      initialized = true;
    },
    observe(threadIds) {
      if (!initialized) return [];
      const discovered: string[] = [];
      for (const threadId of threadIds) {
        if (!threadId || seen.has(threadId)) continue;
        seen.add(threadId);
        discovered.push(threadId);
      }
      return discovered;
    },
    hasSeen(threadId) {
      return seen.has(threadId);
    },
  };
}
