import type { PiTranscriptCompaction } from "./transcript.js";
import { failedToolDetail } from "../tool-call-mapper-utils.js";
import { mapCustomMessageToToolCall } from "../custom-message.js";
import {
  NativeSessionForkError,
  type AgentMetric,
  type AgentStreamEvent,
  type AgentTimelineItem,
  type McpToolIdentity,
  type ToolCallDetail,
} from "../../agent-sdk-types.js";
import type { MeasuredStep } from "../turn-metrics.js";
import { piReplayedTurns } from "./metrics.js";
import {
  materializeProviderImage,
  renderProviderImageOutputAsAssistantMarkdown,
} from "../provider-image-output.js";
import {
  createPiExtensionHost,
  type PiExtensionEventOutput,
  type PiExtensionHost,
} from "./extensions/index.js";
import type { PiAgentMessage, PiImageContent, PiTextContent } from "./rpc-types.js";
import {
  extractTextFromToolResult,
  mapToolDetail,
  parseToolArgs,
  parseToolResult,
  resolvePiToolMcpIdentity,
  splitPiToolResultImages,
  type PiToolResult,
  type PiTrackedToolCall,
} from "./tool-call-mapper.js";

export interface PiCapturedUserMessageEntry {
  id: string;
  text: string;
}

export interface PiHistoryMapperHooks {
  compactions?: readonly PiTranscriptCompaction[];
  inheritedSession?: {
    entryIds: ReadonlySet<string>;
    createOwnedExtensionHost: () => PiExtensionHost;
  };
  mapCustomMessage?: (
    text: string,
    provider: string,
  ) => Extract<AgentStreamEvent, { type: "timeline" }> | null;
  resolveToolCallId?: (toolCallId: string, toolCall: PiTrackedToolCall) => string;
  mapToolDetail?: (
    toolCall: PiTrackedToolCall,
    result: PiToolResult,
    context: { toolCallId: string },
  ) => ToolCallDetail | null;
  paseoToolNames?: ReadonlySet<string>;
  /** Whether the agent may still be executing the transcript's last tool calls. */
  isAgentRunning?: () => boolean;
}

function isTextContentBlock(block: unknown): block is PiTextContent {
  return (
    typeof block === "object" &&
    block !== null &&
    !Array.isArray(block) &&
    Reflect.get(block, "type") === "text" &&
    typeof Reflect.get(block, "text") === "string"
  );
}

export function getUserMessageText(content: string | (PiTextContent | PiImageContent)[]): string {
  if (typeof content === "string") {
    return content;
  }

  const textParts: string[] = [];
  for (const block of content) {
    if (isTextContentBlock(block)) {
      textParts.push(block.text);
    }
  }
  return textParts.join("\n\n");
}

export class PiHistoryMapper {
  private readonly pendingToolCalls = new Map<string, PiTrackedToolCall>();
  private readonly hydrations: Promise<AgentStreamEvent[]>[] = [];
  private userIndex = 0;
  private assistantIndex = 0;
  private customIndex = 0;
  private messageIndex = 0;
  private includeProviderSubagents = true;

  constructor(
    private readonly provider: string,
    private readonly userEntries: readonly PiCapturedUserMessageEntry[] = [],
    private readonly hooks: PiHistoryMapperHooks = {},
    private extensionHost: PiExtensionHost = createPiExtensionHost(),
    private readonly messageEntryIds: readonly (string | null)[] = [],
  ) {}

  async mapMessages(messages: readonly PiAgentMessage[]): Promise<AgentStreamEvent[]> {
    const events: AgentStreamEvent[] = [];

    for (const message of messages) {
      const start = events.length;
      const providerMessageId = this.messageEntryIds[this.messageIndex++];
      this.setEntryOwnership(providerMessageId);
      switch (message.role) {
        case "user":
          // A later user message proves earlier calls without a result can no longer be running.
          events.push(...(await this.settleInterruptedToolCalls()));
          events.push(...this.mapUserMessage(message));
          break;
        case "custom":
          events.push(...this.mapCustomMessage(message));
          break;
        case "assistant":
          events.push(...this.mapAssistantMessage(message));
          break;
        case "toolResult": {
          events.push(...(await this.mapToolResultMessage(message)));
          break;
        }
        case "bashExecution":
          events.push(this.mapBashExecutionMessage(message));
          break;
      }
      if (providerMessageId) {
        for (let index = start; index < events.length; index++) {
          const event = events[index]!;
          if (event.type === "timeline") events[index] = { ...event, providerMessageId };
        }
      }
    }

    return events;
  }

