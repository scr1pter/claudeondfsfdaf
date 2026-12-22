# Lanes: the remaining work

Made on 2026-12-22 from the merged code at `aebf41635`. This replaces the schedule in plan.md section 9. Which file decides what:

- **[OWNERS.md](OWNERS.md)** decides who builds a unit and what it must wait for. If this page disagrees with it, OWNERS.md wins.
- **This page** decides size, files, order in shared files, how big units are split, and the calendar.
- **[plan.md](plan.md)** sections 3 to 6 hold each unit's full description.

**Where we are.** Merged: U01 to U13, U10B, U15 and the gate tools. U14 is claimed. Left: 57 units before the freeze (35.25 helper-days as sized below) and 6 after it. **17 can be worked on now.**

How to read the tables:

- **Builder:** *lead* or *partner*, from OWNERS.md. "Partner" may be several agents: claim a unit first.
- **Size:** S = a quarter day, M = half a day, L = a full day for one agent, with its gate and one round of fixes.
- **Strength:** *strong* needs careful reasoning (state, desktop, engine, tricky layout). *Fast* follows a pattern that exists.
- **Start:** "now" = its registry, recipes and host are merged. "Its document" = the plan being written on the branch `redesign-features`; OWNERS.md says not to start before that document is on `redesign`. "With its brief" = `briefs/uNN.md` comes first.
- **Paths** are relative to `packages/app/src/signature`; `pages/`, `components/`, `features/` and `context/` are in `packages/app/src`; `desktop/` and `engine/` are in `packages/`.
- Every unit also owns its new files `i18n/<area>.ts`, `signature-states/<Board>.ts`, `signature-scenarios/<name>.ts` and `e2e/signature/<area>.spec.ts`. A split unit adds only its own values to a states file that a sibling created.
- U07B, U53A and U56 are new numbers, proposed here. The lead confirms them in OWNERS.md.

## 1. What to take first

1. **U17**: twelve Settings units wait for it, and three more through them or OWNERS.md.
2. **U07B**: the keyboard, deep links and other screens cannot reach a new screen without it.
3. **U53A**: no CI run exists for `redesign`. We must learn what is red now, not on Dec 30.
4. **U20**, **U19**, **U24A**, **U34C**, **U27**: each has something waiting behind it.
5. Then any open unit, in the order of the table for your number of helpers (section 6).

## 2. The lanes

A lane is a queue for one or two agents. You may take a unit from any lane, if OWNERS.md gives it to you.

### Lane A: Frame and seams (the lead's lane)

The parts other units plug into. Only this lane may edit frame files.

| Unit | Name | Builder | Size | Strength | Start | States to pass | Owns | Unblocks |
|---|---|---|---|---|---|---|---|---|
| **U07B** | Doors, bridge and feeds | lead | L | strong | **now** | no board state; flag-off baselines unchanged, every door still opens today's surface | `places/outlet.tsx`, `frame/{doors.ts,shell-bridge.tsx,overlays.tsx,frame-root.tsx,feeds.ts}`, `registry/feeds.ts`, `registry/load.glob.ts`, `pages/layout-new.tsx`, the callers of `DialogSettings`, `.gitattributes` | U26A, U26C; the real buttons of U25A, U27, U32 |
| **U14** | New session and Home | lead | L | strong | claimed | Chat view=new with sidebar=expanded, rail, hidden; Onboarding step=welcome (stage only) | `session/{new-session,home}.tsx`, a new `session/new-session.css`, `pages/new-session.tsx`, `signature-states/Chat.ts` (view=new), `signature-states/Onboarding.ts` (creates it) | U16, U30A, U30B |
| **U16** | Frame conformance and freeze | lead | L | strong | after U07B, U14 | Chat (all values in scope), More (open=more and every menu but feedback, notes, update), Simulator (frame only) | every Stage 2 file while it runs; `signature-states/frame-masks.ts`; `status/frame.md` | a frozen frame for U50 |

- **U07B:** New unit, not in OWNERS.md: it touches `frame/` and `registry/`, so the lead reviews it whoever builds it. Today a new place or overlay is reached only from the sidebar; the keyboard, deep links and other screens still open the old surface, because their openers live in `layout-new.tsx`. Make each opener ask one `openDoor(id, props)`: a registered place or overlay wins, else today's surface. Add the missing data and actions to `ShellBridge` (agent workspaces, coordinated runs, launcher, review callbacks, team conversations, onboarding steps). First commit, on its own and merged at once: `places/outlet.tsx` must wait for `settings.ready()` before it sends an unknown place to Home (today every place opened by address or reload lands on Home; the fix was tried and works). Mount `VxsToastRegion` (nothing mounts it today). Add a feeds registry for facts that must load while their screen is closed. Mark the two append-only files `merge=union`. Push the new types in the first hour.
- **U14:** **Claimed by the lead on Dec 22** (branch `redesign-u14`). Pass `where` to the chip row (status/u11.md); the old project row must go. The branch menu is checked here for the first time.
- **U16:** Not a gate for the screen units any more. Apply the settled defaults (section 5), export shared masks for the frame parts where a board differs from Chat, and answer the frame requests in `questions/`. Known open items are in `status/m-frame.md`: the chips row at 0.53% on a Mac (92 px, one glyph), the Simulator sidebar top at 2.60% (order in Live, the purple line), the count 5 against 4, and new flag-off baselines to shoot and commit.

