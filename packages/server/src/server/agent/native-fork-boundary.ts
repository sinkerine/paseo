import {
  NativeSessionForkError,
  type NativeSessionForkTarget,
  type AgentPersistenceHandle,
} from "./agent-sdk-types.js";
import type { AgentTimelineCursor, AgentTimelineRow } from "./agent-timeline-store-types.js";
import { NativeSessionForkFramingSchema } from "./native-fork-framing.js";

interface NativeForkBoundaryInput {
  rows: readonly AgentTimelineRow[];
  boundary: { cursor?: AgentTimelineCursor; messageId?: string } | null;
  leafEntryId: string | null;
  source?: AgentPersistenceHandle;
}

/** Notifications, extension commands and rejected prompts never become native session entries. */
function hasNoNativeEntry(row: AgentTimelineRow): boolean {
  if (row.item.type === "notification") return true;
  return (
    row.item.type === "user_message" &&
    (row.rejected === true || row.item.text.trimStart().startsWith("/"))
  );
}

/**
 * A turn can end on a notification, such as a failed extension command. The native session then
 * still sits at the closest earlier entry. Any other row without an identity is unproven history,
 * so the walk stops there instead of forking from before it.
 */
function resolveNativeEntryId(
  rows: readonly AgentTimelineRow[],
  selected: number,
): string | undefined {
  const row = rows[selected];
  if (row?.item.type !== "notification") return row?.providerMessageId;
  return rows
    .slice(0, selected + 1)
    .findLast((entry) => entry.providerMessageId || !hasNoNativeEntry(entry))?.providerMessageId;
}

export function resolveNativeForkTarget(input: NativeForkBoundaryInput): NativeSessionForkTarget {
  const { rows, boundary, leafEntryId, source } = input;
  if (boundary === null) return { kind: "latest", leafEntryId };
  const cursor = boundary.cursor;
  const selected = cursor
    ? rows.findIndex((entry) => entry.seq === cursor.seq)
    : rows.findLastIndex(
        (entry) => "messageId" in entry.item && entry.item.messageId === boundary.messageId,
      );
  const entryId = resolveNativeEntryId(rows, selected);
  if ((!cursor && !boundary.messageId) || !entryId) {
    throw new NativeSessionForkError(
      "boundary_not_found",
      "The selected response has no proven native entry identity.",
    );
  }
  const raw = source?.metadata?.nativeSessionForkFraming;
  if (raw === undefined) return { kind: "turn", entryId };
  const parsed = NativeSessionForkFramingSchema.safeParse(raw);
  if (
    !parsed.success ||
    !parsed.data.valid ||
    parsed.data.sourceSessionId !== source?.sessionId ||
    parsed.data.sourceNativeHandle !== source?.nativeHandle
  ) {
    throw new NativeSessionForkError(
      "boundary_mismatch",
      "The stored native run provenance does not match the source session.",
    );
  }
  return { kind: "turn", entryId, framing: parsed.data };
}
