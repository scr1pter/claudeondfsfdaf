# Map: today's composer (for the Signature rebuild)

Status: read-only map of the code on branch `redesign` (same commit as `origin/main`, 2fb72ad6a), written 2026-12-08.
Paths are relative to the repo root. Line numbers are from that commit; re-check with `grep -n` before editing, because
`components/prompt-input.tsx` is 3128 lines and moves often.

Spec references: SIG = `docs/vector/design/signature/specs/1-concept.md`, BLEND = `2-blend.md` (4.3 box, 4.4 chips row,
4.5 popover, 4.6 docks), SCREENS = `3-screens.md`, PLACES = `4-places.md`, MAP = `5-app-map.md`. Board = `canvas/Chat.dc.html`
(the composer script is at lines 1985-2180).

Owner rulings that touch the composer: the new-session screen follows the boards (Chat view=new); no Deploy screen;
fewer controls, never clutter; chips are one row at every width (BLEND 4.4, owner 2026-11-11).

---

## 1. File map

| What | File | Size |
| --- | --- | --- |
| The composer component (all chips, menus, keys, editor, submit wiring) | `packages/app/src/components/prompt-input.tsx` | 3128 lines |
| Send, queue, stop, shell, slash-command execution, request building | `packages/app/src/components/prompt-input/submit.ts` | 1536 |
| "/" and "@" popover view | `packages/app/src/components/prompt-input/slash-popover.tsx` | 464 |
| Editor DOM helpers (pills, caret, parse) | `packages/app/src/components/prompt-input/editor-dom.ts` | 324 |
| Attachments (file picker, paste, drop, thumbs) | `packages/app/src/components/prompt-input/attachments.ts`, `files.ts`, `image-processing.ts`, `paste.ts` | |
| Attachment views | `components/prompt-input/image-attachments.tsx`, `context-items.tsx`, `drag-overlay.tsx`, `remember-chips.tsx` | |
| Remember rules (document kinds, offers, paste chip) | `components/prompt-input/remember.ts` | 203 |
| History (Up/Down recall) | `components/prompt-input/history.ts` | 262 |
| Transient store (popover, shell mode, history index, drag type) | `components/prompt-input/transient-state.ts` | 43 |
| Placeholder rules | `components/prompt-input/placeholder.ts` | 15 |
| First-run "connect a model" card | `components/prompt-input/free-model-start.tsx` | 114 |
| Prompt text/parts/context store | `packages/app/src/context/prompt.tsx` | 401 |
| Model list, recents, visibility, per-model effort memory | `packages/app/src/context/models.tsx` | 123 |
| Selected agent/model/variant per session or draft | `packages/app/src/context/local.tsx` (`agent` 221-270, `model` 359-465) | 510 |
| Plan mode flag (in memory) | `packages/app/src/context/plan-mode.tsx`, `plan-mode-scope.ts` | 37 |
| Effort labels, descriptions, cycling | `packages/app/src/context/model-variant.ts` | 145 |
| Speed modes (Normal, Quick, Fast, Deep research), research chips data | `packages/app/src/features/research/research-model.ts` | |
| Auto-accept (Full access) | `packages/app/src/context/permission.tsx` (`toggleAutoAccept` 280, `toggleAutoAcceptDirectory` 287) | |
| Composer controls bundle (`PromptInputControls`) and project controls | `packages/app/src/pages/session/composer/session-composer-controls.ts` | 157 |
| Docks above the composer and the region wrapper | `packages/app/src/pages/session/composer/session-composer-region.tsx` + `session-*-dock.tsx` | |
| Composer-level commands (model, effort, agent) | `packages/app/src/pages/session/use-composer-commands.tsx` | |
| Model picker (dialog and popover) | `packages/app/src/components/dialog-select-model.tsx` (`ModelSelectorPopoverV2` 353, `DialogSelectModelV2` 609), `utils/provider-brand.ts` (`buildModelSections` 321) | 804 |
| Project picker, workspace picker (new session only) | `components/prompt-project-selector.tsx` (614), `components/prompt-workspace-selector.tsx` (108) | |
| Vector Local pill and popover | `features/local/status-pill.tsx`, `egress-popover.tsx` | |
| Cloud computer button and bar | `features/cloud/hosted/hosted-composer.tsx` (`HostedBar` 216, `HostedRunButton` 465, `DialogRunOnCloudComputer` 497) | 814 |
| Dictation | `services/dictation.ts`, `components/dictation-indicator.tsx` (+ `.css`) | |
| Styling the box (all `!important` overrides) | `packages/app/src/vector-premium.css` 1463-1500, 1774-1790, 2150-2190, 3599-3625; `packages/app/src/index.css` 12-120 (effort track), 160-245 (box, density) | |

(Every `packages/app/src/...` path above is also written `components/...` etc. relative to `packages/app/src` where the
column makes that obvious.)

---

## 2. Who mounts the composer

`PromptInput` (named export of `components/prompt-input.tsx`) is mounted in three places, plus one sibling composer that
does not use it.

| Mount | File:line | Notes |
| --- | --- | --- |
| New-session page | `pages/new-session.tsx:131` (`variant="new-session"`) | Passes `toolbar` (the "Choose a repository" button when no project is open, lines 142-146). Renders `PromptProjectSelector` and, only when `VITE_VECTOR_CHANNEL !== "prod"` (line 28, `showWorkspaceBar`), `PromptWorkspaceSelector` in a row UNDER the composer (lines 150-182). |
| Session page | `pages/session.tsx:2168` (inside `SessionComposerRegion`, `promptInput` prop) | Passes `shouldQueue`, `queueWhileBlocked`, `onQueue`, `onAbort`, `onSubmit`, `autoSubmit`. Controls built at `pages/session.tsx:497` with `createPromptInputController`. |
| Codespace side panel agent | `pages/session/session-side-panel.tsx:3346` | Same component with `class="vector-editor-agent-composer !min-h-[104px] ..."`. Its narrow layout is pure CSS in `vector-premium.css` 2150-2190, which selects by DOM position (`> div:last-child > div:first-child`) and `data-action` names. A restructure breaks it. |
| Sibling (not `PromptInput`) | `features/agents/external-agent-composer.tsx` (117 lines), mounted at `pages/layout-new.tsx:3948` | Plain textarea + model chip (`ModelSelectorPopoverV2`, `fixedCatalog`) + send/stop. This is the "installed coding agent" composer (MAP: AgentDashboard view=agent). It must adopt the same chip row visual but has no mode/effort/speed. |
| Stories | `components/prompt-input.stories.tsx:70,149` | `newLayoutDesigns: true`. |

### 2.1 Props (`PromptInputProps`, prompt-input.tsx:221-246)

`class`, `variant` ("dock" | "new-session"), `state` (a `usePrompt()` result; default `usePrompt()`), `history`, `submission`
(inject `abort`/`handleSubmit`, used by tests), `controls`, `ref` (editor element), `newSessionWorktree`,
`onNewSessionWorktreeReset`, `shouldQueue(alternate)`, `queueWhileBlocked()`, `onQueue(draft)`, `onAbort`, `onSubmit`,
`toolbar` (JSX rendered in the in-box row between the agent chip and the model chip), `autoSubmit` + `onAutoSubmit`.

### 2.2 `PromptInputControls` (prompt-input.tsx:150-181), built by `createPromptInputController`