### Lane B: Settings

Everything waits for U17, which is medium-sized: do it first. After it, the pages are independent, so this lane takes the most helpers at once.

| Unit | Name | Builder | Size | Strength | Start | States to pass | Owns | Unblocks |
|---|---|---|---|---|---|---|---|---|
| **U17** | Settings shell and page parts | lead | M | strong | **now** | Settings-General shell=route, page=general (frame and nav only), branches=true, false | `places/settings.place.tsx`, `settings/{shell,nav,search-index,parts}.tsx`, `settings/settings.css`, empty states files for the four Settings boards | every Settings page |
| **U37A** | Settings: General and Providers | partner | M | fast | after U17 | Settings-General page=general, providers | `settings/pages/{general,providers}.page.tsx` | - |
| **U37B** | Settings: Appearance and Browser | partner | M | fast | after U17 | Settings-General page=appearance, browser | `settings/pages/{appearance,browser}.page.tsx` | - |
| **U38A** | Settings: Default models | partner | M | fast | after U17 | Settings-Models menu=none, review-model; local=true, false | `settings/pages/models.page.tsx` | - |
| **U38B** | Settings: Account and billing | partner | M | strong | after U17 | Settings-Account signedIn, plans, change, payment, codium, founding, delete, branches (every value) | `settings/pages/account.page.tsx` | U32 |
| **U39A** | Settings: Hands and Vector Local | partner | L | fast | after U17 | Settings-More page=hands, local; dialog=hands-setup, hands-try, local-setup, local-allow, network-log; state=local-check, hands-record | `settings/pages/{hands,local}.page.tsx` | - |
| **U39B** | Settings: GitHub and Playbooks | partner | M | fast | after U17 | Settings-More page=github, playbooks; dialog=github-run, stop-work; state=github-signin, github-bind, github-workflow, github-preview | `settings/pages/{github,playbooks}.page.tsx` | - |
| **U40A** | Settings: Remote and Production | partner | M | fast | after U17 | Settings-More page=remote, production; dialog=pair | `settings/pages/{remote,production}.page.tsx` | - |
| **U40B** | Settings: Servers, Trust, Spend | partner | M | fast | after U17 | Settings-More page=env, trust, spend; dialog=add-server, edit-server | `settings/pages/{servers,trust,spend}.page.tsx` | - |
| **U41** | Settings: Shortcuts, Notifications, Accessibility, Roadmap, About | partner | M | fast | after U17 | Settings-More page=keys, notify, a11y, roadmap, updates; state=keys-recording, keys-conflict, updates-downloading, updates-ready, updates-failed | `settings/pages/{shortcuts,notifications,accessibility,roadmap,about}.page.tsx` | - |
| **U42A** | Settings: Usage and Subagents | partner | M | fast | after U17 | Settings-General page=usage, agents (drawn parts) | `settings/pages/{usage,subagents}.page.tsx` | - |
| **U42B** | Settings: Vector everywhere and VectorScope | partner | M | fast | after U17 | no board: recipe audit against Settings-More page=hands | `settings/pages/{everywhere,review}.page.tsx` | - |
| **U29A** | Memory page (Brain) | partner | L | fast | after U17 | Brain tab=skills, memory, insights, documents, document, backup; guard=true | `settings/pages/memory.page.tsx`, `screens/brain/*`, `signature-states/Brain.ts` | U29B |

- **U17:** Place and page registries are merged. Build `parts.tsx` first (page title, section, card, row with a control, note) from the General and Settings-More boards, and push it within two hours: twelve units copy it. `ctx.openPlace("settings", "<page>")` opens a page. Opening it by address fails until U07B's first commit (the place fix) is merged, and nothing in the frame opens it until the rest of U07B is.
- **U37A:** Includes the Second opinion and Verified completion rows, built from code (no board).
- **U37B:** Translucent sidebar binds to `useShellAppearance()`. Frame, Density, When hidden and Open sessions as tabs need stores: ask lane A for frame changes.
- **U38A:** Reuse `models.tsx` logic. Read-only on the picker files (U24A owns them).
- **U38B:** Billing opens today's billing window. No real host, no real payment in any test. Percentages only.
- **U39A:** Nine renders. Reuse `computer-model.ts`, `features/local/*`. Creates the card values U42B copies.
- **U39B:** Reuse `features/github-agents/*`, `workflow-settings-model.ts`.
- **U40A:** Production is `features/cloud/ops/*`: it stays (it is not the deploy console).
- **U40B:** Import `spend-limits-model.ts`; do not edit any budget file. The status chip's Manage servers opens this page.
- **U41:** Shortcuts lists the commands registry and today's keybinds.
- **U42A:** Undrawn cards use the same card part. Connected tools becomes a link row to `/place/connections`.
- **U42B:** Everywhere sits right after Remote (O2). Reuse `everywhere-model.ts`.
- **U29A:** Five tabs (D9). Reuse every `memory-*-model.ts`.

