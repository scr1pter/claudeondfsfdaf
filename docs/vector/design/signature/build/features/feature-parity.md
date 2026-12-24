# Feature parity

Every feature a person can use in Vector today, where it lives in the redesign, and which unit carries it. Written 2026-12-22. The list starts from the acceptance suite of pull request #193 (68 feature specs and 5 smoke specs) and adds what only the code shows. `new-screens.md` beside this file covers the parts no board draws. Shared file order: [shared.md](shared.md). Short names: `A/` is `packages/app/src/`, `S/` is `A/signature/`, `E/` is `packages/app/e2e/acceptance/` (on `origin/accept-specs` until it merges). A path that is not on `redesign` yet is NEW.

**Marks.** `built`: merged on `redesign`. A unit alone: planned. **NO UNIT**: the place is clear and no unit had it, so this file gives it one. **NO HOME**: the redesign has no place for it. A number without a letter (U34) means every half that PLAN.md lists.

- **Claim** nothing here on its own: U56.15 to U56.17 are steps of U56, and U53B.1 to U53B.4 are steps of the lead's U53B that should start early.
- **By Dec 28:** U56.15, U56.16, U53B.1, U53B.2, and U53B.3 for `smoke` and `chat-core` only. U53B.4 in the test days after the freeze.

## 1. What the person sees and does

Nothing they rely on disappears when the new design is switched on. A feature may move, and this file says where. The few things that go away do so on purpose (last table).

## 2. What exists today

### From the acceptance specs

| Feature (spec in `E/`) | Lives in the redesign | Unit | Mark |
|---|---|---|---|
| `agents-a`: agent-settings | Settings › Agents | U42 | |
| dashboard | More › Agent Dashboard | U25 | |
| isolated, parallel | Agent Dashboard, Coordinated runs | U25, U26 | |
| subagents, tasks-pane | Tasks pane; child session notice | U19, U34 | |
| `agents-b`: automations | Automations | U31 | Home's summary line: **NO HOME** |
| external-agents, launcher | Agent launcher, "Host locally" | U26, U25 | |
| plan-mode | Mode chip (`built`); Plan pane | U44 | |
| race, workflows | Tasks header and ⌘K; `/workflow` | U26, U43 | |
| tray | Tray icon, drawn by the desktop | none needed | same |
| `browser-research`: browser-agent, browser-guards, preview | Browser pane; asks in the permission dock | U20, U21, U22 | |
| deep-research, research-handoff | Speed chip (`built`); plan card, report, Sources | U33 | |
| `chat-core`: send-reply, stop | Composer | U12 | `built` |
| steer-queue | Send button (`built`); follow-up dock | U34 | |
| compact | `/compact`; context ring | U13, U43 | `built` |
| fork | Header "…" › Fork…, `/fork` | U35 | menu row missing until then |
| revert | `/undo`, revert dock and its note | U34, U56.12 | |
| sessions | Sidebar tree and menus | U09, U56.4 | archived rows: **NO UNIT**, now U56.4 |
| `chat-more`: attachments, shell-mode | Composer | U12 | `built` |
| export-import | Command line; imported sessions show in the tree | U09 | `built` |
| review-diff | Changes pane | U18 | |
| share | Header "…" › Share publicly… | U35 | |
| slash-commands | "/" menu | U43 | |
| todos-questions | Docks above the composer | U34 | |
| `git-settings`: accessibility | Settings › Accessibility | U41, U56.9 | |
| general | Settings › General | U37, U56.8 | |
| git: branches | Branch chip popover | U10 | `built` |
| git: commit | Changes footer, commit dialog | U18 | |
| git: Create Git repository | Changes empty state | U56.13 | **NO UNIT**, now U56.13 |
| notifications | Settings › Notifications | U41, U56.9 | |
| providers-models | Settings › Providers & keys, Default models | U37, U38 | |
| servers | Settings › Environment & servers | U40 | |
| snapshots | No screen; behind `/undo` | none needed | same |
| spend-limits | Settings › Spend limits; stop row | U40, U34 | |
| usage | Settings › Usage & streak | U42, U42A | |
| workspaces: create, switch | New session's branch chip | U11 | `built` |
| workspaces: reset, delete | Nowhere. Today: a right click on a workspace in the new session's Run session in menu | U56.17 | **NO HOME**, see 9 |
| `mcp-plugins`: acp | Other editors; no screen | none needed | same |
| mcp-local, mcp-remote | More › MCP | U31, U56.11 | |
| plugins | More › Plugins | U31 | |
| plugins-config | Header status popover; a start failure is a toast | U35, U56.2 | |
| playbooks | Settings › Playbooks | U39 | |
| skills | Settings › Memory › Skills; learned chip | U29 | |
| `models`: catalog, connect | Settings › Providers & keys; connect dialogs | U37, U30 | |
| free-models | Model picker, daily limit, training question | U24 | |
| picker | Model chip and popover | U24 | |
| routing | Settings › General, Default models | U37, U38 | |
| zdr (both specs) | Settings › Zero data retention; model chip tooltip and refusal card; picker | U56.6, U56.3, U56.7 | **NO UNIT**, now these |
| `quality`: judge, second-opinion | Settings › General rows; result in the transcript | U37 | |
| pull-requests | Vectorscope | U27, U28 | |
| review-changes, vectorscope-local | Vectorscope, local review | U27, U28 | |
| review-cli | Command line | none needed | same |
| `tools`: files, search, shell, webfetch | Transcript tool rows | U13 | `built` |
| lsp-format | Transcript; status popover | U13, U35 | |
| terminal | Terminal panel | U34, U56.14 | |
| `smoke`: prompt, permission, tool-call | Composer, permission dock, transcript | U12, U13 | `built` |
| smoke: first-run, settings | Getting started; Settings | U36, U17 | |

