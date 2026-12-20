import type pino from "pino";

export interface PushPayload {
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: "default";
  priority?: "default" | "normal" | "high";
}

interface ExpoPushTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const MAX_BATCH_SIZE = 100;
const UNIFIED_PUSH_TTL_SECONDS = "86400";

export function isUnifiedPushEndpoint(token: string): boolean {
  try {
    const parsed = new URL(token);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Service for sending push notifications via Expo Push or UnifiedPush (e.g. ntfy).
 * Handles batching and invalid token removal.
 */
export class PushService {
  private readonly logger: pino.Logger;
  private readonly revokeToken: (token: string) => void;
  private readonly sendRequest: typeof fetch;

  constructor(options: {
    logger: pino.Logger;
    revokeToken: (token: string) => void;
    sendRequest?: typeof fetch;
  }) {
    this.logger = options.logger.child({ component: "push-service" });
    this.revokeToken = options.revokeToken;
    this.sendRequest = options.sendRequest ?? fetch;
  }

  async sendPush(tokens: string[], payload: PushPayload): Promise<void> {
    if (tokens.length === 0) {
      return;
    }

    const expoTokens: string[] = [];
    const unifiedPushEndpoints: string[] = [];
    for (const token of tokens) {
      if (isUnifiedPushEndpoint(token)) {
        unifiedPushEndpoints.push(token);
      } else {
        expoTokens.push(token);
      }
    }

    const deliveries: Promise<void>[] = [];

    if (expoTokens.length > 0) {
      // Expo defaults to "normal" priority on Android, which FCM holds back while
      // the device dozes, so notifications arrive minutes late. iOS already
      // defaults to "high".
      const messages: ExpoPushMessage[] = expoTokens.map((token) => ({
        to: token,
        title: payload.title,
        body: payload.body,
        data: payload.data,
        sound: "default",
        priority: "high",
      }));

      // Batch tokens (max 100 per request per Expo limits)
      for (let i = 0; i < messages.length; i += MAX_BATCH_SIZE) {
        deliveries.push(this.sendBatch(messages.slice(i, i + MAX_BATCH_SIZE)));
      }
    }

    for (const endpoint of unifiedPushEndpoints) {
      deliveries.push(this.sendUnifiedPush(endpoint, payload));
    }

    await Promise.all(deliveries);
  }

  private async sendUnifiedPush(endpoint: string, payload: PushPayload): Promise<void> {
    try {
      const response = await this.sendRequest(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          TTL: UNIFIED_PUSH_TTL_SECONDS,
          Urgency: "high",
        },
        body: JSON.stringify({
          title: payload.title,
          body: payload.body,
          ...(payload.data !== undefined ? { data: payload.data } : {}),
        }),
      });

      if (response.status === 404 || response.status === 410) {
        this.logger.error(
          { endpoint, status: response.status, statusText: response.statusText },
          "UnifiedPush endpoint is no longer registered",
        );
        this.revokeToken(endpoint);
        return;
      }

      if (!response.ok) {
        this.logger.error(
          { endpoint, status: response.status, statusText: response.statusText },
          "UnifiedPush delivery error",
        );
      }
    } catch (error) {
      this.logger.error({ endpoint, err: error }, "Failed to send UnifiedPush notification");
    }
  }

  private async sendBatch(messages: ExpoPushMessage[]): Promise<void> {
    try {
      const response = await this.sendRequest(EXPO_PUSH_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(messages),
      });

      if (!response.ok) {
        this.logger.error(
          { status: response.status, statusText: response.statusText },
          "Expo push API error",
        );
        return;
      }

      const result = (await response.json()) as { data: ExpoPushTicket[] };
      this.handleTickets(messages, result.data);
    } catch (error) {
      this.logger.error({ err: error }, "Failed to send push notifications");
    }
  }

  private handleTickets(messages: ExpoPushMessage[], tickets: ExpoPushTicket[]): void {
    for (let i = 0; i < tickets.length; i++) {
      const ticket = tickets[i];
      const message = messages[i];

      if (ticket.status === "error") {
        this.logger.error(
          { token: message.to, message: ticket.message, details: ticket.details },
          "Push failed for token",
        );

        // Remove invalid tokens
        if (
          ticket.details?.error === "DeviceNotRegistered" ||
          ticket.details?.error === "InvalidCredentials"
        ) {
          this.revokeToken(message.to);
        }
      }
    }
  }
}
