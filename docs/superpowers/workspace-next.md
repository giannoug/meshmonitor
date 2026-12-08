# Workspace: what's next (#6365, after #6683 merged)

The opt-in Workspace layout merged upstream as #6683 (9190756) on 2026-12-07. This file is the work list for the next sessions: the known small issues first, then the upstream features the Workspace doesn't show yet. Every location below was checked against `main` at cafdbd2 on 2026-12-08. Line numbers drift, so search by name when one is off.

## Read first

1. `CLAUDE.md`: hard rules, the mesh impact checklist, the response envelope, the lint ratchet.
2. This file.
3. `docs/superpowers/workspace-ledger.md` and `workspace-final-report.md`: every past decision is a lettered **Ruling** with its reason. Don't reopen one without the owner. The last letter used is **MU**, so the next ruling is **MV**.
4. `docs/superpowers/specs/2026-11-13-workspace-redesign-design.md`: the design rules (Classic parity, reuse Classic's hooks and handlers, no new send paths without review).

## How we work

- One branch per batch, from the fork's `main`. PRs go to `Yeraze/meshmonitor`, which squash-merges them.
- **Mesh impact:** anything that sends packets, fires notifications or arms a timer goes to the owner first, with the airtime numbers (CLAUDE.md checklist). The owner makes those calls.
- Reuse Classic's hook, handler and route, as the Workspace does everywhere. A Workspace screen never gets its own API call where Classic has one.
- Per change: a test (Workspace tests live beside the code in `__tests__/`; render helpers are `src/workspace/test/renderWorkspace.tsx` and `src/workspace/chat/__tests__/renderChat.tsx`), plus a ruling in the ledger format: `- **MV.** what and why.` then `  - Cost if wrong: …`.
- Before pushing:
  - `npm ci` after any pull or merge. A stale `node_modules` once hid a `lucide-react` bump from a whole test run (ruling MS).
  - The full Vitest run, reading the result's `numFailedTests` and `numPendingTests`, not just the exit code.
  - `npm run lint:ci 2>&1 | grep '^FAIL' | grep -v -e '.claude/worktrees' -e design-scratch`, which must print nothing.
  - Client and server `tsc`.
- CI runs three shards per Node version with PostgreSQL and MySQL up (`vitest run --disableConsoleIntercept --shard=N/3`). Locally those suites skip unless their containers run. In a cloud session:
  - start `dockerd`, then the two `docker run` lines from CLAUDE.md;
  - add `--mysql-native-password=ON` to the MySQL one, then `ALTER USER 'test'@'%' IDENTIFIED WITH mysql_native_password BY 'test'` (and the same for `root`), or every MySQL suite skips (second upstream merge pass).
- Workspace tests now get an 8 s async wait from the shared setup (Yeraze's 2e16568), after chat board tests timed out on CI while a lazy route loaded (ruling MU). A test that waits on a lazy page needs nothing extra.

## Names used here

- **K1–K6**: Part 1, the known small issues. **F1–F18**: Part 2 features that send nothing on the mesh. **S1–S6**: Part 2 features that transmit, so each needs the mesh-impact note and the owner's decision first.
- Two-letter codes (KE, JP, JI, LE, MV…) are **rulings**, not items: KE is the ruling that recorded the double mark-read; K1 is the work item that fixes it.

How the #6683 PR body's lists map to the codes:

| PR body bullet | Code |
|---|---|
| *Known small issues:* DM mark-read posted twice | K1 (ruling KE) |
| Browser Back out of settings drops queued edits | K2 (JP) |
| Enter in the MeshCore ACL manager does nothing | K3 (JI, JN) |
| No unsaved-change dots in the settings sidebar | K4 (DR, JQ) |
| Translation coverage skips `workspace.*` | K5 (BI, JO) |
| *(elsewhere in the PR body)* Room Sync switch off after a room login | K6 (LE) |
| *Follow-ups:* Auto-pathfinding warning and estimate (#6762) | none: obsolete (see below) |
| Send over MQTT with no radio (#4305) | S1 |
| Composer in Overview › Messages | S2 |
| Script Secrets (#6477) · Open-Meteo calls-per-grid table | F1 · F2 |
| Reports: Walkabout, Direct RF Contacts, Firmware Status · Coverage: imports and walkabout view | F3 · F4 |
| Reticulum: Notifications · LXMF DM mute · type filter (#6709) | F5 · F6 · F7 |
| Reticulum: start a conversation (#6710) · remove/delete (#6741) · block (#6743) | S6 · F8 · F9 |
| MeshCore: remote OTA · MQTT broker in Add device · + menu share contact (#6370) | S3 · F10 · S4 |
| Node page: battery · Direct RF · coarse public times · LoRa transparent-mode row | F11 · F12 · F13 · F14 |
| Security digest preview · telemetry widget picker · "Include replies" · anonymous per-source settings (#5156) | F15 · S5 · F16 · F17 |
| Mark all as Read scrolling the open chat | F18 |

## Done or obsolete since the PR body

- **Auto-pathfinding's mesh-impact warning and per-hour estimate (#6762).** Obsolete: upstream removed Auto-Pathfinding (#6766). The Workspace has the Automatic Flood Budget page in its place (`src/workspace/meshcore/automations/builtins.ts`, id `flood-budget`), and Auto Traceroute asks the mesh-impact confirm before turning on (`confirmEnable` in `src/workspace/automations/builtins.ts`). Rulings MP and MQ.

## Part 1: known small issues

None of these sends anything on the mesh.

| # | Issue | Where | Approach | Size |
|---|---|---|---|---|
| K1 | A DM's mark-read posts twice when the DM opens (KE). | Effect #7 in `src/hooks/useMessagingView.ts:603-610` (deps include `currentDMMsgCount`, so it fires on selection and again as the DM's messages load). Latch in `src/workspace/chat/DmConversation.tsx:119-135` (`anchorsReady` → `setSelectedDMNode`). POST `/api/messages/mark-read` via `MessagingContext.tsx:203`. | Make the latch wait for the poll to deliver the DM's messages before selecting, as KE says; don't change the shared effect (Classic uses it). Reproduce first: `o3-security` pins the current single-post case. | S–M |
| K2 | Browser Back out of settings drops queued edits; the in-app leave guard works (JP). | `src/workspace/settings/LeaveGuard.tsx` catches link clicks only; its `shortcut:` note says Back and programmatic navigation are not caught. No `beforeunload`. The app uses BrowserRouter, so `useBlocker` is not available. | Options for the owner: (a) a `beforeunload` prompt while dirty (covers reload and closing the tab, not Back); (b) a `popstate` guard; (c) moving to a data router (large, app-wide). Recommend (a) + (b). | M |
| K3 | Enter in the MeshCore ACL manager does nothing (JI). | `src/workspace/meshcore/remote/AclManager.tsx` (Apply is `type="button"`, no form). Used in `RepeaterSettingsCategory.tsx:155,163` and `meshcore/settings/ConsoleCategory.tsx:87`. Classic `MeshCoreAclManager.tsx:76` submits on Enter. | **Closed, ruling MY (owner's call, 2026-12-08):** Enter stays inert; Apply sends `setperm` over the mesh with no confirm. | — |
| K4 | The settings sidebar has no unsaved-change dots. | `src/workspace/settings/SettingsList.tsx`; the only dirty count is in the save dock (`SettingsFrame.tsx`). | Expose each category's dirty state from the frame and draw a dot. Needs a visual call (b3 in the leftovers triage). | M |
| K5 | Translation coverage leaves out `workspace.*` keys (BI). | `src/config/i18nLanguageCoverage.test.ts:73-74`. | **Ruled MZ (owner's call, 2026-12-08):** the filter stays until the Workspace leaves preview. Measured then: without it fr 40.88 %, ru 40.87 %, zh_Hans 40.88 %, zh_Hant 42.59 % fall under 50 %; add them to `KNOWN_PARTIAL` or translate when it goes. | S, later |
| K6 | After a room login, Room Sync's switch stays off until the room is reopened, in both layouts (LE). Not in the user list, but in the PR body. | Server sends `syncReenabled` from `/rooms/login` and `/rooms/login-with-saved` (`meshcoreMessagingRoutes.ts` ~790/866-872, ~886/934-935). `useMeshCore.ts` `loginRoom` (~2913) and `loginRoomWithSaved` (~2935) type the field but never copy it. Readers: Classic `MeshCoreRoomsView.tsx:448,543`, Workspace `src/workspace/meshcore/useMeshCoreRoom.ts:91,115`. | Copy `syncReenabled` from the response in both functions. A Classic hook fix, so an upstream-facing PR. | S |

## Part 2: upstream features the Workspace doesn't show yet

"Sends" means it transmits on the mesh. Those items need the mesh-impact review before any code.

### No transmission: database, settings or display only

| # | Feature | Classic today | Workspace host | Size |
|---|---|---|---|---|
| F1 | Script Secrets (#6477) | `src/components/settings/ScriptSecretsPanel.tsx` in `ScriptsSection.tsx:254` (admins only). Routes in `scriptSecretRoutes.ts` (`GET /api/script-secrets`, `PUT`/`DELETE /api/script-secrets/:name`, `requireAdmin`). | `src/workspace/server/ScriptsPage.tsx` (Server › Scripts), which already mirrors ScriptsSection through `useScriptsInventory` but leaves the panel out. | S–M |
| F2 | Open-Meteo calls-per-grid table | `src/components/SolarMonitoringSettings.tsx` (table ~150-170), maths in `src/utils/solarGrid.ts`, data `GET /api/solar/usage`. | `SolarRows` in `src/workspace/server/BackgroundJobsPage.tsx:634` already reads `/api/solar/usage` and shows the free-tier warning (713-720). Only the table is missing. The phone layout reuses `SolarRows` via `SolarPage.tsx`. | S |
| F3 | Reports: Walkabout, Direct RF Contacts, Firmware Status | `src/components/Analysis/AnalysisTab.tsx` marks all three classic-only (`ClassicOnlyReportId`, ~line 37). `WalkaboutReport.tsx` (`walkaboutRoutes.ts`), `DirectRfContactsReport.tsx` (`GET /api/sources/:id/direct-rf-contacts`), `FirmwareStatusReport.tsx` (`/api/firmware/fleet`, `/fleet/check`, `/channel`, admin only). | Registry `src/components/Analysis/analysisReports.ts` plus a `PAGES` entry in `src/workspace/reports/ReportsRoute.tsx`; list in `ReportsList.tsx`. Firmware Status reads GitHub releases, not the mesh. | M each |
| F4 | Coverage: imports and the walkabout view | `CoverageImportButton`/`Dialog`/`ImportsPanel` in `CoverageReport.tsx:315,330` via `src/services/coverageImportApi.ts`. `WalkaboutHexMap.tsx` via `walkaboutHexMapLazy.ts`, from `CoverageWalkabout.tsx:131`. | `src/workspace/reports/CoveragePage.tsx`. Keep `h3-js` in the lazy chunk (CLAUDE.md, Walkabout row). | M |
| F5 | Reticulum: Notifications view | Generic `NotificationsTab.tsx` (`ReticulumPage.tsx:266`), `/api/push/preferences`. | The Workspace `notifications` settings category is limited to Meshtastic and MQTT types (`src/workspace/settings/categories.ts:99,300`). Reticulum settings have only `lxmf-identity` and `rnode` (`categories.ts:240-243`). Add Reticulum to it, or a Reticulum category. | S–M |
| F6 | Reticulum: LXMF DM mute | `ReticulumDmsView.tsx:143-146,486-490` (`MuteMenu`, `useOptionalMuteSettings().muteDM`, key = lowercase peer hash). | `src/workspace/reticulum/LxmfThread.tsx` header (~179-199). `chat/DmHeader.tsx` already uses a MuteMenu to copy. | S |
| F7 | Reticulum: destination type filter (#6709) | `ReticulumDestinationsView.tsx:145-205`, kept in localStorage (`reticulumDestinationTypes.ts:59`). | `src/workspace/reticulum/DestinationsPage.tsx` (has search and sort). | S |
| F8 | Reticulum: delete or hide a conversation (#6741) | `useReticulum.deleteConversation` (`DELETE .../messages/:peerHash`) and `hideConversation` (`POST .../conversations/:peerHash/hide`), `ReticulumDmsView.tsx:93-95`. | `LxmfThread.tsx` header or `ReticulumSidebar.tsx:169-190`. Delete is destructive: confirm, no Enter submit. | S–M |
| F9 | Reticulum: block a destination (#6743) | `useReticulum.ts:498-544` (`GET /blocked`, `POST`/`DELETE /blocked/:hash`), `ReticulumBlockDialog.tsx`, blocked list in `ReticulumSettingsView.tsx`. Ingest drops blocked senders (`reticulumBlocklist.ts`). | `DestinationPanel.tsx`, `LxmfThread.tsx`, and a Reticulum settings category for the list. `useReticulum` already reads the blocked list on open (MH). | M |
| F10 | MeshCore MQTT broker type in Add device | `DashboardPage.tsx` with `MeshCoreBrokerSourceForm.tsx`; posts `/api/sources`. A local MQTT listener for observers, so no radio. | `useSourceForm.ts` already handles the type (69, 358-362 save, 473-475 edit), and `deviceInfo.ts` formats it. Missing: the picker entry (`deviceInfo.ts` `DEVICE_TYPES`, ~9-16) and the form branch (`ConnectionStep.tsx` ~127-296). | S–M |
| F11 | Node page: battery chemistry and estimate | `BatteryChemistrySelect.tsx`, `useBatteryChemistry.ts` (`useBatteryEstimate`) in `NodeDetailsBlock.tsx`. `GET /api/battery-chemistry`, `PUT /api/battery-chemistry/:nodeId` (settings:write). | `src/workspace/node-page/OverviewTab.tsx:73`. Its battery stat shows only with `batteryLevel`, so voltage-only nodes show nothing today. | M |
| F12 | Node page: Direct RF section | `src/components/DirectRfSection.tsx` (`GET /api/sources/:id/direct-rf-contacts/node/:nodeKey`), also in MeshCore `MeshCoreContactDetailPanel.tsx`. | `node-page/LinksTab.tsx` or `OverviewTab.tsx`; `meshcore/ContactPage.tsx` for MeshCore. | S |
| F13 | Node page: coarse times for anonymous viewers | `usePublicInstanceView().coarseTime` (from `status.publicInstance.roundTimestamps`), used in `NodeDetailsBlock`, `NodePopup`, map popups, `EmbedMap`. | `node-page/NodeHeader.tsx:86` and `PositionTab.tsx:86` call `formatRelativeTime` without `{ coarseHour }`. Nothing in the Workspace uses the hook. **Privacy item; do it early.** Grep the rest of `src/workspace` for other relative times shown to anonymous viewers. | S–M |
| F14 | LoRa: read-only transparent-mode row | `LoRaConfigSection.tsx:75-78,656-673` (`deviceConfig.lora.transparentMode`). | `src/workspace/settings/LoraCategory.tsx`, which already reads `useSharedDeviceConfig`. Classic's transparent-mode banner (`AppBanners.tsx:177`) has no Workspace counterpart either: ask whether to add it. | S |
| F15 | Security digest preview | `SecurityDigestPreview.tsx` via `useSecurityDigest().loadPreview` (`POST /api/security/digest/preview`). | `DigestCard` in `src/workspace/tools/SecurityPage.tsx` (~545), which already uses `useSecurityDigest`. The preview sends nothing ("Send now" posts to Apprise, not the mesh). | S |
| F16 | "Include replies" (unread counts) | `DashboardSidebar.tsx` toggles `unreadIncludeReplies` (`POST /api/user/map-preferences`; read via `/api/messages/unread-by-source?includeReplies=`). | No obvious toggle host; nearest is You › Preferences (`src/workspace/you/preferences/prefFields.ts`). The query side is `src/workspace/shell/useWorkspaceSources.ts:32` (`useUnreadBySource` without `includeReplies`). | S–M |
| F17 | Per-source settings for anonymous viewers (#5156) | `AnonMqttConsentSection.tsx` (`anonHideMqttNoConsent`, per source, `/api/settings?sourceId=`). | A per-source category in `src/workspace/settings/categories.ts`. Also missing: the global public-instance switches (`publicInstanceModeEnabled` and the hide/round keys, `SettingsTab.tsx` ~2466; `constants/settings.ts` ~1072). `server/SecurityPrivacyPage.tsx` has none. **Privacy item.** | M |
| F18 | Mark all as Read scrolling the open chat | Reference: `src/workspace/chat/ChannelThread.tsx:256-266` (`MarkAllReadButton` `onMarked`). Classic MeshCore uses a `scrollToNewestSignal` counter prop (`MeshCoreChannelsView.tsx`, `MeshCoreRoomsView.tsx`). | DM inbox: `/dms` and `/dm/:nodeId` are separate routes, so no DM is open while the inbox shows. **Likely nothing to do; confirm and close.** MeshCore: `MeshCoreSidebar.tsx` `markAllChannels` (158) and `markAllRooms` (163) are menu items calling `markManyRead`; the open thread is a sibling (`MeshCoreScreen.tsx` → `MeshCoreThread.tsx`, `listRef` ~155). Add a signal through `MeshCoreScreen`. The sidebar also lacks a MeshCore DM mark-all, which Classic has (`MeshCoreDirectMessagesView.tsx:682`). | S–M |

### Sends on the mesh: mesh-impact review first

For each, write the airtime and spam answers (CLAUDE.md checklist) and get the owner's decision before coding.

| # | Feature | Classic today | Workspace host | Notes |
|---|---|---|---|---|
| S1 | Send over MQTT with no radio (#4305) | `useMeshtasticMessageActions.ts:81-85` posts to `POST /api/sources/:id/mqtt/native/send` on `mqtt_bridge`/`mqtt_broker` sources (`mqttNativeRoutes.ts`, `mqttNativeSendService.ts`). Classic gates the composer with `useMqttNativeSendStatus` (`App.tsx` ~365-372: read-only unless native send is enabled). Config UI: `MqttNativeSendSection.tsx` (`SettingsTab.tsx` ~3262). A NodeInfo scheduler runs with it (`mqttNativeNodeInfoScheduler.ts`). | The Workspace chat already calls `useMeshtasticMessageActions` (`chat/useChatRuntime.ts:67`), so the send route is wired. Only the read-only gate blocks it: `isMqtt` in `ChannelThread.tsx:124` (+ `canSend` ~219, ReadOnlyNote ~392) and in `DmConversation.tsx` (~106, ~187, ~325). Replace `isMqtt` with Classic's `isMqtt && !mqttNativeEnabled`. Host for the config section: none yet (`MqttBridgeCategory.tsx` covers `mqtt_bridge` only). | Publishes to the broker as a virtual node. The NodeInfo scheduler is a timer: check the "does a save reset it" rule. Enabling it is already possible from Classic; the question is only the Workspace send UI. |
| S2 | Composer in Overview › Messages | `UnifiedMessagesPage.tsx` + `components/unified/UnifiedSendComposer.tsx`; requests in `src/pages/unifiedSendRequest.ts` (Meshtastic, MQTT-native and MeshCore send routes, MeshCore reaction); row actions `unifiedRowActions.ts`; eligibility `unifiedSendEligibility.ts` (server). Delivery state `MessageStatusIndicator`, automation badge `msg.isAutomation`. | `src/workspace/overview/OverviewMessages.tsx` (header says no composer, reactions don't send; `READ_ONLY` action context ~51). Rows render through `chat/MessageRowD.tsx`, which has no delivery state or automation badge. | Sends on radio, MQTT or MeshCore, by chosen source. Reuse `unifiedSendRequest.ts` and the server eligibility. Delivery state and the automation badge are display-only and can go first. |
| S3 | MeshCore remote OTA in the console | `MeshCoreFirmwareUpdateSection.tsx` in `MeshCoreRemoteConsole.tsx` (~375-380): `requestConfirm('start ota')`; `GET .../meshcore/admin/firmware/latest?role=`, `POST .../admin/cli`. Reply parser `meshcoreOtaReply.ts`. | `src/workspace/meshcore/remote/RepeaterConsoleCategory.tsx` (uses `CliConsoleBody` and `ConfirmSheet`). Read `docs/internal/dev-notes/MESHCORE_REMOTE_ADMIN.md` first. | Sends `start ota` to a remote node. Typed confirm as Classic; no Enter submit. |
| S4 | MeshCore composer "+" menu: share a contact (#6370) | `MeshCoreMessageStream.tsx` (~790-810) builds `insertMenuItems` (Share contact, Share my contact info) → `ComposeInsertMenu.tsx`; picker `MeshCoreShareContactPicker.tsx`, token builder `meshcoreContactShare.ts`, import `MeshCoreContactTokenModal.tsx`. No API. | `src/workspace/chat/Composer.tsx` (~141-161) has a "+" with only "Insert image"; add an `insertMenuItems` pass-through. Used by `meshcore/MeshCoreChannelThread.tsx` and `RoomPosts.tsx`. | Only inserts text; the user's Send transmits it, as any message. Probably needs only a short note, not a full review. |
| S5 | Telemetry widget node picker | `TelemetryWidgetPicker.tsx` (#6599) from `AddWidgetModal.tsx`; reads `/api/telemetry/:id`, `/api/nodes`, `/api/sources/:id/meshcore/nodes`. An optional "ask the node" step posts `/api/telemetry/request` or runs the MeshCore cascade (`dataSources.ts:148,269`). | `AddWidgetSheet` in `src/workspace/dashboard/EditControls.tsx` (~131-135), used by `DeviceDashboard.tsx:372`; today it explains how to star a chart on a node page. | The picker itself is read-only; only the optional request step transmits. Ask whether to include that step. |
| S6 | Reticulum: start a conversation (#6710) | `ReticulumPage.tsx:120-124` passes `startConversation` to Destinations, gated on `canSend`. | `src/workspace/reticulum/DestinationPanel.tsx` (Copy and Favourite only, ~95-112): link to `/source/:id/dm/:hash`; `LxmfThread` already sends. | Opening a thread sends nothing; sending a message does, as today. Short note only. |

## Suggested order

1. **Part 1:** K6 (one-line Classic fix), K3 and K5 (owner's calls), K1, then K2 and K4.
2. **Privacy first in part 2:** F13 and F17, since anonymous viewers may see more in the Workspace than in Classic. Check that before anything cosmetic.
3. **Small display and settings items**, one PR per area:
   - Server: F1, F2, F15.
   - Node page: F11, F12, F14.
   - Reticulum: F5–F9.
   - Devices: F10.
   - Chat: F16, F18.
4. **Reports and coverage:** F3, F4.
5. **The sending items, each after its mesh-impact note:** S4, S6, S5, S3, then S1 and S2, the two new send paths, which also need the owner's design call.

## Open questions for the owner

- K2: which Back guard (beforeunload, popstate, or a data router)?
- K3: keep Enter disabled in the ACL manager, or add Enter with a confirm?
- K5: when does the Workspace leave preview, so the `workspace.*` exclusion can go?
- F14: add Classic's transparent-mode banner to the Workspace too?
- F17: the global public-instance switches are missing from the Workspace as well. Include them in this item?
- S1/S2: the Workspace design so far adds no new send path; this needs a decision.
- S5: include the picker's optional "ask the node" request step?
