import * as Notifications from "expo-notifications";
import {
  clearLastUnifiedPushNotificationTap,
  getLastUnifiedPushNotificationTap,
  subscribeUnifiedPushNotificationTap,
  type UnifiedPushNotificationTapEvent,
} from "../../modules/paseo-unified-push";
import type { NotificationOpenSource, NotificationTap } from "./source";

function toTap(response: Notifications.NotificationResponse): NotificationTap {
  return {
    id: response.notification.request.identifier,
    data: response.notification.request.content.data,
  };
}

function toUnifiedPushTap(event: UnifiedPushNotificationTapEvent): NotificationTap {
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(event.dataJson);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    data = {};
  }
  return {
    id: event.id,
    data,
  };
}

export function createNotificationOpenSource(): NotificationOpenSource {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: false,
      shouldShowBanner: false,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
  return {
    subscribe(onTap) {
      const expoSubscription = Notifications.addNotificationResponseReceivedListener((response) =>
        onTap(toTap(response)),
      );
      const unsubscribeUnifiedPush = subscribeUnifiedPushNotificationTap((event) =>
        onTap(toUnifiedPushTap(event)),
      );
      return () => {
        expoSubscription.remove();
        unsubscribeUnifiedPush();
      };
    },
    async takeLaunchTap() {
      const unifiedPushTap = getLastUnifiedPushNotificationTap();
      if (unifiedPushTap) {
        return toUnifiedPushTap(unifiedPushTap);
      }
      const response = await Notifications.getLastNotificationResponseAsync();
      return response ? toTap(response) : null;
    },
    acknowledge(tap) {
      clearLastUnifiedPushNotificationTap(tap.id);
      Notifications.clearLastNotificationResponse();
    },
  };
}
