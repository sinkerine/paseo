# Side pane new BTW tab, concurrent BTW threads, and bindable shortcut — plan

Status: **Approved by the user (revision r2, 2026-11-29T22:49:37-08:00 PST)**

Request (verbatim): `"support side panel to open a new btw tab, also allow bind a shortcut for it"`

Run identity:

- Paseo worktree: `/home/sinkerine/.paseo/worktrees/28vpgp2p/learned-turtle` (branch `add-side-panel-btw-tab-shortcut`, base `origin/main`)
- Paseo workspace: `wks_4a49ec8c693aa900`
- Cross-repo producer: `/home/sinkerine/dev/pi-btw` (`@sinkerine/pi-btw`, base `origin/main` at `e9cd61f`)

## 1. Problem

Today a user can only open a BTW tab by typing `/btw <question>` in the main agent composer (triggering `BtwAutoOpen`) or clicking the `BtwPill` chip after a BTW thread already exists. Two constraints block the requested workflow:

1. **No Side pane `+` launcher or keyboard shortcut.** `WorkspaceNewTabMenuContent` (`packages/app/src/screens/workspace/workspace-new-tab-menu.tsx`) and `useWorkspaceTabLaunchCatalog` (`packages/app/src/workspace-tabs/launcher/index.tsx`) do not include a BTW item, and `packages/app/src/keyboard/keyboard-shortcuts.ts` has no bindable action to open a BTW tab.
2. **Single-thread lock per parent agent across all three layers.**
   - `sinkerine/pi-btw` (`src/commands.ts`, `src/store.ts`) stores one `this.thread` per parent Pi session and `latestThreadIndex` replays one active index; starting a new thread closes the previous one.
   - Paseo's server adapter (`packages/server/src/server/agent/providers/pi/extensions/pi-btw/index.ts`) tracks one `active` thread and emits a `remove` for the previous thread whenever another `threadId` arrives; `beginOutOfBandCommand` does not pass command `args` so RPC failures cannot target a specific thread.
   - Paseo's app (`packages/app/src/workspace-tabs/model.ts`, `identity.ts`, `btw/{tab,select,send,conversation-store,discovery,auto-open,panel,pill}.ts*`) keys tabs, drafts, and selectors solely by `agentId` (`btw_<agentId>`).

## 2. Scope and exclusions

**In scope:**

- Multi-thread concurrent BTW conversations per parent Pi session in `sinkerine/pi-btw` (with backward-compatible Host contract v1, backward-compatible unqualified TUI/main-composer commands, and per-thread persistence/restore).
- Multi-thread BTW adapter support in Paseo's server Pi extension host (`packages/server/src/server/agent/providers/pi/extensions/pi-btw/index.ts` and optional `args` forwarding on `beginOutOfBandCommand`).
- Thread-scoped BTW tabs in Paseo app (`{ kind: "btw"; agentId: string; threadId?: string }`), preserving backward compatibility for legacy persisted `{ kind: "btw", agentId }` tabs.
- Side pane `+` menu item (`BTW`) to open a new concurrent BTW tab in the Side pane for the auto-resolved parent Pi agent.
- Default-less (`combo: ""`) bindable keyboard shortcut `workspace.tab.target.btw` ("New BTW") in Settings → Shortcuts (`Tabs & Panes`) and the `?` Shortcuts dialog, opening a new concurrent BTW tab in the Side pane (or compact sheet / single-pane main).
- Updating affected docs, i18n strings (all 9 locales), unit tests, `pi-btw` integration tests, and browser Playwright specs.

**Exclusions:**

- No protocol schema changes (`packages/protocol` stays untouched; `ProviderSubagentDescriptorPayload` already supports multiple `presentation: "side_conversation"` rows per parent).
- No BTW entry in the Main pane `+` menu, Explorer `+` menu, or `NewTabPanel` (`Cmd+T`) launcher (user selected Side pane `+` menu only).
- No BTW support for non-Pi providers (only Pi implements `pi-btw` out-of-band commands).
- No iOS, real Electron, or Android native E2E runs (excluded by design brief; compact web viewport tests compact sheet layout only and the native gap is recorded explicitly in §8).
- No npm publication, live `~/.pi/agent` installation, Nix packaging, or main Paseo daemon (port 6767) changes.

## 3. Acceptance criteria

- **AC1 — Side pane `+` opens a concurrent BTW tab.** With a live Pi agent in the workspace and a Side pane visible (even when the Side pane already has one or more BTW tabs open), clicking the Side pane's `+` button (`workspace-new-tab-button`) shows a `BTW` item (`workspace-new-tab-menu-btw`). Selecting it opens a new, distinct BTW tab in the Side pane beside existing BTW tabs without closing or clearing them, renders the empty BTW composer (`btw-empty`), and focuses `btw-composer`.
- **AC2 — Side pane `+` menu exclusivity.** The `BTW` launcher item appears **only** in the Side pane's `+` menu (`paneId === sidePaneIdByWorkspace[workspaceKey]`). It does not appear in the Main pane `+` menu, Explorer dock `+` menu, or `NewTabPanel` (`Cmd+T`). When the workspace has no active (non-archived) Pi agent, the Side pane `+` menu omits `BTW`.
- **AC3 — Bindable keyboard shortcut (unbound by default).** `workspace.tab.target.btw` ("New BTW") appears in Settings → Shortcuts under `Tabs & Panes` and in the `?` Shortcuts dialog with default state `Not set` (`combo: ""`). Users can bind, rebind, and clear it via the standard override store; while bound, the Side pane `+` menu's `BTW` row displays the active shortcut badge, and `Clear` returns it to `Not set` with no redundant `Reset` action.
- **AC4 — Shortcut opens a new BTW tab in the Side pane.** Pressing the user-bound shortcut on a focused workspace with an eligible Pi agent opens a new concurrent BTW tab in the Side pane (creating the Side pane if absent on `split-panes`, opening a compact sheet on `compact`, or opening in the main pane on `single-pane`) and focuses `btw-composer`. Pressing it again opens another distinct concurrent BTW tab beside the first. On a workspace with no eligible Pi agent, or while the command center is open (or terminal is focused on non-macOS), the shortcut is a clean no-op.
- **AC5 — Deterministic parent Pi agent auto-resolution.** Opening BTW from Side pane `+` or the keyboard shortcut automatically selects the parent Pi agent in deterministic priority order:
  1. Focused pane's active `agent` tab (if active & `provider === "pi"`) or active `btw` tab's parent (if active & `provider === "pi"`).
  2. Visible non-hidden ordinary pane's active `agent` tab (preferring `lastMainPaneId` / `DEFAULT_PANE_ID`), then active `btw` tab's parent.
  3. Visible Explorer pane's active `agent` or `btw` tab (if active Pi).
  4. Most recently active open `agent` tab in the workspace layout (active Pi).
  5. Most recently active live Pi agent in the workspace (`activeAgentIds`).
     Non-Pi agents (e.g., Claude, Codex, OpenCode, mock) and archived agents are never selected.
