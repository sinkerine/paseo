import { z } from "zod";
import type { PiExtension, PiExtensionToolCall, PiExtensionToolMapping } from "../contract.js";
import { matchesAsyncRun, projectRun, readAsyncStatus, type AsyncRun } from "./async-runs.js";
import { customMessageText, noticeStatus } from "./notice.js";
import { createPiWorkflowTracker, WorkflowLaunchDetails } from "./workflow.js";
import { parseWorkflowStartNotification, piSubagentsRuntimeBridge } from "./runtime-bridge.js";

const Args = z
  .object({
    agent: z.string().trim().min(1).optional(),
    task: z.string().trim().min(1).optional(),
    workflowScript: z.string().trim().min(1).optional(),
    workflow: z.string().trim().min(1).optional(),
    async: z.boolean().optional(),
    action: z.unknown().optional(),
    message: z.string().optional(),
  })
  .passthrough();
function spawnTarget(args: z.infer<typeof Args>) {
  if (args.action !== undefined) return undefined;
  if (args.async === false && (args.workflowScript || args.workflow)) {
    return { agent: "workflow", task: args.workflow ?? "Workflow", workflow: true };
  }
  if (!args.agent || !args.task) return undefined;
  return { agent: args.agent, task: args.task, workflow: false };
}

const Row = z
  .object({
    index: z.number().int().nonnegative().optional(),
    agent: z.string().trim().min(1),
    interrupted: z.boolean().optional(),
    detached: z.boolean().optional(),
    exitCode: z.number().optional(),
    success: z.boolean().optional(),
    sessionFile: z.string().trim().min(1).optional(),
  })
  .passthrough();

function resultStatus(
  row: z.infer<typeof Row>,
  { workflow, failed }: { workflow: boolean; failed: boolean },
) {
  if (workflow && row.detached) return "running";
  if (workflow && row.interrupted) return "canceled";
  if (!workflow && failed) return "failed";
  return (row.success ?? row.exitCode === 0) ? "completed" : "failed";
}

const Completion = z
  .object({ runId: z.string().trim().min(1), results: z.array(Row) })
  .passthrough();
const Details = z
  .object({
    mode: z.string(),
    runId: z.string().optional(),
    asyncId: z.string().optional(),
    asyncDir: z.string().trim().min(1).optional(),
    results: z.array(Row),
    completions: z.array(Completion).optional(),
  })
  .passthrough();
const MissionResult = z.object({
  details: z.object({ mode: z.string(), mission: z.unknown() }),
});