- `agents`: `available`, `options` (names for the chip), `current`, `loading`, `visible` (= `settings.visibility.customAgents()`), `select` (= `local.agent.set`).
- `model`: `selection` (= `useLocal().model`), `paid` (any paid provider), `loading`.
- `session`: `id`, `tabs`, `reviewPanel`.
- `newLayoutDesigns`: always `true`, because `context/settings.tsx:331` is `createMemo(() => true)`. **The `<Match when>` fallback branch at prompt-input.tsx 2503-2853 (the old "tray under the box" layout) is dead code today.** Signature can delete it, along with `DockTray`, `shell()` spring and the legacy `Select`-based chips.

---

## 3. Box structure (live branch, prompt-input.tsx 2019-2500)

Root: `<div class="relative size-full flex flex-col gap-0">` (line 2018). Children, top to bottom:

1. `PromptPopover` ("/" and "@" list), `absolute inset-x-0 -top-2 -translate-y-full`, so it floats 8 px above the ROOT's top edge (2020-2036).
2. `FreeModelStart` card when `needsModel()` (no connected provider; 1671, 2037-2039).
3. Delegation chip (`showDelegationChip`, 616-630, 2040-2066).
4. Model recommendation chip (`showRecommendationChip`, 667-683, 2067-2091).
5. `HostedBar` (cloud computer bar; 2092).
6. `<DockShellForm data-component="session-new-composer" | "session-composer">` (2096). Classes: `group/prompt-input flex min-h-[96px] w-full flex-col rounded-[34px]` and a dashed border while a drag is over (`store.draggingType !== null`). CSS then overrides min-height, radius, border, background with `!important` (see section 9). Inside, in order:
   1. `PromptDragOverlay` (2105-2112).
   2. `PromptContextItems` (file-comment chips; 2113-2125).
   3. `PromptImageAttachments` (thumbs; 2126-2134).
   4. `rememberChips()` (`PromptRemember`; 1571, 2135).
   5. Editor block (2136-2178): wrapper `relative min-h-[52px]` whose `onMouseDown` focuses the editor unless the target is inside `[data-action^="prompt-"]`; scroll container `max-h-[180px] overflow-y-auto no-scrollbar` (ref `scrollRef`); the contenteditable `div[data-component="prompt-input"][role=textbox]` (padding `px-4 pt-4 pb-2`, 15 px / leading-5, mono in shell mode); a placeholder overlay `div[data-component="session-new-design-text"|"session-composer-text"]` hidden when `prompt.dirty()`.
   6. `ResearchChips` when `researching()` (2180-2189).
   7. **The control row** (2191): `mt-auto flex min-w-0 items-center gap-1 pr-2 pb-2 pl-3`. This is "pickers inside the box", the opposite of Signature's default. Left group `flex min-w-0 items-center gap-1`, `flex-1` unless dictating (`shrink-0` then), holding in order: hidden file input, agent chip, `props.toolbar`, model chip, Mode chip, Effort chip, Speed chip, Local pill. Then right-hand siblings in order: mic (or the dictation pill), `HostedRunButton`, attach, `StopMenu`, send/stop.
7. After the form: training notice (`trainingLabel`, 2858-2863) and Hands reader note (`readerNote`, 2865-2870), both `px-3 pt-2 text-12-regular` (2859, 2866).

What lives OUTSIDE the box, in the page, today: the project chip, the Local/New workspace chip and a read-only branch label (new-session only, `pages/new-session.tsx:150-182`), the docks (`SessionComposerRegion`), and the cloud bar (inside root, above the form).

The box is 28 px chips (`ButtonV2 size="normal"`: height 28, padding 0 11, 13 px text; `packages/ui/src/v2/components/button-v2.css:36`) at 13 px; Signature chips are 24 tall at 12 px, so the chip primitive must be new.

---

## 4. Controls: every chip and button

State source legend: **local** = `useLocal()` (`context/local.tsx`), **comp** = closure state inside `PromptInput`, **perm** = `usePermission()`, **plan** = `usePlanMode()`, **sync** = `useSync()` engine data.