- **AC6 — Independent concurrent BTW threads for the same parent Pi agent.** Two BTW tabs bound to the same parent Pi agent run independent conversations simultaneously (asking in tab 1 and tab 2 produces separate `thread.jsonl` timelines, separate titles/subtitles, separate drafts/pending/error states, and both remain open when either answers or fails). Tab labels show `BTW: <title>` once titled (or `BTW` while empty) so concurrent tabs are distinguishable.
- **AC7 — Thread-isolated actions (`abort`, `clear`, `inject`, `summarize`, `new`).** Triggering Stop (`btw-stop`), Clear (`btw-clear`), Send to main (`btw-inject`), Summarize to main (`btw-summarize`), or New thread (`btw-new`) in BTW tab A affects **only** thread A; sibling BTW tab B continues running or retains its transcript untouched. In-tab `New thread` replaces thread A with a fresh thread inside the same tab (retargeting the tab only after RPC acceptance, preserving thread A on disconnect/error) without creating a duplicate tab or affecting thread B.
- **AC8 — Main composer `/btw` and `BtwAutoOpen` coexistence.** Typing `/btw <question>` from the main composer continues to work unqualified (creating or continuing the parent's active thread) and `BtwAutoOpen` opens a tab for any thread not already owned by an open tab without stealing focus or duplicating tabs opened via Side pane `+` or shortcut.
- **AC9 — `BtwPill` with single and multiple threads.** With 0 threads, `BtwPill` renders nothing. With 1 thread, `BtwPill` preserves the exact direct show/hide toggle pill (`testID="btw-chip"`, `aria-expanded`, running mark when running). With 2+ threads, `BtwPill` renders Paseo's shared `ComposerTrackPill` (`testID="btw-chip"`) showing the thread count (`t("btw.label")` + count, e.g. `BTW (N)`) and a running mark if any thread is running; clicking opens the track popover (sheet on compact, `testID="btw-chip-panel"`) listing every active BTW thread via `ComposerTrackRow` (status mark + title; selecting opens/focuses that thread's BTW tab in the Side pane or compact sheet) plus a `New BTW` action row (`testID="btw-chip-new"`) that opens a new concurrent BTW tab for that parent agent.
- **AC10 — Persistence across reload and isolated daemon restart.** Multiple concurrent BTW threads for the same parent Pi agent survive both app layout reload (persisted `{ kind: "btw", agentId, threadId }`) and isolated daemon restart (`pi-btw` `activeThreadIndexes` restores every non-cleared thread; clearing one thread writes per-thread `pi-btw/clear` so only that thread stays cleared). Legacy persisted `{ kind: "btw", agentId }` tabs (without `threadId`) still parse and render cleanly.
- **AC11 — Backward compatibility in `pi-btw` and Paseo server.** Unqualified `/btw`, `/side`, `/btw:new`, `/btw:tangent`, `/btw:abort`, `/btw:inject`, `/btw:summarize`, `/btw:clear`, `/btw:model`, `/btw:thinking`, `/btw:status` commands and legacy global `pi-btw/clear` entries without `threadId` preserve existing TUI and single-thread behavior. Prose beginning with `--thread <non-uuid>` is not stripped as a flag.
- **AC12 — Documentation and i18n.** Required docs (DOC1–DOC3) and all 9 i18n resource files (`en`, `ar`, `es`, `fr`, `ja`, `ko`, `pt-BR`, `ru`, `zh-CN`) are updated and pass `i18n/resources.test.ts`, `typecheck`, and `lint`.

## 4. Design decisions

Rulings follow `Ruling: <decision> — <why> — <cost if wrong>`.

