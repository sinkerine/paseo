import { expect, test } from "vitest";
import type { StreamItem } from "@/types/stream";
import {
  appendBtwDraftSnippet,
  findBtwSubmittedQuestionIndex,
  reduceBtwDraft,
  type BtwDraftAction,
  type BtwDraftState,
} from "./draft";

const question = { kind: "ask", text: "Question ASCII" } as const;
function apply(...actions: BtwDraftAction[]) {
  // These recovery cases start after the mounted panel has observed its existing thread.
  const initial: BtwDraftState = {
    threadId: "thread",
    text: question.text,
    submitted: null,
    failed: false,
  };
  return actions.reduce(reduceBtwDraft, initial);
}
test.each([false, true])(
  "recovers a question when failure precedes acceptance: %s",
  (failureFirst) => {
    const failure: BtwDraftAction = {
      type: "thread",
      threadId: "thread",
      status: "failed",
      updatedAt: "2026-01-01",
      items: [],
    };
    const acceptance: BtwDraftAction = { type: "accepted", command: question };
    const order = failureFirst ? [failure, acceptance] : [acceptance, failure];
    const state = apply(
      {
        type: "submit",
        after: { epoch: "epoch", seq: 2, anchorSeq: 2 },
        submittedAt: 0,
        command: question,
      },
      ...order,
    );
    expect(state.text).toBe(question.text);
    expect(state.failed).toBe(true);
  },
);
test("an accepted question clears and a retry reconciles with its own result", () => {
  const accepted = apply(
    {
      type: "submit",
      after: { epoch: "epoch", seq: 2, anchorSeq: 2 },
      submittedAt: 0,
      command: question,
    },
    { type: "accepted", command: question },
  );
  expect(accepted.text).toBe("");
  const retried = apply(
    {
      type: "submit",
      after: { epoch: "epoch", seq: 2, anchorSeq: 2 },
      submittedAt: 0,
      command: question,
    },
    { type: "accepted", command: question },
    { type: "thread", threadId: "thread", status: "failed", updatedAt: "2026-01-01", items: [] },
    {
      type: "submit",
      after: { epoch: "epoch", seq: 2, anchorSeq: 2 },
      submittedAt: 0,
      command: question,
    },
    { type: "accepted", command: question },
    {
      type: "thread",
      threadId: "thread",
      status: "completed",
      updatedAt: "2026-01-03",
      items: [user, answer],
    },
  );
  expect(retried.text).toBe("");
  expect(retried.failed).toBe(false);
});
test("an explicit retry starts a new failure marker and clears on acknowledgement", () => {
  const failed = apply(submit, accepted, failure);
  const retrying = reduceBtwDraft(failed, {
    type: "submit",
    command: question,
    after: { epoch: "epoch", seq: 2, anchorSeq: 2 },
    submittedAt: Date.parse("2026-01-05"),
  });
  const acknowledged = reduceBtwDraft(retrying, accepted);
  expect(acknowledged.text).toBe("");
  expect(acknowledged.failed).toBe(false);
  expect(acknowledged.submitted?.accepted).toBe(true);
});

test("a late failure never replaces a newer draft or resurrects text for an unrelated action", () => {
  const edited = apply(
    {
      type: "submit",
      after: { epoch: "epoch", seq: 2, anchorSeq: 2 },
      submittedAt: 0,
      command: question,
    },
    { type: "accepted", command: question },
    { type: "edit", text: "New unsent draft" },
    { type: "thread", threadId: "thread", status: "failed", updatedAt: "2026-01-01", items: [] },
  );
  expect(edited.text).toBe("New unsent draft");
  const unrelated = apply(
    {
      type: "submit",
      after: { epoch: "epoch", seq: 2, anchorSeq: 2 },
      submittedAt: 0,
      command: question,
    },
    { type: "accepted", command: question },
    {
      type: "submit",
      after: { epoch: "epoch", seq: 2, anchorSeq: 2 },
      submittedAt: 0,
      command: { kind: "inject" },
    },
    { type: "thread", threadId: "thread", status: "failed", updatedAt: "2026-01-01", items: [] },
  );
  expect(unrelated.text).toBe("");
});

