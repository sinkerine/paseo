import { requireOptionalNativeModule } from "expo-modules-core";

export interface UnifiedPushNotificationTapEvent {
  id: string;
  dataJson: string;
}

interface EventSubscription {
  remove(): void;
}

interface PaseoUnifiedPushNativeModule {
  getDistributors(): string[];
  getEndpoint(): string | null;
  register(): Promise<string | null>;
  unregister(): Promise<void>;
  getLastNotificationTap(): UnifiedPushNotificationTapEvent | null;
  clearLastNotificationTap(id: string): void;
  addListener?: (
    eventName: string,
    listener: (payload: Record<string, unknown>) => void,
  ) => EventSubscription;
}

const nativeModule = requireOptionalNativeModule<PaseoUnifiedPushNativeModule>("PaseoUnifiedPush");

export function getUnifiedPushDistributors(): string[] {
  if (!nativeModule || typeof nativeModule.getDistributors !== "function") {
    return [];
  }
  return nativeModule.getDistributors();
}

export function getUnifiedPushEndpoint(): string | null {
  if (!nativeModule || typeof nativeModule.getEndpoint !== "function") {
    return null;
  }
  return nativeModule.getEndpoint();
}

export async function registerUnifiedPush(): Promise<string | null> {
  if (!nativeModule || typeof nativeModule.register !== "function") {
    return null;
  }
  const endpoint = await nativeModule.register();
  const trimmed = endpoint?.trim();
  return trimmed ? trimmed : null;
}

export async function unregisterUnifiedPush(): Promise<void> {
  if (!nativeModule || typeof nativeModule.unregister !== "function") {
    return;
  }
  await nativeModule.unregister();
}

export function subscribeUnifiedPushEndpoint(onEndpoint: (endpoint: string) => void): () => void {
  if (!nativeModule || typeof nativeModule.addListener !== "function") {
    return () => undefined;
  }
  const subscription = nativeModule.addListener("onEndpointChange", (event) => {
    const endpoint = typeof event.endpoint === "string" ? event.endpoint.trim() : "";
    if (endpoint) {
      onEndpoint(endpoint);
    }
  });
  return () => subscription.remove();
}

export function subscribeUnifiedPushNotificationTap(
  onTap: (tap: UnifiedPushNotificationTapEvent) => void,
): () => void {
  if (!nativeModule || typeof nativeModule.addListener !== "function") {
    return () => undefined;
  }
  const subscription = nativeModule.addListener("onNotificationTap", (event) => {
    const id = typeof event.id === "string" ? event.id.trim() : "";
    const dataJson = typeof event.dataJson === "string" ? event.dataJson : "{}";
    if (id) {
      onTap({ id, dataJson });
    }
  });
  return () => subscription.remove();
}

export function getLastUnifiedPushNotificationTap(): UnifiedPushNotificationTapEvent | null {
  if (!nativeModule || typeof nativeModule.getLastNotificationTap !== "function") {
    return null;
  }
  return nativeModule.getLastNotificationTap();
}

export function clearLastUnifiedPushNotificationTap(id: string): void {
  if (!nativeModule || typeof nativeModule.clearLastNotificationTap !== "function") {
    return;
  }
  nativeModule.clearLastNotificationTap(id);
}