- **D1 — Multiple concurrent BTW tabs for the same parent agent [selected by user].** Ruling: support multiple independent concurrent BTW threads per parent Pi session across `sinkerine/pi-btw`, Paseo's server Pi extension adapter, and Paseo's app tabs. Cost if wrong: cross-repo coordination and producer revision pinning are required instead of an app-only change.
- **D2 — Client-minted UUID `threadId` on new BTW tab open.** Ruling: clicking Side pane `+ → BTW` or triggering the shortcut mints a lowercase UUIDv4 `threadId` immediately and opens `{ kind: "btw", agentId, threadId }` with an empty composer — zero RPC latency before the tab renders, and zero correlation race when the user sends the first question (`/btw --thread <uuid> <q>`). Cost if wrong: an unused empty BTW tab creates no files on disk and is simply closed; if connected to an un-upgraded `pi-btw`, `--thread <uuid>` would be treated as literal question text until `pi-btw` is updated (mitigated by documenting the producer requirement and testing against the updated producer).
- **D3 — Strict UUID `--thread <uuid>` (and `--replace <uuid>`) command addressing in `pi-btw`.** Ruling: extend existing registered slash commands with optional leading `--thread <uuid>` (strict RFC 4122 UUID regex `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i`) and optional `--replace <uuid>` on `/btw:new` and `/btw:tangent`. Keep all existing command names so `PiExtension.outOfBandCommands` and Pi's `commandCache` need no new slash-command registrations. Non-UUID arguments after `--thread` are left verbatim as user text. Cost if wrong: none; adding a separate command name would duplicate every `/btw:*` verb and break old command caches.
- **D4 — Keep Host contract v1 unchanged in schema.** Ruling: `BtwThreadEvent` (`version: 1`) already carries `thread.threadId` on `state` and `threadId` on `closed`. Update `pi-btw` to emit `state` for every active thread on `pi-btw:sync` and only emit `closed` for the specific removed thread; update Paseo's `pi-btw/index.ts` adapter to track a `Map<threadId, Entry>` instead of evicting prior threads when a second `threadId` arrives. Protocol (`packages/protocol`) remains completely unchanged. Cost if wrong: none; explicit `closed` events already handle replacement/clear.
- **D5 — Per-thread persistence in `pi-btw` via `pi-btw/clear` with optional `threadId`.** Ruling: append `{ parentSessionId, threadId }` to `pi-btw/clear` when clearing/replacing one thread; `activeThreadIndexes` deletes only that `threadId` when present, or clears all entries when `threadId` is absent (legacy format). Per-thread directories `<agentDir>/btw/sessions/<parentSessionId>/<threadId>/` already isolate files on disk. Cost if wrong: none; legacy sessions restore identically.
- **D6 — Auto-pick parent Pi agent [selected by user].** Ruling: implement pure `resolveBtwParentAgentId` in `packages/app/src/btw/resolve-parent.ts` with the 5-step priority order in AC5, filtering strictly to active (non-archived) workspace agents with `provider === "pi"`. Cost if wrong: if a user has multiple Pi agents open and wants to pick a non-focused one from `+`, they first focus that agent (or its BTW tab); a per-agent submenu can be added later without changing tab identity.
- **D7 — Side pane `+` menu only [selected by user].** Ruling: expose the `BTW` item in `useWorkspaceTabLaunchCatalog` only when `surface === "menu"`, `launcher.showBtw === true`, and `paneId === launcher.sidePaneId` (with `panelSupportsHost("btw", host)` still enforced). Keep Main pane `+`, Explorer `+`, and `NewTabPanel` unchanged. Cost if wrong: users who want to open BTW before a Side pane exists use the keyboard shortcut or main-composer `/btw`, both of which create the Side pane automatically.
- **D8 — Default-less (`combo: ""`) bindable keyboard shortcut [selected by user].** Ruling: register `workspace-tab-target-btw-mac` and `workspace-tab-target-btw-non-mac` in `SHORTCUT_BINDINGS` with `combo: ""`, action `"workspace.tab.target.btw"`, section `"tabs-panes"`, label `"New BTW"` (`workspace.tabs.actions.newBtw`). Avoids colliding with `Cmd/Ctrl+B` (left sidebar) and `Cmd/Ctrl+Shift+B` (New browser). Cost if wrong: users must bind a key once in Settings → Shortcuts before pressing it.
- **D9 — Deterministic thread-scoped tab identity and close testID.** Ruling: keep `threadId?: string` optional on `{ kind: "btw"; agentId: string; threadId?: string }` so persisted layouts upgrade with zero migration (`docs/data-model.md`). Deterministic tab IDs: `btw_${agentId}` when `threadId` is omitted (legacy), `btw_${agentId.length}_${agentId}_${threadId}` when `threadId` is present (collision-free even if `agentId` contains `_`). Close button testIDs: `workspace-btw-close-${agentId}` (legacy) and `workspace-btw-close-${agentId}-${threadId}` (thread-scoped). Cost if wrong: existing E2E helpers (`closeBtwSurface` and `pi-btw-window.spec.ts` / `btw-selection-insert.spec.ts`) must target the thread-scoped tab/close testIDs; these are updated in T2.
- **D10 — Tab label distinguishes concurrent threads.** Ruling: `useBtwDescriptor` returns `label: thread?.title ? `${t("btw.label")}: ${thread.title}` : t("btw.label")`, `subtitle: thread?.title || t("btw.title")`, `tooltip: thread?.title ? `${t("btw.label")}: ${thread.title}` : t("btw.title")`. Preserves `"BTW"` substring assertions while making sibling BTW tabs readable in the Side pane tab strip. Cost if wrong: slightly wider tab labels before truncation (handled by existing single-line tab shrinking).
- **D11 — Relax Pi fixture version gate from `=== "1.4.0"` to `>= 1.4.0 < 2.0.0`.** Ruling: `packages/server/src/server/daemon-e2e/fixtures/pi-btw-stub/runtime.ts:26` currently hardcodes `version !== "1.4.0"`, whereas `@sinkerine/pi-btw`'s `peerDependencies` declare `>=1.4.0 <2` and this host runs Pi `1.6.0`. Update the check to accept `1.x` (`major === 1 && minor >= 4`) so the real-Pi browser E2E runs cleanly on this host. Cost if wrong: none; Pi 2.x still fails closed.
- **D12 — No feature flag.** Ruling: ship enabled by default per `AGENTS.md`. Cost if wrong: none.
- **D13 — Adaptive `BtwPill` (direct toggle for 1 thread, `ComposerTrackPill` picker for 2+ threads) [selected by user].** Ruling: keep the exact single-click toggle pill (`PressHighlight`, `testID="btw-chip"`) when a parent has 1 BTW thread so single-thread ergonomics and existing tests stay unchanged; switch to Paseo's shared `ComposerTrackPill` + `ComposerTrackRow` (`packages/app/src/composer/tracks.tsx`) when a parent has 2+ threads, listing every thread (status mark + title, click opens/focuses its tab) plus a `New BTW` row (`openNewBtwTab`). Reuses the design-system track primitive (`docs/design.md`) and ensures any closed thread can be reopened individually. Cost if wrong: toggling all open BTW tabs at once requires closing tabs individually (or via tab menu), while picking any thread takes two clicks.

## 5. Protected state and side-effect boundaries

- **Cross-repo edit boundary:** T1 modifies `/home/sinkerine/dev/pi-btw` in a dedicated branch/worktree (outside the Paseo worktree). Explicit user approval of this plan authorizes creating a feature branch/worktree and committing T1 in `/home/sinkerine/dev/pi-btw` (without pushing to GitHub, publishing to npm, or modifying `~/.pi/agent` live settings).
- **Protected runtime state:** NEVER restart, stop, or mutate the main Paseo daemon on port `6767`, `~/.paseo`, `~/.pi/agent`, or other worktrees. All E2E runs use isolated temporary homes, ephemeral ports, and disposable `pi-agent` directories via the existing harnesses.
- **No protocol breaks:** Do not modify `packages/protocol`.
- **Single writer per worktree:** T1 writes only in the `pi-btw` worktree; T2 writes only in `/home/sinkerine/.paseo/worktrees/28vpgp2p/learned-turtle` after T1 finishes. Never run `build:app-deps` or `build:server` concurrently with an E2E run.

## 6. Real entry paths and state/lifecycle transitions

### Entry paths