### Only in the code

| Feature | Lives in the redesign | Unit | Mark |
|---|---|---|---|
| Home: recent sessions, repositories | New session screen and the tree | U14 | |
| Home: activity and update cards | Usage page; footer Update button | U42; U08 `built` | |
| Onboarding, sign-in, clone, trust question, launch and crash screens | Onboarding flow and full-window notices | U30, U56.10 | |
| Spotlight tour | Five-card walkthrough | U48 | |
| Help assistant, report a bug, release notes, updates | Help menu | U36 | |
| Account menu over the footer row | Account popover | U56.16 | **NO UNIT**: U08 left it, now U56.16 |
| Plans, billing, delete account | Settings › Account | U38 | |
| Codium: cloud jobs, Done by Morning, 80% alert | `/cloud`, Tasks, ⌘K, toast | U32, U43, U49 | |
| Memory, documents, backup, helpers consent | Settings › Memory; docks | U29 | |
| Vector Local and its log | Settings › Vector Local; the lock on the host chip and its popover | U39, U24A | |
| Vector Hands, "Watch" | Settings › Vector Hands; Tasks; `/computer` | U39, U43, U35 | |
| GitHub, @vector, schedules | Settings › GitHub; Vector everywhere settings | U39, U42B | On-call comes after the release |
| Remote phones | Settings › Remote | U40 | |
| Production checks | Settings › Production | U40 | |
| Permissions, Repository trust | Settings, two pages | U56.5, U40B | Permissions: **NO UNIT**, now U56.5 |
| Vector everywhere, Review settings | Settings, two rows | U42B, U42B | |
| Roadmap vote, keyboard shortcuts, about | Settings | U41 | |
| Context, Sources, editor (`/codespace`) | Panes; Agent \| Editor switch | U34, U33 | |
| Push to GitHub or GitLab | Header "…" › Push to GitHub…; GitLab uses the same dialog | U35 | no door until then |
| Find in chat | Bar over the transcript | U35 | |
| Dictation, presence chip | Composer; header row 1 | U12, U10 | `built` |
| Toasts, with and without buttons | Bottom of the stage | U56.2 | **NO UNIT**, now U56.2 |
| Image preview, terminal tab menu | Over the stage; the tab | U56.14 | **NO UNIT**, now U56.14 |
| Session tabs in the titlebar | Settings › Appearance, off by default | U37 | |
| Links `vector://open-project`, `vector://new-session` | Opened by `NewLayout` | none needed | same |

### Commands, shortcuts and menus

Checked in `use-session-commands.tsx`, `use-composer-commands.tsx`, `titlebar.tsx`, `home.tsx`, `layout-new.tsx`, `desktop-menu.ts` and `S/commands/`.