  private setEntryOwnership(entryId: string | null | undefined): void {
    const inherited = this.hooks.inheritedSession;
    if (!inherited) return;
    if (!entryId)
      throw new NativeSessionForkError(
        "boundary_mismatch",
        "A native fork history entry has no identity for establishing child ownership.",
      );
    const allowed = !inherited.entryIds.has(entryId ?? "");
    if (!this.includeProviderSubagents && allowed) {
      this.extensionHost.close();
      this.extensionHost = inherited.createOwnedExtensionHost();
    }
    this.includeProviderSubagents = allowed;
  }

  /** Settles calls that never got a result once the history ends while the agent is idle. */
  async settleOpenToolCallsAtEnd(): Promise<AgentStreamEvent[]> {
    return this.hooks.isAgentRunning?.() ? [] : this.settleInterruptedToolCalls();
  }

  async hydrate(): Promise<AgentStreamEvent[]> {
    return (await Promise.all(this.hydrations)).flat();
  }

  private async settleInterruptedToolCalls(): Promise<AgentStreamEvent[]> {
    const events: AgentStreamEvent[] = [];
    for (const [toolCallId, tracked] of this.pendingToolCalls) {
      events.push(
        ...(await this.mapToolResultMessage({
          role: "toolResult",
          toolCallId,
          toolName: tracked.toolName,
          content: [{ type: "text", text: "Interrupted" }],
          isError: true,
        })),
      );
    }
    return events;
  }

  private mapUserMessage(message: Extract<PiAgentMessage, { role: "user" }>): AgentStreamEvent[] {
    const text = getUserMessageText(message.content);
    this.userIndex += 1;
    if (!text) {
      return [];
    }
    const userEntry = this.userEntries[this.userIndex - 1];
    return [
      {
        type: "timeline",
        provider: this.provider,
        item: {
          type: "user_message",
          text,
          ...(userEntry ? { messageId: userEntry.id } : {}),
        },
      },
    ];
  }

  private mapCustomMessage(
    message: Extract<PiAgentMessage, { role: "custom" }>,
  ): AgentStreamEvent[] {
    const extensionMapping = this.extensionHost.mapCustomMessage(message);
    const extensionEvents = this.extensionEvents(extensionMapping);
    if (message.display === false || extensionMapping?.suppressDefaultMessage)
      return extensionEvents;
    const text = getUserMessageText(message.content);
    const mappedEvent = text ? this.hooks.mapCustomMessage?.(text, this.provider) : null;
    if (mappedEvent) {
      return [...extensionEvents, mappedEvent];
    }
    return [
      ...extensionEvents,
      ...(text
        ? [
            {
              type: "timeline",
              provider: this.provider,
              item: mapCustomMessageToToolCall(
                message,
                text,
                `${this.provider}-custom-${++this.customIndex}`,
              ),
            } as AgentStreamEvent,
          ]
        : []),
    ];
  }

  private mapAssistantMessage(
    message: Extract<PiAgentMessage, { role: "assistant" }>,
  ): AgentStreamEvent[] {
    const events: AgentStreamEvent[] = [];
    this.assistantIndex += 1;
    const messageId =
      message.responseId || `${this.provider}-history-assistant-${this.assistantIndex}`;
    for (const content of message.content) {
      if (content.type === "text" && content.text) {
        events.push({
          type: "timeline",
          provider: this.provider,
          item: { type: "assistant_message", text: content.text, messageId },
        });
        continue;
      }
      if (content.type === "thinking" && content.thinking) {
        events.push({
          type: "timeline",
          provider: this.provider,
          item: { type: "reasoning", text: content.thinking },
        });
        continue;
      }
      if (content.type === "toolCall") {
        const tracked = parseToolArgs(content.name, content.arguments);
        this.pendingToolCalls.set(content.id, tracked);
        const mapping = this.extensionHost.mapToolCall({
          callId: content.id,
          toolName: tracked.toolName,
          args: tracked.args,
          status: "running",
          result: null,
        });
        const detail = this.mapToolDetail(content.id, tracked, null, mapping?.detail);
        if (!detail) {
          continue;
        }
        const mcp = resolvePiToolMcpIdentity({
          toolName: tracked.toolName,
          result: null,
          extensionMcp: mapping?.mcp,
          paseoToolNames: this.hooks.paseoToolNames,
        });
        events.push({
          type: "timeline",
          provider: this.provider,
          item: {
            type: "tool_call",
            callId: this.resolveToolCallId(content.id, tracked),
            name: mapping?.name ?? tracked.toolName,
            ...(mcp ? { mcp } : {}),
            status: "running",
            detail,
            error: null,
          },
        });
        events.push(...this.extensionEvents(mapping));
      }
    }
    if (message.errorMessage?.trim())
      events.push({
        type: "timeline",
        provider: this.provider,
        item: {
          type: "assistant_message",
          text: "[System Error] " + formatPiErrorMessage(message),
        },
      });
    return events;
  }