1. **Side pane `+` menu (`WorkspaceNewTabMenuContent` → `launchWorkspaceTab`):** Side pane toolbar/inline `+` button (`workspace-new-tab-button`) → `workspace-new-tab-menu-btw` → `handleOpenNewBtwTab({ paneId: sidePaneId })` → `openNewBtwTab` → mounts `BtwPanel` in Side pane with `pendingComposerFocus: true`.
2. **Keyboard shortcut (`workspace.tab.target.btw`):** Global key source → `resolveKeyboardShortcut` (with user override from `@paseo:keyboard-shortcut-overrides`) → `routeKeyboardShortcut` → `workspace-direct-target-actions` in `workspace-screen.tsx` → `handleOpenNewBtwTab()` → `openNewBtwTab` → `openWorkspaceTargetAtLocation({ location: "side" })` → creates/reuses Side pane (or compact sheet / single-pane main) and focuses `btw-composer`.
3. **Settings & Help surfaces:** Settings → Shortcuts (`KeyboardShortcutsSection`) binds/rebinds/clears `workspace-tab-target-btw-{mac,non-mac}`; `?` dialog (`KeyboardShortcutsDialog`) displays current binding or `Not set`.
4. **Main composer `/btw` & `/btw:new`:** Main agent composer → out-of-band RPC `prompt` → `pi-btw` creates/updates thread → `pi-btw/index.ts` emits `provider_subagent` upsert → `BtwAutoOpen` discovers new `threadId` and opens `{ kind: "btw", agentId, threadId }` via `showWorkspaceTargetBeside` without stealing focus.
5. **`BtwPill` chip in `AgentTracks`:** With 1 thread, toggles visibility of that thread's BTW tab without cancelling or clearing it; with 2+ threads, opens a `ComposerTrackPill` popover (sheet on compact) to open/focus any thread's BTW tab or launch a new concurrent BTW tab (`openNewBtwTab`).
6. **Selection insert (`btw-selection-insert`):** Inserts selected text into the targeted BTW tab's conversation store and reveals it.

### State and lifecycle transitions

- **S1 — Empty BTW tab → first question → live thread:** New tab `{ kind: "btw", agentId, threadId: T2 }` opens with `thread === null`, `pendingComposerFocus: true` → user types & sends → dispatches `/btw --thread T2 <q>` → `pi-btw` creates thread `T2` while sibling `T1` stays intact → `BtwAutoOpen` observes `T2`, sees tab `btw_<len>_<agentId>_T2` already exists (no duplicate, no focus steal) → `BtwPanel(T2)` attaches to `btw:T2` and streams timeline.
- **S2 — Concurrent asks on T1 and T2:** Holding T1's HTTP request while asking T2 runs T2 independently; aborting T1 leaves T2 running/completed; clearing T1 removes only `btw:T1` while `btw:T2` remains intact.
- **S3 — In-tab `New thread` on T1 while T2 is open:** Clicking `btw-new` in T1's tab mints `T3`, dispatches `/btw:new --thread T3 --replace T1`. On RPC success, T1's tab retargets to `{ kind: "btw", agentId, threadId: T3 }`, `T1` closes (`reason: "replaced"`), `T3` opens idle inside that same tab, `T2` is untouched. On RPC failure (`Host disconnected`), the tab remains on `T1` with visible error.
- **S4 — Parent advances (`turn_end`) with T1 and T2 open:** `BoundaryTracker` notifies both `T1` and `T2` (`parentAhead` updates independently on each); next ask on each auto-pins to the latest finished turn independently.
- **S5 — Daemon restart / session resume / `session_tree`:** `pi-btw` restores every non-cleared thread from `activeThreadIndexes`; `pi-btw/index.ts` `replay()` emits descriptors and child sessions for all of them; `PiExtensionHost` follows each `thread.jsonl` independently; app reload restores every persisted `{ kind: "btw", agentId, threadId }` tab cleanly.
- **S6 — Shortcut override lifecycle:** Default `Not set` (`combo: ""`) → user captures chord in Settings → `resolveShortcutKeysForAction` returns chord, Side pane `+` menu renders badge, pressing chord opens a new BTW tab → user clicks `Clear` → returns to `Not set`, pressing old chord does nothing, no `Reset` menu item shown.
- **S7 — Parent agent resolution transitions:** Switching focus from Pi agent A → Pi agent B → Terminal → BTW tab of A → archiving A (falls back to B) → archiving B (hides Side pane `+ → BTW`, shortcut becomes no-op).
- **S8 — Non-Side-pane panes:** Opening `+` in Main pane or Explorer, or pressing `Cmd+T` (`NewTabPanel`), never shows `BTW` even when a live Pi agent exists.
- **S9 — Legacy persisted layout compatibility:** Restoring `{ kind: "btw", agentId }` (no `threadId`) parses via Zod, renders the parent's primary BTW thread, and dispatches unqualified commands safely.

## 7. Design and implementing surfaces

### Producer: `/home/sinkerine/dev/pi-btw` (T1)

| File                                                      | Responsibility                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/commands.ts`                                         | Add `parseThreadArg(args)` (strict UUID `--thread <uuid>` and optional `--replace <uuid>`); replace single `thread`/`store`/`generation`/`deliveryPending` with `Map<string, ThreadEntry>` + `activeThreadId`; route all `COMMANDS` per thread; fan out `parentAdvanced()`, `pi-btw:sync`, `restore()`, and `session_shutdown` across all active threads. |
| `src/store.ts`                                            | Add `activeThreadIndexes(branch, owner): BtwThreadIndex[]` supporting per-thread `pi-btw/clear` (`{ parentSessionId, threadId }`) and legacy global `pi-btw/clear`; keep `latestThreadIndex` delegating to `activeThreadIndexes(...).at(-1) ?? null`.                                                                                                     |
| `docs/host-contract.md`                                   | Document multi-thread coexistence per parent session, `pi-btw:sync` multi-state fanout, and optional `--thread <uuid>` / `--replace <uuid>` command addressing (v1 compatible).                                                                                                                                                                           |
| `tests/unit/commands.test.ts`, `tests/unit/store.test.ts` | Pure unit tests for `parseThreadArg` (UUID vs prose), multi-thread `activeThreadIndexes` + per-thread clear + legacy clear, concurrent ask/abort/clear/inject/summarize/new isolation.                                                                                                                                                                    |
| `tests/integration/rpc.integration.test.ts`               | Real Pi RPC integration tests: two concurrent threads on one parent, independent held ask + abort + clear, `--replace` in-place new thread, and restart/resume restoring both threads with one cleared.                                                                                                                                                   |

### Consumer: Paseo server (`packages/server`, T2)

| File                                                            | Responsibility                                                                                                                                                        |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/server/agent/providers/pi/extensions/contract.ts`          | Update `beginOutOfBandCommand?(commandName: string, args?: string)` signature.                                                                                        |
| `src/server/agent/providers/pi/extensions/host.ts`              | Forward `args?: string` in `beginOutOfBandCommand(commandName, args)`.                                                                                                |
| `src/server/agent/providers/pi/agent.ts`                        | Pass `parsed.args` to `this.extensionHost.beginOutOfBandCommand(commandName, parsed.args)`.                                                                           |
| `src/server/agent/providers/pi/extensions/pi-btw/index.ts`      | Replace single `active`/`latest` state with `Map<string, { latest: Thread; commandFailure: CommandFailure                                                             | null }>`+`lastActiveThreadId`; do not evict sibling threads on new `threadId`state events; emit removal only on`closed`; parse `--thread <uuid>`in`beginOutOfBandCommand`for per-thread RPC failure attribution; union all entries in`replay()`. |
| `src/server/agent/providers/pi/extensions/pi-btw/index.test.ts` | Unit tests for multi-thread coexistence, per-thread `closed` removal, multi-thread `replay()`, and per-thread `beginOutOfBandCommand` failure/completion attribution. |
| `src/server/daemon-e2e/fixtures/pi-btw-stub/runtime.ts`         | Accept Pi `1.x` (`>= 1.4.0`, `< 2.0.0`) instead of exact `"1.4.0"` (D11).                                                                                             |