### Lane C: Browser and Tasks

The panes beside a session that already have today's code behind them.

| Unit | Name | Builder | Size | Strength | Start | States to pass | Owns | Unblocks |
|---|---|---|---|---|---|---|---|---|
| **U18** | Changes panel states | partner | S | fast | **now** | Changes view=list, expanded, reader, empty; mode=git, branch, turn | `panels/changes.panel.tsx`, `signature-states/Changes.ts`, `signature-scenarios/changes.ts` | - |
| **U19** | Tasks pane | partner | L | strong | **now** | Tasks mode, hands, cloud, scroll, empty (every value) | `screens/tasks/*`, one line in `pages/session.tsx` | U32, U26A, U26B, U26C |
| **U20** | Browser, beside the chat | partner | L | strong | **now** | Browser-A state=empty, idle, driving, control, waiting; steps, tabs=true, false | `panels/preview.panel.tsx`, `screens/browser/*`, `pages/session/preview-panel.tsx` (small exports) | U21, U22A |
| **U21** | Browser: Run view | partner | M | strong | after U20 | Browser-B state (5), card=chat, steps, minimized | `screens/browser/run-view.tsx`, `run-card.tsx`, one line in `pages/session.tsx` | - |
| **U22A** | Browser: Inspect view | partner | L | strong | after U20 | Browser-C state (5), device (4), drawer (4), pick=true, false | `screens/browser/inspect-view.tsx`, `inspect/*` | - |
| **U22B** | Browser logs for Inspect (desktop) | partner | S | strong | **now** | no board: unit tests on the reader | `desktop/src/main/browser-agent.ts` (one read), `ipc.ts`, `preload/{index,types}.ts` (own lines) | real data for U22A |

- **U18:** Host merged. The panel's inside stays today's. A good first unit.
- **U19:** Host merged. Swap `<BackgroundTasksPane/>` in session.tsx with a flag check; keep the placement rules of SESSION 3.4.
- **U20:** Host merged. Keep the pane id `preview`. The live page is a native view above all DOM: never draw over it. Leave stub `run-view.tsx` and `inspect-view.tsx`.
- **U21:** Full stage with a floating chat card.
- **U22A:** Build on the types U22B pushes; a fake log list in the scenario is enough for the gate.
- **U22B:** One read-only call for the console and network logs the desktop already keeps.

### Lane D: New panes

Plan, Artifacts, Simulator, Research, Cloud computer. A pane is one file; the header, the strip and the menus pick it up.

| Unit | Name | Builder | Size | Strength | Start | States to pass | Owns | Unblocks |
|---|---|---|---|---|---|---|---|---|
| **U44** | Plan pane | lead | L | strong | after its document | Plan state=ready, drafting, running, done, stopped, empty; edit=true | `panels/plan.panel.tsx`, `screens/plan/*`, own lines in `session-composer-region.tsx` (plan dock) | - |
| **U45** | Artifacts pane | lead | L | strong | after its document | Artifacts view=list, preview, empty; scope=session, project | `panels/artifacts.panel.tsx`, `screens/artifacts/*`, `data/artifact-index.ts` | U33 `report` |
| **U46A** | Simulator pane | partner | M | strong | after its document | Simulator state (8), logs=true | `panels/simulator.panel.tsx`, `screens/simulator/*`, `features/simulator/types.ts`, `signature-states/Simulator.ts` | the types U46B implements |
| **U46B** | Simulator desktop bridge | partner | L | strong | after its document | no board: unit tests with a fake `xcrun` | `desktop/src/main/simulator.ts` + test, own lines in `ipc.ts`, `preload/{index,types}.ts` | U46C |
| **U46C** | Simulator engine tool | partner | M | strong | after its document, U46B | no board: tool unit test | `engine/src/tool/simulator.{ts,txt}`, one line in `tool/registry.ts`, the tool row in `screens/simulator/tool-row.tsx` | - |
| **U33** | Deep research | partner | M | fast | after its document | Research view=plan, running, report | `panels/sources.panel.tsx`, `screens/research/*` | - |
| **U49** | Cloud computer pane | partner | L | strong | after its document | Codium view=watch, control | `panels/cloud-computer.panel.tsx`, `screens/cloud-computer/*`, `desktop/src/main/hosted-window.ts`, own lines in `ipc.ts`, `preload/{index,types}.ts` | - |