| Control | `data-action` | File:line | Shown when | State source | Handler |
| --- | --- | --- | --- | --- | --- |
| Agent chip | `prompt-agent` | `ComposerAgentControl` 3023-3053; used 2200-2202 | `controls.agents.visible && options.length > 0` (2005) | `controls.agents.current/options` (= `local.agent`) | `controls.agents.select(name)` then `restoreFocus()` (2006-2018). Fades in `shell()`-mode via `style={control()}`. |
| Model chip | `prompt-model` | `ComposerModelControl` 3055-3107; state 1982-2003; used 2204 | `!providersLoading()` | `controls.model.selection.current()` (= `local.model`) | `command.trigger("model.choose")` then `restoreFocus` (1998-2002) |
| Mode (access) chip | `prompt-mode` | 2205-2253 | always (also in shell mode) | `composerMode` memo 1636 from `plan.enabled()` and `accepting()` 1622 | `setComposerMode` 1639-1650 |
| Effort chip | `prompt-model-variant` (wrapper `data-component="prompt-variant-control"`) | 2255-2351 | `!providersLoading() && store.mode !== "shell" && variant.list().length > 0` (1619) | `local.model.variant.current()/list()/set()` | `selectEffortIndex` 1613-1616; cycle by `command` `model.variant.cycle` |
| Speed chip ("Mode" in today's copy) | `prompt-execution-mode` | 2354-2416 | `store.mode !== "shell"` | `executionMode` memo 699 over `pickedModes` store 689 | `setExecutionMode` 709 |
| Vector Local pill | `prompt-local-pill` | `features/local/status-pill.tsx:55-98`; used 2417-2423 | `useLocalStatus().status()?.policy.enabled` and not shell | `localMode = useLocalStatus()` 692 | opens `EgressPopover` |
| Mic / dictation | `prompt-mic` | 2425-2449; logic 516-577 | `micAvailable()` = `dictationAvailable()` (531) | signals `listening`, `transcribing`, `recordingLevel` | `startVoiceInput` 537 |
| Cloud computer button | `prompt-hosted` | `HostedRunButton` `hosted-composer.tsx:465-488`; used 2452 | `cloudComputer.shown()` (desktop `platform.hosted` and plan lists `computer`) | `useHostedComputer` 291 | opens `DialogRunOnCloudComputer` with `delegationPromptText()` |
| Attach | `prompt-attach` | 2453-2471 | always | none | `fileInputRef?.click()` (see section 7: it does NOT use `pick()`) |
| Stop menu | `prompt-stop-menu` | `StopMenu` 2879-2908; used 2472-2477 | `stopping() && helpers().count > 0` | `helpers` memo 473 | `abort(scope)` |
| Send / Queue / Stop | `prompt-submit` | 2478-2499 | always (disabled when idle and blank) | `blank`, `working`, `queueing`, `stopping` memos 451-470 | form `onSubmit={handleSubmit}`; Stop = `abort()` through submit |
| Research chips (Depth, Sources, cap) | `data-slot="research-chip"` in `data-component="research-chips"` | `ResearchChips` 2912-2946, `ResearchChip` 2948-2996 | `researching()` (725) | `researchDepth` 726, `researchScope` 727 signals | `setResearchDepth`, `setResearchScope` |
| Project chip | `prompt-project` | `components/prompt-project-selector.tsx` (trigger ~329, add button 294-325) | New-session only; rendered by the PAGE, not by `PromptInput` | `createPromptProjectController` + `createPromptProjectControls` | `controls.select`, `add`, `clone` |
| Workspace chip ("Local" / "New workspace" / name) | none | `components/prompt-workspace-selector.tsx:31-108` | New-session, non-prod channel only | page store `worktree` (`pages/new-session.tsx:63-70`) | `onChange` |
| Branch label | none | same file 94-104 | New-session, non-prod; read-only text | `serverSync().child(root)[0].vcs.branch` | none (no menu) |

There is no host/target chip in today's composer. "Host" today means: the active server (sidebar / server picker, `context/server.tsx`), and the cloud computer button above. Nothing in the composer says "This Mac".

There is no Codium usage ring in today's composer. Plan usage is read in `components/workspace-navigation.tsx:127-160` (sidebar account chip) and `components/settings-vector-codium.tsx` via `platform.vectorAccount.codium()`.

There is no separate "attach on the left" slot; today's attach button is on the right between mic/cloud and Send.

### 4.1 Mode chip (access level): prompt-input.tsx 1622-1670, 2205-2253

- Label from `COMPOSER_MODES` (1651-1665): `Manual` ("Ask before editing files or running commands", dot `#8a8595`), `Plan` ("Plan and explain only — no file changes", `#9b6cff`), `Full access` ("Edit files, run commands, and use the browser without asking", `#e6a15c`).
- State is derived, never stored: `composerMode = planMode.enabled() ? "plan" : accepting() ? "full" : "manual"` (1636). `accepting()` = `permission.isAutoAccepting(sessionID, directory)` (session) or `permission.isAutoAcceptingDirectory(directory)` (new session) (1622-1628).
- `setComposerMode`: plan = `setFullAccess(false)` + `planMode.setEnabled(true)`; full = `planMode.setEnabled(false)` + `setFullAccess(true)`; manual = both off. `setFullAccess` calls `permission.toggleAutoAccept(id, dir)` or `toggleAutoAcceptDirectory(dir)` only when the value changes (1630-1635).
- Plan mode is in-memory only and resets when the route scope changes (`context/plan-mode.tsx:20-28`, `plan-mode-scope.ts`); Full access persists through `context/permission.tsx`.
- Submit reads both: `isPlanMode = planMode.enabled()` (`submit.ts:951`), `autoAccept` input (`submit.ts:723`, used at 1178 only for a NEW session and not in plan mode).
- Menu: `MenuV2` placement `top-start`, content `div.w-[266px].p-1` (BLEND says 248), heading "Mode" (11 px), rows with 8 px dot, label 13 px weight 500, description 11 px, check on the current row. Same heading "Mode" is used by the Speed menu (BLEND open decision 3).
- No tooltip.

### 4.2 Effort chip: prompt-input.tsx 1597-1619, 2255-2351; `context/model-variant.ts`

- `variants = ["default", ...local.model.variant.list()]` (1597). `variant.list()` = `visibleModelVariants(Object.keys(model.variants))` grouped into Light (low/minimal), Balanced (medium), Extra (high), Max (max/xhigh/ultra) (`model-variant.ts:73-91`). A model with no variants hides the chip.
- Label text = `modelVariantLabel(variant.current())`: Default (also "none"), Light, Balanced, Extra, Max (`model-variant.ts:29-70`). Description strings in the same file match BLEND 4.4.
- Max styling: chip text `#c9b2ff` + text-shadow when `isMaxEffort()` (1617); the menu value and description card also tint.
- Menu (`MenuV2` `top-start`, `w-[248px] px-3 py-2.5`): header "Effort" + value; a `.vector-effort-track` (CSS at `index.css:12-120`) wrapping a native `<input type="range" class="vector-effort-input" aria-label="Model effort">`, min 0, max `variants.length - 1`, `onInput` -> `selectEffortIndex` -> `variant.set(value === "default" ? undefined : value)`; end captions; description card. Track variables `--vector-effort-progress/fill/steps/t` are computed in 1603-1612 and set inline at 2310-2312. **The track is a continuous slider with a thumb, not BLEND's five discrete segments; the Signature build needs a new segmented control that still writes through `selectEffortIndex`.**
- Tooltip (`TooltipV2`, 2262-2279): label, description, "Cycle thinking effort" + keys of `model.variant.cycle`.
- Persistence: `local.model.variant.set` writes the session/draft state in `local.tsx` (`write`, 325-345) AND the per-model memory `models.variant.set` (`context/models.tsx:87-98`, persisted `Persist.global("model")`).
- e2e pins it: `e2e/regression/prompt-thinking-level.spec.ts:57-78` (opens `[data-action="prompt-model-variant"]`, expects `role=slider name="Model effort"` and chip text "Extra").

### 4.3 Speed chip: research-model.ts 33-72, prompt-input.tsx 686-724, 2354-2416

- `Mode = "normal" | "quick" | "fast" | "research"`; `MODES` list (`research-model.ts:37-55`) with labels Normal, Quick, Fast, Deep research (Preview pill), their descriptions and dots (`#8a8595`, `#70c7b1`, `#9b6cff`, `#6ea8fe`). These match BLEND 4.4 item 5 word for word.
- Menu contents come from `modes()` = `modesFor(hosted !== undefined, hasResearch(sync().data.agent))`: Fast is removed when the model runs on a server someone hosts (`localMode`/`hosted()`, `local.model.hosted()`); Deep research only when the engine lists the `research` agent.
- State: `pickedModes` (in-memory store keyed by `modeKey()` = session id or `new:<directory>`, 689-690). Default for an existing session = `stickyMode(messages)` (research if the last user message went to the research agent); for a new session = `rememberedMode(browserStorage(), directory)` (localStorage key `vector.research.mode.v1:<dir>`; only "research" is remembered) (699-708). `setExecutionMode` stores both (709-712). A mode picked on the new-session composer is copied to the session when it gets its id (713-723).
- `sendMode(chosen, hosted)` turns Fast into Normal on a hosted model (`research-model.ts:81`). Submit sends `fast` -> `executionMode: "fast"`, `quick` -> agent "quick" + size "chat", `research` -> agent `research` + size from Depth + scope (`submit.ts:1049-1060, 1145-1150, 1295-1304`).
- Chip classes: `max-w-[116px]` (148 for research); colours: fast `#c9b2ff` + glow, quick `#9ce0cf`, research `#a9c8ff` (2358-2362). Hidden in shell mode.
- Menu `w-[286px]` (BLEND says 268).
- Research mode also changes: placeholder to "What should Vector research?" (`RESEARCH_PLACEHOLDER`, used 737-748, 1947-1952); shows `ResearchChips` row INSIDE the box under the editor; blocks `@Hands` pills (`submit.ts:984-996`).

### 4.4 Model chip and picker

- Chip text: `pickerModelName(current)` (keeps "(free)") or "Select model" (1955-1960). Provider mark `ProviderIcon` at `opacity-40`, 100% on hover (3109-3120; BLEND wants 70%).
- Tooltip: "Choose model" + `⌘'` keys, plus " · May train on your prompts" for free models (`freeModelTrainingLabel`, 1961-1967).
- A free model labelled "May train" also gets a quiet line UNDER the composer (`trainingLabel`, 1968-1973 and 2858-2863; BLEND 4.4 "Under the chips").
- Click runs `command.trigger("model.choose")`, which (`use-composer-commands.tsx:35-50`) lazily imports and shows `DialogSelectModelV2` as a **dialog** (large size, search field on top, sections "Recently used"/"Current model" (3 max, `RECENT_SECTION_LIMIT`), "Free models inside of Vector", then one collapsible section per provider ordered by popularity, "Off in Vector Local" group, footer row "Connect provider"). Selecting calls `model.set({providerID, modelID}, {recent: true})`; a locked Codium model opens Change plan instead (`pickModel`, `utils/provider-brand.ts:285`).
- **A popover version of the same picker already exists**: `ModelSelectorPopoverV2` (`dialog-select-model.tsx:353`) with props `model` (any `ModelSelectorModelState`: `list`, `visible`, `current`, `set`, optional `recent`), `triggerAs`, `triggerProps`, `children` (trigger content), `fixedCatalog`, `onClose`. It is used by Settings > VectorScope, the parallel-launcher dialog (`pages/layout-new.tsx:4729, 5776`) and `external-agent-composer.tsx:58`. Its open state is internal (`createStore({open,...})`, line ~370), so ⌘' (`model.choose`) cannot open it today.
- "Manage models" lives at command `model.manage` (`use-composer-commands.tsx:53-58`, `DialogManageModelsV2`).
- Auto model routing and the recommendation chip (see 4.9) are separate from the chip.

### 4.5 Agent chip: 3023-3053

`Select` with `sliders` glyph, `max-w-[175px]`, tooltip "Cycle agent" + keys of `agent.cycle`. The list is `local.agent.list()` which excludes subagents, hidden agents and `research` (`local.tsx:84-86`). Only shown when Settings > "Show custom agents" is on and there are options. BLEND 4.4 item 1 keeps it.

### 4.6 Vector Local pill: `features/local/status-pill.tsx`

`MenuV2` trigger `ButtonV2 ghost-muted`, `data-action="prompt-local-pill"`, text from `pillText(policy, remote)`, optional lock glyph and a `data-slot="local-pill-dot"` when a change is held. Menu = `EgressPopover` (session counters, "What Vector sent" log dialog, "What Vector Local covers" dialog, Settings > local). It also shows a toast when the engine reports `local.blocked`. MAP row "Composer / Vector Local pill" says Signature moves this to a lock badge on the host chip; the status hook is `useLocalStatus()` (`features/local/use-local.ts`), shared, so the badge can read it without forking.

### 4.7 Cloud computer: `features/cloud/hosted/hosted-composer.tsx`

- `useHostedComputer(sessionID)` (120-212): `shown()` (desktop `platform.hosted` and the Codium plan lists `computer`), `overnight()`, `status()`, `live()`, `kept()`, `request()`, `refresh()`. One shared poller for the window (15 s live, 60 s idle).
- `HostedBar` (216-455): one card per live cloud session: Watch, Take over, Open control, Give back, Files, Stop (confirm "Stop now"), "Done by Morning: jobs and reports" link; a quiet "kept files" card after a plan ends.
- `HostedRunButton` (465-488): the monitor glyph; title/aria = `COMPOSER_ACTION` ("Run on my cloud computer"). Opens `DialogRunOnCloudComputer` (497-670) with the composer's current text as the job prompt: tabs Start now / Done by Morning, size, minutes, ceiling estimate, criteria, deliver-by. BLEND 4.4 replaces this button with "Move to Cloud computer…" in the host menu; PLACES moves the Done by Morning form to the command palette.

### 4.8 Mic and dictation: 516-577, 2425-2449; `services/dictation.ts`; `components/dictation-indicator.tsx`

- Available when `window.api` (desktop) or a browser `SpeechRecognition` exists (`dictationAvailable`, `dictation.ts:86`).
- Click starts recording (`startVoiceInput`); while `listening` or `transcribing` the mic button is replaced by `DictationIndicator` (waveform of 32 bars, timer "m:ss", stop square; `role=status`, aria "Recording, m:ss"; stop button disabled while transcribing; spinner). The left group switches from `flex-1` to `shrink-0` (2195-2198).
- Desktop: native recording, on-device Whisper, hard cap 30 s (`MAX_RECORDING_MS`, `dictation.ts:100, 253`), toast "Listening / Tap the microphone again when you are finished." (556-558). The result is appended to the prompt at the end with `appendPromptText` (522-529), editor re-focused.
- Errors go to a toast titled "Dictation". `vector-premium.css:1786` colours the mic red only when `aria-label="Listening"`, but the live button never has that label (its label is always "Dictate prompt"), so that rule is dead.
- `dictation-indicator.css:124` has a `max-width: 700px` media query (viewport, not composer width).

### 4.9 Chips and cards ABOVE the box (inside `PromptInput` root)

- Delegation suggestion (616-630, 2040-2066): shown when text matches `detectParallelIntent`, not dismissed for this exact text. "Delegate" dispatches `window` event `vector:delegate-parallel` with `{missions}`. Copy: "Looks like {n} independent tasks — delegate to parallel agents?". Matches BLEND 4.6 item 7.
- Model recommendation (634-683, 2067-2091): `recommendModel(outcomes, categorizeTask(text), 3, models)`; copy in 2080-2084; "Use" calls `selection.set({providerID, modelID, variant}, {recent:true})`. Matches BLEND 4.6 item 8 (the "· n/N priced" fragment is shown unconditionally today; BLEND hides it on Codium).
- `FreeModelStart` (first-run, `needsModel()`): `<section data-component="free-model-start">` with title/subline/"Connect" (i18n `freeModels.start.*`); the nudge counter makes it re-focus when a send had no model.
- `HostedBar` as above.
- Docks (todo, follow-up queue, revert, interrupted, permission, question, working line) are NOT part of `PromptInput`: they are in `pages/session/composer/session-composer-region.tsx` and stack above it.
- While a permission or question request blocks the session, `promptAllowed` is false and the region does not render `PromptInput` at all, except for a Hands ask (`session-composer-state.ts:48-56`, `session-composer-region-controller.ts:308`). The composer unmounts and its in-memory state (`pickedModes`, research depth/scope, transient store) goes with it.
- Child (subagent) sessions replace the composer with the notice (`session-composer-region.tsx:~190-222`, `data-component="session-child-notice"` at 199), strings `session.child.notice`, `session.child.talk`, `session.child.backToParent`.

---

## 5. Send, Queue, Stop

`blank` (451) = no text, no image/document attachment, no comment chip. `working` = `sync().data.session_working(id)`.

| State | Icon | `disabled` | aria / tooltip | Action |
| --- | --- | --- | --- | --- |
| Idle, blank | `arrow-up` | yes | "Send" | none |
| Has content, idle or steering | `arrow-up` | no | "Send" + enter glyph | `handleSubmit` |
| Working, has content, will queue (`queueing()` 461-469) | `arrow-up` | no | "Queue" | `handleSubmit` -> `onQueue(draft)` (page's follow-up queue) |
| Working, blank (`stopping()` 458) | `stop` | no | "Stop" + `esc` | `handleSubmit` sees blank and calls `abort()` (`submit.ts:954-956`) |
| Shell mode | `arrow-undo-down` | as above | as above | runs `client.session.shell` (`submit.ts:271,1365`); always queues while a turn runs |
| Stopping with live helpers | adds the `StopMenu` chevron button | | "Choose what to stop" | rows "Stop the main turn" / "Stop including helpers (N)" |

- Steer vs Queue: `shouldQueue(alternate)` comes from the session page (`pages/session.tsx:1893-1909`): `queueEnabled` (`submit.ts:136-152`) = busy, not blocked, not a child session, and (`settings.general.followup === "queue"` or engine cannot steer) XOR `alternate` (Alt+Enter flips it for one message). Slash commands and shell input always queue (`queues()`, `submit.ts:154-161`).
- `abort(scope)` (`submit.ts:855`): scope defaults to `settings.general.stopScope()`; calls `onAbort` (page pauses the queue), cancels a pending send, else `client.session.abort`; shows a toast with "Stop all"/"Show tasks" when helpers remain.
- The submit button is `type="submit"` inside `DockShellForm`; `tabIndex -1` outside normal mode. Style today: 36 px (`size-9`), radius 8, gradient from `--v2-alpha-light-20`; CSS forces 38 px (`vector-premium.css:1779`). BLEND: 28 px, radius 8, 1 px `--vxs-hairline-strong`.
- "Move to background" and "Stop helpers" toasts live in `submit.ts` (871-882, 1497-1502).

---

## 6. "/" and "@" popovers

### 6.1 Trigger and state

- Parsed in `handleInput` (1329-1380): `@` opens when the text before the caret matches `/@(\S*)$/` (anywhere in the text); `/` opens only when the WHOLE text matches `/^\/(\S*)$/` (slash first, no space yet). Neither opens in shell mode. `store.popover` is `"at" | "slash" | null` in the transient store (`transient-state.ts`).
- Both lists use `useFilteredList` from `@vectordevai/ui/hooks` (`atOnInput`, `slashOnInput`, `atOnKeyDown`, `slashOnKeyDown`).
- Blur closes the popover (`handleBlur` 970). The popover's own `onMouseDown` calls `preventDefault` so clicking a row does not blur the editor.

### 6.2 "/" list (prompt-input.tsx 1203-1250, 1276-1302; `slash-popover.tsx`)

Rows = custom commands first (`sync().data.command`: engine commands, MCP prompts, skills, each with `source` "command" | "mcp" | "skill"), then built-ins (`command.options` that are enabled, have `slash`, and do not start with `suggested.`).

Built-in slash commands today, from `slash:` in the code (file:line):
`/model` (`use-composer-commands.tsx:50`, ⌘'), `/agent` (:70, ⌘.; hidden when custom agents are off), `/codespace`, `/browser` (toggle controlled browser), `/share`, `/new` (⇧⌘S), `/undo`, `/redo`, `/compact`, `/fork`, `/open` (⌘K ⌘P), `/context`, `/terminal` (ctrl+`), `/mcp` (⌘;), `/plugins`, `/workflow` (badge "workflow"; session page, only when the engine lists workflows) (all in `pages/session/use-session-commands.tsx`: 246, 265, 394, 409, 422, 430, 438, 446, 460, 478, 501, 583, 590, 769), and `/workspace` (`pages/layout.tsx:826`, git projects only). Several are `disabled` without a session (`!params.id`), which removes them from the list.
There is no `/review`, `/vectorscope` or `/cloud` built-in today; BLEND 4.5's mockup rows ("/review" [Skill], "/vectorscope" [Custom]) are examples of engine-provided custom commands.

Row rendering: button, `/trigger` 13 px, description 13 px muted, right side: a `Tag` badge ("workflow" for `/workflow`; "skill" / "mcp" / "custom" for custom commands whose `source !== "command"`) and `KeybindV2` keys. Active row `bg-v2-overlay-simple-overlay-hover`. Empty: i18n `prompt.popover.emptyCommands` "No matching commands". No row cap (the container scrolls, `max-h-80`).

Select (`handleSlashSelect` 1227-1247): custom -> inserts `/name ` into the editor (keeps image attachments); built-in -> clears the editor, resets the prompt to `DEFAULT_PROMPT` (+ images), `command.trigger(cmd.id, "slash")`.

### 6.3 "@" list (prompt-input.tsx 990-1202; `slash-popover.tsx` 72-290)

Group order (`sortGroupsBy` 1189-1198): **reference** (folder references from `sync().data.reference` not hidden; folder icon, "@name" + description), **agent** (subagents: `mode !== "primary"`, not hidden; sparkle-diamond mark), **computer** (Hands: the "@Hands" feature row first, then app rows, desktop only; company-denied apps dimmed and unselectable), **resource** (MCP resources), **recent** (open file tabs, active first), **file** (search results). No group headings are drawn. Empty query: all groups except file results. With a query: `files.searchFilesAndDirectories(query)` (one search per query, `fileSearch` cache 1141, 1165-1168), at most 3 app rows while files match. Only the first 10 rows render (`atFlat().slice(0, 10)`, slash-popover.tsx:112). Empty: "No matching results".

Select (`handleAtSelect` 1078-1133): inserts an inline pill into the contenteditable through `addPart` -> `createPill` (`editor-dom.ts:152`). Pills: file `@path` (`data-type=file`, class `text-syntax-property`), agent `@name` (`text-syntax-type`), Hands (`#a78bfa`). Colours at 2166-2169. A Hands pick also refreshes readiness and may open onboarding (1101-1109).

### 6.4 Placement

`PromptPopover` root (slash-popover.tsx:78-90): `absolute inset-x-0 -top-2 -translate-y-full`, `max-h-80`, `p-2`, `z-[70]`, radius 10, `bg-v2-background-bg-base`, `--v2-elevation-raised`; row radius 4. It is relative to the `PromptInput` root, so its width equals the composer root width and it sits above the delegation chips and cloud bar too. BLEND 4.5: padding 4, row 28 tall, radius 6, badge style, `--vxs-row-selected`.

---

## 7. Attachments

All routes end in `createPromptAttachments` (`attachments.ts`, wired at prompt-input.tsx 1483-1501) and put an `ImageAttachmentPart` (`context/prompt.tsx:48-62`, covers images, PDFs, text files, office files despite the name) into the prompt array. Files are NOT inline text pills; they render as thumbs above the editor.

| Route | Code | Notes |
| --- | --- | --- |
| Paperclip button | `onClick={() => fileInputRef?.click()}` (prompt-input.tsx:2459) | Opens the hidden `<input type=file multiple accept=ACCEPTED_FILE_TYPES>` (1582-1595). |
| `⌘U` | command `file.attach` (868-876) and `handleKeyDown` (1772-1778) -> `pick()` (837-850) | `pick` uses the desktop's native dialog `platform.openAttachmentPickerDialog` (`context/platform.tsx:234`) when it exists, else the hidden input. **The two routes differ**: the button never reaches the native dialog. Disabled outside normal mode. |
| Paste | `paste` 1503 -> `handlePaste` (`attachments.ts:131-173`) | Pasted files; caption text kept unless it only names the files (`pasteCaption`, `paste.ts:22`); desktop falls back to `platform.readClipboardImage`; plain text goes through `insertText` (manual insert for multi-line or 8000+ chars). Long prose (>= 4000 chars, reads as prose) triggers the "Remember this text" chip (`onProse`, `remember.ts` `PASTE_CHARS`). |
| Drag and drop | `createPromptAttachments` document listeners (`attachments.ts:232-262`) | `dragover` with Files -> `draggingType = "image"`, with text -> `"@mention"`; drop of `file:<path>` text inserts a file pill; dropped files attach. The overlay (`drag-overlay.tsx`) covers the box: "Drop images, PDFs, or text files here" / "Drop to @mention file". Ignored while a dialog is open. |
| @ mention of a file | section 6.3 | An inline pill, sent as a file part, not as an attachment. |
| File-comment context (from the review/file panes) | `prompt.context.add` (`context/prompt.tsx:262-270`), rendered by `PromptContextItems` | Not typed in the composer; chips 48 tall, 14-char names, `:12-20` range, comment line, remove button (aria "Remove file from context"). Click opens the comment (`openComment` 233-278). |

Accepted types: `constants/file-picker.ts` (images png/jpeg/gif/webp/avif/bmp/tiff/heic/heif/svg, PDF, docx/pptx/xlsx, `text/*`, json/yaml/toml/xml, many extensions). Real type is sniffed in `files.ts:attachmentMime`; unsupported -> toast "Unsupported attachment" (`prompt.toast.pasteUnsupported.*`). Images are resized/prepared by `image-processing.ts` (`prepareImageForModel`); failures toast "Image couldn't be prepared".

Display: `PromptImageAttachments` (`image-attachments.tsx`): 64 px thumbs (`size-16`), radius 6, filename overlay, remove button (aria "Remove attachment") visible on hover; non-image documents show a folder icon (BLEND: 48 px thumbs, radius 8). Clicking an image opens `ImagePreview` in a dialog (2127, dialog). `PromptRemember` (`remember-chips.tsx`): per document a "Remember <file>" toggle chip, office files forced to "Remember instead" with Undo, a "Remember instead / Send anyway" suggestion for big PDFs (probe via `client.memory.documents.probe`, 1539-1553) and the paste chip "Remember this text" with dismiss.

Send-time: `build-request-parts.ts` turns attachments, pills, context items into request parts. A model that cannot read images blocks a send with an image (`NO_VISION` toast for Vector Local, `supportsImageInput` for the Hands note).

---

## 8. Compaction and overflow today

There is no compaction logic. The behaviour comes from flex defaults plus per-chip `max-w` and `truncate`:

- Control row (2191): `flex min-w-0 items-center gap-1`, no wrap, no `overflow-hidden`. Left group `flex-1 min-w-0`. Chip caps: agent 175, model 220 (`max-w-[220px]`), Mode 150, Effort 160 (CSS: min 94, max 190 `!important`, `vector-premium.css:1774`), Speed 116 (148 research), Local pill 200 (`status-pill.tsx`). Labels `truncate`; chevrons always visible. Nothing is dropped, no fade, no dot-only state, no horizontal scroll. When the row cannot fit, the left group shrinks (labels ellipsise) and the right-hand buttons (36 px each) keep their size; with dictation the left group stops growing (`shrink-0`).
- Codespace panel (narrow): CSS caps in `vector-premium.css:2175-2190` (model 108, mode 74, effort 72, speed 72) and `overflow: hidden` on the left group (2158-2162).
- Box width: new-session content `max-w-[1120px]` (`pages/session/new-session-layout.ts:2`); session dock `md:max-w-200 md:mx-auto 2xl:max-w-[1000px]` (`session-composer-region.tsx:59`) plus `index.css:176-188` clamps `session-prompt-dock` to `min(var(--vector-chat-width-px, 1120px), 100vw - 190px)`. BLEND wants max 720 inside padding 0 32 16.
- Box height: editor `max-h-[180px]` scroll (`no-scrollbar`), box `min-height` forced to 116 / 104 / 86 / spacious by density attributes (`vector-premium.css:1466`, 3599; `index.css:192-200, 239-245`), radius forced to 20 / 8 / `--vector-radius-panel` (three competing `!important` rules; `[data-vector-session-route]` wins last for sessions). BLEND: radius 14, min 48 (below) or 84 (inside), 112/16 on new-session.
- `scroll-padding-bottom` and the 56 px `inset` constant (151-152) belong to the dead legacy branch; `scrollCursorIntoView` (303-343) still uses `inset` when the caret is near the bottom of the editor's scroll box.
- Media query only in dictation (`max-width: 700px`). The new-session page wraps the composer in `@container` but nothing reads it.

---

## 9. Keyboard shortcuts in and around the composer

In the editor (`handleKeyDown`, prompt-input.tsx 1771-1945):

| Keys | Effect | Line |
| --- | --- | --- |
| Enter | Submit (Send, Steer or Queue); ignored while IME composing or `event.repeat`; with a blank prompt while working it does nothing (Stop is Esc or the button) | 1922-1934 |
| Alt/Option+Enter | Same, but flips Steer/Queue for this message | 1933 |
| Shift+Enter | Insert newline (handled before the IME check) | 1848-1852 |
| Esc | In order: close popover; leave shell mode; abort the running turn; on macOS desktop blur the editor | 1807-1840 |
| `!` at caret 0 (normal mode, not Plan) | Enter shell mode | 1797-1805 |
| Backspace at caret 0 of an empty shell prompt | Leave shell mode | 1843-1847 |
| Up / Down | Prompt history (`history.ts`; Up only on an empty editor, Down at the end, or while browsing); separate histories for normal and shell; 100 entries, persisted globally | 1898-1919 |
| Tab, Up, Down, Enter, Ctrl+N, Ctrl+P (popover open) | Pick active / move / pick | 1861-1884 |
| Ctrl+G | Close popover, else abort a running turn | 1885-1897 |
| ⌘/Ctrl+U | Attach files (native dialog on desktop) | 1772-1778, 868-876 |

Registered commands (`command.register("prompt-input", ...)`, 868-897 and `use-composer-commands.tsx`):

| Keys | Command |
| --- | --- |
| ⌘U | `file.attach` |
| ⇧⌘X | `prompt.mode.shell` ("Terminal"; disabled in Plan mode) |
| ⇧⌘E | `prompt.mode.normal` ("Prompt") |
| ⌘' | `model.choose` (opens the picker dialog; also `/model`) |
| ⇧⌘D | `model.variant.cycle` (`local.model.variant.cycle`) |
| ⌘. / ⇧⌘. | `agent.cycle` / `agent.cycle.reverse` |
| ⇧⌘A | `permissions.autoaccept` (toggle Full access; `use-session-commands.tsx:596-604`) |
| Shift+Tab | Toggle Plan mode: a capture-phase window listener in `pages/layout-new.tsx:3639-3707` (`planMode.toggle()`), only from the composer or the page background. It does not touch Full access, while the Mode menu's Plan row turns Full access off first (see 4.1): a small divergence. |
| Esc (shell) | exits shell mode (editor handler) |

Hint copy for shell mode: i18n has `prompt.mode.shell.exit` "esc to exit" (`i18n/en.ts:260`) but nothing renders it in the live branch. In shell mode the live branch only switches the editor to mono, the placeholder to "Run a terminal command... {example}", the send glyph to `arrow-undo-down`, and fades the agent and model chips (`control()` spring 436-445 opacity 0, blur, `pointer-events: none`); Effort, Speed and the Local pill are removed; the Mode chip is untouched.

---

## 10. State ownership (where each value lives)

| Value | Owner | Persistence |
| --- | --- | --- |
| Prompt parts, cursor, context items | `usePrompt()` -> per-session/draft store (`context/prompt.tsx`) | Persisted (`Persist.serverScoped`/`draft`); survives reload |
| Popover, shell mode, history index, drag type | `createPromptInputTransientState` (`transient-state.ts`), reset when `prompt.capture()` identity changes | Memory |
| Agent, model, effort | `useLocal()` per session (`saved.session[id]`) or `draft` | Session choice persisted per server+workspace (`model-selection`); per-model last effort in `useModels()` (`Persist.global("model")`) |
| Mode (Manual/Plan/Full) | Derived from `plan.enabled()` + `permission.isAutoAccepting*` | Plan: memory; Full: `context/permission.tsx` store |
| Speed | `pickedModes` in `PromptInput` | Memory; only "research" remembered per directory in localStorage |
| Research depth, sources | `createSignal` in `PromptInput` (726-727) | Memory; lost when the composer unmounts (for example during a permission dock) |
| Dictation, paste chip, delegation/recommendation dismissals, model-start nudge | Signals in `PromptInput` | Memory |
| Hosted computer status | Module-level shared signal + one poller (`hosted-composer.tsx:78-110`) | Memory |
| Local policy | `useLocalStatus()` | Engine |
| Follow-up queue | Page (`pages/session.tsx` followups), not the composer | Persisted by `followups` |

---

## 11. Gaps between today and BLEND 4.3-4.5 (what the build must change)

| BLEND | Today |
| --- | --- |
| Box: radius 14, one row, min 48, attach LEFT inside the box, then editor, mic, stop menu, send | Radius 34 then forced 8/20; column layout; chips INSIDE the box as the last row; attach on the RIGHT |
| Chips in ONE row UNDER the box: where group (host icon, project, branch on new session) left, how group right | No host/project/branch in the composer; project/workspace/branch are a page-owned row, shown only on new-session; how chips inside the box |
| Chip 24 tall, 12/16 text, menus open upward, menu width 248/268/340 | 28 tall (`ButtonV2 normal`), 13 px, menus 266/286, model picker is a centred dialog |
| Effort: 5 discrete segments, 24 tall, description card | Range input + thumb on `.vector-effort-track` |
| Codium ring chip (64%) with tooltip, opens Settings > Usage | Not in the composer |
| Host menu with "Move to Cloud computer…" | Monitor button `prompt-hosted` opens the "Run on my cloud computer" dialog |
| Compaction steps 1-5 (ring text, model name, chevrons, speed dot, model glyph) | None |
| Terminal mode: how chips 40%, "esc to exit" hint | Agent/model fade out, effort/speed removed, no hint |
| Placeholder fixed string per mode | New layout has it (1947-1952, hard-coded English, not i18n); rotating examples, "Summarize comment(s)…" and "Ask Vector anything..." are only reachable through the dead branch (`placeholder()` 737) |
| Attach title "Add files" ⌘U | Title "Add files" (i18n), no shortcut shown, button bypasses `pick()` |
| Stop menu appears with helpers | Same |
| Docks above, `HostedBar` as a dock (BLEND 4.6.9) | `HostedBar` renders inside `PromptInput`, between the chips and the form |
| Dictation pill 28 tall, flex 1 1 240 | `DictationIndicator` CSS in `dictation-indicator.css` |

---

## 12. Seams: building the Signature composer without forking logic

Goal: a one-row chip bar under the box (BLEND 4.3-4.5) that drives today's state and handlers unchanged.

### 12.1 Keep one owner

`PromptInput` must stay the single owner of the editor, `submit.ts`, the popovers and every closure-local value the chips read (`executionMode`, `composerMode`, `store.mode`, `listening`, `researching`, `blank`, `working`). Do not build the chips as a sibling in the page: they would need those values, which are not exported. Instead make the closure produce small state objects, the pattern the file already uses for `modelControlState` (1982-2003) and `agentControlState` (2006-2018), and hand them to chip components in new files:

- `components/prompt-input/chips/chip.tsx`: the 24 px chip primitive (blend chip recipe, `data-action` passthrough, optional glyph, chevron, tooltip). Replaces `ButtonV2 ghost-muted` and `Select`.
- `components/prompt-input/chips/mode-chip.tsx`, `effort-chip.tsx`, `speed-chip.tsx`, `model-chip.tsx`, `agent-chip.tsx`, `ring-chip.tsx`, `where-chips.tsx`, each a pure view over a state object.
- `components/prompt-input/chips/chip-row.tsx`: the `flex-wrap: nowrap; justify-content: space-between; gap: 12; height 24` row and its fit logic (12.4).

### 12.2 Lift pure logic out of the closure (no behaviour change)

These already have no UI dependence and are cheap to move into `components/prompt-input/chip-state.ts` (and to unit-test later, not now):

- `COMPOSER_MODES` (1651-1665) and the `composerMode`/`setComposerMode` pair (1636-1650) as `createComposerMode({planMode, permission, sdk, sessionID})` returning `{value, meta, set, options}`. Keeps `setFullAccess` semantics.
- Effort: `variants`, `effortIndex`, `effortFill`, `effortProgress`, `selectEffortIndex`, `isMaxEffort` (1597-1619) as `createEffort(model)`. Signature's five segments use `variants()` and `selectEffortIndex(i)`; Max glow uses `isMaxEffort()`. BLEND lists exactly five labels (Light, Default, Balanced, Extra, Max) in track order Light, Default, ...: the board orders segments Light first and "Default" second (`segOrder`, Chat.dc.html:2025) while today's `variants()` puts "default" first (index 0). Decide the order once and map by label, not by index, so `selectEffortIndex` and the cycle command stay in agreement with `local.model.variant.cycle`.
- Speed: `modes()`, `executionMode`, `setExecutionMode`, `executionModeMeta`, `researching`, depth/scope signals, `researchCap` (686-735) as `createSpeed(...)`. Hidden-model rules (`modesFor`) stay in `research-model.ts`.
- Send button state: `blank`, `working`, `stopping`, `queueing`, `tip` (451-511) as `createSendState(...)` so the Signature button (28 px, hairline border) shares the same truth as today's.

Leave `handleSubmit`, `abort`, `submit.ts` alone. The chips never call them.

### 12.3 Per-chip wiring (reuse these exact calls)

| Signature chip | Reuse | Do not duplicate |
| --- | --- | --- |
| Attach (left slot, inside box) | `pick()` (837) for BOTH click and ⌘U (this also fixes the button/native-dialog mismatch); `data-action="prompt-attach"`; title `prompt.action.attachFile` | the hidden `<input>` fallback inside `pick` |
| Editor, mic, send, stop menu | unchanged handlers (`handleKeyDown`, `startVoiceInput`, `handleSubmit`, `abort`); keep `data-action` names | |
| Agent | `agentControlState()` (2006) and `props.controls.agents.*`; tooltip keys `command.keybindParts("agent.cycle")` | |
| Model | `ModelSelectorPopoverV2 model={props.controls.model.selection} triggerAs="button" triggerProps={{ "data-action": "prompt-model", ... }}` (already supports a trigger of your own). Needs one small addition: a controlled `open`/`onOpenChange` (or an exported `openModelPicker` signal) so `model.choose` (⌘', `/model`, the may-train refusal `switchModel` in submit.ts) can open it from the keyboard; today they open the dialog. `onClose` should call `restoreFocus` (prompt-input.tsx:932). The `DialogSelectModelV2` dialog can stay as the fallback for narrow windows | a second picker implementation or a second `buildModelSections` |
| Mode | `createComposerMode` state; `data-action="prompt-mode"`; dot colours from tokens `--vxs-dot-neutral/violet/full` instead of the hex values in `COMPOSER_MODES` | the plan/auto-accept coupling |
| Effort | `createEffort` state; `data-action="prompt-model-variant"` and wrapper `data-component="prompt-variant-control"` (e2e pins them); keep the accessible name "Model effort" for the control (e2e expects `role=slider name="Model effort"` today: with segments use a `radiogroup` or keep a visually hidden range input, and update `prompt-thinking-level.spec.ts` in the same change) | the label/description strings (`model-variant.ts`) |
| Speed | `createSpeed` state; `data-action="prompt-execution-mode"`; menu rows from `modes()`; Preview pill from `mode.preview` | `research-model.ts` rules |
| Research chips | Keep `ResearchChips` where BLEND puts them: in the box below the editor, not in the chips row | |
| Local status | `LocalStatusPill`'s `reader={localMode}` hook; BLEND moves the badge to the host chip: render the lock/dot from `useLocalStatus().status()` and open the same `EgressPopover` through `MenuV2` content | the policy fetch |
| Host | Menu rows come from `useServer().list` + `serverName()` (`context/server.tsx:29`); the cloud row visible when `cloudComputer.shown()`; "Move to Cloud computer…" calls `dialog.show(() => <DialogRunOnCloudComputer computer={cloudComputer} prompt={delegationPromptText()} />)` (the same call as `HostedRunButton`, hosted-composer.tsx:476). Retire `HostedRunButton` once this exists (MAP: removed) | the hosted start request |
| Project | `createPromptProjectController` + `PromptProjectSelector` internals (`components/prompt-project-selector.tsx`); `controls` from `createPromptProjectControls()` (`session-composer-controls.ts:74-156`). In a session add "Reveal in Finder" (BLEND 4.4) | project lists, server grouping |
| Branch + workspace (new session only) | `PromptWorkspaceSelector`'s data: `newSessionWorktree()`, `projectRoot()`, `selectedBranch()` and the `onChange` mapping in `pages/new-session.tsx:62-70, 164-176`; menu rows Local checkout / New worktree… = the `"main"` and `"create"` values of `newSessionWorktree` (consumed at `submit.ts:1179-1209`). Today this row is hidden in the prod channel (`showWorkspaceBar`, new-session.tsx:28): decide whether Signature ships it | the worktree creation path |
| Codium ring | Read `platform.vectorAccount.codium()` as `hosted-composer.tsx:123-129` and `workspace-navigation.tsx:127-160` do (refetch on `onCodiumChange`, `onCodiumTurnEnd` from `vector-account.ts`); value `status.plan.left` (0-1); build percent text with `usageShare` (`components/settings-v2/codium-usage-model.ts:4`); thresholds in BLEND (below 20% `--vxs-needs`, below 5% `--vxs-failed`); tooltip text BLEND 4.4 (monthly wording); click opens `DialogSettings section=...` as `status-pill.tsx:49-52` does. Show only when `status.signedIn && !status.error` and the model provider is Codium. Do not create a second poller: read once in a small `useCodiumRing()` shared by the account row and the ring | a new plan-status fetch |

### 12.4 Layout and compaction (the one genuinely new piece)

The board computes steps in JavaScript from tabulated text widths (`Chat.dc.html:2094-2132`): step 1 ring drops its text, 2 model name truncates (min 72), 3 chevrons on Mode/Effort/Speed wait for hover or focus (keep 16 px free), 4 Speed shows only its dot while Normal, 5 model shows only its glyph (open decision 11). Build it as:

- `components/prompt-input/chips/chip-fit.ts`: a pure `chipSteps({ room, widths }): 0|1|2|3|4|5` identical to the board's loop, plus a `createChipFit(rowRef)` hook that sets the step by measurement instead of constants: render at step 0, compare `scrollWidth` to `clientWidth` (or sum the measured group widths with a hidden measuring clone), increment until it fits, re-run from a `ResizeObserver` on the ROW (box width, not window width; BLEND 4.4 says "composer width") and when a label changes (model name, mode, effort, speed, project). The step is passed to the chip components as a prop or CSS variable/`data-step` on the row.
- The where group and the branch rule: the branch chip drops first when `whereW(true) + 12 + howW > composerW` (board line 2117), and the branch choice moves into the project chip's menu. So the row needs the same measurement before step 1.
- Fallback below step 4 is an unapproved board choice; implement step 5 as the board does and flag it.
- The Codespace consumer (`session-side-panel.tsx:3346`) and the 216-363 px boards need a `compact` prop on `PromptInput` that hides the where group and the ring and sets model max 96 (BLEND line 824), replacing the CSS in `vector-premium.css:2150-2190`.

### 12.5 Slots on `PromptInput`

- Replace `toolbar` (in-box slot) with `where?: JSX.Element`, rendered at the left of the chip row, so the page keeps owning project/server controls (they need page-level routing: `selectProject` navigates, `draftId` tabs) while `PromptInput` owns the row, the fit logic and the how group. `pages/new-session.tsx:142-146` and the sibling row at 150-182 collapse into one `where` element.
- Add `compact?: boolean` (12.4) and, if needed, `hideWhere` for the external-agent composer.
- `ExternalAgentComposer` can render the same `Chip` and `ChipRow` with only the where group and the model chip (BLEND MAP row for AgentDashboard view=agent).

### 12.6 Things to delete or replace, so the old look cannot leak through

- The legacy `<Match when>` branch and `DockTray` (prompt-input.tsx 2503-2853), `buttons`/`shell` springs (436-445), `inset`/`space` (151-152) if `scrollCursorIntoView` is reworked (303-343), the `variantOpen` store key (unused outside `transient-state.ts` and one setter).
- The three competing `!important` rule sets for the box: `vector-premium.css:1463-1500`, `3599-3625`, and `index.css:160-245` (including density min-heights), the submit-button rule `vector-premium.css:1774-1790` and `index.css:214`, and the codespace overrides `2150-2190`. Signature's box (radius 14, `--vxs-raised`, `--vxs-raised-border`, `--vxs-shadow-composer`) should be styled once, in one stylesheet, without `!important`.
- Hard-coded colours in `COMPOSER_MODES`, the speed chip classes (`#c9b2ff`, `#9ce0cf`, `#a9c8ff`) and the delegation/recommendation chips (`#9374ec`, `#d8cdfb`) must become tokens.

### 12.7 Pinned by tests and onboarding (keep or update in the same change)

`data-action` values used by e2e (`packages/app/e2e/**`) and the onboarding spotlight (`features/onboarding/spotlight-steps.ts:130-165`): `prompt-model`, `prompt-mode`, `prompt-model-variant`, `prompt-execution-mode`, `prompt-agent`, `prompt-attach`, `prompt-mic`, `prompt-submit`, `prompt-project`, `prompt-local-pill`; plus `data-component` values `session-composer`, `session-new-composer`, `prompt-input`, `prompt-variant-control`, `session-composer-region`. Unit tests next to the code: `components/prompt-input/submit.test.ts` (3024 lines), `build-request-parts.test.ts`, `attachments.test.ts`, `history.test.ts`, `editor-dom.test.ts`, `remember.test.ts`, `placeholder.test.ts`, `append-text.test.ts`, `session-title.test.ts`, and `pages/session/composer/*.test.*`. None of them touch the chips markup, so the chip rebuild does not need them to change; do not run them locally while the owner's app is open.

### 12.8 Suggested order of work

1. Extract `createComposerMode`, `createEffort`, `createSpeed`, `createSendState` (no visual change).
2. Add `Chip`, `ChipRow`, `chip-fit.ts`; render the how group under the box behind the existing state; move attach to the left slot using `pick()`.
3. Add the where group via the `where` slot; delete the page-level project/workspace row.
4. Swap the model chip to `ModelSelectorPopoverV2` with a controlled open; keep `model.choose` working.
5. Add the ring and the host menu; retire `HostedRunButton` and the Local pill chip.
6. Delete the legacy branch and the `!important` CSS; update the e2e that read the effort slider.

---

## 13. Open questions for the architect

1. **Effort order and control**: board track order is Light, Default, Balanced, Extra, Max; today's list puts Default first and uses a slider that e2e relies on. Which order, and is a segmented control allowed to replace the `slider` role in `e2e/regression/prompt-thinking-level.spec.ts`?
2. **Model picker surface**: BLEND says a 340 px menu with search; today it is a large dialog. Using `ModelSelectorPopoverV2` needs a controlled open for ⌘' and `/model` (12.3). Confirm.
3. **Workspace row in prod**: `showWorkspaceBar` hides Local/New workspace/branch in prod today. BLEND 4.4 puts Local checkout / New worktree… in the branch chip on new sessions. Ship it in prod or keep it hidden?
4. **Composer unmount during permission/question**: `promptAllowed` removes the composer while a dock blocks. Signature boards (Chat view=permission) should say whether the box stays; if it stays, research depth/scope and the transient store must survive.
5. **Shift+Tab vs Mode menu**: Shift+Tab toggles only Plan; the menu's Plan row also clears Full access. Unify?
6. **Speed vs Mode naming**: both menus are headed "Mode" (BLEND open decision 3). Today's Mode chip is access level; Speed chip's menu is "Mode".
7. **Ring source**: no composer code reads plan usage yet. Confirm `status.plan.left` is the "64% left this month" figure and that the ring appears only on the Codium provider, not on every model.
8. **Cloud composer button**: BLEND retires it; the Done by Morning form moves to the palette (PLACES 3.2). Confirm `DialogRunOnCloudComputer` is still the shared start flow for "Move to Cloud computer…".