### Consumer: Paseo app (`packages/app`, T2)

| File (under `packages/app/src`)                                                               | Responsibility                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspace-tabs/model.ts`                                                                     | `WorkspaceTabTarget` `"btw"` variant gains optional `threadId?: string`.                                                                                                                                                                                                                                                                                             |
| `workspace-tabs/identity.ts`                                                                  | Normalize optional `threadId`; equality compares `agentId` and `threadId ?? null`; `buildDeterministicWorkspaceTabId` returns `btw_${agentId}` (legacy) or `btw_${agentId.length}_${agentId}_${threadId}`.                                                                                                                                                           |
| `stores/workspace-layout-storage.ts`                                                          | `z.strictObject({ kind: z.literal("btw"), agentId: z.string(), threadId: z.string().optional() })`.                                                                                                                                                                                                                                                                  |
| `panels/panel-manifest.ts`                                                                    | `manifests.btw.resourceKey`: `(t) => (t.threadId ? `${t.agentId}:${t.threadId}` : t.agentId)`.                                                                                                                                                                                                                                                                       |
| `screens/workspace/workspace-tab-menu.ts`                                                     | `getCloseButtonTestId` returns `workspace-btw-close-${agentId}-${threadId}` when `threadId` is present, else `workspace-btw-close-${agentId}`.                                                                                                                                                                                                                       |
| `btw/select.ts`                                                                               | Add `btwDescriptorThreadId(subagentId)`, `selectBtwThreads(rows)`, `selectBtwThread(rows, threadId?)`, `createBtwThreadsSelector`, `useBtwThreads`, and thread-scoped `useBtwThread(serverId, agentId, threadId?)`.                                                                                                                                                  |
| `btw/send.ts`                                                                                 | Extend `btwCommandText(command, options?: { threadId?: string                                                                                                                                                                                                                                                                                                        | null; replaceThreadId?: string                                                                                                                                                                                                                                      | null })`and`useSendBtwCommand(serverId, agentId, threadId?)`to emit`--thread <uuid>`(and`--replace <uuid>`for`new`) when `threadId` is set. |
| `btw/conversation-store.ts`                                                                   | Extend `btwConversationKey(serverId, agentId, threadId?)`; add `requestComposerFocus(key: string): void`.                                                                                                                                                                                                                                                            |
| `btw/discovery.ts`                                                                            | Multi-ID `createBtwDiscovery()`: `baseline(threadIds: readonly string[])` and `observe(threadIds: readonly string[]): string[]`.                                                                                                                                                                                                                                     |
| `btw/tab.ts`                                                                                  | Add `createBtwThreadId()`, `btwTabTarget(agentId, threadId?)`, `selectBtwTabs`, thread-aware `selectBtwTab`, `openNewBtwTab({ workspaceKey, serverId, agentId, paneId?, threadId? })`, `revealBtwTab`, and multi-thread `toggleBtwTab`.                                                                                                                              |
| `btw/resolve-parent.ts` (new)                                                                 | Pure `resolveBtwParentAgentId(input)` implementing the AC5 priority chain (no mocks, unit-tested directly).                                                                                                                                                                                                                                                          |
| `btw/auto-open.tsx`                                                                           | Use `useBtwThreads` + multi-ID discovery; open only newly discovered threads not already in a tab; route parent selection-insert to active/latest thread tab.                                                                                                                                                                                                        |
| `btw/pill.tsx`                                                                                | Use `useBtwThreads`: 0 threads → `null`; 1 thread → direct toggle pill (`toggleBtwTab` for that thread); 2+ threads → `ComposerTrackPill` (`testID="btw-chip"`) with count + running mark, `ComposerTrackRow` per thread (`revealBtwTab` for that `threadId`), and a `New BTW` row (`openNewBtwTab`, `testID="btw-chip-new"`).                                       |
| `btw/panel.tsx`                                                                               | Add `presentation` to `btwPanelRegistration`; scope descriptor (`label: thread?.title ? `${t("btw.label")}: ${thread.title}` : t("btw.label")`), store, reads, and commands by `target.threadId`; implement atomic in-tab `New thread` (`--thread <nextId> --replace <oldId>` + `onRetargetCurrentTab` on acceptance).                                               |
| `btw/panel-reads.ts`                                                                          | Accept optional `expectedThreadId` so reconnect only clears local read error for that tab's own thread.                                                                                                                                                                                                                                                              |
| `workspace-tabs/new-tab.ts`                                                                   | Add `                                                                                                                                                                                                                                                                                                                                                                | { kind: "btw" }`to`NewTabSelection`.                                                                                                                                                                                                                                |
| `workspace-tabs/launcher/internal/catalog.ts`                                                 | Add `"btw"` to `PRIMARY_LAUNCH_ORDER` (and `SUPPORTING_LAUNCH_ORDER`).                                                                                                                                                                                                                                                                                               |
| `workspace-tabs/launcher/index.tsx`                                                           | Add `showBtw: boolean` and `sidePaneId: string                                                                                                                                                                                                                                                                                                                       | null`to`NewTabLauncher`; accept `paneId?: string`in`useWorkspaceTabLaunchCatalog`; expose `btw` item (`shortcutActionId: "workspace-tab-target-btw"`) only when `surface === "menu" && launcher.showBtw && paneId !== undefined && paneId === launcher.sidePaneId`. |
| `screens/workspace/workspace-new-tab-menu.tsx`                                                | Pass `paneId` to `useWorkspaceTabLaunchCatalog`.                                                                                                                                                                                                                                                                                                                     |
| `keyboard/actions.ts`, `keyboard/keyboard-action-dispatcher.ts`, `keyboard/route-shortcut.ts` | Add `"workspace.tab.target.btw"` action and workspace-scoped passthrough routing.                                                                                                                                                                                                                                                                                    |
| `keyboard/keyboard-shortcuts.ts`                                                              | Add `"workspace-tab-target-btw"` to `SHORTCUT_HELP_ROW_ORDER["tabs-panes"]`, `SHORTCUT_HELP_LABEL_KEYS`, and two `combo: ""` bindings (`workspace-tab-target-btw-mac`, `workspace-tab-target-btw-non-mac`).                                                                                                                                                          |
| `screens/workspace/workspace-screen.tsx`                                                      | Compute `btwParentAgentId` via `resolveBtwParentAgentId`; read `sidePaneId`; pass `showBtw: btwParentAgentId !== null` and `sidePaneId` into `newTabLauncher`; implement `handleOpenNewBtwTab`; wire `selection.kind === "btw"` in `launchWorkspaceTab` and `"workspace.tab.target.btw"` in `handleWorkspaceDirectTargetAction` + `workspace-direct-target-actions`. |
| `i18n/resources/{en,ar,es,fr,ja,ko,pt-BR,ru,zh-CN}.ts`                                        | Add `workspace.tabs.actions.newBtw` ("New BTW" and translations).                                                                                                                                                                                                                                                                                                    |

### Exact key interface signatures

```ts
// pi-btw/src/commands.ts
export interface ParsedThreadArgs {
  threadId: string | null;
  replaceThreadId: string | null;
  rest: string;
}
export function parseThreadArg(args: string): ParsedThreadArgs;