- **U44:** Panel registry merged. Client-side plan model from plan mode and the todo tool. If U34C is open, let it merge first for the dock.
- **U45:** Panel registry merged. The index is derived from session parts; no engine change. Export `openArtifact()` for U33.
- **U46A:** Built on a fake bridge. Push `features/simulator/types.ts` in the first hour: U46B implements it. macOS only.
- **U46B:** List, boot, install, launch, frames, taps, build logs, behind the Hands permission gate. Never boots a real simulator in a test.
- **U46C:** First to drop if behind (section 6).
- **U33:** `plan` and `running` need nothing. `report` opens in the Artifacts pane, so that one state waits for U45.
- **U49:** The pane passes on a fake stream first; the embedded live view is the second half, with today's window as the fallback. Shares `signature-states/Codium.ts` with U32.

### Lane E: Session, composer and commands

Docks, dialogs, the model picker, the "/" menu.

| Unit | Name | Builder | Size | Strength | Start | States to pass | Owns | Unblocks |
|---|---|---|---|---|---|---|---|---|
| **U34A** | Context, not found, child session | partner | M | fast | **now** | SessionTools view=context, notfound, child | `panels/context.panel.tsx`, `screens/session-tools/{context,not-found}.tsx`, creates `signature-states/SessionTools.ts`, own lines in `pages/session.tsx` | - |
| **U34B** | Editor and terminals | partner | M | strong | **now** | SessionTools view=editor, terminal | `panels/codespace.panel.tsx`, `screens/session-tools/{editor,terminal}.*`, `pages/session/session-side-panel.tsx`, `terminal-panel.tsx` | - |
| **U34C** | Docks above the composer | partner | L | strong | **now** | SessionTools view=docks, docks2 | `composer/docks-session.{tsx,css}`, `pages/session/composer/session-composer-region.tsx` | U29B |
| **U35** | Session dialogs | partner | M | fast | **now** | SessionTools overlay=find, status, share, fork, push, push-new, delete, watch | `screens/session-dialogs/*`, `components/session/{session-actions.ts,session-action-dialogs.tsx}` | - |
| **U24A** | Model picker | partner | M | strong | **now** | Models view=picker, search; account=codium, free, keys; local, limit=true | `composer/model-picker/*`, `components/dialog-select-model.tsx`, `model-picker-state.ts` | U24B, U25A |
| **U24B** | Model dialogs | partner | M | fast | after U24A | Models view=training, manage, sent | `composer/model-picker/{manage,training,sent}.tsx` | - |
| **U43A** | "/" menu and command rows | lead | M | strong | after its document | Commands state=menu, palette, cloud | `commands/*.command.ts` (new areas), `components/prompt-input/slash-popover.tsx`, `composer/popover.tsx`, creates `signature-states/Commands.ts` | - |
| **U43B** | Computer use: first run, running, alongside | lead | M | strong | after its document | Commands state=firstrun, running; mode=alongside | `overlays/hands-first-run.overlay.tsx`, `screens/commands/*`, `desktop/src/main/windows.ts`, own lines in `ipc.ts`, `preload/{index,types}.ts` | - |
| **U32** | Codium: Done by Morning, jobs, alert, limit | partner | M | fast | after U19, U38B | Codium view=morning, jobs, alert, limit | `overlays/{morning,cloud-jobs}.overlay.tsx`, `screens/codium/*`, creates `signature-states/Codium.ts`, `pages/session/timeline/turn-error-card.tsx` | - |
| **U29B** | Memory in a session | partner | S | fast | after U29A, U34C | Brain tab=chat, consent | `screens/brain/in-session.tsx`, own lines in `session-composer-region.tsx` | - |

- **U34A:** Host merged; the child notice is U12's, check it.
- **U34B:** The only unit that may edit the side panel file. The fake backend crashes the editor with the flag off too (status/u15.md): fix the scenario first.
- **U34C:** U12 is merged. Question, tool ask, todo, revert, interrupted, queue. Draw the spend stop in a new file; do not edit `budget-stop.tsx`.
- **U35:** U10's action seam is merged, so U34 is not needed. No real push or share in a test.
- **U24A:** U11's controlled popover is merged. Percentages only, never tokens or prices.
- **U24B:** Same scenario file as U24A.
- **U43A:** Commands registry merged; nothing draws `commands.slash()` yet. No `/agent`, no `/workspace`. `state=palette` is gated once U23 is merged.
- **U43B:** Alongside narrows the window and restores it. Write the name as `Hands.NAME`.
- **U32:** Overlay registry merged; the toast needs U07B's region. Percentages only.

### Lane F: Places

Full-stage screens behind a sidebar verb or a More row.

