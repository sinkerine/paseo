import pino from "pino";
import { describe, expect, test } from "vitest";

import { isUnifiedPushEndpoint, PushService } from "./push-service.js";

describe("PushService", () => {
  test("requests high priority for every notification across batches", async () => {
    const requests: Record<string, unknown>[][] = [];
    const sendRequest: typeof fetch = async (_url, init) => {
      const messages = JSON.parse(String(init?.body)) as Record<string, unknown>[];
      requests.push(messages);
      return new Response(
        JSON.stringify({ data: messages.map(() => ({ status: "ok", id: "ticket" })) }),
      );
    };
    const service = new PushService({
      logger: pino({ level: "silent" }),
      revokeToken: () => undefined,
      sendRequest,
    });
    const tokens = Array.from({ length: 101 }, (_, index) => `ExponentPushToken[device-${index}]`);

    await service.sendPush(tokens, {
      title: "Agent finished",
      body: "Done",
      data: { agentId: "agent" },
    });

    expect(requests.map((batch) => batch.length)).toEqual([100, 1]);
    expect(requests.flat()).toEqual(
      tokens.map((token) => ({
        to: token,
        priority: "high",
        title: "Agent finished",
        body: "Done",
        data: { agentId: "agent" },
        sound: "default",
      })),
    );
  });

  test("classifies HTTP(S) URLs as UnifiedPush endpoints and leaves Expo tokens unchanged", () => {
    expect(isUnifiedPushEndpoint("https://ntfy.sh/upAbc123?up=1")).toBe(true);
    expect(isUnifiedPushEndpoint("http://ntfy.local:8080/upAbc123?up=1")).toBe(true);
    expect(isUnifiedPushEndpoint("ExponentPushToken[device-1]")).toBe(false);
    expect(isUnifiedPushEndpoint("not a url")).toBe(false);
  });

  test("delivers UnifiedPush endpoints directly with high urgency and routes Expo tokens separately", async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
    const sendRequest: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        headers: Object.fromEntries(headers.entries()),
        body: JSON.parse(String(init?.body)),
      });
      if (url.includes("exp.host")) {
        return new Response(JSON.stringify({ data: [{ status: "ok", id: "ticket-1" }] }));
      }
      return new Response("", { status: 200 });
    };
    const revoked: string[] = [];
    const service = new PushService({
      logger: pino({ level: "silent" }),
      revokeToken: (token) => revoked.push(token),
      sendRequest,
    });

    await service.sendPush(
      ["ExponentPushToken[ios-1]", "https://ntfy.example.com/upTopic123?up=1"],
      {
        title: "Agent finished",
        body: "Task complete",
        data: { serverId: "srv-1", agentId: "agent-1" },
      },
    );

    expect(revoked).toEqual([]);
    expect(calls).toHaveLength(2);
    const upCall = calls.find((call) => call.url === "https://ntfy.example.com/upTopic123?up=1");
    expect(upCall).toEqual({
      url: "https://ntfy.example.com/upTopic123?up=1",
      headers: {
        "content-type": "application/json",
        ttl: "86400",
        urgency: "high",
      },
      body: {
        title: "Agent finished",
        body: "Task complete",
        data: { serverId: "srv-1", agentId: "agent-1" },
      },
    });
  });

  test("revokes UnifiedPush endpoints on 404 or 410 and keeps them on transient 5xx errors", async () => {
    const revoked: string[] = [];
    const statuses = new Map<string, number>([
      ["https://ntfy.example.com/gone?up=1", 410],
      ["https://ntfy.example.com/missing?up=1", 404],
      ["https://ntfy.example.com/retry?up=1", 503],
    ]);
    const sendRequest: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      return new Response("", { status: statuses.get(url) ?? 200 });
    };
    const service = new PushService({
      logger: pino({ level: "silent" }),
      revokeToken: (token) => revoked.push(token),
      sendRequest,
    });

    await service.sendPush(Array.from(statuses.keys()), {
      title: "Agent finished",
      body: "Done",
    });

    expect(revoked).toEqual([
      "https://ntfy.example.com/gone?up=1",
      "https://ntfy.example.com/missing?up=1",
    ]);
  });
});