// pi-btw/src/store.ts
export function activeThreadIndexes(
  branch: readonly SessionEntry[],
  owner: string,
): BtwThreadIndex[];

// packages/server/src/server/agent/providers/pi/extensions/contract.ts
beginOutOfBandCommand?(commandName: string, args?: string): PiExtensionOutOfBandCommand | undefined;

// packages/app/src/workspace-tabs/model.ts
| { kind: "btw"; agentId: string; threadId?: string }

// packages/app/src/btw/resolve-parent.ts
export interface ResolveBtwParentAgentInput {
  layout: WorkspaceLayout | undefined;
  explorerSidebarPaneId: string | null;
  lastMainPaneId: string | null;
  activeAgentIds: ReadonlySet<string>;
  getAgent(agentId: string): Pick<Agent, "id" | "provider" | "lastActivityAt" | "createdAt"> | undefined;
}
export function resolveBtwParentAgentId(input: ResolveBtwParentAgentInput): string | null;

// packages/app/src/btw/tab.ts
export function createBtwThreadId(): string;
export function btwTabTarget(agentId: string, threadId?: string | null): { kind: "btw"; agentId: string; threadId?: string };
export function openNewBtwTab(input: {
  workspaceKey: string | null;
  serverId: string;
  agentId: string;
  paneId?: string | null;
  threadId?: string;
}): string | null;

