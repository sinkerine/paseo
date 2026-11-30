import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { useCallback } from "react";
import { useSessionStore } from "@/stores/session-store";

export type BtwCommand =
  | { kind: "ask"; text: string }
  | { kind: "abort" }
  | { kind: "inject"; instructions?: string }
  | { kind: "summarize"; instructions?: string }
  | { kind: "new"; text?: string }
  | { kind: "clear" };

export interface BtwCommandTarget {
  threadId?: string | null;
  replaceThreadId?: string | null;
}

export function btwCommandText(command: BtwCommand, target?: BtwCommandTarget): string {
  const threadFlag = target?.threadId ? ` --thread ${target.threadId}` : "";
  const replaceFlag =
    command.kind === "new" && target?.replaceThreadId ? ` --replace ${target.replaceThreadId}` : "";
  switch (command.kind) {
    case "ask":
      return `/btw${threadFlag} ${command.text}`;
    case "new":
      return `/btw:new${threadFlag}${replaceFlag}${command.text ? ` ${command.text}` : ""}`;
    case "inject":
    case "summarize":
      return `/btw:${command.kind}${threadFlag}${command.instructions ? ` ${command.instructions}` : ""}`;
    case "abort":
    case "clear":
      return `/btw:${command.kind}${threadFlag}`;
  }
}

interface BtwCommandInput {
  client: Pick<DaemonClient, "sendAgentMessage"> | null;
  agentId: string;
  command: BtwCommand;
  threadId?: string | null;
  replaceThreadId?: string | null;
}

export async function sendBtwCommand({
  client,
  agentId,
  command,
  threadId,
  replaceThreadId,
}: BtwCommandInput): Promise<void> {
  if (!client) throw new Error("Host disconnected");
  // An empty id explicitly omits the main-chat breadcrumb.
  await client.sendAgentMessage(agentId, btwCommandText(command, { threadId, replaceThreadId }), {
    messageId: "",
  });
}

export function useSendBtwCommand(serverId: string, agentId: string, threadId?: string | null) {
  const client = useSessionStore((state) => state.sessions[serverId]?.client ?? null);
  return useCallback(
    (command: BtwCommand, target?: BtwCommandTarget) =>
      sendBtwCommand({
        client,
        agentId,
        command,
        threadId: target?.threadId !== undefined ? target.threadId : threadId,
        replaceThreadId: target?.replaceThreadId,
      }),
    [agentId, client, threadId],
  );
}
