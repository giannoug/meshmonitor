# Workspace known small issues (K1–K6) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close Part 1 of the Workspace follow-ups: fix K6 and K1, add the Back/reload guard (K2), and settle K3, K4 and K5 as the owner decides.

**Architecture:** Each item is one commit on `claude/eager-pascal-svegts`, with its test and its ruling (next letter **MV**). K6 is a Classic hook fix, so it is also upstream-facing. K1 changes only the Workspace DM latch. `useMessagingView` is shared with Classic and does not change. K2 extends the existing `LeaveGuard`. K4, if built, adds a small module store, the same shape as `remoteTargetStore.ts`, so the shell sidebar can see the frame's queue.

**Tech Stack:** React 19, TypeScript, react-router 7.18.7 (`BrowserRouter`, not a data router), Vitest + Testing Library, CSS modules.

**Spec:** `docs/superpowers/workspace-next.md` Part 1, and the rulings it cites (KE, JP, JI/JN, DR/JQ, BI/JO, LE) in `workspace-ledger.md` and `workspace-final-report.md`.

## Owner's decisions (confirm before executing)

| # | Question | Plan assumes (recommended) | If the owner picks otherwise |
|---|---|---|---|
| D1 | K2: which Back guard? | (a) `beforeunload` only (Task 3) | (a)+(b): add Task 3b, the placeholder-history Back guard. It gets its own plan step list once chosen. |
| D2 | K3: Enter in the ACL manager? | Keep as ruled; close the item (Task 4, docs only) | Enter + confirm: replace Task 4 with a form + `ConfirmSheet` task |
| D3 | K4: build the change dots (reopens JQ)? | Build: a dot after the label on queued radio categories, and on a collapsed group row that holds one (Task 5) | Skip: Task 5 becomes one ruling line, "K4 stays skipped (JQ)" |
| D4 | K5: drop the `workspace.*` filter now? | Keep until the Workspace leaves preview (Task 4, docs only) | Drop now: Task 4 also removes the filter and adds `fr`, `ru`, `zh_Hans`, `zh_Hant` to `KNOWN_PARTIAL` (measured without the filter: 40.88 / 40.87 / 40.88 / 42.59 %) |

## Global Constraints