| Command | With the new design on | Mark |
|---|---|---|
| Session, message, composer, terminal, review and file commands | Registered as today | same |
| `sidebar.toggle` ⌘B, `session.new` ⌘N, previous and next session and project, Agent \| Editor ⌘⇧E, Live ⌘⇧L | `frame.command.ts` | `built` |
| `context.addSelection`, `home.toggle` | Their keys went to Live and the sidebar. Add selection stays in ⌘K; Home is New session | decided earlier |
| **`project.open` ⌘O, and File › Open Repository…** | Registered only by the old Home page and the old layout, so the menu item and the key do nothing | **NO UNIT**, now U56.15 |
| `project.openGithub`, `settings.open`, `logs.export`, View › Toggle Sidebar, Terminal, File Tree; Go › Back, Forward | Work: `NewLayout`, the titlebar and the session still register them | same |
| `window.new`, `app.relaunch` (pull request #191) | Registered in the titlebar, which stays mounted | same |
| `home.sessions.search.focus` ⌘F on Home | Search verb and ⌘K | U23 |
| `workspace.new` ⌘⇧W | Only in the unused `pages/layout.tsx`, but the shortcuts board shows it | **NO UNIT**, now U56.15 |
| `provider.connect`, `server.switch`, previous and next unread session, `/workspace` | Only in `pages/layout.tsx`, so today's app does not have them | not carried |

### Gone on purpose

Teams settings, the Deploy console, the Engineering Console, project icon and colour, the composer's cloud button (now `/cloud`) and Home's agent cards (now the tree). The phone app and the website are separate.

## 3. States

Each unit owns its screen's states. For parity, check every row above in these:

| State | What must hold | Exact copy |
|---|---|---|
| Loading, error | The feature says so; no empty pane | the unit's own |
| Offline host | Its sessions stay listed | "Offline. Its sessions show again when it reconnects." |
| Signed out | Local work is complete; only Codium, phones and Playbooks ask | "Sign in to Vector to see your Playbooks." |
| Feature off, wrong OS | The door is absent | none |
| Web build | Desktop-only doors say so | "Cloning runs on this computer, so it needs the Vector desktop app." |
| Vector Local on | Pages work; blocked sends say why | today's |
| Guest on a shared server | Owner settings are read-only | in `new-screens.md` |
| Remote engine | Pages describe that computer; links are ignored as today | none |
| Narrow window | Chips compact, nothing scrolls sideways | none |

## 4. Architecture

Two small pieces of app code and one test switch.

```ts
// S/commands/repository.command.ts (U56.15): two defineCommand entries
//   project.open   mod+o        run: ctx => ctx.bridge.open.folder()
//   workspace.new  mod+shift+w  run: ctx => ctx.bridge.open.launcher()   (BLEND 7.7, Workflows.dc.html:367)
// S/frame/shell-bridge.tsx: `folder` is new; `newSession` takes an optional argument
// U07B builds the bridge; if it has merged without these two, U56.15 adds them and a second agent reviews
open: { folder(): void; newSession(input?: { worktree?: "create" }): void /* the rest as today */ }

// packages/app/e2e/utils/test.ts (U53B.1, built): one switch for every browser suite, this one included
VECTOR_E2E_DESIGN=new | old                  // unset: the app's own default
test.use({ design: "old" })                  // pins a file or a describe block to one design
```

- `folder()` runs the call `S/sidebar/menus/host-add.tsx` already makes through `useDirectoryPicker`. Move that call into the bridge and have the menu use it, so there is one path.
- `E/helpers.ts` extends that `test`, so every acceptance page opens in the asked design before its first `goto`.
- Each helper that differs branches on the design once. Specs stay the same for both designs wherever a helper can hide the difference.
- Nothing is saved by the app. An engine restart inside a spec keeps the flag, because it lives in the page.

## 5. Safety

- The suite is loopback only: its own engine, a scripted model, and a proxy that refuses everything else. Keep it so. Never add a real key.
- Run one folder at a time, on a cloud machine or on a computer where Vector is not open.
- **Never run it on the owner's Mac while Vector is open:** heavy local suites have crashed the app. Use another computer or a cloud machine.
- A failing spec is never skipped or loosened to make the new design pass. If the design moved a control, change the helper; if the feature is missing, fix the app.
- `test.fail` marks a known bug in today's app. Remove one only when its bug is fixed.

## 6. Work split

| Unit | Does | Files | Needs | Can fake | Model | Lines | Start today |
|---|---|---|---|---|---|---|---|
| U56.15 | ⌘O and ⌘⇧W | `S/commands/repository.command.ts`, `host-add.tsx`; the two bridge lines if U07B left them out | U07B; U14 for the worktree part | picker | fast; a second agent reviews | 90 | ⌘O yes |
| U56.16 | Account popover over the footer row (`Chat` board, lines 300-330; BLEND 3.3) | `S/sidebar/footer/account-popover.tsx` | none | account | fast; a second agent reviews | 200 | yes |
| U56.17 | Reset and delete a workspace, only if the owner says yes | `S/sidebar/menus/` | U56.4 | server | strong | 160 | no |
| U53B.1 | Flag switch and both-design helpers | `e2e/utils/test.ts`, `E/helpers.ts`, `E/README.md` | M2A, U17 | none | strong | 250 | the switch, on a branch |
| U53B.2 | Baseline: sort the 32 failures with the flag off | new `status/u53b.md` | none | none | strong | 0 | yes, off the owner's Mac |
| U53B.3 | New selectors in the specs listed in 8 | those specs | U53B.1 and each screen | none | fast | 350 | no |
| U53B.4 | Full run with the flag on, fix list | `status/u53b.md` | U50 | none | strong | 0 | no |

U56.1 to U56.14, and the extra pages of U42A and U42B, are described in `new-screens.md`.

## 7. Shared files and order

- `layout-new.tsx` belongs to U07B, then U55.
- `E/helpers.ts` has one writer: U53B.1. Screen units send selectors to it and do not edit it.
- Order: U53B.2 now, M2A, U53B.1 right after U17, U53B.3 as screens land, U53B.4 before U54.

## 8. Tests

**Run it** from `packages/app`:

```sh
bun run test:acceptance                                            # today's design
VECTOR_E2E_DESIGN=new bun run test:acceptance                      # new design, after U53B.1
VECTOR_E2E_DESIGN=new bun run test:acceptance chat-core/stop.spec.ts
```

One run at a time per checkout. The last full run (December 5, old design): 229 tests, 172 passed, 32 failed and not sorted, 25 expected failures. So compare the new design with the old one test by test, not with zero.

**Helpers that need a second version (U53B.1).** Every spec uses these, so they come first.

| Helper | Looks for today | With the new design |
|---|---|---|
| `checklist` fixture | "first steps" heading, "Keep building" | close the setup card |
| `openHome` | `[data-vector-home]` | the "What should we build?" heading (U14) |
| `openProject` | "Add repository" button, "Open repository" dialog | the tree's `+` › Open a folder…; same dialog |
| `newSession` | "Recent sessions" › New session | New session in `[data-vxs-part="sidebar-verbs"]` |
| `composer`, `sendPrompt` | textbox /^Ask anything/ | textbox "Message Vector" |
| `waitForIdle` | `[data-vector-session-status]` | the new header lacks it: put the same attribute and `data-status` on its root |
| `answerPermission` | `[data-component="dock-prompt"][data-kind="permission"]` | `[data-vxs-composer="permission"]`; same button names |
| `openSettings` | dialog with tabs and tab panels | the Settings place: nav item, then page |
| `E/git-settings/support.ts` rows | `.settings-v2-row-*` | row by its title; U56.1 puts `data-vxs-setting` on every settings row |
| `toast` | `toast`, `toast-v2` | also `[data-vxs="toast"]` |

**Specs that need new selectors of their own (U53B.3).**

| Folder | Specs | Why |
|---|---|---|
| `agents-a` | dashboard, tasks-pane, subagents, agent-settings | `.vector-bg-tasks-*`, `.settings-v2-*` |
| `agents-b` | automations, tray, launcher, race, workflows | the Home summary is gone; new launcher and dialogs |
| `chat-core` | sessions, stop, steer-queue, revert | header menu, stop menu, docks |
| `chat-more` | review-diff, share, slash-commands, todos-questions | `session-review-v2-*`, `data-slash-id`, docks |
| `browser-research` | all five | Browser pane, plan card, Sources |
| `git-settings` | git, workspaces, servers, usage, spend-limits | branch popover, server rows, tabs |
| `mcp-plugins`, `models`, `zdr` | mcp-local, mcp-remote, plugins, playbooks, skills, picker, connect, zdr | dialogs, picker rows, new pages |
| `quality`, `tools`, `smoke` | pull-requests, review-changes, vectorscope-local; terminal; first-run, settings | new places |

**No change expected:** acp, export-import, review-cli, snapshots, plugins-config's tool test, `models/zdr`, and files, search, shell, webfetch and lsp-format: they drive the engine or read transcript hooks the redesign keeps.

**Cheaper than new selectors:** when a unit rebuilds a control, it keeps today's `data-action`, `data-component` and `data-slash-id` on the new element, plus the same accessible name. Then most of U53B.3 disappears. The lead is asked to put this rule in HOW-TO.md.

**Also check:** `packages/app/e2e/signature/frame.spec.ts` gains, with U56.15, "every command id in `desktop-menu.ts` is registered while the flag is on". It catches the ⌘O gap, and needs the running app: the registry's own test cannot see what the titlebar and session register. **Owner only:** the native menu bar, tray, deep links from a browser, and real devices.

## 9. Decisions

| Question | Default | Why |
|---|---|---|
| **Owner: reset and delete a workspace?** | Open. Until the owner answers, only today's design has both | No board draws it and no new screen has it. Deleting removes files, so it needs a real design |
| Home's automations line | Gone | The Automations verb is always in the sidebar |
| Unread-session shortcuts | Not carried | Today's app does not have them; the Live strip shows unread |
| Run acceptance in CI | No | Slow, and 32 failures are unsorted; run it before U54 |

## 10. If time runs short

1. Do U53B.2, U53B.1 and the `smoke` and `chat-core` folders. They prove a person can open a repository, chat, approve, stop and undo.
2. U56.15's ⌘O part is not optional: a menu item that does nothing is a bug.
3. Any row above whose unit is not finished keeps today's screen inside the new frame. If that is not possible, hide its door and list it in the release notes. Never leave a door to an empty page.
4. Before the switch to on by default, reread this table: every row must say `built`, "same" or have a merged unit.