// packages/app/src/btw/send.ts
export interface BtwCommandTarget {
  threadId?: string | null;
  replaceThreadId?: string | null;
}
export function btwCommandText(command: BtwCommand, target?: BtwCommandTarget): string;
```

### Documentation items

- **DOC1 — `/home/sinkerine/dev/pi-btw/docs/host-contract.md`:** Document concurrent threads per parent session, multi-state `pi-btw:sync`, and `--thread <uuid>` / `--replace <uuid>` command addressing.
- **DOC2 — `docs/explorer-sidebar.md`:** In `§Side pane`, note that the Side pane's `+` menu offers opening a new concurrent BTW tab for the workspace's active Pi agent when one exists, and that the `New BTW` shortcut opens a new BTW tab in the Side pane (or compact sheet).
- **DOC3 — `docs/keyboard-shortcuts.md`:** No change required unless platform claims differ (`combo: ""` has no claims until user binds it; existing native claim derivation handles user overrides automatically). Verify during review and leave untouched if accurate.

## 8. Tasks

**Split justification:** Two independent Git repositories with separate dependency, build, and test lifecycles: T1 owns the producer extension in `/home/sinkerine/dev/pi-btw`, and T2 owns the Paseo server + app consumer in `/home/sinkerine/.paseo/worktrees/28vpgp2p/learned-turtle` and consumes T1's committed checkout via `PASEO_PI_BTW_PACKAGE`.

### T1 — `pi-btw` multi-thread producer (`/home/sinkerine/dev/pi-btw`)

- **Worktree/branch:** Create a feature branch/worktree from `/home/sinkerine/dev/pi-btw` `main` (`e9cd61f`).
- **Scope:** Implement `parseThreadArg`, multi-thread `BtwCommands`, `activeThreadIndexes` with per-thread `pi-btw/clear`, DOC1, unit tests, and real-Pi RPC integration tests.
- **Verification commands (from the `pi-btw` worktree):**
  - `npm run typecheck`
  - `npm run lint`
  - `npx vitest run tests/unit/commands.test.ts tests/unit/store.test.ts --bail=1`
  - `agent-job run --e2e integration --cwd <pi-btw-worktree> -- env PI_BINARY="$(command -v pi)" npx vitest run tests/integration/rpc.integration.test.ts --maxWorkers=1 --bail=1`
- **Produces:** Clean committed producer revision path for T2's `PASEO_PI_BTW_PACKAGE`.

### T2 — Paseo server bridge + app Side pane BTW tab & bindable shortcut (`/home/sinkerine/.paseo/worktrees/28vpgp2p/learned-turtle`)

- **Depends on:** T1 committed producer worktree.
- **Scope:**
  - Server: multi-thread `pi-btw/index.ts`, optional `args` on `beginOutOfBandCommand`, `runtime.ts` Pi `1.x` (`>=1.4.0 <2`) check, unit tests.
  - App: thread-scoped BTW target/identity/storage/manifest/tab-menu, `btw/{select,send,conversation-store,discovery,tab,resolve-parent,auto-open,pill,panel,panel-reads}`, Side pane `+` launcher wiring, `workspace.tab.target.btw` keyboard shortcut (`combo: ""`), all 9 i18n locale files, DOC2, unit tests, and Playwright browser specs (`pi-btw-window.spec.ts`, `btw-selection-insert.spec.ts` selector updates).
- **Build sync before typecheck:** `npm run build:server` (after server/client edits if declarations are consumed).
- **Exact unit/static commands (from Paseo worktree root):**
  - `npm run typecheck`
  - `npm run lint`
  - `npm run format:check`
  - Server unit: `npx vitest run packages/server/src/server/agent/providers/pi/extensions/pi-btw/index.test.ts packages/server/src/server/agent/providers/pi/agent.test.ts --bail=1`
  - App unit (from `packages/app`):
    `npx vitest run --project unit src/btw src/workspace-tabs/identity.test.ts src/workspace-tabs/open-beside.test.ts src/workspace-tabs/launcher/internal/catalog.test.ts src/panels/panel-manifest.test.ts src/stores/workspace-layout-persistence.test.ts src/keyboard/keyboard-shortcuts.test.ts src/keyboard/route-shortcut.test.ts src/keyboard/keyboard-action-dispatcher.test.ts src/i18n/resources.test.ts --bail=1`

## 9. Criterion → test and evidence map

| Criterion                                                      | Unit / Integration proof                                                                                                                  | Browser E2E proof                                                                                                                                                                              |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC1 (Side pane `+` opens concurrent BTW tab)                   | `src/btw/tab.test.ts`, `src/workspace-tabs/launcher/internal/catalog.test.ts`                                                             | `pi-btw-window.spec.ts`: Side pane `+` → `workspace-new-tab-menu-btw` opens second BTW tab beside existing BTW tab, empty state + focused composer                                             |
| AC2 (Side pane `+` menu only; hidden without Pi agent)         | `src/btw/resolve-parent.test.ts`, launcher catalog tests                                                                                  | `pi-btw-window.spec.ts` + `launcher-tab.spec.ts`: Main pane `+`, Explorer `+`, and `NewTabPanel` omit `workspace-new-tab-menu-btw`; non-Pi workspace omits it in Side pane too                 |
| AC3 (Unbound default shortcut; bind/rebind/clear/badge)        | `src/keyboard/keyboard-shortcuts.test.ts`, `route-shortcut.test.ts`, `keyboard-action-dispatcher.test.ts`                                 | `pi-btw-window.spec.ts`: Settings → Shortcuts shows `New BTW` as `Not set`, bind chord → Side pane `+` shows badge → clear returns to `Not set`; `shared-profile-shortcuts.spec.ts` regression |
| AC4 (Shortcut opens concurrent BTW tab in Side pane / compact) | `src/btw/tab.test.ts`, `src/workspace-tabs/open-beside.test.ts`                                                                           | `pi-btw-window.spec.ts`: bound shortcut opens BTW tab 1 (creating Side pane) and BTW tab 2 beside it; no-op when no Pi agent                                                                   |
| AC5 (Parent Pi agent auto-resolution)                          | `src/btw/resolve-parent.test.ts` (all 5 priority steps + non-Pi/archived exclusions)                                                      | `pi-btw-window.spec.ts`: focus in Side pane BTW/terminal still resolves Main pane Pi agent                                                                                                     |
| AC6 (Concurrent BTW threads on same parent)                    | `pi-btw` `commands.test.ts`, `rpc.integration.test.ts`; server `pi-btw/index.test.ts`; app `conversation-store.test.ts`, `select.test.ts` | `pi-btw-window.spec.ts`: ask distinct questions in BTW tab 1 and BTW tab 2 for same Pi parent; verify distinct timelines, titles (`BTW: ...`), and drafts                                      |
| AC7 (Thread-isolated actions & in-tab New thread)              | `pi-btw` `commands.test.ts`, `rpc.integration.test.ts`; app `send.test.ts`, `panel-reads.test.ts`                                         | `pi-btw-window.spec.ts`: held request in tab 1 aborted/cleared without affecting tab 2; `btw-new` replaces tab 1 in place without touching tab 2                                               |
| AC8 (Main composer `/btw` & `BtwAutoOpen` coexistence)         | `src/btw/auto-open.test.ts`                                                                                                               | `pi-btw-window.spec.ts`: main composer `/btw` opens tab without duplicating Side-pane-opened tab or stealing focus                                                                             |
| AC9 (`BtwPill` single toggle & multi-thread picker)            | `src/btw/pill.test.ts` (single-thread toggle + multi-thread row/state selection helpers)                                                  | `pi-btw-window.spec.ts`: 1 thread toggles tab; 2+ threads opens `btw-chip-panel`, reopens a closed sibling thread by row click, and `btw-chip-new` opens a 3rd concurrent BTW tab              |
| AC10 (Reload & daemon restart persistence; legacy layout)      | `pi-btw` `store.test.ts`, `rpc.integration.test.ts`; app `workspace-layout-persistence.test.ts`, `identity.test.ts`                       | `pi-btw-window.spec.ts`: two threads survive page reload and isolated daemon restart; cleared thread stays gone                                                                                |
| AC11 (Backward compat unqualified commands & prose)            | `pi-btw` `commands.test.ts`, `store.test.ts`; server `pi-btw/index.test.ts`                                                               | `pi-btw-window.spec.ts`: existing unqualified `/btw` journeys remain green                                                                                                                     |
| AC12 (Docs & i18n)                                             | `src/i18n/resources.test.ts`, `npm run typecheck`, `npm run lint`                                                                         | Review diff                                                                                                                                                                                    |

## 10. E2E routing, admission, probe, and evidence

### `e2e-paths.yml` match analysis

Changed directories in Paseo:

- `packages/app/src/{btw,workspace-tabs,panels,stores,screens/workspace,keyboard,i18n}/**`
- `packages/server/src/server/agent/providers/pi/**`
- `packages/app/e2e/{browser,support}/**`

Matched groups in `e2e-paths.yml`:

1. **`browser` (`platform: web`)** — matched by `packages/app/src/**`, `packages/server/src/server/agent/**`, `packages/app/e2e/browser/**`, `packages/app/e2e/support/**`.
   - Selected affected journeys:
     - `packages/app/e2e/browser/pi-btw-window.spec.ts` (covers AC1–AC11 including new multi-BTW + Side pane `+` + shortcut binding/firing journeys).
     - `packages/app/e2e/browser/launcher-tab.spec.ts` (verifies launcher menu/New Tab regressions).
2. **`shared-profile-shortcuts` (`platform: web`)** — matched by `packages/app/src/keyboard/**`.
   - `required_tests`: `packages/app/e2e/browser/shared-profile-shortcuts.spec.ts` (must run).
3. **`pi-workflow` (`platform: web`)** — matched by `packages/server/src/server/agent/providers/pi/**`.
   - `required_tests`: `packages/app/e2e/browser/pi-workflow-subagent-tree.real.spec.ts` (requires real provider credentials; note: our only `pi/` edits are `extensions/pi-btw/` and passing optional `parsed.args` on `beginOutOfBandCommand` — run if real-provider env is available, otherwise record as env-gated or verify `pi-workflow` unit tests in `packages/server/src/server/agent/providers/pi/agent.test.ts`).
4. **`android` (`platform: android`)** — matched by shared `packages/app/src/**`.
   - Explicitly excluded by the design brief (_"No iOS/Electron/native E2E"_). Compact web viewport tests compact sheet layout; native Android IME/hardware-keyboard/Back behavior is an explicitly recorded platform gap.
5. **`e2e-paths.yml` updates:** No routing changes needed — `browser` and `shared-profile-shortcuts` already cover every modified directory.

### QEX admission, capability probe, isolation, and evidence

- **QEX declarations (reused verbatim, no new declarations):**
  - `pi-btw` integration: `integration` (`cpu: 1, mem: 2GiB, timeout: 20m`) from `/home/sinkerine/dev/pi-btw/AGENTS.md`.
  - Paseo browser E2E: `browser-one-worker` (`cpu: 4, mem: 8GiB, timeout: 90m`) from Paseo root `AGENTS.md`.
- **Capability probe (before full E2E):**
  1. Validate estimates: `agent-job estimates --cwd /home/sinkerine/.paseo/worktrees/28vpgp2p/learned-turtle` and `agent-job estimates --cwd <pi-btw-worktree>`.
  2. Export `PASEO_PI_BINARY="$(command -v pi)"` (verified `1.6.0` on host) and `PASEO_PI_BTW_PACKAGE="<pi-btw-worktree>"`.
  3. Run a single targeted probe test under `browser-one-worker`:
     `agent-job run --e2e browser-one-worker --cwd /home/sinkerine/.paseo/worktrees/28vpgp2p/learned-turtle -- env PASEO_PI_BINARY="$(command -v pi)" PASEO_PI_BTW_PACKAGE="<pi-btw-worktree>" npm run test:e2e --workspace=@getpaseo/app -- e2e/browser/pi-btw-window.spec.ts --grep "wide" --workers=1 --output=artifacts/btw-side-panel-tab/probe`
- **Full targeted E2E commands (serialized, one worker each, under `browser-one-worker`):**
  1. `agent-job run --e2e browser-one-worker --cwd /home/sinkerine/.paseo/worktrees/28vpgp2p/learned-turtle -- env PASEO_PI_BINARY="$(command -v pi)" PASEO_PI_BTW_PACKAGE="<pi-btw-worktree>" npm run test:e2e --workspace=@getpaseo/app -- e2e/browser/pi-btw-window.spec.ts --workers=1 --output=artifacts/btw-side-panel-tab/pi-btw-window`
  2. `agent-job run --e2e browser-one-worker --cwd /home/sinkerine/.paseo/worktrees/28vpgp2p/learned-turtle -- npm run test:e2e --workspace=@getpaseo/app -- e2e/browser/launcher-tab.spec.ts --workers=1 --output=artifacts/btw-side-panel-tab/launcher-tab`
  3. `agent-job run --e2e browser-one-worker --cwd /home/sinkerine/.paseo/worktrees/28vpgp2p/learned-turtle -- npm run test:e2e --workspace=@getpaseo/app -- e2e/browser/shared-profile-shortcuts.spec.ts --workers=1 --output=artifacts/btw-side-panel-tab/shared-profile-shortcuts`
- **Isolation & evidence:**
  - Headless Chromium only, isolated temporary daemon homes & ports, disposable `pi-agent` config (never touches port `6767` or `~/.pi/agent`).
  - Store logs, exit codes, qex job IDs, screenshots (Side pane with two concurrent BTW tabs, Side pane `+` menu showing `BTW` + bound shortcut badge, Settings → Shortcuts row), and traces under ignored `artifacts/btw-side-panel-tab/`.

## 11. Approval

- **Plan revision:** r2 (2026-11-29T22:49:37-08:00 PST) — includes adaptive `BtwPill` (AC9 / D13) and cross-repo T1 (`sinkerine/pi-btw` branch/worktree) + T2 (`paseo` server & app).
- **Interactive UI mockup (illustrative, not product verification):** artifact `4e732633-124f-47b3-853e-3889f2fa9513` rev 1 (`https://artifacts.kazuki.m.mado.moe/preview/4e732633-124f-47b3-853e-3889f2fa9513/1/index.html`).
- **User design selections collected before plan approval:**
  1. Concurrent behavior: _Multiple concurrent BTW tabs for the same parent agent (cross-repo)_.
  2. Parent agent resolution: _Auto-pick current/visible Pi agent_.
  3. Default shortcut binding: _Unbound by default ("Not set")_.
  4. Launcher surface: _Side pane `+` menu only_.
  5. BTW chip (`BtwPill`): _1 thread = direct toggle; 2+ threads = thread picker popover (`ComposerTrackPill`) + `New BTW` row_.
- **Final approval question:** `"Do you approve docs/features/btw-side-panel-tab-plan.md (revision r2) for implementation and handoff?"` (followed by interactive mockup review and readiness prompt for `docs/features/btw-side-panel-tab-plan.md`).
- **User explicit answer:** `"approve"` (2026-11-29T22:49:37-08:00 PST). Authorizes T1 branch/worktree edits in `/home/sinkerine/dev/pi-btw` (no push/publish/live config changes) and T2 implementation/verification in `/home/sinkerine/.paseo/worktrees/28vpgp2p/learned-turtle`.
