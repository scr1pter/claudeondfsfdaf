# Files and tips for each unit

Look up your unit here. What to build and when is in [PLAN.md](../PLAN.md).

Paths are relative to `packages/app/src/signature`; `pages/`, `components/`, `features/` and `context/` are in `packages/app/src`; `desktop/` and `engine/` are in `packages/`. Every unit also owns its new files `i18n/<area>.ts`, `signature-states/<Board>.ts`, `signature-scenarios/<name>.ts` and `e2e/signature/<area>.spec.ts`.

| Unit | Files it owns | Tip |
|---|---|---|
| **U14** | `session/{new-session,home}.tsx`, a new `session/new-session.css`, `pages/new-session.tsx`, `signature-states/Chat.ts` (view=new), `signature-states/Onboarding.ts` (creates it) | **Nearly done.** The lead handed it to Builder A on Dec 23; `status/u14.md` on the branch `redesign-u14` lists what is left. Pass `where` to the chip row (status/u11.md); the old project row must go. The branch menu is checked here for the first time. |
| **U16** | every Stage 2 file while it runs; `signature-states/frame-masks.ts`; `status/frame.md` | Not a gate for the screen units any more. Apply the settled defaults (section 5), export shared masks for the frame parts where a board differs from Chat, and answer the frame requests in `questions/`. Known open items are in `status/m-frame.md`: the chips row at 0.53% on a Mac (92 px, one glyph), the Simulator sidebar top at 2.60% (order in Live, the purple line), the count 5 against 4, and new flag-off baselines to shoot and commit. |
| **U17** | `places/settings.place.tsx`, `settings/{shell,nav,search-index,parts}.tsx`, `settings/settings.css`, empty states files for the four Settings boards | Place and page registries are merged. Build `parts.tsx` first (page title, section, card, row with a control, note) from the General and Settings-More boards, and push it within two hours: twelve units copy it. `ctx.openPlace("settings", "<page>")` opens a page. Opening it by address fails until U07B's first commit (the place fix) is merged, and nothing in the frame opens it until the rest of U07B is. |
| **U07B** | `places/outlet.tsx`, `frame/{doors.ts,shell-bridge.tsx,overlays.tsx,frame-root.tsx,feeds.ts}`, `registry/feeds.ts`, `registry/load.glob.ts`, `pages/layout-new.tsx`, the callers of `DialogSettings`, `.gitattributes`, `registry/{panels,panel-key}.ts`, `data/{live-marks,sidebar-facts}.ts` | It touches `frame/` and `registry/`, so a second agent reviews it whoever builds it. Today a new place or overlay is reached only from the sidebar; the keyboard, deep links and other screens still open the old surface, because their openers live in `layout-new.tsx`. Make each opener ask one `openDoor(id, props)`: a registered place or overlay wins, else today's surface. Add the missing data and actions to `ShellBridge` (agent workspaces, coordinated runs, launcher, review callbacks, team conversations, onboarding steps). First commit, on its own and merged at once: `places/outlet.tsx` must wait for `settings.ready()` before it sends an unknown place to Home (today every place opened by address or reload lands on Home; the fix was tried and works). Mount `VxsToastRegion` (nothing mounts it today). Add a feeds registry for facts that must load while their screen is closed. Mark the two append-only files `merge=union`. Push the new types in the first hour. Section 2 of `features/shared.md` lists the pane hooks to add. Also give each pane its opening width (PLAN.md, section 8); today the chat keeps 600 px and the panel takes the rest. |
| **U57** | `e2e/tools/signature-controls.ts`, its unit test and two small test pages, a section in `HOW-TO.md` | Same arguments as `signature-run.ts` (`<Board> --state --region --url --out`); reuse `board-shot.ts` and `signature-shot.ts`, change neither. **Step 1, list:** every control in the region of the board and of the app (role, accessible name, pressed, checked, expanded, disabled); print the missing, the extra and the different ones. On the board, count anything with a click handler, even without a role. **Step 2, click:** in the app, from a fresh state each time, use every control that is not disabled, by mouse and by keyboard. Report as dead any that changes nothing: no DOM change, focus move, route change, request or desktop-bridge call. Never leave this machine: fakes only. Wanted differences go in an optional `controls` list in the board's states file, each with a reason. A test page with one missing and one dead button must fail. |
| **U58** | `frame/sidebar-store.ts`, the handle on the sidebar's edge | Claimed by Builder A. 383 px stays the starting width. |
| **U60A** | see `status/u60a.md` on its branch | Claimed by Builder A. |
| **U60B** | `desktop/native/computer-helper/windows/**` | Claimed by Builder A. |
| **U60C** | see `status/u60c.md` on its branch | Claimed by Builder A. |
| **U20** | `panels/preview.panel.tsx`, `screens/browser/*`, `pages/session/preview-panel.tsx` (small exports) | Host merged. Keep the pane id `preview`. The live page is a native view above all DOM: never draw over it. Leave stub `run-view.tsx` and `inspect-view.tsx`. |
| **U19** | `screens/tasks/*`, one line in `pages/session.tsx` | Host merged. Swap `<BackgroundTasksPane/>` in session.tsx with a flag check; keep the placement rules of SESSION 3.4. |
| **U21** | `screens/browser/run-view.tsx`, `run-card.tsx`, one line in `pages/session.tsx` | Full stage with a floating chat card. |
| **U22B** | `desktop/src/main/browser-agent.ts` (one read), `ipc.ts`, `preload/{index,types}.ts` (own lines) | One read-only call for the console and network logs the desktop already keeps. |
| **U22A** | `screens/browser/inspect-view.tsx`, `inspect/*` | Build on the types U22B pushes; a fake log list in the scenario is enough for the gate. |
| **U43A** | `commands/*.command.ts` (new areas), `components/prompt-input/slash-popover.tsx`, `composer/popover.tsx`, creates `signature-states/Commands.ts`, `commands/slash-*`, `commands/composer*`, `context/command.tsx` | Commands registry merged; nothing draws `commands.slash()` yet. No `/agent`, no `/workspace`. `state=palette` is gated once U23 is merged. |
| **U43B** | `screens/commands/*`, the first-run dialog, the on-screen overlay's new look, `desktop/src/main/windows.ts`, own lines in `ipc.ts`, `preload/{index,types}.ts` | Alongside narrows the window and restores it. Write the name as `Hands.NAME`. The first-run dialog is a normal dialog, not an overlay file. |
| **U44** | `panels/plan.panel.tsx`, `screens/plan/*`, own lines in `session-composer-region.tsx` (plan dock), two engine tools (`plan_write`, `plan_step`), own lines in `engine/src/tool/registry.ts` and `engine/src/agent/agent.ts` | Panel registry merged. The plan comes from the two engine tools, not from the todo list, which has no ids, files or details. |
| **U45** | `panels/artifacts.panel.tsx`, `screens/artifacts/*`, `data/artifact-index.ts`, `desktop/src/main/artifact-capture.ts`, one engine route for the project list, `places/artifacts.place.tsx`, the On-call row in `sidebar/top/verbs.tsx` and its test in `e2e/signature/sidebar.spec.ts` | The sidebar row draws only when its place exists; On-call's row does the same, so put Artifacts beside it. Panel registry merged. Without the engine route, offer only "This session". Export `openArtifact()` for U33. The page capture needs a security review. |
| **U46A** | `panels/simulator.panel.tsx`, `screens/simulator/*`, `features/simulator/types.ts`, `signature-states/Simulator.ts` | Built on a fake bridge. Push `features/simulator/types.ts` in the first hour: U46B implements it. macOS only. |
| **U46B** | `desktop/src/main/simulator/*`, the Swift runner, `.github/workflows/simulator.yml`, own lines in `ipc.ts`, `preload/{index,types}.ts` | Driving uses its own ask (`simulator`), and building has another (`simulator_build`); neither uses the Hands gate. Prove touch on a macOS CI runner first. Never boots a real simulator in a test. |
| **U46C** | `engine/src/tool/simulator.{ts,txt}`, one line in `tool/registry.ts`, the tool row in `screens/simulator/tool-row.tsx` | First to drop if behind (section 6). |
| **U53A** | CI fixes only, by the owner of the failing file | No CI run exists for `redesign` yet: its workflows run on pull requests. Open the draft pull request `redesign` into `main` (O5), read the failures, fix or hand them out. Finding these on Dec 30 would sink the date. |
| **U27** | `places/vectorscope.place.tsx`, `screens/vectorscope/*`, small exports from `features/pull-requests/*` | Place registry merged and the verb already looks for the id `vectorscope`. Starting a review goes through the bridge U07B extends. |
| **U34C** | `composer/docks-session.{tsx,css}`, `pages/session/composer/session-composer-region.tsx` | U12 is merged. Question, tool ask, todo, revert, interrupted, queue. Draw the spend stop in a new file; do not edit `budget-stop.tsx`. |
| **U25A** | `places/agent-dashboard.place.tsx`, `screens/agents/*`, `more/agent-dashboard.more.ts` | Place registry merged; agents are on the bridge, conversations come with U07B. |
| **U28** | `screens/vectorscope/review/*` | Reuse the detail pane's model code; export it, do not copy it. |
| **U34A** | `panels/context.panel.tsx`, `screens/session-tools/{context,not-found}.tsx`, creates `signature-states/SessionTools.ts`, own lines in `pages/session.tsx` | Host merged; the child notice is U12's, check it. |
| **U34B** | `panels/codespace.panel.tsx`, `screens/session-tools/{editor,terminal}.*`, `pages/session/session-side-panel.tsx`, `terminal-panel.tsx` | The only unit that may edit the side panel file. The fake backend crashes the editor with the flag off too (status/u15.md): fix the scenario first. |
| **U35** | `screens/session-dialogs/*`, `components/session/{session-actions.ts,session-action-dialogs.tsx}` | U10's action seam is merged, so U34 is not needed. No real push or share in a test. |
| **U25B** | `screens/agents/session/*`, small exports from `features/agents/*` | Say "agent", never a product name, in code and copy; names come from data. |
| **U26A** | `overlays/{coordinated-runs,launcher}.overlay.tsx`, `screens/workflows/runs/*`, `more/coordinated-runs.more.ts` | Today's state lives inside `layout-new.tsx`; it reaches you only through U07B's bridge. Copy per D5 and D6. |
| **U26B** | `overlays/{workflow,race}.overlay.tsx`, `screens/workflows/dialogs/*`, creates `signature-states/Workflows.ts` | Reuse `workflow-model.ts` and `features/race/*`. Its code needs neither U19 nor U25, but PLAN.md sets that order. |
| **U26C** | `overlays/review-sheet.overlay.tsx`, `screens/workflows/review/*` | Reuse `parallel-diff-review.tsx`; actions come from the bridge. |
| **U32** | `overlays/{morning,cloud-jobs}.overlay.tsx`, `screens/codium/*`, creates `signature-states/Codium.ts`, `pages/session/timeline/turn-error-card.tsx` | Overlay registry merged; the toast needs U07B's region. Percentages only. |
| **U47A** | `places/oncall.place.tsx`, `screens/oncall/*`, `features/oncall/types.ts` | Place registry merged; the verb does nothing until this file exists. Push the types first; gate on fake data. |
| **U47B** | `desktop/src/main/oncall-*`, `packages/core/src/everywhere/{duty,oncall}.ts` | A journal in the desktop app, not an engine endpoint. Existing config writers stay. |
| **U49** | `panels/cloud-computer.panel.tsx`, `screens/cloud-computer/*`, `desktop/src/main/hosted-window.ts`, own lines in `ipc.ts`, `preload/{index,types}.ts` | The pane passes on a fake stream first; the embedded live view is the second half, with today's window as the fallback. Shares `signature-states/Codium.ts` with U32. |
| **U24A** | `composer/model-picker/*`, `components/dialog-select-model.tsx`, `model-picker-state.ts` | U11's controlled popover is merged. Percentages only, never tokens or prices. |
| **U18** | `panels/changes.panel.tsx`, `signature-states/Changes.ts`, `signature-scenarios/changes.ts` | Host merged. The panel's inside stays today's. A good first unit. |
| **U24B** | `composer/model-picker/{manage,training,sent}.tsx` | Same scenario file as U24A. |
| **U23** | `overlays/palette.overlay.tsx`, `screens/search/*`, `components/dialog-select-file.tsx`, `context/command.tsx` | Overlay registry merged; `settingsPages.search()` works on an empty list, but the Settings group is only real once U17 is merged. |
| **U37A** | `settings/pages/{general,providers}.page.tsx` | Includes the Second opinion and Verified completion rows, built from code (no board). |
| **U37B** | `settings/pages/{appearance,browser}.page.tsx` | Translucent sidebar binds to `useShellAppearance()`. Frame, Density, When hidden and Open sessions as tabs need stores: ask lane A for frame changes. |
| **U38A** | `settings/pages/models.page.tsx` | Reuse `models.tsx` logic. Read-only on the picker files (U24A owns them). |
| **U38B** | `settings/pages/account.page.tsx` | Billing opens today's billing window. No real host, no real payment in any test. Percentages only. |
| **U39A** | `settings/pages/{hands,local}.page.tsx` | Nine renders. Reuse `computer-model.ts`, `features/local/*`. Creates the card values U42B copies. |
| **U39B** | `settings/pages/{github,playbooks}.page.tsx` | Reuse `features/github-agents/*`, `workflow-settings-model.ts`. |
| **U40A** | `settings/pages/{remote,production}.page.tsx` | Production is `features/cloud/ops/*`: it stays (it is not the deploy console). |
| **U40B** | `settings/pages/{servers,trust,spend}.page.tsx` | Import `spend-limits-model.ts`; do not edit any budget file. The status chip's Manage servers opens this page. |
| **U41** | `settings/pages/{shortcuts,notifications,accessibility,roadmap,about}.page.tsx` | Shortcuts lists the commands registry and today's keybinds. |
| **U42A** | `settings/pages/{usage,subagents}.page.tsx` | Undrawn cards use the same card part. Connected tools becomes a link row to `/place/connections`. The Agents page carries the workflow and Playbooks sections or a link to `/place/settings/playbooks`: Playbooks loses its own row as soon as `subagents` is registered, and so does Vectorscope (`review`) once `models` is (U42B). |
| **U42B** | `settings/pages/{everywhere,review}.page.tsx` | Everywhere sits right after Remote (O2). Reuse `everywhere-model.ts`. |
| **U31A** | `places/connections.place.tsx`, `screens/connections/*`, `more/{mcp,plugins,connected-tools}.more.ts` | Place registry merged. |
| **U31B** | `places/automations.place.tsx`, `screens/automations/*` | Place registry merged; the verb does nothing until this file exists. Feed the next run time with a feed (U07B). |
| **U36** | `overlays/{getting-started,help-drawer,feedback,release-notes}.overlay.tsx`, `more/getting-started.more.ts` | Overlay registry merged. No Deploy row (masked on the board). |
| **U29A** | `settings/pages/memory.page.tsx`, `screens/brain/*`, `signature-states/Brain.ts` | Five tabs (D9). Reuse every `memory-*-model.ts`. |
| **U29B** | `screens/brain/in-session.tsx`, own lines in `session-composer-region.tsx` |  |
| **U30A** | `screens/onboarding/*` | The welcome stage is U14's. Never type a real key; fakes only. |
| **U30B** | `screens/startup/*`, flag checks in `pages/error.tsx` | Leave the launch HTML as it is. `Onboarding.ts` comes from U14. |
| **U33** | `panels/sources.panel.tsx`, `screens/research/*` | `plan` and `running` need nothing. `report` opens in the Artifacts pane, so that one state waits for U45. |
| **U48** | `overlays/walkthrough.overlay.tsx`, `screens/walkthrough/*` | Its targets (sidebar, header, composer) are merged. Reuse `spotlight-geometry.ts`. |
| **U56** | the files each step lists in `features/new-screens.md` and `features/feature-parity.md` | Steps 2, 13, 14 and 16 need nothing. The rest wait for U17 or M2A. |
| **U50** | `status/sweep.md` | Run in three parts at once on different machines. Group failures into the two fix units. |
| **U51** | the files of the units it fixes | Split again by board if two helpers are free. |
| **U52** | the files of the units it fixes | Split again by board if two helpers are free. |
| **U53B** | `packages/app/e2e/**` specs named in the old plan U53 | Rewrite the old specs that assume the old shell, with the flag on. Step 2, sorting today's failures with the switch off, can start now. Never run the whole suite on the owner's Mac. |
| **U59** | `desktop/src/main/cookie-import/*`, `desktop/electron-builder.config.ts` (one fuse), own lines in `ipc.ts`, `preload/{index,types}.ts`, `screens/browser/import-signins.tsx` | Turn on cookie encryption first. Values never leave the main process. Fakes only: never open a real browser profile. |
| **U54** | reads the whole diff; fixes go to the owners | Flag-off guarantee, copy rules, window and simulator safety. Can review merged lanes at once. |
| **U55** | `context/settings.tsx`, `app.tsx`, `pages/layout-new.tsx`, `i18n/en.ts`, the deploy console files (O3) | Merge `main` first (M4): pull requests #191, #192 and #193 change nine files the redesign also changes, so get them finished early and do not leave this merge for the last day. Delete the deploy console in its own commit. Never the cloud computer, workspaces or agents (`features/cloud/{hosted,ops}`). |

