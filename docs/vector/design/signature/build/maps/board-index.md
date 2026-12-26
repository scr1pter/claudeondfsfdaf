# Board index for the Vector Signature build

Written 2026-12-08 for the architect and for builders on other computers. Every path is relative to the repository root. Everything here comes from reading `docs/vector/design/signature/canvas/canvas.json`, all 32 `canvas/*.dc.html` boards (their `data-props` blocks in full, plus the markup and script strings), the five specs in `docs/vector/design/signature/specs/`, and `packages/app/src` at commit `2fb72ad6a` (branch `redesign`). Nothing was run.

Short names used below: SIG = `specs/1-concept.md`, BLEND = `specs/2-blend.md`, SCREENS = `specs/3-screens.md`, PLACES = `specs/4-places.md`, MAP = `specs/5-app-map.md`. "Board X (tweak=value)" names one state of a board.

Line numbers in MAP were taken at an older commit (`f3d7ac742`). The ones below were re-checked at `2fb72ad6a`; for any other number, grep the string first.

---

## 1. Owner rulings that override the specs

1. **New-session screen follows the boards.** The "What should we build?" screen is no longer kept as today's look. Build it from Chat (view=new, BLEND 4.8 and SIG 4.7) and the Onboarding welcome stage. This reverses MAP's "Owner direction (2026-11-21)" and the sentences in MAP section 2 (Home row) and section 5 (Phase A) that say it keeps today's look. It replaces `packages/app/src/components/session/session-new-design-view.tsx` (the pixel-V backdrop), `session-new-view.tsx` and the Home page's empty state in `packages/app/src/pages/home.tsx`. See question Q1 in section 7: the two boards use different headlines.
2. **No Deploy screen and no Deploy More row.** The Vector Cloud deploy console is deleted (decision D1 is retired). The Cloud computer, cloud workspaces and cloud agents stay. Section 5 lists every Deploy leftover in the boards.
3. **Fewer controls, never clutter.** When a board and an owner ruling disagree, drop the control.

---

## 2. Canvas facts