  private async mapToolResultMessage(
    message: Extract<PiAgentMessage, { role: "toolResult" }>,
  ): Promise<AgentStreamEvent[]> {
    const tracked =
      this.pendingToolCalls.get(message.toolCallId) ?? parseToolArgs(message.toolName, null);
    this.pendingToolCalls.delete(message.toolCallId);
    const result = parseToolResult({ content: message.content, details: message.details });
    // Pull image blocks out of the result so base64 never reaches the tool output, then render
    // each one as an assistant_message markdown image after the tool_call (mirroring the live
    // path and the Claude provider, upstream #1717).
    const { images, result: splitResult } = splitPiToolResultImages(result);
    const mapping = this.extensionHost.mapToolCall({
      callId: message.toolCallId,
      toolName: tracked.toolName,
      args: tracked.args,
      status: message.isError ? "failed" : "completed",
      result: splitResult,
    });
    const detail = this.mapToolDetail(message.toolCallId, tracked, splitResult, mapping?.detail);
    if (!detail) {
      return [];
    }
    const imageEvents: AgentStreamEvent[] = [];
    for (const [imageIndex, image] of images.entries()) {
      const item = await renderProviderImageOutputAsAssistantMarkdown(image, {
        materialize: materializeProviderImage,
        toolCallId: message.toolCallId,
        imageIndex,
      });
      if (item) imageEvents.push({ type: "timeline", provider: this.provider, item });
    }
    return [
      {
        type: "timeline",
        provider: this.provider,
        item: toToolResultTimelineItem({
          callId: this.resolveToolCallId(message.toolCallId, tracked),
          name: mapping?.name ?? tracked.toolName,
          mcp: resolvePiToolMcpIdentity({
            toolName: tracked.toolName,
            result: splitResult,
            extensionMcp: mapping?.mcp,
            paseoToolNames: this.hooks.paseoToolNames,
          }),
          isError: Boolean(message.isError),
          detail,
          errorText: extractTextFromToolResult(splitResult) ?? "Tool call failed",
        }),
      },
      ...imageEvents,
      ...this.extensionEvents(mapping),
    ];
  }

  private extensionEvents(mapping: PiExtensionEventOutput | undefined): AgentStreamEvent[] {
    if (!mapping) return [];
    const includeSubagents = this.includeProviderSubagents;
    const filter = (events: AgentStreamEvent[]) =>
      includeSubagents ? events : events.filter((event) => event.type !== "provider_subagent");
    this.hydrations.push(mapping.hydration.then(filter));
    return filter(mapping.events);
  }

  private mapBashExecutionMessage(
    message: Extract<PiAgentMessage, { role: "bashExecution" }>,
  ): AgentStreamEvent {
    const detail: ToolCallDetail = {
      type: "shell",
      command: message.command,
      output: message.output,
      exitCode: message.exitCode ?? null,
    };
    return {
      type: "timeline",
      provider: this.provider,
      item: {
        type: "tool_call",
        callId: `pi-bash-${message.timestamp}`,
        name: "bash",
        status: message.cancelled ? "canceled" : "completed",
        detail,
        error: null,
      },
    };
  }

  private resolveToolCallId(toolCallId: string, toolCall: PiTrackedToolCall): string {
    return this.hooks.resolveToolCallId?.(toolCallId, toolCall) ?? toolCallId;
  }

  private mapToolDetail(
    toolCallId: string,
    toolCall: PiTrackedToolCall,
    result: PiToolResult,
    extensionDetail?: ToolCallDetail,
  ): ToolCallDetail | null {
    const hook = this.hooks.mapToolDetail;
    return hook
      ? hook(toolCall, result, { toolCallId })
      : (extensionDetail ?? mapToolDetail(toolCall, result));
  }
}