## Shared files

**Append-only.** Add your own line at the end of the list, touch no other line. On a conflict keep both sides.
`i18n/index.ts`, `styles.css`, `packages/ui/src/signature/icons.ts`, `pages/session/session-registrations.ts`, optional fields in `data/sample.ts`.

**One owner.** To change one that is not yours, open a small "[FRAME]" pull request ([HOW-TO.md](../HOW-TO.md), "How we talk").

| File | Owner |
|---|---|
| `frame/*`, `registry/*`, `places/outlet.tsx`, `pages/layout-new.tsx` | U07B, then U16, then U55 |
| `sidebar/*`, `header/*`, `session/*`, the existing files in `composer/`, all recipes | whoever has the open "[FRAME]" pull request, one at a time; U14 for `session/{new-session,home}.tsx` |
| `settings/{shell,nav,parts}.tsx`, `settings.css` | U17 |
| `signature-scenarios/{base,header,panels,sidebar,composer}.ts` | nobody; wrap them, do not edit them |
| `pages/session/session-side-panel.tsx` | U34B |
| `app.tsx`, `context/settings.tsx`, `i18n/en.ts` | U55 |

U22A, U24A, U24B, U34C, U43A and U44 add or change files in `composer/`, so compare the Chat board before and after each merge.

**Two or more units.** The first in the list goes first if both are open. Each edits only its own lines; the later one merges the earlier.