export const piSubagents: PiExtension = {
  id: "pi-subagents",
  runtimeBridge: piSubagentsRuntimeBridge,
  createSession: () => {
    const callsByRun = new Map<string, string>();
    const readSessions = new Set<string>();
    const workflows = createPiWorkflowTracker({ readSessions });
    const rememberSession = (file: string, run?: AsyncRun) => {
      const reads = run?.resumedRun?.readSessions ?? readSessions;
      if (reads.has(file)) return false;
      reads.add(file);
      readSessions.add(file);
      return true;
    };
    /** Keyed by async directory, which both status.json and the completion notice carry. */
    const asyncRuns = new Map<string, AsyncRun>();
    const rememberAsyncRun = (details: z.infer<typeof Details>, call: PiExtensionToolCall) => {
      if (details.asyncDir && call.status !== "failed") {
        if (!asyncRuns.has(details.asyncDir))
          asyncRuns.set(details.asyncDir, {
            dir: details.asyncDir,
            owner: call.callId,
            toolCallId: call.callId,
            polling: true,
            emitted: new Map(),
          });
      }
    };
    const collectRows = (
      owner: string,
      rows: z.infer<typeof Row>[],
      description?: string,
      { failed = false, workflow = false } = {},
    ) => {
      const subagents: NonNullable<PiExtensionToolMapping["subagents"]> = [];
      const childSessions: NonNullable<PiExtensionToolMapping["childSessions"]> = [];
      for (const [index, row] of rows.entries()) {
        // A workflow flattens independent runs whose local indices can all start at zero.
        const position = workflow ? index : (row.index ?? index);
        const id = rows.length === 1 || (workflow && index === 0) ? owner : `${owner}:${position}`;
        subagents.push({
          type: "upsert",
          id,
          title: row.agent,
          description,
          toolCallId: owner,
          status: resultStatus(row, { workflow, failed }),
        });
        if (row.sessionFile && rememberSession(row.sessionFile)) {
          childSessions.push({ id, file: row.sessionFile });
        }
      }
      return { subagents, childSessions };
    };
    const mapWait = (call: PiExtensionToolCall) => {
      if (call.status === "running") return undefined;
      const details = Details.safeParse(
        typeof call.result === "object" ? call.result?.details : null,
      );
      if (!details.success || !details.data.completions) return undefined;
      const subagents: NonNullable<PiExtensionToolMapping["subagents"]> = [];
      const childSessions: NonNullable<PiExtensionToolMapping["childSessions"]> = [];
      for (const completion of details.data.completions) {
        const owner = callsByRun.get(completion.runId);
        if (!owner) continue;
        const mapped = collectRows(owner, completion.results);
        subagents.push(...mapped.subagents);
        childSessions.push(...mapped.childSessions);
      }
      return subagents.length ? { subagents, childSessions } : undefined;
    };
    const projectAsyncSpawn = (details: z.infer<typeof Details>) => {
      const run = details.asyncDir ? asyncRuns.get(details.asyncDir) : undefined;
      if (!run) return undefined;
      const status = readAsyncStatus(run.dir);
      if (!status || !matchesAsyncRun(run, status)) return undefined;
      return projectRun(run, status, readSessions);
    };
    const mapResume = (call: PiExtensionToolCall) => {
      if (call.status !== "completed") return undefined;
      const args = Args.safeParse(call.args);
      if (!args.success || args.data.action !== "resume") return undefined;
      const details = Details.safeParse(
        typeof call.result === "object" ? call.result?.details : null,
      );
      if (!details.success) return undefined;
      const { mode, asyncId, asyncDir, results } = details.data;
      const runId = details.data.runId ?? asyncId;
      if (mode !== "single" || !runId || !asyncDir || results.length !== 0) return undefined;
      if (!asyncRuns.has(asyncDir)) {
        asyncRuns.set(asyncDir, {
          dir: asyncDir,
          owner: call.callId,
          toolCallId: call.callId,
          resumedRun: { id: runId, readSessions: new Set() },
          polling: true,
          emitted: new Map(),
        });
      }
      callsByRun.set(runId, call.callId);
      return (
        projectAsyncSpawn(details.data) ?? {
          subagents: [
            {
              type: "upsert" as const,
              id: call.callId,
              title: "Subagent",
              description: args.data.message ?? args.data.task,
              toolCallId: call.callId,
              status: "running" as const,
            },
          ],
        }
      );
    };
    const mapSpawn = (call: PiExtensionToolCall) => {
      const args = Args.safeParse(call.args);
      if (!args.success) return undefined;
      if (args.data.action === "resume") return mapResume(call);
      const target = spawnTarget(args.data);
      if (!target) return undefined;
      const { agent, task, workflow } = target;
      const detail = {
        type: "sub_agent" as const,
        subAgentType: agent,
        description: task,
        // COMPAT(subagent-log): remove after 2027-04-30.
        log: "",
      };
      const base = {
        type: "upsert" as const,
        id: call.callId,
        title: agent,
        description: task,
        toolCallId: call.callId,
      };
      if (call.status === "running")
        return { detail, subagents: [{ ...base, status: "running" as const }] };
      const details = Details.safeParse(
        typeof call.result === "object" ? call.result?.details : null,
      );
      if (!details.success || details.data.mode === "management")
        return call.status === "failed"
          ? { detail, subagents: [{ ...base, status: "failed" as const }] }
          : { detail };
      if (details.data.runId) callsByRun.set(details.data.runId, call.callId);
      if (details.data.results.length === 0 && (details.data.asyncId || args.data.async)) {
        rememberAsyncRun(details.data, call);
        const projected = projectAsyncSpawn(details.data);
        if (projected) return { detail, ...projected };
        return {
          detail,
          subagents: [
            {
              ...base,
              status: call.status === "failed" ? ("failed" as const) : ("running" as const),
            },
          ],
        };
      }
      if (details.data.results.length === 0 && (workflow || call.status === "failed"))
        return { detail, subagents: [{ ...base, status: call.status }] };
      return {
        detail,
        ...collectRows(call.callId, details.data.results, task, {
          failed: call.status === "failed",
          workflow,
        }),
      };
    };
    const mapCall = (call: PiExtensionToolCall): PiExtensionToolMapping | undefined => {
      if (call.toolName === "bg_wait") return mapWait(call);
      if (call.toolName !== "subagent") return undefined;
      if (call.status !== "running") {
        const details = WorkflowLaunchDetails.safeParse(
          typeof call.result === "object" ? call.result?.details : null,
        );
        if (details.success && call.status !== "failed")
          return workflows.launch(details.data, call.callId);
      }
      return mapResume(call) ?? mapSpawn(call);
    };
    return {
      mapRuntimeNotification(message) {
        const start = parseWorkflowStartNotification(message);
        return start ? (workflows.adopt(start) ?? { subagents: [] }) : undefined;
      },
      mapToolCall(call) {
        const mapped = mapCall(call);
        if (call.toolName !== "subagent" || call.status !== "completed") return mapped;
        const result = MissionResult.safeParse(call.result);
        const recovered = result.success
          ? workflows.recoverMission(result.data.details.mission)
          : undefined;
        if (!recovered) return mapped;
        return {
          ...mapped,
          subagents: [...(mapped?.subagents ?? []), ...recovered.subagents],
          childSessions: [...(mapped?.childSessions ?? []), ...(recovered.childSessions ?? [])],
        };
      },
      // The notice is the only completion Pi persists, so replay settles async runs from it.
      mapCustomMessage(message) {
        if (message.customType === "subagent-incremental-child-notify")
          return workflows.mapNotice(message);
        if (message.customType !== "subagent-notify") return undefined;
        const workflow = workflows.mapNotice(message);
        if (workflow) return workflow;
        const text = customMessageText(message);
        const lines = text?.split("\n") ?? [];
        const status = noticeStatus(lines[0] ?? "");
        if (!status) return undefined;
        const subagents: NonNullable<PiExtensionToolMapping["subagents"]> = [];
        const childSessions: NonNullable<PiExtensionToolMapping["childSessions"]> = [];
        // Each run's session line follows its async directory line; earlier lines are child output.
        let run: AsyncRun | undefined;
        for (const line of lines) {
          const dir = line.match(/^Retention-managed async directory: (.+)$/)?.[1];
          if (dir) {
            run = asyncRuns.get(dir);
            if (run) subagents.push({ type: "upsert", id: run.owner, status });
            continue;
          }
          const file = run ? line.match(/^Session file: (.+)$/)?.[1] : undefined;
          if (!run || !file) continue;
          if (rememberSession(file, run)) {
            childSessions.push({ id: run.owner, file, lifetime: "conversation" });
          }
          run = undefined;
        }
        return subagents.length ? { subagents, childSessions } : undefined;
      },
      poll() {
        const subagents: NonNullable<PiExtensionToolMapping["subagents"]> = [];
        const childSessions: NonNullable<PiExtensionToolMapping["childSessions"]> = [];
        for (const run of asyncRuns.values()) {
          if (!run.polling) continue;
          const status = readAsyncStatus(run.dir);
          if (!status || !matchesAsyncRun(run, status)) continue;
          const mapped = projectRun(run, status, readSessions);
          subagents.push(...mapped.subagents);
          childSessions.push(...mapped.childSessions);
        }
        const workflow = workflows.poll();
        subagents.push(...(workflow?.subagents ?? []));
        childSessions.push(...(workflow?.childSessions ?? []));
        return subagents.length || childSessions.length ? { subagents, childSessions } : undefined;
      },
    };
  },
};