test("later failed-state metadata does not undo an intentional draft clear", () => {
  const state = apply(
    {
      type: "submit",
      after: { epoch: "epoch", seq: 2, anchorSeq: 2 },
      submittedAt: 0,
      command: question,
    },
    { type: "accepted", command: question },
    { type: "thread", threadId: "thread", status: "failed", updatedAt: "2026-01-01", items: [] },
    { type: "edit", text: "" },
    { type: "thread", threadId: "thread", status: "failed", updatedAt: "2026-01-01", items: [] },
  );
  expect(state.text).toBe("");
});

const user: Extract<StreamItem, { kind: "user_message" }> = {
  kind: "user_message",
  id: "own",
  text: question.text,
  timestamp: new Date("2026-01-02"),
  timelineCursor: { epoch: "epoch", seq: 3, anchorSeq: 3 },
};
const answer: StreamItem = {
  kind: "assistant_message",
  id: "answer",
  text: "Answered",
  timestamp: new Date("2026-01-02"),
  timelineCursor: { epoch: "epoch", seq: 4, anchorSeq: 4 },
};
const submit: Extract<BtwDraftAction, { type: "submit" }> = {
  type: "submit",
  command: question,
  after: { epoch: "epoch", seq: 2, anchorSeq: 2 },
  submittedAt: 0,
};
const accepted: BtwDraftAction = { type: "accepted", command: question };
const failure: BtwDraftAction = {
  type: "thread",
  threadId: "thread",
  status: "failed",
  updatedAt: "2026-01-04",
  items: [],
};

test.each(["completed", "canceled"] as const)(
  "reconciles the matching %s request before a later unrelated failure",
  (status) => {
    const state = apply(
      submit,
      accepted,
      {
        type: "thread",
        threadId: "thread",
        status,
        updatedAt: "2026-01-03",
        items: [user, answer],
      },
      failure,
    );
    expect(state.submitted).toBeNull();
    expect(state.text).toBe("");
  },
);
test("terminal metadata for an older identical question does not discard recovery", () => {
  const oldUser = { ...user, timelineCursor: { epoch: "epoch", seq: 1, anchorSeq: 1 } };
  const state = apply(
    submit,
    accepted,
    {
      type: "thread",
      threadId: "thread",
      status: "completed",
      updatedAt: "2026-01-03",
      items: [oldUser, answer],
    },
    failure,
  );
  expect(state.text).toBe(question.text);
});
test("unrelated success, stale idle metadata, and an unanswered matching question retain late rejection recovery", () => {
  for (const items of [[], [user], [{ ...user, text: "Other client's question" }, answer]]) {
    const state = apply(
      submit,
      accepted,
      { type: "thread", threadId: "thread", status: "completed", updatedAt: "2026-01-03", items },
      failure,
    );
    expect(state.text).toBe(question.text);
  }
  const stale = apply(
    submit,
    accepted,
    {
      type: "thread",
      threadId: "thread",
      status: "completed",
      updatedAt: "2026-01-01",
      items: [user, answer],
    },
    failure,
  );
  expect(stale.text).toBe(question.text);
});
test("a matching completion before acknowledgement stays cleared when the acknowledgement arrives", () => {
  const state = apply(
    submit,
    {
      type: "thread",
      threadId: "thread",
      status: "completed",
      updatedAt: "2026-01-03",
      items: [user, answer],
    },
    accepted,
    failure,
  );
  expect(state.submitted).toBeNull();
  expect(state.text).toBe("");
});
test("reconciliation keeps newer edits and canceled questions from other clients do not match", () => {
  const state = apply(
    submit,
    accepted,
    { type: "edit", text: "Next draft" },
    {
      type: "thread",
      threadId: "thread",
      status: "completed",
      updatedAt: "2026-01-03",
      items: [user, answer],
    },
    failure,
  );
  expect(state.text).toBe("Next draft");
  const canceled = apply(
    submit,
    accepted,
    { type: "thread", threadId: "thread", status: "canceled", updatedAt: "2026-01-03", items: [] },
    failure,
  );
  expect(canceled.text).toBe(question.text);
});

test("unrelated idle metadata between failure and acknowledgement preserves recovery", () => {
  const state = apply(
    submit,
    failure,
    { type: "thread", threadId: "thread", status: "completed", updatedAt: "2026-01-03", items: [] },
    accepted,
  );
  expect(state.text).toBe(question.text);
  expect(state.submitted?.text).toBe(question.text);
});