- Nothing here sends on the mesh, fires a notification or arms a timer. If a task starts to, stop and ask (CLAUDE.md mesh impact checklist).
- Reuse Classic's hooks, handlers and routes; no new Workspace-only API calls.
- Keep the Athens fixtures, the `giannoug` fixture user, the Kifisia coordinates, the Claude-Session trailers, and the session/artifact links in the docs.
- New styles go in CSS modules with `var(--color-*)` tokens. No hardcoded colours (`meshmonitor-ui/no-hardcoded-color`).
- UI copy goes through `t()` with an `en.json` key. No emoji or Unicode icons (use `UiIcon`).
- Ruling format: `- **MV.** what and why.` then `  - Cost if wrong: …`. Letters in order: MV, MW, MX, MY, MZ, NA.
- Commit trailer on every commit:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01XZBsd77K8LhKbcQtqcxWE6
  ```
- Push only to `claude/eager-pascal-svegts`. No PR unless the owner asks.

## Review Focus

1. **K1, a device that is offline or disabled:** the poll is disabled, so `pollData` never arrives. The DM must still open and be selected (Task 2 test "offline device still selects").
2. **K1, the poll failing:** `pollFailed` must release the latch, or the DM never marks read (Task 2 test "failed poll still selects").
3. **K1, a pre-filled draft from Security's "Send a DM":** `openDmWithDraft` is behind the same latch. The `o3-security` test must still see exactly one mark-read POST (Task 2 step 5 reruns it).
4. **K2, a guard left armed after Save or Discard:** reload must not prompt once the queue is empty (Task 3 test "no prompt once saved").
5. **K4, a remote node selected:** that node's list must not show this radio's dots. Clearing on unmount must not leave stale dots after a device switch (Task 5 tests).

---

### Task 1: K6: Room Sync switch reflects `syncReenabled` after a room login

**Files:**
- Modify: `src/components/MeshCore/hooks/useMeshCore.ts`: `loginRoom` (~2913) and `loginRoomWithSaved` (~2935) return objects
- Create: `src/components/MeshCore/hooks/useMeshCore.roomLogin.test.ts`
- Modify: `docs/superpowers/workspace-final-report.md` (ruling MV, in the new section from Task 6)

**Interfaces:**
- Produces: `loginRoom(...)` and `loginRoomWithSaved(...)` resolve with `syncReenabled: boolean` (`data.syncReenabled === true`), as `loginRemote` already does at ~1740.

- [ ] **Step 1: Write the failing test.** Copy the mock shape (csrfFetch, MapContext, WebSocketContext, ToastContainer, i18n) and `renderConnectedHook` from `useMeshCore.receiveOnly.test.ts`. Mock fetch: `/snapshot` → `snapshotResponse()`, `/rooms/login` → `{ success: true, persisted: false, syncReenabled: true }`, `/rooms/login-with-saved` → `{ success: true, usedStored: true, syncReenabled: true }`.
  ```ts
  it('loginRoom passes syncReenabled through', async () => {
    const r = await renderConnectedHook();
    expect(await r.current.actions.loginRoom(CONTACT_PK, 'pw')).toMatchObject({ success: true, syncReenabled: true });
  });
  it('loginRoomWithSaved passes syncReenabled through', async () => {
    const r = await renderConnectedHook();
    expect(await r.current.actions.loginRoomWithSaved(CONTACT_PK)).toMatchObject({ success: true, syncReenabled: true });
  });
  it('a response without the flag reads false', async () => { /* /rooms/login → { success: true } */
    expect((await r.current.actions.loginRoom(CONTACT_PK, 'pw')).syncReenabled).toBe(false);
  });
  ```
- [ ] **Step 2: Run it and see it fail:** `npx vitest run src/components/MeshCore/hooks/useMeshCore.roomLogin.test.ts`. Expected: 3 failures (`syncReenabled` undefined).
- [ ] **Step 3: Implement.** Add `syncReenabled: data.syncReenabled === true,` to both return objects, after `persisted` / `usedStored`.
- [ ] **Step 4: Run it and see it pass.** Same command; expected 3 passed. Also run `npx vitest run src/components/MeshCore src/workspace/meshcore` and expect 0 failed.
- [ ] **Step 5: Commit** `fix(meshcore): room logins pass syncReenabled to the Room Sync switch (#6365)`. Ruling text for Task 6:
  - **MV.** K6: `loginRoom` and `loginRoomWithSaved` copy `syncReenabled` from the response, as `loginRemote` does. Classic's Rooms view and the Workspace's `useMeshCoreRoom` already read it, so both layouts show Room Sync on right after a login. Closes LE's upstream note. A Classic hook fix: the owner raises it upstream by hand.
    - Cost if wrong: the switch shows off until the room is reopened (today's behaviour).

### Task 2: K1: a DM's mark-read posts once on open

**Files:**
- Modify: `src/workspace/chat/DmConversation.tsx`: the `anchorsReady` latch (~119-124) and the `useChatRuntime` destructure (~87)
- Create: `src/workspace/chat/__tests__/k1-dm-mark-read.test.tsx`

**Interfaces:**
- Consumes: `useChatRuntime(-1)` already returns `{ pollData, pollFailed }`. `useShellDevices().sources[].status` is `'connected' | 'connecting' | 'offline' | 'disabled'`.

- [ ] **Step 1: Write the failing test.** Use the same mocks and `renderChat` as `10-01-dm-conversation.test.tsx`. Helper `slowFirstPoll(ms)`: right after `renderChat`, wrap `vi.mocked(fetch).getMockImplementation()` so the first `/api/poll` call waits `ms` before answering. `markReads()` returns the bodies of fetch calls whose URL contains `/api/messages/mark-read`.
  - `'a cold DM open posts mark-read once when the poll is slower than first-unread'`: route `/source/${SOURCE_IDS.g2}/dm/!a1b2c302`, `slowFirstPoll(600)`, wait for `dm-header`, then 1.5 s. Expect `markReads()` toEqual `['{"nodeId":"!a1b2c302","sourceId":"src-g2"}']`. Today it gives 2; reproduced with this exact setup on 2026-12-08.
  - `'failed poll still selects'`: the first `/api/poll` returns `new Response('{}', { status: 500 })`. Expect exactly one mark-read POST.
  - `'offline device still selects'`: fixture `GET /api/connection` for g2 answers disconnected (the shell then reports `offline`). Expect one mark-read POST and the DM header rendered.
- [ ] **Step 2: Run it and see it fail:** `npx vitest run src/workspace/chat/__tests__/k1-dm-mark-read.test.tsx`. Expected: the first test fails with 2 POSTs.
- [ ] **Step 3: Implement** in `DmConversation`: take `pollData` and `pollFailed` from `useChatRuntime`, and read this source's shell `status`. The latch condition becomes the existing one AND `pollSettled`:
  ```ts
  const pollSettled = pollData !== undefined || pollFailed || shellStatus === 'offline' || shellStatus === 'disabled';
  ```
  Add `pollSettled` to that effect's deps. Update the comment above the latch to say it now waits for the poll too (KE's root cause). Leave `useMessagingView.ts` alone.
- [ ] **Step 4: Run it and see it pass.** Same command, 3 passed. Then `npx vitest run src/workspace/chat src/workspace/tools/__tests__/o3-security.test.tsx`: 0 failed, and o3 still pins exactly one `POST /api/messages/mark-read`.
- [ ] **Step 5: Commit** `fix(workspace): open a DM once the poll has its messages, so mark-read posts once (#6365)`. Ruling for Task 6:
  - **MW.** K1 (KE's root cause): DmConversation selects the DM only after the poll has answered (data or error), or right away when the device is offline or disabled and there is no poll. Selection and the DM's messages then land together, so `useMessagingView`'s effect #7 posts mark-read once. The shared effect is unchanged (Classic uses it). Test `k1-dm-mark-read` slows the first poll; before the fix it saw two POSTs.
    - Cost if wrong: on a slow link the DM is selected a poll later. The "New" line and the composer wait for the poll, which the messages did already.

### Task 3: K2: warn before reload or closing the tab with settings edits queued (D1 = a)

**Files:**
- Modify: `src/workspace/settings/LeaveGuard.tsx`: a second effect beside the click listener; update the header `shortcut:` note
- Modify: `src/workspace/settings/__tests__/leaveGuard.test.tsx`

**Interfaces:**
- Consumes: `active` (`queued || !!pending`) already computed in `LeaveGuard`.

- [ ] **Step 1: Write the failing tests** in `leaveGuard.test.tsx`. Helper `unloadPrevented()` dispatches `new Event('beforeunload', { cancelable: true })` on `window` and returns `ev.defaultPrevented`.
  - `'reload asks while edits are queued'`: `renderSettings(\`${g2}/settings/lora\`)`, `editHops()`, expect `unloadPrevented()` true.
  - `'no prompt without edits'`: render, wait for Hop Limit, expect false.
  - `'no prompt once saved'`: after `editHops()`, discard through the save bar's Discard (or Save with the fixture), then expect false.
- [ ] **Step 2: Run it and see it fail:** `npx vitest run src/workspace/settings/__tests__/leaveGuard.test.tsx`. Expected: the first test fails.
- [ ] **Step 3: Implement.** `useEffect(() => { if (!active) return; const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; }; window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h); }, [active]);`. The browser shows its own text; we add no copy. Change the `shortcut:` line to: Back and code that navigates without a link are still not caught; reload and closing the tab ask through the browser; upgrade to `useBlocker` with a data router.
- [ ] **Step 4: Run it and see it pass.** Same file, all passed; also `npx vitest run src/workspace/settings`, 0 failed.
- [ ] **Step 5: Commit** `fix(workspace): ask before reload or close with settings edits queued (#6365)`. Ruling for Task 6:
  - **MX.** K2 (JP), owner's choice (a): while radio edits are queued or a page holds unsaved edits, `beforeunload` asks the browser's own question, covering reload, closing the tab and leaving the site. In-app Back is still not caught: with `BrowserRouter`, React Router handles `popstate` before any guard and the frame unmounts with its queue. That needs a placeholder history entry or a data router (not chosen).
    - Cost if wrong: Back still drops queued edits.

### Task 4: K3 and K5: record the owner's calls (D2, D4 as assumed)

**Files:**
- Modify: `docs/superpowers/workspace-next.md`: K3 and K5 rows marked as ruled (strike the "Owner's call" text, point to MY/MZ)

- [ ] **Step 1:** Edit the two rows; no code change. If D4 is "drop now", instead: remove the filter at `src/config/i18nLanguageCoverage.test.ts:73-74`, set `KNOWN_PARTIAL = ['de', 'fr', 'ru', 'zh_Hans', 'zh_Hant']` with a comment naming the workspace keys, and run `npx vitest run src/config/i18nLanguageCoverage.test.ts` → passed.
- [ ] **Step 2: Commit** `docs(workspace): K3 and K5 stay as ruled (#6365)`. Rulings for Task 6:
  - **MY.** K3 (JI, JN): owner's call. Enter in the Workspace ACL manager stays inert; Apply is the only way to send `setperm`, which goes over the mesh with no confirm and is not in the server's danger list. Classic keeps Enter. Item closed.
    - Cost if wrong: a keyboard user clicks Apply.
  - **MZ.** K5 (BI, JO): owner's call. `workspace.*` stays out of the coverage count until the Workspace leaves preview. Measured on 2026-12-08: without the filter, fr 40.88 %, ru 40.87 %, zh_Hans 40.88 %, zh_Hant 42.59 % fall under the 50 % line (2,185 of 11,638 keys are `workspace.*`). At that point add them to `KNOWN_PARTIAL` or translate.
    - Cost if wrong: coverage figures overstate Workspace translation.

### Task 5: K4: unsaved-change dots in the settings list (D3 = build)

**Files:**
- Create: `src/workspace/settings/dirtyCategoriesStore.ts`
- Modify: `src/workspace/settings/SettingsFrame.tsx` (publish; near the queue at ~196)
- Modify: `src/workspace/settings/SettingsList.tsx` (`Row` gains `dirty?: boolean`; `row()` at ~162 and group rows at ~187 set it; render after `.label`)
- Modify: `src/workspace/settings/SettingsList.module.css` (`.dirtyDot`)
- Modify: `public/locales/en.json` (`workspace.settings.unsaved_changes`: "Unsaved changes")
- Create: `src/workspace/settings/__tests__/k4-change-dots.test.tsx`

**Interfaces:**
- Produces: `setDirtyCategories(sourceId: string, ids: readonly string[]): void` and `useDirtyCategories(sourceId: string): ReadonlySet<string>`. A module store with `useSyncExternalStore`, the same shape as `remoteTargetStore.ts`. Keep the Set reference stable until the ids change, or `useSyncExternalStore` loops.

- [ ] **Step 1: Write the failing tests** (`renderSettings` from `./renderSettings`, desktop):
  - `'a queued category shows a dot in the sidebar'`: open `${g2}/settings/lora`, `editHops()`. In the sidebar navigation, the LoRa row contains an element with `aria-label` "Unsaved changes"; Identity's row does not.
  - `'the dot goes after Discard'`: discard through the save bar, then expect no "Unsaved changes" in the sidebar.
  - `'a collapsed group with a queued child shows the dot'`: queue an edit in a Device › child (e.g. `settings/device`), navigate to `settings/lora` through the sidebar, and expect the "Device" group row to carry the dot.
  - `'a remote node shows no dots for this radio'`: with an edit queued, switch the target to a remote node (as in the remote settings tests) and expect no dot.
- [ ] **Step 2: Run it and see it fail:** `npx vitest run src/workspace/settings/__tests__/k4-change-dots.test.tsx`.
- [ ] **Step 3: Implement.** The store: `setDirtyCategories` compares with the current ids and notifies only on change. In the frame, an effect publishes `queue.queue.map(e => e.categoryId)` for `sourceId` while `!remote` (publish `[]` when remote) and publishes `[]` on unmount. In `SettingsList`, `const dirty = useDirtyCategories(sourceId)`. The row's `dirty` is `dirty.has(c.id)`; a group row's is true when any category in the group is dirty and the group is not expanded. Render `<span className={styles.dirtyDot} role="img" aria-label={t('workspace.settings.unsaved_changes')} />`. `.dirtyDot`: 8 px circle, `flex: none`, `background: var(--color-warning)` (the save bar's icon tone).
- [ ] **Step 4: Run it and see it pass.** Same file; then `npx vitest run src/workspace/settings src/workspace/shell`, 0 failed. Board snapshots that change because a dot now appears must be checked by eye, not regenerated blind.
- [ ] **Step 5: Commit** `feat(workspace): unsaved-change dots in the settings list (#6365)`. Ruling for Task 6:
  - **NA.** K4 (DR, JQ reopened by the owner): the settings list marks each category with queued radio edits, and a collapsed group holding one, with a warning-tone dot ("Unsaved changes" for screen readers). The frame publishes its queue's category ids to a module store, because the desktop sidebar renders outside the frame. Categories with their own save (MQTT, In MeshMonitor) and a remote node's queue get no dot.
    - Cost if wrong: a dot that lags or is missing. No control lost.

### Task 6: Rulings, docs and verification

**Files:**
- Modify: `docs/superpowers/workspace-final-report.md`: new section `## Known small issues pass (K1–K6)` at the end, with rulings MV–NA from Tasks 1–5 and a Verification table in the shape of the last pass's
- Modify: `docs/superpowers/workspace-ledger.md`: a short pass summary at the end, like the other passes
- Modify: `docs/superpowers/workspace-next.md`: mark K1–K6 done or ruled, with commit hashes

- [ ] **Step 1:** Write the docs above.
- [ ] **Step 2:** `npm ci`, if anything was pulled or merged since the last install.
- [ ] **Step 3:** `npm run typecheck` (client) and `npx tsc --noEmit -p tsconfig.server.json` (server). Both exit 0.
- [ ] **Step 4:** `npm run lint:ci 2>&1 | grep '^FAIL' | grep -v -e '.claude/worktrees' -e design-scratch`. Empty output.
- [ ] **Step 5:** Full Vitest with the JSON reporter: `npx vitest run --maxWorkers=4 --reporter=json --outputFile=<scratchpad>/vitest.json`. Read `numFailedTests` (must be 0) and `numPendingTests` (about 2,110 skipped PostgreSQL/MySQL; no schema change here, so the containers are not required). Write the numbers into the Verification table.
- [ ] **Step 6: Commit** `docs(workspace): known small issues pass, rulings MV–NA (#6365)`, then `git push -u origin claude/eager-pascal-svegts`. Retry network errors up to 4 times with backoff.
- [ ] **Step 7:** Tell the owner the hand steps: raise K6 upstream (Yeraze/meshmonitor), and open a PR only if asked.