| Unit | Name | Builder | Size | Strength | Start | States to pass | Owns | Unblocks |
|---|---|---|---|---|---|---|---|---|
| **U27** | Vectorscope overview | partner | M | strong | **now**, with its brief | Vectorscope-Home state=idle, running, estimate, signedout, local; evidenceNotes=true | `places/vectorscope.place.tsx`, `screens/vectorscope/*`, small exports from `features/pull-requests/*` | U28 |
| **U28** | Vectorscope review run | partner | L | strong | after U27 | Vectorscope-Review state, filter, evidence, peek, menu (every value) | `screens/vectorscope/review/*` | - |
| **U25A** | Agent Dashboard | partner | M | strong | after U24A | AgentDashboard view=board, list, empty; card=review; conflict, messages=true, false | `places/agent-dashboard.place.tsx`, `screens/agents/*`, `more/agent-dashboard.more.ts` | U25B, U26A, U26B, U26C |
| **U25B** | Installed agent session | partner | M | strong | after U25A | AgentDashboard view=agent, opening; picker, failed=true | `screens/agents/session/*`, small exports from `features/agents/*` | - |
| **U31A** | Connections | partner | M | fast | **now**, with its brief | Connections filter (5), selected (4), local=true, dialog=mcp, plugins | `places/connections.place.tsx`, `screens/connections/*`, `more/{mcp,plugins,connected-tools}.more.ts` | - |
| **U31B** | Automations | partner | M | fast | **now**, with its brief | Automations view=list, create, created, empty | `places/automations.place.tsx`, `screens/automations/*` | - |
| **U47A** | On-call | partner | L | strong | after its document | Oncall view=inbox, rules, sources, setup, empty; request (4); duty=on, off | `places/oncall.place.tsx`, `screens/oncall/*`, `features/oncall/types.ts` | - |
| **U47B** | On-call inbox API | partner | M | strong | after its document | no board: engine unit tests | one read endpoint and a `duty` setting in `packages/engine` and `packages/core`, then `bun run generate` in `packages/client` | real data for U47A |
| **U56** | Screens no board shows | partner | M | strong | after its document, U17 | no board: recipe audit; the states come from its document | new files only, as its document lists | - |

- **U27:** Place registry merged and the verb already looks for the id `vectorscope`. Starting a review goes through the bridge U07B extends.
- **U28:** Reuse the detail pane's model code; export it, do not copy it.
- **U25A:** Place registry merged; agents are on the bridge, conversations come with U07B.
- **U25B:** Say "agent", never a product name, in code and copy; names come from data.
- **U31A:** Place registry merged.
- **U31B:** Place registry merged; the verb does nothing until this file exists. Feed the next run time with a feed (U07B).
- **U47A:** Place registry merged; the verb does nothing until this file exists. Push the types first; gate on fake data.
- **U47B:** Only if today's endpoints cannot list requests with a status. Existing config writers stay.
- **U56:** New number for the last row of OWNERS.md: Permissions, Zero data retention, the engine-stopped notice and others. The size is a guess until the document exists.

### Lane G: Overlays and first run

The palette, dialogs, drawers, the walkthrough, onboarding.

| Unit | Name | Builder | Size | Strength | Start | States to pass | Owns | Unblocks |
|---|---|---|---|---|---|---|---|---|
| **U23** | Search palette | partner | M | fast | after U17 | Search query=empty, model; scope=all, files | `overlays/palette.overlay.tsx`, `screens/search/*`, `components/dialog-select-file.tsx`, `context/command.tsx` | - |
| **U26A** | Coordinated runs and the launcher | partner | M | strong | after U07B, U19, U25A | Workflows surface=drawer (running, failed, empty), launcher (agent, together, run, installed) | `overlays/{coordinated-runs,launcher}.overlay.tsx`, `screens/workflows/runs/*`, `more/coordinated-runs.more.ts` | - |
| **U26B** | Workflow and Race dialogs | partner | M | strong | after U19, U25A | Workflows surface=workflow (list, form, sent), race | `overlays/{workflow,race}.overlay.tsx`, `screens/workflows/dialogs/*`, creates `signature-states/Workflows.ts` | - |
| **U26C** | Review sheet and merge | partner | M | strong | after U07B, U19, U25A | Workflows surface=review, merge | `overlays/review-sheet.overlay.tsx`, `screens/workflows/review/*` | - |
| **U30A** | First run steps | partner | M | fast | after U14 | Onboarding step=signin, connect, connect-key, connect-oauth, connect-custom, folder, clone, trust, ready | `screens/onboarding/*` | - |
| **U30B** | Launch, error, unreachable, crash | partner | M | fast | after U14 | Onboarding step=launch, error, unreachable, crash | `screens/startup/*`, flag checks in `pages/error.tsx` | - |
| **U36** | Getting started, Help drawer, feedback, notes, update | partner | M | fast | **now**, with its brief | More open=getting; menu=feedback, notes, update | `overlays/{getting-started,help-drawer,feedback,release-notes}.overlay.tsx`, `more/getting-started.more.ts` | - |
| **U48** | Walkthrough | partner | M | fast | after its document | Walkthrough step=welcome, 1, 2, 3, 4, replay | `overlays/walkthrough.overlay.tsx`, `screens/walkthrough/*` | - |

