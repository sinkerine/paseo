import { beforeEach, expect, test, vi } from "vitest";
import {
  btwConversationKey,
  EMPTY_BTW_CONVERSATION,
  useBtwConversationStore,
} from "./conversation-store";

const key = btwConversationKey("host", "parent");
const question = { kind: "ask", text: "draft line 1\nASCII line 2" } as const;
beforeEach(() => useBtwConversationStore.setState({ byParent: {} }));

test("accept clears the submitted ask and a parent-scoped pending guard suppresses duplicates", async () => {
  const store = useBtwConversationStore.getState();
  store.edit(key, question.text);
  let finish = () => {};
  const send = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const pending = store.dispatch({ key, command: question, after: null, send, submittedAt: 100 });
  expect(pending).not.toBeNull();
  expect(useBtwConversationStore.getState().byParent[key].pending).toBe(true);
  expect(store.dispatch({ key, command: question, after: null, send })).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
  finish();
  await expect(pending).resolves.toEqual({ ok: true });
  expect(useBtwConversationStore.getState().byParent[key]).toMatchObject({
    pending: false,
    accepted: true,
    error: null,
    draft: { text: "" },
  });
});

test("reject keeps draft and error until an explicit retry without resending", async () => {
  const store = useBtwConversationStore.getState();
  store.edit(key, question.text);
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error("Host disconnected"))
    .mockResolvedValueOnce(undefined);
  await expect(store.dispatch({ key, command: question, after: null, send })).resolves.toEqual({
    ok: false,
    error: "Host disconnected",
  });
  expect(useBtwConversationStore.getState().byParent[key]).toMatchObject({
    pending: false,
    accepted: false,
    error: "Host disconnected",
    draft: { text: question.text },
  });
  expect(send).toHaveBeenCalledTimes(1);
  await store.dispatch({ key, command: question, after: null, send });
  expect(useBtwConversationStore.getState().byParent[key]).toMatchObject({
    error: null,
    draft: { text: "" },
  });
  expect(send).toHaveBeenCalledTimes(2);
});