- `canvas/canvas.json`: version 3, 32 boards in 12 rows (the main title at y = -300 and 11 row titles at y = 1120, 2540, 3960, 5380, 6800, 8220, 9640, 11060, 12480, 13900, 15320), canvas title "Vector Glass Sidebar Concept", every board `is_interactive: true`. Row notes ("rowChatNote" and so on) are purple 400-wide notes at x = -480.
- Two artboard sizes carry the window: **1440 x 960** (Chat, Main, Settings-General, Settings-Models, Settings-Account; window max 1360 x 860, sidebar 383, stage 977) and **1600 x 1000** (all others; window max 1520 x 900, sidebar 383, stage 1137). Exceptions: Sidebar is a 1440 x 1000 sheet, and it and Main (both replaced) still draw 264; Commands `state=running, mode=alongside` narrows its window to 1180.
- All boards are dark only. Light theme exists only on Main (`theme` tweak); no blend board draws it. The SIG light tokens exist in the spec only.
- The `glass` (0-100, default 50) and `accent` (4 colours, default `#9274EC`) tweaks on the older boards are canvas look controls. The only user-facing control is Settings › Appearance (Settings-General page=appearance: Frame Flush / Inset card, Density, Translucent sidebar, When hidden, Open sessions as tabs). There is no accent colour setting on any board. Build accent `#9274EC` fixed; treat glass as the Translucent sidebar switch.
- `Settings-General`, `Settings-Models` and `Settings-Account` have `shell` = `route` (Signature sidebar visible, the proposal in SCREENS 3.0) or `takeover` (today's full-window Settings, for comparison). **Build `takeover`** (the owner, December 24): Settings is its own full screen without the sidebar. Settings is today a dialog (`packages/app/src/components/settings-v2/dialog-settings-v2.tsx`, `DialogSettings`, opened by command `settings.open` at `packages/app/src/pages/layout-new.tsx:919`), so the route shell is new work.
- No `--vxs-*` design tokens, no `shell.signature` flag and no Signature sidebar exist in the code yet. `packages/app/src/context/settings.tsx:331` has `newLayoutDesigns = createMemo(() => true)`. Today's v2 primitives are in `packages/ui/src/v2/components/` (`button-v2`, `menu-v2`, `dialog-v2`, `segmented-control-v2`, `switch-v2`, `select-v2`, `tabs-v2`, `toast-v2`, `tooltip-v2`, `text-input-v2` and others) and `packages/session-ui/src/v2/components/`; the redesign recipes (BLEND 2.5) should extend these.

---

## 3. Shared parts (the codes used in the board entries)

| Code | Part | Where it is in the boards | Where it is in code today |
|---|---|---|---|
| SB | Sidebar: chrome row (toggle, back, forward, Agent / Editor switch), six verbs (New session, Search, Automations, Vectorscope, On-call, More), Live strip, Pinned, host groups > project rows > session rows with child connectors, account row "You · Codium Max", Help menu, Update button | every board except Sidebar-sheet and the Onboarding launch/error steps | `packages/app/src/components/workspace-navigation.tsx` (1043 lines: Home 279, Search 291, New workspace 303, Review changes 450, Repository tools 511, Agent Dashboard 555, Coordinated runs 579, Browser 612, Vectorscope 618-632, MCP 645, Plugins 658, Help menu 667-790, Update 985, Settings 995, account row 846-891), mounted by `packages/app/src/pages/layout-new.tsx` (about 6900); project tree and archived list in `packages/app/src/pages/home.tsx`, `home-session-archive.ts`; legacy shell in `packages/app/src/pages/layout/sidebar-*.tsx` |
| HDR | Session header row 1 (title, project, branch chip, status chip, Tasks, Changes, Terminal, Panels) and row 2 (usage pill, context ring, "…") | all session boards | `packages/app/src/components/session/session-header.tsx` (Tasks 336, Changes 348, Terminal 359), `branch-picker.tsx`, `features/background-tasks/background-tasks-button.tsx`, `components/status-popover*.tsx`; the "…" menu is in `packages/app/src/pages/session/timeline/message-timeline.tsx` (Share publicly 1721/1757, Rename 983, Delete 921) |
| CMP | Composer box and the one-row chips (host icon, project, model, mode, effort, speed, Codium ring) | all session boards | `packages/app/src/components/prompt-input.tsx` (3128 lines; `HostedBar` line 2092), `components/prompt-input/*`, `pages/session/composer/*`, `components/prompt-project-selector.tsx`, `prompt-workspace-selector.tsx`, `dialog-select-model.tsx`, `features/local/status-pill.tsx` |
| DOCK | Docks above the composer (working line, permission, question, follow-up queue, todo, plan, revert, interrupted) | Chat, SessionTools, Plan | `packages/app/src/pages/session/composer/session-*-dock.tsx`, `features/followup/followup-queue.tsx` |
| MENU | Menu recipe (BLEND 2.5), More menu (MAP section 1), host / project / row / view menus, Help menu | all boards that have a sidebar | `packages/ui/src/v2/components/menu-v2.tsx`; More rows in `workspace-navigation.tsx` |
| PANEL | Side panel with strip chips and the Panels button / menu | Changes, Browser-A, Plan, Artifacts, Simulator, Research, SessionTools, Codium | `packages/app/src/pages/session/session-side-panel.tsx` (5372 lines), `file-tabs.tsx`, `review-tab.tsx` |
| ROUTE | Stage route header (SCREENS 1.2: glyph, title, subtitle, Close) | Vectorscope, Settings, Automations, Connections, Oncall, AgentDashboard | no route system today: each is an overlay or dialog in `layout-new.tsx` (Vectorscope 6934, Agent Dashboard 7041, Settings 919) or a block on Home (`home.tsx:930` Automations) |
| DLG | Dialog and scrim recipe (BLEND 7.5, SCREENS 1.7) | Models, Workflows, Codium, Onboarding, SessionTools, Settings-More, More | `packages/ui/src/v2/components/dialog-v2.tsx` |
| BAR | Driving / control / waiting bars (BLEND 6.0) | Browser-A/B/C, Simulator, Codium watch | `features/browser-agent/browser-activity.tsx`, `features/background-tasks/computer-card.tsx` |

Sidebar state per board is listed in each entry. MAP 4.2 holds the same table for the ten MAP boards.

---

## 4. Boards

Fields: **Is** (screen or feature) | **Size** (artboard / window) | **Tweaks** (every value is a state to reproduce) | **Code** (what it replaces or restyles) | **Uses** (shared parts) | **Deploy** (leftovers) | **Status**.

### Row 1: superseded

#### Main.dc.html (superseded by the blend boards)
- **Is:** the first Signature window: sidebar plus session or new-session view. **Size:** 1440 x 960 / 1360 x 860.
- **Tweaks:** `theme` dark | light; `glass` 0-100 (50); `accent` 4 colours; `collapsed` boolean (false); `sidePanel` boolean (false); `view` session | new (session).
- **Code:** none to build. **Uses:** SB. **Deploy:** `Main.dc.html:103` "Vector Cloud" in the first More list. **Status:** superseded by Chat. Keep only as the one reference for light-theme tokens (SIG 5.1).

#### Sidebar.dc.html (superseded by the blend boards)
- **Is:** a sheet of sidebar states with the status legend. **Size:** 1440 x 1000 sheet, sidebar 264 (no window frame).
- **Tweaks:** (plain props, no sections) `theme` dark | light; `glass` (70); `accent` 4 colours; `collapsed`; `view` session | new.
- **Code:** none. **Deploy:** none. **Status:** superseded. The status glyph legend is also in SCREENS 1.4.

### Row 2: the blend (Phase A)

#### Chat.dc.html: the blend
- **Is:** the main screen: Signature sidebar, today's header buttons made smaller, Signature chatbar, transcript, account popover, help menu, "…" menu, host / project / mode / effort / speed menus, branch popover, "/" and "@" popover, docked Tasks pane, Changes panel and Terminal panel toggles. **Size:** 1440 x 960 / 1360 x 860.
- **Tweaks:** `view` session | running | permission | new (session); `sidebar` expanded | hidden | rail (expanded); `pickers` below | inside (below); `attach` left | right (left); `effort` boolean (true); `active` purple | neutral (purple); `founding` boolean (false); `glass`; `accent`.
  - Open owner choices (README): `pickers`, `active`, `attach`, `sidebar=rail`. Build the default value of each; confirm before building the alternates.
  - `view=new` is the new-session screen (ruling 1): header "New session", the vector-field backdrop, headline, large composer, one-row chips, recent projects without tiles, the setup row "Getting started".
  - `view=permission` shows the permission dock; `running` shows the working line and Stop; `session` is the finished session "Warn on review model evidence" (13 transcript items, BLEND 8.3).
- **Code (replaces or restyles):** `components/workspace-navigation.tsx`; `pages/layout-new.tsx` frame; `components/session/session-header.tsx`; `components/prompt-input.tsx` and `components/prompt-input/*`; `pages/session/composer/*`; transcript chrome in `pages/session/timeline/message-timeline.tsx` and `packages/session-ui/src/components/message-part.tsx`, `basic-tool.tsx`, `session-turn.tsx`, `tool-error-card.tsx`; terminal panel `pages/session/terminal-panel.tsx`; new-session `components/session/session-new-design-view.tsx`. New: the account popover (today the account row opens Settings › Account directly, `workspace-navigation.tsx:845-870`), the Live strip, host groups, the Panels button and the "…" menu's new rows (Pin, Copy link, Open in, Transcript view, Archive, Fork…, Push to GitHub…).
- **Uses:** SB, HDR, CMP, DOCK, MENU, PANEL. **Deploy:** `Chat.dc.html:148` ("Vector Cloud" in the first More list). The same list also draws Browser, Code editor, Terminal and "Getting started 3/7", which MAP D13 replaces with the final list.
- **Status:** approved, build 1:1. Child-session composer: Chat draws the normal composer at lines 503 and 1870-1873; build SessionTools `view=child` instead (MAP section 8, item 10).

#### Changes.dc.html: today's panel, kept
- **Is:** the Changes side panel (file list, expanded hunks, reader, line comments) beside the chat. **Size:** 1600 x 1000 / 1520 x 900, chat column 600, panel 537.
- **Tweaks:** `view` list | expanded | reader | empty (list); `mode` git | branch | turn (git); `glass`; `accent`.
- **Code (restyle only, behaviour as today):** `pages/session/v2/review-panel-v2.tsx`, `pages/session/review-tab.tsx`, `pages/session/file-tabs.tsx`, `packages/session-ui/src/v2/components/session-review-*-v2.tsx`, `packages/ui/src/v2/components/diff-changes-v2.tsx`, `line-comment-v2.tsx`, tab strip in `pages/session/session-side-panel.tsx`.
- **Uses:** SB, HDR (Changes active, badge 6), CMP, PANEL. Sidebar selected: "Warn on review model evidence". **Deploy:** `Changes.dc.html:153`. **Status:** approved; "today's panel, unchanged" means build the frame and skin only.

#### Tasks.dc.html: Tasks pane
- **Is:** the background-tasks pane (subagents, specialists, workflow card, Hands card, Cloud computer card, background commands, connected-tool rows, Race button). **Size:** 1600 x 1000; pane 320 wide docked, 46vw clamp (699) expanded.
- **Tweaks:** `mode` docked | floating | expanded (docked); `hands` working | needs | paused | off (working); `cloud` working | control | needs | off (working); `scroll` top | lower (top); `empty` boolean (false); `glass`; `accent`.
- **Code:** `features/background-tasks/background-tasks-pane.tsx` (1738 lines; Race button 431), `background-tasks-button.tsx`, `computer-card.tsx`, `task-squares.tsx`, `subagent-task-chip.tsx`, `features/connect/task-rows-section.tsx`; mounted at `pages/session.tsx:2383`. Race dialog: `features/race/dialog.tsx` (see Workflows).
- **Uses:** SB, HDR (Tasks active with the needs badge 3), CMP, DOCK. Sidebar selected: "Warn on review model evidence". **Deploy:** `Tasks.dc.html:124`. **Status:** approved. The "Control goes back to Vector in N minutes" line is today's behaviour and the Tasks board; Codium watch/control follows the spec instead (MAP section 8, item 1: owner to settle).

### Row 3: Browser (three shapes)

All three share: sidebar vectordev.ai with sessions "Check the Codium page at tablet width" (selected on A and B) and "Stack the Codium plan cards on phones" (selected on C); the same 7-step story; the sample pages localhost:4321/codium and vectordev.ai/docs/browser (these are mock pages, not part of the build); driving / control / waiting bars. Browser chrome follows BLEND 6.G (tab strip with "+", slim toolbar row, centred dev-server card on the empty state).

#### Browser-A.dc.html: Beside (docked panel; the recommended default)
- **Size:** 1600 x 1000 / 1520 x 900, chat 585, panel 552.
- **Tweaks:** `state` empty | idle | driving | control | waiting (driving); `steps` boolean (true: steps drawer open); `tabs` boolean (true: two tabs); `glass`; `accent`.
- **Code:** restyle the browser tab of `pages/session/session-side-panel.tsx` (`data-vector-browser-panel` at 4046; forward 4051; secondary controls 4155; empty-state text 4227), `features/browser-agent/browser-activity.tsx`, `activity.ts`, `types.ts`, `utils/browser-address.ts`; desktop side already exists (`packages/desktop/src/main/browser-agent.ts`, `browser-bridge.ts`). New in A: the page tab strip, steps drawer with filmstrip, pick-element button, Shared chip, "Browsing data…" popover, "Vector is using another tab" bar.
- **Uses:** SB, HDR, CMP, DOCK (permission dock in `waiting`), PANEL, BAR. **Deploy:** `Browser-A.dc.html:137`. **Status:** approved; A is the default, B and C are modes (owner choice pending on shape).

#### Browser-B.dc.html: Run view (full stage, floating chat)
- **Size:** 1600 x 1000 / 1520 x 900, page 1133 wide.
- **Tweaks:** `state` driving | control | waiting | idle | empty (driving); `card` chat | steps | minimized (chat); `accent`.
- **Code:** new mode. Nearest: the same browser panel in `session-side-panel.tsx` (~4046-4250) plus the transcript and composer rendered inside a floating, corner-snapping card. No code for the floating card or the run pill.
- **Uses:** SB, HDR, CMP (how-chips only), BAR. **Deploy:** `Browser-B.dc.html:139`. **Status:** approved mode. Its Changes and collapse buttons only show a note on the board ("Back to the side panel").

#### Browser-C.dc.html: Inspect (device preview, console, network, pick)
- **Size:** 1600 x 1000 / 1520 x 900, chat column 560, panel 577.
- **Tweaks:** `state` empty | idle | driving | control | waiting (idle); `device` phone | tablet | desktop | fit (phone); `drawer` console | network | server | closed (console); `pick` boolean (true; forced off while driving); `glass`; `accent`.
- **Code:** new mode. The desktop browser agent already keeps per-tab console logs and network errors (`packages/desktop/src/main/browser-agent.ts:53-71, 188-191`), but there is no device frame, viewport bar, console / network / server-log drawers, pick-element overlay, pins, or "Send to chat" atoms in `packages/app/src`.
- **Uses:** SB, HDR, CMP (composer atoms), PANEL, BAR. **Deploy:** `Browser-C.dc.html:130`. **Status:** approved mode.

### Row 4: Vectorscope

Both replace today's full-window Vectorscope popup (`features/pull-requests/pull-requests.tsx`, 2486 lines, `PullRequests` at line 663, mounted at `pages/layout-new.tsx:6934` and opened from `workspace-navigation.tsx:618`). Related: `features/pull-requests/ai-review.ts`, `pull-request-actions.ts`, `features/vectorscope/local-review-panel.tsx`, `local-fix-panel.tsx`, `review-memory-*.tsx`. Sidebar: Vectorscope verb selected.

#### Vectorscope-Home.dc.html: overview
- **Size:** 1600 x 1000 / 1520 x 900.
- **Tweaks:** `state` idle | running | estimate | signedout | local (idle); `evidenceNotes` boolean (false); `glass`; `accent`.
- **Code:** the "Select a pull request" empty pane (`pull-requests.tsx:2289`) becomes the overview: "Your changes" card (today's local review, `local-review-panel.tsx`), "Review model" card, open pull requests, recent runs; list column keeps today's filter, PR rows, Automatic reviews row, Checks. Signed-out state = today's GitHub sign-in view.
- **Uses:** SB, ROUTE, MENU. **Deploy:** `Vectorscope-Home.dc.html:113`. **Status:** approved.

#### Vectorscope-Review.dc.html: one review run
- **Size:** 1600 x 1000 / 1520 x 900.
- **Tweaks:** `state` done | running | posted (done); `filter` all | blocking | concerns | nits (all); `evidence` any | checked | missing | stale (any); `peek` boolean (true: blocking card's code peek open); `menu` none | dismiss | runs (none); `glass`; `accent`.
- **Code:** the PR detail pane of `pull-requests.tsx` (AI review card, findings at 1549, post bar, merge card). New: the run switcher ("Run 2 of 2"), "This run's destination" strip, evidence filter, per-finding evidence chips (the engine side is `packages/core/src/review/model-evidence.ts` and `ai-review.ts`).
- **Uses:** SB, ROUTE, MENU. **Deploy:** `Vectorscope-Review.dc.html:119`. **Status:** approved.

### Row 5: Settings with the sidebar visible

All three use the same route shell (header "Settings", nav 224 wide with search, 4 groups, 21 items). Sidebar: the Settings gear row is selected. Today's code: `components/settings-v2/dialog-settings-v2.tsx`, `settings-registry.ts`, `parts/{page,row,list}.tsx`, `settings-v2.css`.

#### Settings-General.dc.html
- **Is:** the route shell plus six pages. **Size:** 1440 x 960 / 1360 x 860.
- **Tweaks:** `page` general | usage | appearance | browser | providers | agents (general); `shell` route | takeover (route); `branches` boolean (false: shows the branch-only nav rows Roadmap vote, Remote, Production, Vector Hands); `glass`; `accent`.
- **Code:** `settings-v2/general.tsx` (general, plus an Appearance block at the reduce-animations switch, line 271), `usage.tsx` + `codium-usage-model.ts` (usage), `providers.tsx`, `subagents.tsx` (agents: specialists, limits, workflows; its Connected tools block at line 512 becomes a one-row link to the Connections route). New: **appearance** and **browser** pages (no registry entry in `settings-registry.ts` today).
- **Uses:** ROUTE, SB. **Deploy:** `Settings-General.dc.html:116`; `:1639` has the word "deploy" only as a search keyword of the Production row (harmless; the Production page is not the console, see section 5). **Status:** approved. The nav here lacks the GitHub and Playbooks rows that Settings-More adds (see Q5).

#### Settings-Models.dc.html: Default models
- **Size:** 1440 x 960 / 1360 x 860.
- **Tweaks:** `shell` route | takeover (route); `menu` none | review-model (none); `local` boolean (false: Vector Local on); `glass`; `accent`.
- **Code:** `settings-v2/models.tsx`, `components/settings-models.tsx` (legacy), roles in `features/local/local-model.ts` (611-620). The Vectorscope review-model row replaces the Vectorscope card of `settings-v2/vectorscope.tsx`.
- **Uses:** ROUTE, SB, MENU. **Deploy:** `Settings-Models.dc.html:116`. **Status:** approved.

#### Settings-Account.dc.html
- **Size:** 1440 x 960 / 1360 x 860.
- **Tweaks:** `shell` route | takeover (route); `branches` boolean (false); `signedIn` boolean (true); `plans` boolean (true: Monthly plans open); `change` none | downgrade (none); `payment` none | update-card | confirm (none); `codium` plan | soon (plan); `founding` boolean (false); `delete` boolean (false); `glass`; `accent`.
- **Code:** `settings-v2/account.tsx`, `account-model.ts`, `settings-account.css`, `components/codium-purchase.tsx`, `codium-billing.ts`, `codium-error.tsx`. Billing opens today's billing window (`packages/desktop/src/main/billing-window.ts`), not a browser: build today's status lines (MAP section 8, item 12; the board text at lines 539 and 911 says browser).
- **Uses:** ROUTE, SB. **Deploy:** `Settings-Account.dc.html:113`; `:970` keyword only. **Status:** approved.

### Row 6: Search, connected tools, automations

#### Search.dc.html: palette (⌘K)
- **Size:** 1600 x 1000. Palette 640 wide, 96 from the window top, over Chat's session view.
- **Tweaks:** `query` empty | model (model); `scope` all | files (all); `glass`; `accent`.
- **Code:** `components/dialog-select-file.tsx` already has `mode` "all" | "files" (line 46) and `presentation` "auto" | "palette" (47); restyle it, add the Settings group (results from the Settings search index, breadcrumb "Settings › page › section", scroll-and-flash), session rows with host glyph and "Archived" tag, match highlight. Command palette: `context/command.tsx` (`PALETTE_ID` line 13).
- **Uses:** SB, MENU, DLG. **Deploy:** `Search.dc.html:112`. **Status:** approved.

#### Connections.dc.html: Connected tools
- **Size:** 1600 x 1000. Sidebar: More row selected.
- **Tweaks:** `filter` all | computer | actions | vectorcloud | remote (all) (the value `vectorcloud` is the "Vector cloud" place = the Cloud computer, not Deploy: keep); `selected` vectorscope | hands | cloud | none (vectorscope); `local` boolean (false); `dialog` none | mcp | plugins (none); `glass`; `accent`.
- **Code:** `features/connect/connected-tools.tsx` (427 lines; today rendered inside Settings › Agents at `settings-v2/subagents.tsx:512`; it becomes a More route), `connect-model.ts`; dialogs `components/dialog-select-mcp.tsx`, `dialog-select-plugins.tsx`, `components/plugins/catalog.tsx`.
- **Uses:** SB, ROUTE, DLG, MENU. **Deploy:** `Connections.dc.html:134` (first More list). **Status:** approved.

#### Automations.dc.html
- **Size:** 1600 x 1000. Sidebar: Automations verb selected (meta 2:00).
- **Tweaks:** `view` list | create | created | empty (list); `glass`; `accent`.
- **Code:** `features/scheduled/automations.tsx` (801 lines; mounted on Home at `pages/home.tsx:930`), `schedule-model.ts`.
- **Uses:** SB, ROUTE. **Deploy:** `Automations.dc.html:118`. **Status:** approved.

### Row 7: panes (Phase C features)

#### Plan.dc.html: Plan pane
- **Size:** 1600 x 1000, chat 481 | panel 656. Sidebar: "Warn on review model evidence".
- **Tweaks:** `state` ready | drafting | running | done | stopped | empty (ready); `edit` boolean (false; only in ready).
- **Code:** mostly new. Exists: `context/plan-mode.tsx` (Plan mode), `pages/session/composer/session-todo-dock.tsx` (todo dock). New: the pane, plan cards with sub-steps and comments, Approve and run / Keep planning, the plan dock, the context chip "Plan · Step 3", the Panels button and menu (shared with Artifacts, Simulator).
- **Uses:** SB, HDR (Panels button), CMP (mode chip, plan context chip), DOCK, PANEL. **Deploy:** none. **Status:** new feature, "none is built yet" (canvas note).

#### Artifacts.dc.html: Artifacts pane
- **Size:** 1600 x 1000. Sidebar: "Stack the Codium plan cards on phones" selected.
- **Tweaks:** `view` list | preview | empty (list); `scope` session | project (project).
- **Code:** new feature (no artifact code in `packages/app/src`). Reads from: pages and screenshots the Browser makes, diagrams, documents, deep-research reports (Research board opens the report here).
- **Uses:** SB, HDR, PANEL, MENU (toast "Link copied"). **Deploy:** none. **Status:** new feature.

#### Simulator.dc.html: iOS Simulator pane
- **Size:** 1600 x 1000. Sidebar: "Check Remote's Sessions screen on iPhone" selected. This file is also the copy source for the shared blocks every MAP board reuses (MAP 4.1 lists its line ranges).
- **Tweaks:** `state` driving | control | permission | building | idle | failed | off | noapp (driving); `logs` boolean (false).
- **Code:** new feature. No Simulator code exists in `packages/app/src`, `packages/desktop/src` or `packages/engine/src` (grep for simulator / simctl finds only strings in `features/computer/onboarding.tsx`, `i18n/en.ts` and `packages/engine/src/session/system.ts`). Needs a desktop main-process bridge plus the pane, a new tool-row kind ("Simulator"), a Simulator command in `/` and ⌘K.
- **Uses:** SB, HDR, CMP, DOCK (permission), PANEL, BAR. **Deploy:** none. **Status:** new feature.

### Row 8: on-call, commands, tour (Phase C features)

#### Oncall.dc.html: On-call
- **Size:** 1600 x 1000. Sidebar: On-call verb selected (meta "◆ 1").
- **Tweaks:** `view` inbox | rules | sources | setup | empty (inbox); `request` working | pr | needs | declined (working); `duty` on | off (on).
- **Code:** new screen over existing backends: `components/settings-v2/everywhere.tsx`, `everywhere-model.ts`, `packages/core/src/v1/config/everywhere.ts`, `packages/core/test/everywhere/*`, `features/github-agents/*` (@vector bindings and runs), `features/cloud/ops/*` (production checks). The sidebar verb and route are new.
- **Uses:** SB, ROUTE, DLG. **Deploy:** `Oncall.dc.html:113` (first More list). Lines 414, 820 and 1354 say "Vector never merges or deploys" or list "Deploy or publish" as something Vector will not do: that is the On-call rule, not the console. Keep. **Status:** new feature.

#### Commands.dc.html: computer use and more as commands
- **Size:** 1600 x 1000 (window 1520; 1180 in `running` + `alongside`). Sidebar: new session "Put the Codium bugs in a note" selected.
- **Tweaks:** `state` menu | palette | firstrun | running | cloud (menu); `mode` screen | alongside (screen; only for running).
- **Code:** `components/prompt-input/slash-popover.tsx`, `pages/session/use-composer-commands.tsx`, `context/command.tsx`; Hands exists (`features/computer/*`, `features/computer/overlay-page.ts`, `settings-v2/computer.tsx`); the cloud bar is `features/cloud/hosted/hosted-composer.tsx` (the composer cloud button goes away; `/cloud` and the host chip replace it). New: the grouped "/" menu, the first-run Hands ask dialog, ⌘K command rows, host-chip move to Cloud computer. Build the list without `/agent` and `/workspace` (MAP section 8, item 11).
- **Uses:** SB, CMP, DLG, MENU. **Deploy:** none. **Status:** new feature (restyle of existing Hands plus new menu).

#### Walkthrough.dc.html: quick tour
- **Size:** 1600 x 1000 over Chat's session view.
- **Tweaks:** `step` welcome | 1 | 2 | 3 | 4 | replay (welcome); `replay` shows no overlay and the Help menu open with "Take the tour" first.
- **Code:** replaces today's 43-step spotlight tour: `features/onboarding/spotlight-tour.tsx`, `spotlight-steps.ts` (its `home-cloud-button`, `cloud-home` and `cloud-sections` steps point at the deleted console), `spotlight-geometry.ts`, mounted at `pages/layout-new.tsx:4139`. `onboarding.tsx`/`onboarding-progress.ts` (Getting started) stay and are replaced by More › Getting started.
- **Uses:** SB, HDR, CMP, MENU (Help menu). **Deploy:** none. **Status:** new feature (replaces the tour).

### Row 9: more menu, agents, multi-agent

#### More.dc.html: More menu, Getting started, Deploy, sidebar menus
- **Size:** 1600 x 1000. Chat's session at 1600 wide; the sidebar gets a third host "build-box" only for `menu=hosts`.
- **Tweaks:** `open` more | getting | deploy | deploy-deployments | deploy-connections | deploy-env | deploy-empty (more); `runs` boolean (true); `connect` boolean (true); `setup` boolean (true); `menu` none | hostadd | hosts | view | project | edit | row | help | feedback | notes | update (none).
  - **Build:** `open=more` (the final More menu without Deploy: Agent Dashboard, Coordinated runs when a run exists, separator, MCP, Plugins, Connected tools, separator, Getting started `2/3`), `open=getting` (dialog 560; Where-things-are list loses its Deploy row), all eleven `menu` values, the three booleans.
  - **Do not build:** `open=deploy`, `deploy-deployments`, `deploy-connections`, `deploy-env`, `deploy-empty` (see section 5).
- **Code:** `components/workspace-navigation.tsx` (More rows, Help menu 667-790, Update 985); `pages/layout-new.tsx` (Getting started row 7203, ReportBug 6930, HelpPanel 6932; the host `+` menu, project `⋯`, row `⋯`, View options in `pages/home.tsx`); `features/onboarding/onboarding.tsx` + `onboarding-progress.ts`; `features/help/help-panel.tsx`, `components/free-models-card.tsx`; `components/dialog-report-bug.tsx`, `dialog-release-notes.tsx`, `home-update.tsx`, `updater-action.ts`, `dialog-edit-project.tsx` (Icon and Color fields removed).
- **Uses:** SB, MENU, DLG. **Deploy:** the largest set: section 5. **Status:** approved except Deploy. The Phase A "menus only" part (the six menus and More itself) goes with the frame; Getting started dialog and the Help drawer are Phase B.

#### AgentDashboard.dc.html
- **Size:** 1600 x 1000. Sidebar: More row selected (session row selected on `view=agent`).
- **Tweaks:** `view` board | list | empty | agent | opening (board); `card` none | review (none); `conflict` boolean (true); `messages` boolean (true); `picker` boolean (false; on `view=agent`); `failed` boolean (false; on `view=opening`).
- **Code:** `features/agents/agent-dashboard.tsx` (697 lines; mounted at `pages/layout-new.tsx:7041`), `agent-dashboard-model.ts`, `agent-badge.tsx`, `external-agent-workspace.tsx` (agent session view), `external-agent-transcript.tsx`, `external-agent-composer.tsx`, `external-runtime-models.ts`, `features/connect/directory-review.tsx` (`card=review`); opening card from `pages/layout-new.tsx` (~4069-4123).
- **Uses:** SB, ROUTE, HDR (Installed agent tag), CMP (agent model chip), MENU. **Deploy:** `AgentDashboard.dc.html:137, 915, 939` (Deploy row in its static More menu). **Status:** approved; wording change "team" to "group" (D6).

#### Workflows.dc.html: new agents, coordinated runs, workflows, Race
- **Size:** 1600 x 1000. Chat's session under a drawer or dialog; More row selected while the drawer is open.
- **Tweaks:** `surface` drawer | launcher | workflow | race | merge | review (drawer); `drawer` running | failed | empty (running); `launcher` agent | together | run | installed (agent); `workflow` list | form | sent (form).
- **Code:** `pages/layout-new.tsx`: launcher (`parallelComposerOpen`, from 4154; title "New isolated agent" at 4216), review sheet (title "Review {name}" at 4988; `ParallelDiffReview` at 5530), Coordinated runs drawer (title "Multi-agent orchestration" at 5335, renamed "Coordinated runs"); `features/agents/dialog-host-locally.tsx`; `features/background-tasks/workflow-dialog.tsx`, `workflow-model.ts`; `features/race/dialog.tsx`; `components/parallel-diff-review.tsx`; `pages/layout-collaboration.ts`.
- **Uses:** SB, HDR, CMP, DLG, MENU. **Deploy:** `Workflows.dc.html:165` (Deploy row in its static More menu). **Status:** approved. Open: the host `+` menu here has "New workspace… ⇧⌘W" and More's does not (MAP section 8, item 5).

### Row 10: models, Codium, memory

#### Models.dc.html: model picker
- **Size:** 1600 x 1000. Picker opens upward from the model chip, 360 wide, max 520 tall.
- **Tweaks:** `view` picker | search | training | manage | sent (picker); `account` codium | free | keys (codium); `local` boolean (false); `limit` boolean (false).
- **Code:** `components/dialog-select-model.tsx` (804 lines), `model-picker-state.ts`, `dialog-manage-models.tsx`, `dialog-free-model-training.tsx`, `free-models-limit.tsx`, `features/local/egress-popover.tsx` and `status-pill.tsx` (`view=sent` with `local`), `packages/core/src/free-model-choice.ts`.
- **Uses:** SB, HDR, CMP (model chip), MENU, DLG. **Deploy:** `Models.dc.html:147-149`. **Status:** approved; Codium shows as a share of the month, never tokens or prices.

#### Codium.dc.html: limits, Done by Morning, cloud computer
- **Size:** 1600 x 1000. Sidebar: "Reproduce Windows packaging limit" under Cloud computer for watch/control/morning/jobs; Chat's session for alert/limit.
- **Tweaks:** `view` watch | control | morning | jobs | alert | limit (watch).
- **Code:** `features/cloud/hosted/hosted-composer.tsx` (Done by Morning at 453 and 599, jobs dialog `DialogHostedJobs` at 451), `hosted-model.ts`, `features/background-tasks/computer-card.tsx`, `components/codium-error.tsx`, `codium-usage-alert.ts`. New: the "Cloud computer" side-panel pane (today Watch opens a separate window, D11), the in-session 80% toast (D16).
- **Uses:** SB, HDR, PANEL, BAR, DLG. **Deploy:** `Codium.dc.html:133, 1016` (static More menu row). **Status:** approved. This is the Cloud computer, which stays.

#### Brain.dc.html: memory, learned skills, prompt guard
- **Size:** 1600 x 1000. Settings route with Memory selected; Chat's session for `chat` and `consent`.
- **Tweaks:** `tab` skills | memory | insights | documents | document | backup | chat | consent (skills); `guard` boolean (false).
- **Code:** `settings-v2/memory.tsx`, `memory-model.ts`, `memory-skills*.ts(x)`, `memory-workflow*.ts(x)`, `memory-documents*.ts(x)`, `memory-document.tsx`, `memory-backup*.ts(x)`, `memory-brain*.ts(x)`, `memory-search-model.tsx`, `settings-memory.css`; `features/memory/*` (learned chip, workflow chip, local memory panel); `components/prompt-trust-banner.tsx`; `features/vectorscope/review-memory-panel.tsx`. Memory tabs go from seven to five (D9).
- **Uses:** ROUTE, SB, DOCK (prompt-source ask), DLG (consent). **Deploy:** `Brain.dc.html:143, 1614, 1625`. **Status:** approved.

### Row 11: first run, session tools, research

#### Onboarding.dc.html: first run
- **Size:** 1600 x 1000. Sidebar with no projects, signed-out account row.
- **Tweaks:** `step` welcome | signin | connect | connect-key | connect-oauth | connect-custom | folder | clone | trust | ready | launch | error | unreachable | crash (welcome).
- **Code:** `features/onboarding/onboarding.tsx` (434 lines), `features/launch/*` (launch screen, `launch-screen.html`, `launch-host.ts`), `pages/error.tsx` (crash, 288-397), `app.tsx` ConnectionGate (unreachable), `components/prompt-input/free-model-start.tsx`, `dialog-select-provider.tsx`, `dialog-connect-provider.tsx`, `dialog-custom-provider.tsx`, `dialog-select-directory-v2.tsx` (remote servers only, D17), `dialog-clone-github.tsx`, `github-connect.tsx`, `project-trust-prompt.tsx`, `vector-account.ts`.
- **Uses:** SB (empty), CMP, DLG. **Deploy:** `Onboarding.dc.html:140` (static More row; More there still lists Connected tools and Getting started). **Status:** approved. The stage headline here is "What should we build?" while Chat view=new says "Give Vector one concrete outcome." (Q1).

#### SessionTools.dc.html: editor, terminals, context, docks, sharing
- **Size:** 1600 x 1000. Chat's session (child session "Swarm worker 2" on `view=child`; none on `notfound`).
- **Tweaks:** `view` context | editor | terminal | docks | docks2 | notfound | child (editor); `overlay` none | find | status | share | fork | push | push-new | delete | watch (none).
- **Code:** `components/session/session-context-tab.tsx` (context), `pages/session/session-side-panel.tsx` `CodespaceWorkbench` + `components/file-tree-v2.tsx` + `monaco-code-editor.tsx` (editor), `pages/session/terminal-panel.tsx` + `components/session/session-sortable-terminal-tab.tsx` (terminal), `pages/session/composer/session-*-dock.tsx` + `features/followup/followup-queue.tsx` + `components/budget-stop.tsx` (docks), `pages/session.tsx` (not found), `session.child.notice` in `i18n/en.ts:263` and `session-composer-region.tsx` (child), `components/status-popover*.tsx`, `dialog-share-session.tsx`, `dialog-fork.tsx`, `session-github-push.tsx`, `session-gitlab-push.tsx`, `pages/session/commit-check.ts`, `features/background-tasks/computer-watch.tsx`, `message-timeline.tsx` (delete dialog 921, turn error).
- **Uses:** SB, HDR, CMP, DOCK, PANEL, DLG. **Deploy:** `SessionTools.dc.html:140, 1756, 1766` (static More row). The Push overlay's "Deploy › Connections' Push to GitHub / Push to GitLab" doors (MAP row, cloud-console.tsx 944-959) vanish with the console; the "…" menu and ⌘K doors remain. **Status:** approved; the board departs from today's code in four places (MAP section 8, items 2, 3, 4, 8).

#### Research.dc.html: deep research
- **Size:** 1600 x 1000. Adds the vectordev.ai project and session "Draft the Codium FAQ" to the sidebar data (selected).
- **Tweaks:** `view` plan | running | report (running).
- **Code:** `features/research/plan-card.tsx`, `report-card.tsx`, `sources-tab.tsx`, `source-viewer.tsx`, `research-model.ts`, `report-download.ts`; the report opens in the Artifacts pane (needs the Artifacts board).
- **Uses:** SB, HDR, CMP (Speed chip "Deep research"), PANEL. **Deploy:** `Research.dc.html:147-149`. **Status:** approved.

### Row 12: the rest of Settings

#### Settings-More.dc.html
- **Size:** 1600 x 1000 / 1520 x 900. Route shell from Settings-General, route variant only, full nav (with Roadmap vote, Remote, Production, Vector Hands, and a new GitHub row).
- **Tweaks:** `page` hands | local | github | playbooks | remote | production | env | trust | spend | keys | notify | a11y | roadmap | updates (hands); `dialog` none | hands-setup | hands-try | local-setup | local-allow | network-log | github-run | pair | add-server | edit-server | stop-work (none); `state` none | github-signin | github-bind | github-workflow | github-preview | updates-downloading | updates-ready | updates-failed | keys-recording | keys-conflict | local-check | hands-record (none). A dialog opens on its own page whatever `page` says; a `state` applies only on the page its prefix names.
- **Code:** `settings-v2/computer.tsx` + `features/computer/input-setup.tsx`, `onboarding.tsx` (hands); `local.tsx` + `features/local/*` (local, setup wizard, allow dialog, network log `egress-log.tsx`); `github-agents.tsx` + `features/github-agents/*`; `playbooks.tsx` + `workflow-settings-model.ts` (playbooks, stop-work); `remote.tsx` (remote, pair); `features/cloud/ops/ops-settings.tsx` (production); `servers.tsx` + `dialog-server-v2.tsx` (env, add-server, edit-server); `project-trust.tsx`; `spend-limits.tsx`; `components/settings-keybinds.tsx`; `notifications.tsx`; accessibility in `general.tsx`; `roadmap.tsx`; `about.tsx` + `updater-presentation.ts` (updates).
- **Uses:** ROUTE, SB, DLG. **Deploy:** `Settings-More.dc.html:144, 2492, 2503` (static More row); `:328, 2550` have "deploy" only as a search keyword on the Production row (keep). **Status:** approved; the biggest Settings board (44 distinct renders).

---

## 5. Deploy-console leftovers (all of these come out)

The console's code is removed. The paragraphs and rows about code below say how it stood when this map was drawn; the rows about boards still hold.

The console code still exists in this checkout: `packages/app/src/features/cloud/cloud-console.tsx`, `cloud-home.tsx` (route `/cloud` at `packages/app/src/app.tsx:884`, import at `:70`), `cloud-api.ts`, `cloud-overview.ts`, `cloud-environment.ts`, `cloud-handoff.ts` ("Fix this deploy"; `cloudHref` is used by the Home page's Vector Cloud button at `pages/home.tsx:775`), `cloud-provider-token.ts`, `vercel/*`, `supabase/*`, plus desktop-side `packages/desktop/src/main/cloud-*.ts` (connections, vercel, supabase, release commands, `publish.ts`). If the deletion has landed on another branch, ignore the paths.

**Not part of the console (keep):** `features/cloud/hosted/*` (Cloud computer, imported by `components/prompt-input.tsx:134` and the phone app), `features/cloud/ops/*` (Settings › Production and the phone's Production route; imports only `ops/*` files), `desktop/src/main/ipc.ts:758` `github-publish` (session Push to GitHub).

Board leftovers:

| Where | What |
|---|---|
| `canvas/More.dc.html` | Menu row at line 140 and script 1433 (`gDeploy`); the whole Deploy route markup 584-611 and 637-703 (section nav, Overview, Deployments, Connections, Environment variables, empty state); state and data 1012-1049, 1104-1108, 1420-1471 (`onDeploy`, header title), 1501-1511, 1621-1724 (`secByOpen`, nav groups "Deploy and observe", "Data services", "Setup"), 1809-1827; `open` tweak values `deploy`, `deploy-deployments`, `deploy-connections`, `deploy-env`, `deploy-empty`; the Getting started "Where things are" row "Deploy · Sidebar › More › Deploy" (line 1783); board `<title>` is fine, the canvas title is not |
| `canvas/canvas.json` | line 185 (More board title "…Getting started, Deploy and the sidebar's menus") and line 423 (row note "…Connected tools, Deploy and Getting started … Deploy is today's Vector Cloud console") |
| Final-list More menu on 10 boards | A "Deploy" row (and a separator before it): `AgentDashboard.dc.html:137,939`, `Brain.dc.html:143,1625`, `Codium.dc.html:133,1016`, `Models.dc.html:147-149`, `Onboarding.dc.html:140`, `Research.dc.html:147-149`, `SessionTools.dc.html:140,1766`, `Settings-More.dc.html:144,2503`, `Workflows.dc.html:165` |
| First-list More menu on 16 boards | A "Vector Cloud" button, next to rows that D13 also drops (Browser, Code editor, Terminal, "Getting started 3/7"): `Main.dc.html:103`, `Chat.dc.html:148`, `Changes.dc.html:153`, `Tasks.dc.html:124`, `Browser-A.dc.html:137`, `Browser-B.dc.html:139`, `Browser-C.dc.html:130`, `Vectorscope-Home.dc.html:113`, `Vectorscope-Review.dc.html:119`, `Settings-General.dc.html:116`, `Settings-Models.dc.html:116`, `Settings-Account.dc.html:113`, `Search.dc.html:112`, `Connections.dc.html:134`, `Automations.dc.html:118`, `Oncall.dc.html:113` |
| Specs | "Deploy" or "Vector Cloud" appears in `specs/5-app-map.md` (32 lines: section 1 row 6 and "What changed", section 2 Routes row, 3.1 `open=deploy*`, section 5 Phase B, D1, section 8), `specs/4-places.md` (6), `specs/3-screens.md` (3), `specs/1-concept.md` (2), `specs/2-blend.md` (1), `README.md` (line 60) |
| Code touching the console | `pages/home.tsx:46, 775`; `features/onboarding/spotlight-steps.ts:72, 345-357` (`home-cloud-button`, `cloud-home`, `cloud-sections` tour steps); `app.tsx:70, 884`; `features/cloud/cloud-console.css`, `product-suite.css` and `vector-premium.css` (console styles); `features/local/local-model.ts` and `permission-auto-respond.test.ts` mention "Vector Cloud" strings |

Side effects of the deletion a builder must know: (1) hosting and database account connections (Vercel, Supabase) only lived in the console, so after the deletion nothing in the app connects them; (2) the Push to GitHub and Push to GitLab buttons in Deploy › Connections go, but the "…" menu, ⌘K and `/` doors in SessionTools `overlay=push` stay; (3) Getting started loses its "Deploy" guide row; (4) the console's "Fix this deploy" hand-off to a session goes.

---

## 6. Settings and More: code with no board, and the six missing pages

### 6.1 Every Settings page in code against the boards

Registry: `packages/app/src/components/settings-v2/settings-registry.ts` (21 tabs), panel switch at `dialog-settings-v2.tsx:146-170`. The boards' nav ids differ in four places (`computer` = `hands`, `servers` = `env`, `shortcuts` = `keys`, `about` = `updates`, `notifications` = `notify`, `accessibility` = `a11y`).

| Page (code tab) | File | Board page | Coverage |
|---|---|---|---|
| account | `account.tsx` | Settings-Account | drawn |
| roadmap | `roadmap.tsx` | Settings-More `roadmap` | drawn |
| remote | `remote.tsx` | Settings-More `remote` (+ `pair` dialog) | drawn (pairing is a dialog on the board, inline today: MAP 8 item 6) |
| production | `features/cloud/ops/ops-settings.tsx` | Settings-More `production` | drawn; keep (not the console) |
| general | `general.tsx` | Settings-General `general` | drawn |
| memory | `memory*.tsx` | Brain | drawn |
| local | `local.tsx` | Settings-More `local` | drawn |
| **everywhere** | `everywhere.tsx`, `everywhere-model.ts` | none | **no board.** Not in any board's nav. Oncall `view=sources` and `view=setup` draw the on-call side only. |
| usage | `usage.tsx` | Settings-General `usage` | **partly drawn:** streak, heatmap, 80% notify. Not drawn: Favorite models, Effort profile, Vector helpers cards, Refresh, "Calculating local usage...", "Usage data is unavailable" (usage.tsx 181-462) |
| spend | `spend-limits.tsx` | Settings-More `spend` | drawn |
| github | `github-agents.tsx` | Settings-More `github` | drawn bound; nav row missing from the three Settings-* boards |
| **subagents** | `subagents.tsx` | Settings-General `agents` (specialists, limits, workflows), Settings-More `playbooks` | **partly drawn.** The Connected tools block becomes a link row; the stop-work confirm is Settings-More `dialog=stop-work`. Settings-Agents is expected to draw the full page |
| computer (Hands) | `computer.tsx` | Settings-More `hands` | drawn |
| providers | `providers.tsx` | Settings-General `providers` | drawn |
| models | `models.tsx` | Settings-Models | drawn |
| **servers** | `servers.tsx` | Settings-More `env` (+ `add-server`, `edit-server`) | **drawn** under the name "Environment & servers"; WSL rows (Windows only) not drawn |
| trust | `project-trust.tsx` | Settings-More `trust` | drawn |
| shortcuts | `components/settings-keybinds.tsx` | Settings-More `keys` | drawn |
| notifications | `notifications.tsx` | Settings-More `notify` | drawn |
| accessibility | `general.tsx` | Settings-More `a11y` | drawn |
| **about** | `about.tsx` | Settings-More `updates` | **drawn** (update card, downloading / ready / failed) |
| (no tab) appearance, browser | none (reduce-animations switch only, `general.tsx:271`) | Settings-General `appearance`, `browser` | new pages, no code |
| **vectorscope (card)** | `settings-v2/vectorscope.tsx` 118-210 (Enable reviews, Review model, Model variant, Save) | none (Settings-Models `menu=review-model` draws only the model row) | **no board** |
| (inside general) Second opinion / Verified completion | `second-opinion-model.ts`, `features/judge/verified-completion.ts` | none (MAP: "Settings-General row not drawn; build from the code") | no board |
| teams | `components/settings-teams.tsx`, `settings-vector-teams.tsx` | none | out of the redesign (no team features) |

**The six pages you named.** Checked against the boards in the repository:
- **No board at all:** everywhere, and the Vectorscope settings card.
- **Drawn but shallow or under another name:** usage (missing its three cards and states), subagents (as the Agents page, with Playbooks on Settings-More), servers (as "Environment & servers"), about (as "Updates & about").
- Settings-Agents and Settings-Review, still being drawn, are expected to take subagents, the Vectorscope card and the Second opinion row. Nothing in the repository says where everywhere will go: ask the owner (Q4).

### 6.2 More: code with no board

More has no row without a board once Deploy is gone (Agent Dashboard, Coordinated runs, MCP, Plugins, Connected tools and Getting started are all drawn). Sidebar and Home code that no board draws:
- Today's **Browser**, **Terminal** and **Code editor** rows in `workspace-navigation.tsx` (Browser at 612). They leave More on purpose (Panels, header Terminal, Agent / Editor switch).
- The **Engineering Console** drawer (`pages/layout-new.tsx:7355`): retired, nothing opens it.
- The legacy shell (`pages/layout.tsx`, `pages/layout/sidebar-*.tsx`, the `data-vector-navigation-legacy` block at `pages/layout-new.tsx:7053`, `/:dir/session/:id` routes in `app.tsx`): not redesigned; decide whether it stays behind `shell.signature` or goes.
- Not drawn, built from today's UI on the nearest recipe (from MAP section 2): toasts with actions, Hands banner states beyond working / paused, native menus and tray, titlebar session tabs, inline rename, image preview, dictation state, terminal tab right-click menu, editor "Open a file to begin" state, worktree merge results, the cloud bar's "Download your files" line, presence chip, Vector Remote phone app (`packages/app/src/phone`), the research source viewer, Done by Morning's empty list.

---

## 7. Questions for the architect or owner

- **Q1.** New-session headline. Chat `view=new` says "Give Vector one concrete outcome." with placeholder "Ask anything, / for commands, @ for context..."; Onboarding's stage says "What should we build?" and the first-run card. Ruling 1 says follow the boards, but the boards disagree. Which wins, and does it differ on first run?
- **Q2.** Do `pickers` (below | inside), `attach` (left | right), `active` (purple | neutral) and `sidebar=rail` all ship, or only the defaults? "Fewer controls" argues for defaults only.
- **Q3.** The 16 older boards draw the old first More list (Browser, Code editor, Terminal, Vector Cloud, "Getting started 3/7"). D13 already says use the final list; with Deploy gone it is: Agent Dashboard, Coordinated runs (conditional), MCP, Plugins, Connected tools (conditional), Getting started 2/3.
- **Q4.** Where does the Vector everywhere Settings page live (code tab `everywhere`)? Not in any nav.
- **Q5.** The nav on Settings-General, -Models and -Account has no GitHub or Playbooks row; Settings-More adds GitHub. Add both to the shared nav.
- **Q6.** Hosting and database account connections vanish with the console. Is that intended?
- **Q7.** MAP section 8 lists 12 "still to settle" items; items 1, 2, 3, 4, 5 and 12 affect boards in this index.

---

## 8. Build table

Phase A = frame (one writer, everyone waits), B = screens, C = new features. "Lane" is MAP section 5's suggested split. Size: S about a day, M two to three days, L about a week, XL more than a week for one builder (by number of states, new components and code touched).

| Board | Phase | Lane | Size | Depends on |
|---|---|---|---|---|
| Main | none | none | none | Superseded; build nothing |
| Sidebar | none | none | none | Superseded; build nothing |
| Chat | A | Fable | XL | tokens `--vxs-*`, component recipes, `shell.signature` flag |
| Changes | A | Fable | M | Chat (side panel, header) |
| More (menus + More menu) | A | Fable | M | Chat (sidebar) |
| More (Getting started dialog, Help drawer, feedback, notes, update) | B | Fable | M | More menus, Walkthrough (Take the tour) |
| Tasks | B | Opus | L | Chat; Codium (cloud card); Workflows (Race) |
| Browser-A | B | Fable | L | Chat, Panels button |
| Browser-B | B | Fable | M | Browser-A |
| Browser-C | B | Fable | XL | Browser-A; desktop browser agent (exists) |
| Vectorscope-Home | B | Opus | L | Chat sidebar, ROUTE header |
| Vectorscope-Review | B | Opus | XL | Vectorscope-Home |
| Settings-General | B | Sonnet | L | Chat sidebar; Settings route shell (first of the four) |
| Settings-Models | B | Sonnet | M | Settings-General shell |
| Settings-Account | B | Sonnet | M | Settings-General shell |
| Settings-More | B | Sonnet | XL | Settings-General shell; Onboarding step=clone recipe (GitHub sign-in) |
| Brain | B | Sonnet | XL | Settings-General shell; Chat docks (`tab=chat`, `consent`) |
| Search | B | Sonnet | M | Chat; Settings page index (ids from Settings-General) |
| Connections | B | Sonnet | M | More menu; Settings-General (link row) |
| Automations | B | Sonnet | M | Chat sidebar, ROUTE header |
| AgentDashboard | B | Opus | L | More menu; Chat header; Models (`picker=true`) |
| Workflows | B | Opus | XL | More menu (drawer); Tasks (Race, Show tasks) |
| Models | B | Opus | L | Chat composer; Settings-Models (shared sample data) |
| Codium | B | Fable | L | Tasks (cloud card); Panels pane strip; Settings-Account (`plans=true`) |
| Onboarding | B | Sonnet | L | Chat (`view=new`); More (Getting started) |
| SessionTools | B | Fable | XL | Chat docks, header, Panels; Tasks (`overlay=watch`) |
| Research | B | Fable | L | Panels pane strip; Artifacts (report) |
| Plan | C | Fable | L | Chat, Panels button, Changes (file chips) |
| Artifacts | C | Fable | L | Panels button; Browser-A (pages, screenshots) |
| Simulator | C | Fable | XL | Panels button; new desktop simulator bridge |
| Oncall | C | Opus | XL | Chat sidebar; Settings › GitHub (Settings-More); everywhere backend |
| Commands | C | Sonnet | M | Chat composer "/" menu; Hands (exists); host chip |
| Walkthrough | C | Sonnet | M | Chat; Panels button; Search; Help menu |
| Settings-Agents (being drawn) | B | Sonnet | M (est.) | Settings-General shell; no board yet |
| Settings-Review (being drawn) | B | Sonnet | M (est.) | Settings-Models (review-model row); no board yet |