- **U23:** Overlay registry merged; `settingsPages.search()` works on an empty list, but the Settings group is only real once U17 is merged.
- **U26A:** Today's state lives inside `layout-new.tsx`; it reaches you only through U07B's bridge. Copy per D5 and D6.
- **U26B:** Reuse `workflow-model.ts` and `features/race/*`. Its code needs neither U19 nor U25, but OWNERS.md sets that order.
- **U26C:** Reuse `parallel-diff-review.tsx`; actions come from the bridge.
- **U30A:** The welcome stage is U14's. Never type a real key; fakes only.
- **U30B:** Leave the launch HTML as it is. `Onboarding.ts` comes from U14.
- **U36:** Overlay registry merged. No Deploy row (masked on the board).
- **U48:** Its targets (sidebar, header, composer) are merged. Reuse `spotlight-geometry.ts`.

### Lane H: Finish

Starts after the freeze, except U53A, which starts now.

| Unit | Name | Builder | Size | Strength | Start | States to pass | Owns | Unblocks |
|---|---|---|---|---|---|---|---|---|
| **U53A** | CI green on `redesign`, flag off | lead | M | strong | **now** | no board | CI fixes only, by the owner of the failing file | a safe flip |
| **U50** | Sweep of all boards | lead | S | fast | after every feature unit | all 30 boards, every state | `status/sweep.md` | U51, U52 |
| **U51** | Fixes: frame, session, panes, overlays | lead | L | strong | after U50 | the failures U50 lists | the files of the units it fixes | U54 |
| **U52** | Fixes: Settings, places | lead | L | fast | after U50 | the failures U50 lists | the files of the units it fixes | U54 |
| **U53B** | Specs for the new shell | lead | M | fast | after every feature unit | no board | `packages/app/e2e/**` specs named in plan.md U53 | U54 |
| **U54** | Code review | lead | M | strong | after U51, U52, U53B | no board | reads the whole diff; fixes go to the owners | U55 |
| **U55** | Flip, cleanup, final pull request | lead | M | strong | after U54 | flag on by default | `context/settings.tsx`, `app.tsx`, `pages/layout-new.tsx`, `i18n/en.ts`, the deploy console files (O3) | - |

- **U53A:** No CI run exists for `redesign` yet: its workflows run on pull requests. Open the draft pull request `redesign` into `main` (O5), read the failures, fix or hand them out. Finding these on Dec 30 would sink the date.
- **U50:** Run in three parts at once on different machines. Group failures into the two fix units.
- **U51:** Split again by board if two helpers are free.
- **U52:** Split again by board if two helpers are free.
- **U53B:** Rewrite the old specs that assume the old shell, with the flag on.
- **U54:** Flag-off guarantee, copy rules, window and simulator safety. Can review merged lanes from Dec 27.
- **U55:** Merge `main` first (M4): pull requests #191, #192 and #193 change nine files the redesign also changes, so get them finished early and do not leave this merge for the last day. Delete the deploy console in its own commit. Never the cloud computer, workspaces or agents (`features/cloud/{hosted,ops}`).

## 3. What really blocks what