| File | Order |
|---|---|
| `pages/session.tsx` (one line each) | U19, U34A, U21 |
| `pages/session/composer/session-composer-region.tsx`, `composer/docks.tsx` | U34C, U44, U33, U46A, U29B, U56 |
| `components/prompt-input/slash-popover.tsx`, `composer/popover.tsx` | U43A only |
| `composer/box-rows.tsx` (new chip kinds) | U22A, U44 |
| `components/dialog-select-model.tsx`, `model-picker-state.ts` | U24A, U24B |
| `components/dialog-select-file.tsx` | U23, U43A |
| `context/command.tsx` | U43A, U23 |
| `components/prompt-input.tsx` | U43A, M2A, U56, U33 |
| `components/prompt-input/submit.ts` | U44, U43A |
| `engine/src/tool/registry.ts`, `engine/src/agent/agent.ts` | U44, U46C |
| `features/pull-requests/*` | U27, U28 |
| `features/agents/*` | U25A, U25B |
| `features/background-tasks/*` | U19; `workflow-dialog.tsx` and `workflow-model.ts` U26B |
| `features/cloud/hosted/*` | U49, U43A, U32 |
| `features/computer/*` (small exports) | U39A, U43B |
| `features/memory/*` | U29A, U29B |
| `desktop/src/main/ipc.ts`, `desktop/src/preload/{index,types}.ts` | U22B, U43B, U49, U46B, U45, U59 |
| `signature-states/SessionTools.ts` | U34A creates; U34B, U34C, U35 add |
| `signature-states/Settings-*.ts` | U17 creates; each page unit adds |
| `signature-states/Workflows.ts` | U26B creates; U26A, U26C add |
| `signature-states/{Codium,Commands,Brain,Models,AgentDashboard,Onboarding}.ts` | the first unit of each group creates; if it is not pushed yet, create it and say so in the pull request |