test("canonical ask matching excludes older repeats, other epochs and other clients", () => {
  const state = apply(submit);
  if (!state.submitted) throw new Error("Missing submitted ask");
  const items: StreamItem[] = [
    { ...user, timelineCursor: { epoch: "epoch", seq: 1, anchorSeq: 1 } },
    { ...user, timelineCursor: { epoch: "old", seq: 9, anchorSeq: 9 } },
    { ...user, text: "Other client" },
    user,
  ];
  expect(findBtwSubmittedQuestionIndex(state.submitted, items)).toBe(3);
  expect(findBtwSubmittedQuestionIndex(state.submitted, items.slice(0, 3))).toBe(-1);
  const withoutCursor = { ...state.submitted, after: null, submittedAt: user.timestamp.getTime() };
  expect(
    findBtwSubmittedQuestionIndex(withoutCursor, [{ ...user, timestamp: new Date(0) }, user]),
  ).toBe(1);
});

test("thread replacement keeps text and drops a bound submission", () => {
  const submitted = apply(
    { type: "thread", threadId: "old", status: "running", updatedAt: "2026-01-01", items: [] },
    submit,
    { type: "edit", text: "draft line 1\nASCII line 2" },
  );
  const replaced = reduceBtwDraft(submitted, {
    type: "thread",
    threadId: "new",
    status: "completed",
    updatedAt: "2026-01-02",
    items: [],
  });
  expect(replaced.threadId).toBe("new");
  expect(replaced.text).toBe("draft line 1\nASCII line 2");
  expect(replaced.submitted).toBeNull();
  expect(replaced.failed).toBe(false);
});

test("thread replacement keeps a timestamp-bound ask and resets the old failure", () => {
  const submitted = apply(
    { type: "thread", threadId: "old", status: "failed", updatedAt: "2026-01-01", items: [] },
    { ...submit, after: null },
  );
  const replaced = reduceBtwDraft(submitted, {
    type: "thread",
    threadId: "new",
    status: "running",
    updatedAt: "2026-01-02",
    items: [],
  });
  expect(replaced.threadId).toBe("new");
  expect(replaced.submitted).toEqual(submitted.submitted);
  expect(replaced.failed).toBe(false);
});

test("appendBtwDraftSnippet joins empty and newline-terminated drafts with at most one blank line", () => {
  const snippet = "> quote\n\n";
  for (const [draft, expected] of [
    ["", snippet],
    ["Note", "Note\n\n" + snippet],
    ["Note\n", "Note\n\n" + snippet],
    ["Note\n\n", "Note\n\n" + snippet],
    ["Note\n\n\n", "Note\n\n\n" + snippet],
  ]) {
    expect(appendBtwDraftSnippet(draft, snippet)).toBe(expected);
  }
});
test("insert after a failed ask appends to the restored question", () => {
  const failed = apply(submit, accepted, failure);
  const inserted = reduceBtwDraft(failed, { type: "insert", text: "> quote\n\n" });
  expect(inserted).toEqual({ ...failed, text: question.text + "\n\n> quote\n\n" });
});
test("insert during an in-flight ask survives answer reconciliation and clears only after its own send reconciles", () => {
  const snippet = "> quote\n\n";
  const inserted = apply(
    submit,
    accepted,
    { type: "insert", text: snippet },
    {
      type: "thread",
      threadId: "thread",
      status: "completed",
      updatedAt: "2026-01-03",
      items: [user, answer],
    },
  );
  expect(inserted).toEqual({ threadId: "thread", text: snippet, submitted: null, failed: false });
  const command = { kind: "ask", text: snippet } as const;
  const sent = reduceBtwDraft(inserted, { ...submit, command });
  const cleared = reduceBtwDraft(sent, { type: "accepted", command });
  const reconciled = reduceBtwDraft(cleared, {
    type: "thread",
    threadId: "thread",
    status: "completed",
    updatedAt: "2026-01-03",
    items: [{ ...user, text: snippet }, answer],
  });
  expect(reconciled).toEqual({ threadId: "thread", text: "", submitted: null, failed: false });
  expect(reduceBtwDraft(reconciled, { type: "insert", text: snippet }).text).toBe(snippet);
});