plan.md made every screen wait for U16. The registries, recipes, panel host and composer are merged, so no unit needs that wait any more (OWNERS.md says the same for the partner's units). Checked against the code:

| Unit | Wait in OWNERS.md or plan.md | What the code needs |
|---|---|---|
| U18, U19, U20, U34, U35 | none now | the panel host, header and composer: merged |
| U44, U45, U46A, U49 | their documents | the panel registry: merged |
| U33 | its document | merged, except `view=report`, which opens in U45's pane |
| U27, U31A, U31B, U47A | briefs or documents | the place registry: merged |
| U36, U48 | brief, document | the overlay registry: merged |
| U43A, U43B | their documents | the commands registry: merged |
| U23 | U17 | the overlay registry: merged |
| U25A | U24 | the place registry: merged |
| U26A, U26C | U19, U25 | **U07B**, which no file listed: this state lives inside `layout-new.tsx` |
| U26B | U19, U25 | the overlay registry: merged |
| U32 | U19, U38 | the overlay registry, and the toast region from U07B |
| U37 to U42, U29A | U17 | U17: a real need |

We keep the OWNERS.md waits: a simulation of the calendar ends at the same time without them. If a helper is ever idle, the lead can lift one from this table.

## 4. Shared files

**Append-only.** Add your own line at the end of the list, touch no other line. On a conflict keep both sides.
`i18n/index.ts`, `styles.css`, `packages/ui/src/signature/icons.ts`, `pages/session/session-registrations.ts`, optional fields in `data/sample.ts`.

**One owner.** Ask for a change with a "FRAME:" comment.

| File | Owner |
|---|---|
| `frame/*`, `registry/*`, `places/outlet.tsx`, `pages/layout-new.tsx` | U07B, then U16, then U55 |
| `sidebar/*`, `header/*`, `session/*`, the existing files in `composer/`, all recipes | the lead (U16); U14 for `session/{new-session,home}.tsx` |
| `settings/{shell,nav,parts}.tsx`, `settings.css` | U17 |
| `signature-scenarios/{base,header,panels,sidebar,composer}.ts` | the lead; wrap them, do not edit them |
| `pages/session/session-side-panel.tsx` | U34B |
| `app.tsx`, `context/settings.tsx`, `i18n/en.ts` | U55 |

U22A, U24A, U24B, U34C, U43A and U44 add or change files in `composer/`, so the lead reviews their pull requests before the merge (OWNERS.md, "Working together", 5).

**Two or more units.** The first in the list goes first if both are open. Each edits only its own lines; the later one merges the earlier.

| File | Order |
|---|---|
| `pages/session.tsx` (one line each) | U19, U34A, U21 |
| `pages/session/composer/session-composer-region.tsx` | U34C, U44, U29B |
| `components/prompt-input/slash-popover.tsx`, `composer/popover.tsx` | U43A only |
| `composer/box-rows.tsx` (new chip kinds) | U22A, U44 |
| `components/dialog-select-model.tsx`, `model-picker-state.ts` | U24A, U24B |
| `components/dialog-select-file.tsx`, `context/command.tsx` | U23, U43A |
| `features/pull-requests/*` | U27, U28 |
| `features/agents/*` | U25A, U25B |
| `features/background-tasks/*` | U19; `workflow-dialog.tsx` and `workflow-model.ts` U26B |
| `features/cloud/hosted/*` | U32, U49 |
| `features/computer/*` (small exports) | U39A, U43B |
| `features/memory/*` | U29A, U29B |
| `desktop/src/main/ipc.ts`, `desktop/src/preload/{index,types}.ts` | U22B, U43B, U49, U46B |
| `signature-states/SessionTools.ts` | U34A creates; U34B, U34C, U35 add |
| `signature-states/Settings-*.ts` | U17 creates; each page unit adds |
| `signature-states/Workflows.ts` | U26B creates; U26A, U26C add |
| `signature-states/{Codium,Commands,Brain,Models,AgentDashboard,Onboarding}.ts` | the first unit of each group creates; if it is not pushed yet, create it and say so in the pull request |

## 5. Settled defaults

The owner may change any of these. Build on them; do not wait.

1. **Boards disagree about a shared frame part** (header chips, status words, badges, the hairline): **the Chat board wins.** It is the main screen, and the owner likes its header buttons. So: chips before Tasks, "Agent working", Chat's badges, the hairline after scroll (and while a pane is open).
2. **A unit's own board wins for its own content.**
3. The sidebar is **264 px** wide by default. Some boards draw it wider because of long rows; the gate seeds the drawn width.
4. **O1:** the alternates `pickers=inside`, `attach=right`, `active=neutral` are not built.
5. **O2:** Vector everywhere is a Settings row right after Remote; On-call's Sources links to it.
6. **O3, confirmed by the owner:** U55 deletes the deploy console. Never the cloud computer, cloud workspaces or cloud agents.
7. **O4:** after the flip the flag stays as a hidden development command.
8. **O5:** the draft pull request `redesign` into `main` opens now (U53A).
9. The sidebar has six verbs, On-call fourth. Boards that draw five, or a Deploy row, are masked.
10. The Changes board's "click to narrow the chat" is not built.

## 6. Schedule

**The lead must give units away.** OWNERS.md gives the lead 7 helper-days before the freeze. Even building full time, with no merging, that ends at noon on Dec 29, whatever the number of helpers. At half time, which is what merging leaves, it ends in January. So every table below assumes that **the lead builds only U14 and U16**, and that helpers take U17, U07B, U53A, U43A, U43B, U44 and U45. This needs one edit to OWNERS.md by the lead. Until then those units stay the lead's.

**Critical path:** the plan documents and briefs → the feature units → the freeze → U50 → U51 → U54 → U55. No chain of units before the freeze is longer than about two and a half days, so the date depends on **the number of helpers and on fast merging**. The documents may land as late as the evening of Dec 24 without moving the end, if helpers fill the time with other units.

**Feature freeze: the end of Dec 28.** After it, only fixes from the sweep.

| Day | Everyone |
|---|---|
| Dec 22 (half day) | Claims. U17 pushes its page parts, U07B its types and the place fix. U53A opens the draft pull request. Briefs and documents are written |
| Dec 23 to 28 | The tables below. Every evening the integrator posts merged, open and blocked units on the draft pull request |
| Dec 24, evening | First check: compare with your table. If more than 3 units behind, add helpers now, not on Dec 28 |
| Dec 27 | U54 starts reading finished lanes. Pull requests #191 to #193 are in `main`, and `main` is merged into `redesign` |
| Dec 28, noon | Second check: use the drop list if more than 4 units are open. Freeze in the evening |
| Dec 29 | U50 in three parts at once, U53B; U51 and U52 start as failures come in |
| Dec 30 | U51, U52 done; U54; merge `main` again |
| Dec 31 | U55: flip, final pull request, green CI. The owner checks the desktop-only things by hand (window glass, traffic lights, billing window, Hands alongside, a real simulator) |

The tables come from a small scheduler run on the sizes above. They assume that every helper starts on Dec 22 at noon and works every day with no usage limit in the way, and that the lead builds half of its time.

### 1 lead + 8 helpers (recommended)

One size-L unit per helper per day. Features are done around noon on Dec 27: a day and a half to spare. On the busiest day 17 units are merged, so merging must be the integrator's first job.

| Day | Merged by the end of the day |
|---|---|
| Dec 22 | U17, U53A, U27, U24A |
| Dec 23 | U07B, U20, U19, U34C, U45, U28, U47A, U25A, U29A |
| Dec 24 | U18, U14, U22A, U39A, U46A, U23, U44, U26A, U38B, U37A, U37B, U38A, U21, U34A, U34B, U35, U43A |
| Dec 25 | U22B, U31A, U31B, U26B, U26C, U30A, U36, U39B, U40A, U40B, U41, U33, U24B, U43B, U49 |
| Dec 26 | U32, U25B, U16, U30B, U48, U42A, U47B, U29B, U42B, U56, U46B |
| Dec 27 | U46C |

### 1 lead + 5 helpers

The same pace. It is **three quarters of a day too long**: U46B and U46C fall on Dec 29. With the first three lines of the drop list it ends on the evening of Dec 28, with no time to spare.

| Day | Merged by the end of the day |
|---|---|
| Dec 22 | U17, U53A |
| Dec 23 | U07B, U20, U27, U19, U34C |
| Dec 24 | U14, U22A, U45, U28, U24A, U47A, U25A, U46A |
| Dec 25 | U29A, U39A, U44, U23, U26A, U18, U38B, U37A, U37B, U38A |
| Dec 26 | U21, U16, U34A, U34B, U35, U43A, U31A, U31B, U26B, U26C, U30A |
| Dec 27 | U36, U22B, U39B, U40A, U40B, U41, U49, U33, U24B |
| Dec 28 | U43B, U32, U25B, U30B, U48, U42A, U29B, U47B, U42B, U56 |
| Dec 29 | U46B, U46C |

### 1 lead + 3 helpers

**This does not fit.** At the normal pace features would end on Jan 2. The table needs half as much again from every helper, every day (Dec 13 was a day like that), and still ends on Dec 30; with the first three lines of the drop list, on the morning of Dec 30. That leaves under two days for the sweep, the fixes, the review and the flip. Start this way if you must, but add helpers by Dec 24.

| Day | Merged by the end of the day |
|---|---|
| Dec 22 | U17 |
| Dec 23 | U07B, U20, U53A, U27, U19, U34C |
| Dec 24 | U22A, U14, U45, U28 |
| Dec 25 | U24A, U47A, U29A, U39A, U44, U25A |
| Dec 26 | U46A, U23, U26A, U16, U18, U38B, U37A, U37B, U38A, U21 |
| Dec 27 | U34A, U34B, U35, U43A, U31A, U31B, U26B |
| Dec 28 | U26C, U30A, U36, U22B, U39B, U40A, U49 |
| Dec 29 | U40B, U41, U33, U24B, U43B, U32, U25B, U30B, U48 |
| Dec 30 | U42A, U47B, U46B, U42B, U56, U29B, U46C |

### What to drop first on Dec 28

Every board still gets built and gated. What goes is what is behind it, in this order:

1. **U46C**, the Simulator engine tool: agents drive the simulator in 2.0.x.
2. **U46B**, the Simulator desktop bridge: the pane is built and gated, but `canOpen` returns false in the release until the bridge exists. Tell the owner: users would not see this pane yet.
3. **The second half of U49** (live view inside the pane): Watch keeps opening today's window. **U47B**: On-call lists what today's endpoints give.
4. **The window move in U43B**: "alongside" shows its state without resizing.
5. **U42B** keeps today's two pages inside the new shell (no board draws them).
6. In "fast" units, gate the default state and the `view`, `page` or `state` values; the sweep covers the other tweaks.
7. U51 and U52 fix only what a user would notice; the rest is listed in `status/sweep.md`.

Never dropped: the frame, Chat, Changes, New session, Settings, the flag-off check, the code review, U53A.
