import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { expect, test } from "vitest";
import { btwCommandText, sendBtwCommand } from "./send";
test("every BTW action encodes exactly one command, preserving multiline ASCII questions", () => {
  expect([
    btwCommandText({ kind: "ask", text: "Why ASCII?\nsecond line" }),
    btwCommandText({ kind: "abort" }),
    btwCommandText({ kind: "inject" }),
    btwCommandText({ kind: "summarize", instructions: "Be brief" }),
    btwCommandText({ kind: "new" }),
    btwCommandText({ kind: "new", text: "Next" }),
    btwCommandText({ kind: "clear" }),
  ]).toEqual([
    "/btw Why ASCII?\nsecond line",
    "/btw:abort",
    "/btw:inject",
    "/btw:summarize Be brief",
    "/btw:new",
    "/btw:new Next",
    "/btw:clear",
  ]);
});
test("sends suppress the main timeline breadcrumb and propagate failures without resending", async () => {
  const calls: unknown[] = [];
  const client = {
    async sendAgentMessage(...args: Parameters<DaemonClient["sendAgentMessage"]>) {
      calls.push(args);
      throw new Error("Disconnected");
    },
  };
  await expect(
    sendBtwCommand({ client, agentId: "owner", command: { kind: "ask", text: "Question" } }),
  ).rejects.toThrow("Disconnected");
  expect(calls).toEqual([["owner", "/btw Question", { messageId: "" }]]);
  await expect(
    sendBtwCommand({ client: null, agentId: "owner", command: { kind: "clear" } }),
  ).rejects.toThrow("Host disconnected");
  expect(calls).toHaveLength(1);
});

test("encodes --thread and --replace flags when targeting a specific thread", () => {
  const t1 = "11111111-1111-4111-8111-111111111111";
  const t2 = "22222222-2222-4222-8222-222222222222";
  expect([
    btwCommandText({ kind: "ask", text: "Hello" }, { threadId: t1 }),
    btwCommandText({ kind: "abort" }, { threadId: t1 }),
    btwCommandText({ kind: "clear" }, { threadId: t1 }),
    btwCommandText({ kind: "inject", instructions: "Summary" }, { threadId: t1 }),
    btwCommandText({ kind: "summarize" }, { threadId: t1 }),
    btwCommandText({ kind: "new" }, { threadId: t2, replaceThreadId: t1 }),
    btwCommandText({ kind: "new", text: "Fresh" }, { threadId: t2, replaceThreadId: t1 }),
  ]).toEqual([
    `/btw --thread ${t1} Hello`,
    `/btw:abort --thread ${t1}`,
    `/btw:clear --thread ${t1}`,
    `/btw:inject --thread ${t1} Summary`,
    `/btw:summarize --thread ${t1}`,
    `/btw:new --thread ${t2} --replace ${t1}`,
    `/btw:new --thread ${t2} --replace ${t1} Fresh`,
  ]);
});