export async function* streamPiHistory(
  provider: string,
  messages: PiAgentMessage[],
  userEntries: readonly PiCapturedUserMessageEntry[] = [],
  hooks: PiHistoryMapperHooks = {},
  // Child transcripts share 16 MiB per replay, at most 2 MiB each; later cards keep their summaries.
  extensionHost: PiExtensionHost = createPiExtensionHost(undefined, undefined, 16 * 1024 * 1024),
  signal?: AbortSignal,
  messageEntryIds: readonly (string | null)[] = [],
): AsyncGenerator<AgentStreamEvent, PiHistoryReplay> {
  const mapper = new PiHistoryMapper(provider, userEntries, hooks, extensionHost, messageEntryIds);
  const turns = piReplayedTurns();
  const replay: PiHistoryReplay = { lastReply: null };
  // Each finished turn's metrics follow its rows, as they do live.
  const turnCompleted = (metrics: AgentMetric[]): AgentStreamEvent[] =>
    metrics.length ? [{ type: "turn_completed", provider, metrics }] : [];
  const compactions = hooks.compactions ?? [];
  let compactionIndex = 0;
  for (let messageIndex = 0; messageIndex <= messages.length; messageIndex += 1) {
    if (signal?.aborted) return replay;
    while (compactions[compactionIndex]?.beforeMessageIndex === messageIndex) {
      const compacted = compactions[compactionIndex++]!;
      yield {
        type: "timeline",
        provider,
        providerMessageId: compacted.entryId,
        ...(compacted.timestamp ? { timestamp: compacted.timestamp } : {}),
        item: {
          type: "compaction",
          status: "completed",
          ...(compacted.tokensBefore === undefined ? {} : { preTokens: compacted.tokensBefore }),
        },
      };
    }
    const message = messages[messageIndex];
    if (!message) break;
    const events = [
      ...turnCompleted(turns.observe(message)),
      ...(await mapper.mapMessages([message])),
    ];
    for (const event of events) {
      if (signal?.aborted) return replay;
      yield event;
    }
  }
  yield* await mapper.settleOpenToolCallsAtEnd();
  yield* turnCompleted(turns.end());
  replay.lastReply = turns.lastReply;
  for (const event of await mapper.hydrate()) {
    if (signal?.aborted) return replay;
    yield event;
  }
  return replay;
}

export interface PiHistoryReplay {
  /** The most recent reply replayed, for the session's metrics. */
  lastReply: MeasuredStep | null;
}

function toToolResultTimelineItem(input: {
  callId: string;
  name: string;
  mcp: McpToolIdentity | undefined;
  isError: boolean;
  detail: ToolCallDetail;
  errorText: string;
}): AgentTimelineItem {
  if (input.isError) {
    return {
      type: "tool_call",
      callId: input.callId,
      name: input.name,
      ...(input.mcp ? { mcp: input.mcp } : {}),
      status: "failed",
      detail: failedToolDetail(input.detail, input.errorText),
      error: input.errorText,
    };
  }
  return {
    type: "tool_call",
    callId: input.callId,
    name: input.name,
    ...(input.mcp ? { mcp: input.mcp } : {}),
    status: "completed",
    detail: input.detail,
    error: null,
  };
}

function piAssistantText(message: Extract<PiAgentMessage, { role: "assistant" }>): string | null {
  const text = message.content
    .flatMap((part) => {
      if (part.type === "text") {
        return [part.text];
      }
      if (part.type === "thinking") {
        return [part.thinking];
      }
      return [];
    })
    .join("\n\n")
    .trim();
  return text.length > 0 ? text : null;
}

export function formatPiErrorMessage(
  message: Extract<PiAgentMessage, { role: "assistant" }>,
): string {
  const headline = message.errorMessage?.trim() || "Pi turn failed";
  const details = [
    message.stopReason ? `stopReason=${message.stopReason}` : null,
    message.provider && message.model ? `model=${message.provider}/${message.model}` : null,
    message.responseModel ? `responseModel=${message.responseModel}` : null,
    message.responseId ? `responseId=${message.responseId}` : null,
  ].filter((detail): detail is string => detail !== null);
  const partialText = piAssistantText(message);
  if (partialText) {
    details.push(`partial=${JSON.stringify(partialText.slice(0, 500))}`);
  }
  return details.length > 0 ? `${headline} (${details.join(", ")})` : headline;
}