test("parents are isolated", async () => {
  const store = useBtwConversationStore.getState();
  const other = btwConversationKey("host", "other");
  expect(btwConversationKey("a_b", "c")).not.toBe(btwConversationKey("a", "b_c"));
  expect(btwConversationKey("other-host", "parent")).not.toBe(key);
  store.edit(key, question.text);
  store.edit(other, "other draft");
  let finish = () => {};
  const pending = store.dispatch({
    key,
    command: question,
    after: null,
    send: () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  });
  const send = vi.fn(async () => {});
  await store.dispatch({
    key: other,
    command: { kind: "ask", text: "other draft" },
    after: null,
    send,
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(useBtwConversationStore.getState().byParent[key].pending).toBe(true);
  expect(useBtwConversationStore.getState().byParent[key].draft.text).toBe(question.text);
  finish();
  await pending;
});

test("observeThread recovers an accepted ask on late provider rejection without a second send", async () => {
  const store = useBtwConversationStore.getState();
  const send = vi.fn(async () => {});
  store.edit(key, question.text);
  await store.dispatch({ key, command: question, after: null, send, submittedAt: 0 });
  store.observeThread(key, {
    threadId: "thread",
    status: "failed",
    updatedAt: "2026-01-01",
    items: [],
  });
  expect(useBtwConversationStore.getState().byParent[key].draft.text).toBe(question.text);
  expect(send).toHaveBeenCalledTimes(1);
  expect(EMPTY_BTW_CONVERSATION).toMatchObject({
    pending: false,
    error: null,
    accepted: false,
    draft: { threadId: null, text: "" },
  });
});

test("a locally rejected ask never resurrects text cleared before later provider failure", async () => {
  const store = useBtwConversationStore.getState();
  store.edit(key, question.text);
  const send = vi.fn(async () => {
    throw new Error("Host disconnected");
  });
  await store.dispatch({ key, command: question, after: null, send, submittedAt: 0 });
  store.edit(key, "");
  store.observeThread(key, {
    threadId: "thread",
    status: "failed",
    updatedAt: "2026-01-04",
    items: [],
  });
  expect(useBtwConversationStore.getState().byParent[key].draft).toMatchObject({
    text: "",
    submitted: null,
  });
  expect(send).toHaveBeenCalledTimes(1);
});

test("rejected Stop retains the accepted question for later provider failure", async () => {
  const store = useBtwConversationStore.getState();
  store.observeThread(key, {
    threadId: "thread",
    status: "running",
    updatedAt: "2026-01-01",
    items: [],
  });
  store.edit(key, "Q1");
  await store.dispatch({
    key,
    command: { kind: "ask", text: "Q1" },
    after: { epoch: "epoch", seq: 0, anchorSeq: 0 },
    send: async () => {},
    submittedAt: 0,
  });
  await store.dispatch({
    key,
    command: { kind: "abort" },
    after: null,
    send: async () => {
      throw new Error("offline");
    },
  });
  store.observeThread(key, {
    threadId: "thread",
    status: "failed",
    updatedAt: "2026-01-04",
    items: [],
  });
  expect(useBtwConversationStore.getState().byParent[key].draft.text).toBe("Q1");
});

test.each(["completed", "replaced"] as const)(
  "rejected Stop never revives a question already %s while pending",
  async (transition) => {
    const store = useBtwConversationStore.getState();
    store.observeThread(key, {
      threadId: "thread",
      status: "running",
      updatedAt: "2026-01-01",
      items: [],
    });
    store.edit(key, "Q1");
    await store.dispatch({
      key,
      command: { kind: "ask", text: "Q1" },
      after: { epoch: "epoch", seq: 0, anchorSeq: 0 },
      send: async () => {},
      submittedAt: 0,
    });
    let reject = (_error: Error) => {};
    const pending = store.dispatch({
      key,
      command: { kind: "abort" },
      after: null,
      send: () =>
        new Promise<void>((_resolve, fail) => {
          reject = fail;
        }),
    });
    store.observeThread(key, {
      threadId: transition === "replaced" ? "new-thread" : "thread",
      status: "completed",
      updatedAt: "2026-01-04",
      items: [
        {
          kind: "user_message",
          id: "q",
          text: "Q1",
          timestamp: new Date("2026-01-02"),
          timelineCursor: { epoch: "epoch", seq: 1, anchorSeq: 1 },
        },
        {
          kind: "assistant_message",
          id: "a",
          text: "Answer",
          timestamp: new Date("2026-01-02"),
          timelineCursor: { epoch: "epoch", seq: 2, anchorSeq: 2 },
        },
      ],
    });
    store.edit(key, "Newer draft");
    reject(new Error("offline"));
    await pending;
    store.observeThread(key, {
      threadId: transition === "replaced" ? "new-thread" : "thread",
      status: "failed",
      updatedAt: "2026-01-05",
      items: [],
    });
    expect(useBtwConversationStore.getState().byParent[key].draft).toMatchObject({
      text: "Newer draft",
      submitted: null,
    });
  },
);

test("rejected ask preserves newer edits and authoritative completion while pending", async () => {
  const store = useBtwConversationStore.getState();
  store.edit(key, "Q1");
  let reject = (_error: Error) => {};
  const pending = store.dispatch({
    key,
    command: { kind: "ask", text: "Q1" },
    after: null,
    submittedAt: 0,
    send: () =>
      new Promise<void>((_resolve, fail) => {
        reject = fail;
      }),
  });
  store.edit(key, "Newer draft");
  store.observeThread(key, {
    threadId: "thread",
    status: "completed",
    updatedAt: "2026-01-04",
    items: [
      { kind: "user_message", id: "q", text: "Q1", timestamp: new Date("2026-01-02") },
      { kind: "assistant_message", id: "a", text: "Answer", timestamp: new Date("2026-01-02") },
    ],
  });
  reject(new Error("offline"));
  await pending;
  expect(useBtwConversationStore.getState().byParent[key].draft).toMatchObject({
    text: "Newer draft",
    submitted: null,
  });
});

test("selection insertion appends exact quotes to this parent's retained failed draft without sending", async () => {
  const store = useBtwConversationStore.getState();
  store.edit(key, "Question");
  await store.dispatch({
    key,
    command: { kind: "ask", text: "Question" },
    after: null,
    submittedAt: 0,
    send: async () => {},
  });
  store.observeThread(key, {
    threadId: "thread",
    status: "failed",
    updatedAt: "2026-01-04",
    items: [],
  });
  const before = useBtwConversationStore.getState().byParent[key];
  const otherKey = btwConversationKey("host", "other-parent");
  store.edit(otherKey, "Other draft");
  expect(store.insert(key, "> QUOTE\n\n")).toBe(true);
  expect(useBtwConversationStore.getState().byParent[key]).toEqual({
    ...before,
    draft: { ...before.draft, text: "Question\n\n> QUOTE\n\n" },
    pendingComposerFocus: true,
  });
  expect(useBtwConversationStore.getState().byParent[otherKey].draft.text).toBe("Other draft");
  store.clearComposerFocus(key);
  expect(useBtwConversationStore.getState().byParent[key].pendingComposerFocus).toBe(false);
});

test("selection insertion refuses pending admission and empty detail without modifying any state", async () => {
  const store = useBtwConversationStore.getState();
  store.edit(key, "Keep this question");
  let finish = () => {};
  const request = store.dispatch({
    key,
    command: { kind: "ask", text: "Keep this question" },
    after: null,
    send: () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  });
  const before = useBtwConversationStore.getState().byParent;
  expect(store.insert(key, "> REFUSED\n\n")).toBe(false);
  expect(useBtwConversationStore.getState().byParent).toBe(before);
  finish();
  await request;
  const settled = useBtwConversationStore.getState().byParent;
  expect(store.insert(key, "")).toBe(false);
  expect(useBtwConversationStore.getState().byParent).toBe(settled);
  expect(store.insert(key, "> AFTER_ACK\n\n")).toBe(true);
  store.observeThread(key, {
    threadId: "thread",
    status: "completed",
    updatedAt: "2026-01-04",
    items: [
      {
        kind: "user_message",
        id: "q",
        text: "Keep this question",
        timestamp: new Date("2026-01-02"),
      },
      { kind: "assistant_message", id: "a", text: "Done", timestamp: new Date("2026-01-02") },
    ],
  });
  expect(useBtwConversationStore.getState().byParent[key].draft.text).toBe("> AFTER_ACK\n\n");
});

test("sibling thread keys for the same parent agent isolate drafts, pending flags, and errors", async () => {
  const store = useBtwConversationStore.getState();
  const keyA = btwConversationKey("host", "parent", "11111111-1111-4111-8111-111111111111");
  const keyB = btwConversationKey("host", "parent", "22222222-2222-4222-8222-222222222222");

  store.edit(keyA, "Draft A");
  store.edit(keyB, "Draft B");
  expect(useBtwConversationStore.getState().byParent[keyA].draft.text).toBe("Draft A");
  expect(useBtwConversationStore.getState().byParent[keyB].draft.text).toBe("Draft B");

  let finishA = () => {};
  const requestA = store.dispatch({
    key: keyA,
    command: { kind: "ask", text: "Question A" },
    after: null,
    send: () =>
      new Promise<void>((resolve) => {
        finishA = resolve;
      }),
  });
  expect(useBtwConversationStore.getState().byParent[keyA].pending).toBe(true);
  expect(useBtwConversationStore.getState().byParent[keyB].pending).toBe(false);

  const requestB = store.dispatch({
    key: keyB,
    command: { kind: "ask", text: "Question B" },
    after: null,
    send: async () => {
      throw new Error("Thread B failed");
    },
  });
  await requestB;

  expect(useBtwConversationStore.getState().byParent[keyB]).toMatchObject({
    pending: false,
    error: "Thread B failed",
  });
  expect(useBtwConversationStore.getState().byParent[keyA]).toMatchObject({
    pending: true,
    error: null,
    draft: { text: "Draft A" },
  });

  finishA();
  await requestA;
  expect(useBtwConversationStore.getState().byParent[keyA]).toMatchObject({
    pending: false,
    error: null,
  });
  expect(useBtwConversationStore.getState().byParent[keyB].error).toBe("Thread B failed");
});

test("moveConversationDraft migrates unsent draft across thread retarget without touching siblings", () => {
  const store = useBtwConversationStore.getState();
  const keyA = btwConversationKey("host", "parent", "11111111-1111-4111-8111-111111111111");
  const keyB = btwConversationKey("host", "parent", "22222222-2222-4222-8222-222222222222");
  const keyNext = btwConversationKey("host", "parent", "33333333-3333-4333-8333-333333333333");

  store.edit(keyA, "draft line 1\nASCII line 2");
  store.edit(keyB, "Sibling draft");
  store.moveConversationDraft(keyA, keyNext);

  expect(useBtwConversationStore.getState().byParent[keyNext].draft.text).toBe(
    "draft line 1\nASCII line 2",
  );
  expect(useBtwConversationStore.getState().byParent[keyA].draft.text).toBe("");
  expect(useBtwConversationStore.getState().byParent[keyB].draft.text).toBe("Sibling draft");
});

test("markClearedPlaceholder marks a cleared tab and resets when ask is dispatched", async () => {
  const store = useBtwConversationStore.getState();
  const clearedKey = btwConversationKey("host", "parent", "44444444-4444-4444-8444-444444444444");

  store.markClearedPlaceholder(clearedKey);
  expect(useBtwConversationStore.getState().byParent[clearedKey].clearedPlaceholder).toBe(true);

  await store.dispatch({
    key: clearedKey,
    command: { kind: "ask", text: "New question" },
    after: null,
    send: async () => {},
  });
  expect(useBtwConversationStore.getState().byParent[clearedKey].clearedPlaceholder).toBe(false);
});
