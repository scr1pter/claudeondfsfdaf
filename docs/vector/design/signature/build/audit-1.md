# Audit 1: the first 13 joined parts

Five readers looked for lost features, faults with the switch off, and bugs in Settings, the panes, the desktop app and the engine (state: 6627e7b7f). A second reader then tried to disprove every finding; what is below held up. All of it comes from reading code: reproduce a fault with a failing test before you fix it.

Each finding has one owner. Fix yours on your own branch and write the number into your status file. `frame-fixes` is done on a branch of that name by the coordinating session: leave those files alone.

## Must

### 4. Sessions that live in a worktree of a repository disappear from the sidebar after a restart

Owner: **frame-fixes**

Where: packages/app/src/signature/data/live-items.ts:39-49; packages/app/src/signature/sidebar/tree/use-tree.ts:158-163 and 393

Start a new session with "New worktree…" in the branch chip (or have sessions in any other checkout of the repository), quit Vector and open it again. The tree draws the stores of `project.worktree` and of every `project.sandboxes` folder, but only `project.worktree` is ever loaded (`sync.project.loadSessions(project.worktree)`); the other folders are read with `bootstrap: false`, so their lists stay empty. The engine lists by exact folder (packages/engine/src/session/session.ts:1713 `eq(SessionTable.directory, ...)`), so the repository's own list does not contain them, and "Show N more" asks for `directory: group.key` only. Today's Home loads all of them (pages/home.tsx:292 and 314-320, `[project.worktree, ...sandboxes]`). Result: those sessions have no row, are not counted in Live, and cannot be reached except by the search inside another session. The new design makes worktrees easier to create (production hides that choice today), so more people hit it. No unit has it.

Fix: In live-items.ts load the sessions of every folder in `[project.worktree, ...sandboxes]`, asked once per folder and again when a new sandbox appears; make `unfold` in use-tree.ts read every folder too, and count the hidden rows of all of them in `beyond`. Add a sidebar test with a project that has a sandbox (every scenario today has `sandboxes: []`). U56.4 edits use-tree.ts next and can carry it.

Also: permission requests and questions that wait in a worktree folder are not read at start (sandboxes use `bootstrap: false`), so Live and the sidebar can miss a session that waits for an answer.

### 5. The New workspace launcher has no way in (isolated agent, several agents together, installed coding agents, compare)

Owner: **U19 session (U26A)**

Where: packages/app/src/pages/layout-new.tsx:4421 (`open.launcher`, no caller in signature/); packages/app/src/signature/sidebar/menus/host-add.tsx:40-60; docs/vector/design/signature/build/features/feature-parity.md:150

Today the "+" beside Agents in the sidebar opens the launcher (layout-new.tsx:7298). With the switch on nothing calls `bridge.open.launcher`. The only detours are More > Coordinated runs > New coordinated run, which shows only when a coordinated run already exists (signature/more/coordinated-runs.more.ts, `total > 0`), and the composer's delegation suggestion for a prompt that lists several tasks. A person who never made a coordinated run cannot start an isolated agent or an installed coding agent. The boards draw the way in: BLEND 7.7 (specs/2-blend.md:1260, host "+" and repository "+" > New workspace, or Shift+Cmd+W), Workflows.dc.html:367, Search.dc.html:999, the Agent Dashboard's empty state (AgentDashboard.dc.html:549). U26A builds the dialog but its file list names no opener, U25A's button shows only while the dashboard is empty, and U56.15 maps Shift+Cmd+W to `newSession({ worktree: "create" })`, which is a different thing.

Fix: Add "New workspace…" to host-add.tsx and to the repository row's menu, calling `ctx.bridge.open.launcher()` (today's launcher opens until U26A joins). Change U56.15 so `workspace.new` (Shift+Cmd+W) calls `open.launcher()`, not a new session, and settle the open question in specs/5-app-map.md:638 the way the Workflows board draws it.

### 6. Review, merge, Open PR and Discard of an isolated Vector agent cannot be reached when there is no coordinated run

Owner: **U19 session (U26A, U26C); the dashboard card: U33 session (U25A)**

Where: packages/app/src/pages/layout-new.tsx:4423 (`open.review`, no caller), 5815-5832 and 5676-5722; packages/app/src/signature/more/coordinated-runs.more.ts (`visible`)

One isolated agent on the Vector runtime finishes with changed files. Today its row in the sidebar has a Review button (layout-new.tsx:7301) that opens the review sheet with Merge all, Open PR, Discard and the diff. With the switch on `open.review` has no caller. The sheet opens only from "Review & merge" inside the Coordinated runs drawer, and that drawer's More row is hidden while `total` is 0. The Agent Dashboard card and the Tasks pane only open the agent's session, which has none of those actions. The agent's work stays in its copy and cannot be brought into the repository. U26C builds the sheet, but no unit names a way to it outside the drawer. Installed coding agents are not affected: their own view keeps the actions (layout-new.tsx:4095-4160).

Fix: Show the More row while any agent workspace exists, not only a coordinated run, and give the dashboard card (U25A) and the agent's own row or session header a "Review & merge" action that calls `ctx.bridge.open.review(id)`.

### 18. GitHub settings act on the last picked repository, not on the one whose session is open

Owner: **U17**

Where: packages/app/src/signature/settings/page-data.ts:7-10 (used at pages/github.tsx:45 and pages/playbooks.tsx:276)

useSettingsRepository() returns server.projects.last(). That value only changes on projects.touch: picking a repository in the message box, Home, a deep link, open folder or the project menu. Opening an existing session from the sidebar never changes it. Example: you started your last new session in repository A, then open an existing session of repository B from the sidebar and go to Settings > GitHub. Status, 'Bind this repository to your Vector account', 'Open setup pull request' and 'Run in GitHub' all act on A, and the bind and setup rows do not name the repository. The person can bind the wrong repository, which lets everyone with write access there spend their plan. If nothing was ever touched, the page asks to open a repository although a session is open. Today the dialog gets activeWorkspaceScope().sourcePath (pages/layout-new.tsx:3638).

Fix: Return ctx.bridge.repository() ?? server.projects.last(). The bridge has it at layout-new.tsx:4383, it follows the session that a place covers, and status/u07b.md tells U17 to use it. Also show the repository name in the bind and setup rows.

useSettingsRepository() is the hook every page about one repository uses (Memory, Repository trust), so it must be right before U29A and U40B build on it. Settings opened from Home gives the first repository, not the last one used: show the repository's name in the bind and setup rows in every case.

## Should

### 1. Changing the default to on will not reach anyone who already opened this branch with the switch off

Owner: **frame-fixes**

Where: packages/app/src/context/settings.tsx:187 (default shell.signature false), :549 (withFallback on the stored value), :289 (restoredSettings); packages/app/src/utils/persist.ts:232 and :291 (merged defaults are written back)

State: a profile that has a saved settings.v3 (any setting ever changed) starts a build of this branch once, with the switch off. persist.ts merges the defaults into the stored JSON and writes it back when it differs, so the store now holds shell:{signature:false}, although the person never chose that. On Dec 31 U55 changes the default to true (PLAN.md:156, 'flag on by default'). store.shell.signature is a stored false, withFallback only falls back on undefined, so this profile keeps the old design. This hits the owner, every tester of a preview build, and everybody if main ships this branch before the flip. A profile that goes straight from today's release to the flipped build is fine, because it has no shell key yet. Second effect after the flip: restoredSettings keeps only a stored true, so a person who turned the design off gets it back through Restore default settings. units.md does not mention either point for U55. Read from the code, not run.

Fix: Do not store a value nobody chose. Leave signature out of the stored defaults (optional field), and read `store.shell?.signature ?? SIGNATURE_DEFAULT` from one constant. Because false is already saved on test machines, U55 also has to ignore it once: read a new key (for example shell.signatureChoice), or drop a stored false in a migration. Let restoredSettings keep any explicit choice, true or false. Add a unit test that loads settings.v3 with shell:{signature:false} written by the old default and expects the new design.

### 7. Settings > Playbooks is built but has no door in a production build

Owner: **U17; the link: U42**

Where: packages/app/src/signature/settings/search-index.tsx:127-134 (`within: "subagents"`), 272 and 284-293; packages/app/src/signature/settings/nav.tsx:110

In production the navigation lists only built pages and never lists an entry with `within`. Playbooks sits within Agents, and the Agents page (U42A) is not built, so there is no row for either, and a hit in the Settings search points at a row that is not there. Only typing `/place/settings/playbooks` opens the page. Today Playbooks and saved workflows are in Settings > Agents. U42A's row in units.md says only that Connected tools becomes a link row; it says nothing about linking or embedding Playbooks, so the page can stay without a door after U42A too.

Fix: Give Playbooks a row of its own while the page it sits in is not registered (in `settingsRows` and `settingsRow`), and write into U42A's row in units.md that the Agents page must carry the workflow and Playbooks sections or a link to `/place/settings/playbooks`. The same rule is needed for Review settings (within Default models, U42B and U38A).

U42: the Agents page must carry the workflow and Playbooks sections or a link to Settings, Playbooks. On redesign-u42-notes the page calls ctx.openPlace("settings", "review"), which skips the doors: use ctx.bridge.open.settings("review").

### 8. In production, Settings pages that are not built yet are hidden and today's page cannot be opened

Owner: **U17**

Where: packages/app/src/signature/settings/nav.tsx:110 (`unbuilt: import.meta.env.DEV`); packages/app/src/signature/settings/shell.tsx:40-50; docs/vector/design/signature/build/features/feature-parity.md:252

Switch on, production build, click the gear. Only General, Providers, Appearance, Browser, Account and GitHub are listed. Memory, Usage, Spend limits, Agents, Vector Hands, Vector Local, Remote, Production, Servers, Repository trust, Permissions, Zero data retention, Default models, Shortcuts, Notifications, Accessibility, Vector everywhere, Roadmap and About have no row, though today's dialog has all of them and still works. `openSettingsPage("memory")` would open today's dialog, but nothing in the new Settings calls it. Every page has a unit, but only U41 has a branch; U29A, U38A, U39A, U40A, U40B, U42A, U42B, U56.5 and U56.6 have none. If one of them misses Jan 1, that setting is gone without a word (for example the only page to add a server, to change spend limits or to forget a permission).

Fix: List every catalogue entry in production too, and let an unbuilt row call `ctx.bridge.open.settings(id)`, which already opens today's dialog at the right tab. Add Permissions and Zero data retention to the catalogue the same way. The fallback goes away by itself as pages join.

### 9. The Usage button on the Account page lands on General

Owner: **U38B**

Where: packages/app/src/signature/settings/pages/account.page.tsx:593

Settings > Account > Usage. The button runs `ctx.navigate(placeHref("settings", "usage"))`, which goes past the doors. No usage page is registered, so in production the shell falls back to General. Today the same button opens the Usage tab. The other callers use the door and are right (the ring popover in header/usage.tsx, for example).

Fix: Use `ctx.bridge.open.settings("usage")`: today's Usage tab until U42A joins, the new page afterwards.

### 11. Host settings, Pair a phone and More > Connected tools open General, not the page they name

Owner: **frame-fixes**

Where: packages/app/src/signature/sidebar/menus/view.tsx:107; packages/app/src/signature/sidebar/menus/hosts.tsx:102; packages/app/src/signature/more/connected-tools.more.ts:12

Click a host's View button > Host settings, or More > Connected tools. All three call `ctx.bridge.open.settings()` with no page, which now opens the new General page. General has nothing about hosts, phones or connected tools. U31A replaces the More row. No unit names the two sidebar menus, so they would stay wrong after U40A and U40B join.

Fix: Pass the page: `open.settings("servers")` for Host settings, `open.settings("remote")` for Pair a phone, `open.settings("subagents")` for Connected tools until U31A joins. The door opens today's tab until each page exists.

### 12. A finished agent workspace can no longer be removed, and its files stay on disk

Owner: **U33 session (U25A)**

Where: packages/app/src/pages/layout-new.tsx:4304 (`workspaces.remove`, no caller) and 7302-7306; packages/app/src/signature/sidebar/tree/use-tree.ts:155-180

Today an agent's row in the sidebar has a remove button, asked twice, that calls `removeParallelWorkspace`. That row is the only working caller (the other, line 6451, is inside `<Show when={false ...}>`). With the switch on the tree never reads `bridge.workspaceItems`, and neither the dashboard board nor any unit has Remove, so old agent workspaces stay in the Agent Dashboard for good. Installed coding agents have no session row either, so More > Agent Dashboard is the only list of them. feature-parity.md:55 says workspace delete is "nowhere, today either"; that is true for a repository's worktrees, not for agent workspaces.

Fix: Add Remove (asked twice, shown only when the item is `removable`, as today) to the dashboard card's menu, calling `ctx.bridge.workspaces.remove(id)`. If agents should also be child rows in the tree, as specs/5-app-map.md:137 says, feed `bridge.workspaceItems` into use-tree.ts and give that row Review and Remove.

### 13. Previous and next session and repository keys do nothing while the sidebar is a rail or hidden

Owner: **frame-fixes**

Where: packages/app/src/signature/sidebar/tree/index.tsx:19-36; packages/app/src/signature/frame/nav-order.ts:20-27; packages/app/src/signature/frame/frame-context.ts:48-51; packages/app/src/signature/sidebar/sidebar.tsx:24-32

Press Cmd+B to collapse the sidebar, then Option+Down (or Option+Shift+Down), or choose "Next session" in Cmd+K. The order comes from `SidebarTree`, which is mounted only in the expanded sidebar and clears it when it unmounts, so `cycleTarget([])` returns nothing. These keys matter most when the list is not on screen. Related: Cmd+Shift+L is answered only by the expanded strip and the header's Live pill, so with a rail or hidden sidebar it does nothing on Settings and other places, which have no session header. The existing test presses the key with the sidebar expanded only.

Fix: Provide the order from something that is always mounted: move the two `provideNavOrder` calls into the frame root next to a shared `useTree()`, or call them from the rail and the hidden chrome as well. Let rail-live.tsx answer `liveRequests` too. Add the rail and hidden cases to e2e/signature/sidebar.spec.ts:409.

### 14. Search does nothing on the first screen: the Search row, the rail's Search, Cmd+K and Live's "+N more"

Owner: **U43A (U23)**

Where: packages/app/src/context/command.tsx:405-407; packages/app/src/pages/layout-new.tsx:4420; packages/app/src/signature/sidebar/top/verbs.tsx:47-55; packages/app/src/signature/sidebar/rail.tsx:58-66; packages/app/src/signature/sidebar/top/live-strip.tsx:100-110

Open Vector (a new session is now the first screen) or Settings and click Search. `command.show()` runs `file.open`, which only a session page registers (pages/session/use-session-commands.tsx:477), so nothing happens. Today the sidebar's Search answers "Open a repository first" there, and Home has its own search over all sessions with Cmd+F, which is gone. U23 brings the palette, but its row in units.md does not say that it must open with no session.

Fix: Write into U23: `palette.overlay` opens on every route, New session and places included, lists sessions and commands without a session, and Cmd+K itself goes through the same door (`showPalette` still runs `file.open`). Until U23 joins, show today's message in the bridge's `find` when `file.open` is not registered.

### 19. General page is blank while vectordev.ai answers, and disappears again at every plan refetch

Owner: **U37**

Where: packages/app/src/signature/settings/pages/general.page.tsx:205-209 and 247, with the fallback-less <Suspense> at signature/settings/shell.tsx:161

Desktop app with 'LLM as a judge' on. The page reads plan() from a createResource inside the shell's Suspense, which has no fallback. The whole page stays empty until the Codium status call returns (an uncached network read, up to about 10 s on a bad connection). After a purchase, each onCodiumChange refetch empties the page again, so focus and scroll are lost. I reproduced the mechanism with the repository's own solid-js 1.9.10: a resource read as r() goes blank on first load and on each refetch. The web build used in tests has no vectorAccount, so the specs do not see it.

Fix: Create the resource with { initialValue: undefined } and read plan.latest. In the same experiment that never went blank. Plain .latest without initialValue still blanks the first load. The shell could also use a Suspense fallback that keeps the page title.

### 20. Providers page is blank on first open for Codium users until vectordev.ai answers

Owner: **U37**

Where: packages/app/src/signature/settings/pages/providers.page.tsx:84-90 (status.latest, read by included() in the Codium row)

With Codium connected, open Settings > Providers on a slow connection or offline. The Codium row's description reads status.latest before the resource has ever resolved, which suspends the whole page: no title, no connected providers and no way to connect or disconnect one, until the call returns or times out. Confirmed with the same solid-js experiment (first load blank, refetch fine).

Fix: Give createResource { initialValue: undefined }. The row then shows its plan-less text first and fills in the plan name later.

### 22. 'Read only' for a site stops the agent from reading it

Owner: **U37**

Where: packages/app/src/signature/settings/pages/browser-model.ts:61 and 143 ({ external: allow, interact: deny }), with packages/engine/src/tool/browser.ts:684-771

Set New sites or one site to 'Read only'. The agent may open the page and gets the first 2,400 characters. Its next read, find, links, observe or screenshot action goes through approve(), which asks browser_interact for everything except open_url, open_tab and handoff. That is now 'deny', so reading is refused. The control does the opposite of its label. status/u37.md lists it under known limits, but the person choosing it is not told.

Fix: Either have the engine check browser_external instead of browser_interact for the reading actions and screenshot when browser_interact is an explicit deny and browser_external allows, or rename the choice to what it does ('Open only') and explain it in the row's text.

Decision: keep the board's words and make them true without loosening anybody's config. The page writes a third rule, `browser_read: allow`, for the site; the engine lets the reading actions and the screenshot through only when that rule says allow. A config without it works exactly as today.

### 23. Bindings, Unbind, runs and schedules disappear when the workflow is out of date or this repository is bound by someone else

Owner: **U39B**

Where: packages/app/src/signature/settings/pages/github.tsx:73 (bindable) and the <Activity> condition just below the setup section

Activity is shown only for the kinds 'ready' and 'unavailable'. Today bindings and runs show whenever the workflow runs on Codium (features/github-agents/bindings-list.tsx:8), and schedules show too, whatever the kind. Case 1: your bound repository's workflow file differs from the current template, after a Vector update or a hand edit, so workflow is 'old' and the kind is 'setup'. Unbind, recent runs, returned Brain proposals and schedules are gone until an update pull request is merged. Case 2: a colleague bound the open repository, so the kind is 'bind'. Today you can still unbind your other repositories there; the new page has no way. Unbind is how someone stops others from using their plan. status/u39b.md records the hiding as 'as the board draws it', but it loses something today's app can do.

Fix: Show Activity whenever status() is signed in and options.mode is set. Its own shown() and schedules() already apply today's conditions. The board's states can keep hiding it through sample data.

### 25. Appearance page promises spacing and sidebar settings it does not have, and Settings search leads to missing parts

Owner: **U37**

Where: packages/app/src/signature/i18n/settings-general.ts:55-56; signature/settings/pages/appearance.page.tsx; signature/settings/search-index.tsx keywords of appearance, browser and general

The subtitle says 'How Vector's window is framed and spaced, and what the sidebar does when you hide it', but the page only has Frame and Translucent sidebar. Searching Settings for 'density', 'tabs' or 'rail' offers Appearance, 'cookies', 'sign-ins' or 'checks' offers Browser, and 'cache' offers General. None of those pages has such a setting. U37 left Density and 'When the sidebar is hidden' out only because their stores were not merged. They are now: useShellDensity() and useShellSidebar().collapsed/setCollapsed in frame/stores.tsx:95-168. The copy keys for both rows exist and are unused.

Fix: Add the two rows on the stores that now exist, and remove the keywords for parts that are not built (tabs, cookies, sign-ins, links, checks, cache).

### 32. "Open diff" on a file in the Edited-files card ignores the file, and does nothing when the side panel is already open on another pane

Owner: **frame-fixes**

Where: packages/app/src/pages/session/timeline/diff-summary-row.tsx:120-127 (onReview(diff.file)); pages/session/timeline/message-timeline.tsx:184,1036; pages/session.tsx:634-636,2312

Signature on. A turn ends with "Edited 3 files". (1) Side panel closed: press "Open diff" on the third file. Changes opens on its list, not on that file, because session.tsx passes onReviewChanges={openReviewPanel} and that function takes no argument. (2) Side panel open on Context, Browser or a file tab: press "Open diff" or "Review". Nothing happens, because openReviewPanel only runs view().reviewPanel.open() when the panel is closed and never selects the Changes tab. Today's card shows each file's diff inline in an accordion; the Signature card dropped that, so the per-file diff has no working route from the transcript. status/u13.md line 9 left this wiring to U15, and U15 is joined without it. On origin/main the Review button also does not switch tab, but there the inline diff exists.

Fix: Pass onReviewChanges={(file) => ...} in session.tsx: open the panel, set the active tab to "review", and with a file call focusReviewDiff(file) (session.tsx:1586). Type the prop in message-timeline.tsx as (file?: string) => void.

### 33. Rows revealed by "Show N more": Archive silently does nothing and Rename opens with the wrong name

Owner: **frame-fixes**

Where: packages/app/src/signature/sidebar/tree/use-tree.ts:387-400; components/session/session-actions.ts:138-140; context/directory-sync.ts:82-85

A repository with more sessions than the app has loaded. Press "Show N more", hover one of the older rows and press Archive. Nothing happens and no message is shown. unfold() keeps the fetched sessions only in the local `older` store and never calls serverSync.session.remember, so archive() gets undefined from sync().session.get(id) and returns false before any request. Rename on the same row opens the dialog with the fallback title "New session" instead of the session's title, so saving renames it by accident. It works only for rows the person has opened before.

Fix: In unfold(), call serverSync().session.remember(session) for each fetched session before setOlder. Also make archive() and the rename dialog fetch the session when it is not held, or show the request-failed toast instead of returning silently.

### 34. Archived, deleted or renamed older sessions stay in the list after "Show N more"

Owner: **frame-fixes**

Where: packages/app/src/signature/sidebar/tree/use-tree.ts:150,165-175,394-399

Press "Show N more", open one of the older sessions (so its actions work), then archive or delete it. The row stays: older[worktree] is a snapshot taken once, and projects() adds every entry of it that is not in the store. Clicking the row then opens an archived or missing session. A rename also keeps the old title there. The snapshot is keyed by folder path only, not by server, so after switching to a server that has a repository at the same path, the other server's sessions are listed.

Fix: Key `older` by server and worktree, keep only ids in it and read each session from serverSync.session.get, and drop the ones that are gone or have time.archived.

### 35. "Show N more" loses the rest of the sessions when its request fails, stops at 100, and shows a wrong number

Owner: **frame-fixes**

Where: packages/app/src/signature/sidebar/tree/use-tree.ts:176-178,364,388-395; context/global-sync/session-load.ts (estimateRootSessionTotal); packages/engine/src/session/session.ts:1731

(1) The server is slow or offline when "Show 40 more" is pressed. The request fails and is swallowed by .catch(() => undefined), but the group is already in `unfolded`, so list() returns more: 0. The button disappears, no older rows come, nothing is said, and only a reload brings the button back. (2) A repository with 250 sessions: the list call sends no limit, the engine defaults to 100, and the button then goes away, so the other 150 cannot be reached from the sidebar. (3) The number comes from an estimate that is at most the load limit plus one (56 at the default limit), so with 250 sessions it says about 51 more and then a different number of rows appears.

Fix: Add the key to `unfolded` only after the read succeeded, and show the list-failed toast otherwise. Ask with an explicit limit or page with before, and keep the row while the result is full. When the total is only an estimate, show "Show more" without a number.

Also: the list request asks for the newest 55 sessions and the engine counts archived ones among them, so a repository whose newest sessions are mostly archived shows no "Show more" at all and hides older ones. Leave archived rows out in the engine by an option, or estimate the total from the raw row count.

### 36. Pressing Space or Enter while typing can refuse a command unread: the command ask takes the focus from an empty message box onto Deny

Owner: **U34C**

Where: packages/app/src/signature/composer/docks.tsx:51-57

Send a message; focus stays in the now empty box. Start typing the next message at the moment the agent asks to run a command. The dock mounts, sees an editor with no text and focuses its first button, Deny. The letters typed next are lost, because a focused button counts as an editable target and session.tsx does not forward them to the box, and the first Space or Enter presses Deny. The command is refused without the person reading it. Today's dock does not take the focus. The board map (build/maps/board-frame.md:425) wants the first button focused, but today's computer ask protects itself with a 700 ms arming delay and this dock has none.

Fix: Ignore clicks that come from the keyboard for about 700 ms after the dock appears, as the computer ask does, or do not take the focus when the message box has it.

### 37. Escape in the Tasks pane closes Changes instead of the Tasks pane

Owner: **frame-fixes**

Where: packages/app/src/pages/session/session-side-panel.tsx:4533; signature/screens/tasks/index.tsx:236-241,326-343

Changes and the Tasks pane are both open and the focus is inside Tasks. Press Escape. The side panel's window capture listener runs first. It leaves Escape alone only inside '.vector-bg-tasks', the class of today's pane; the Signature aside has only id="vector-bg-tasks" and data-vxs-tasks. So it calls preventDefault and closes the side panel, and the Tasks pane's own handler returns because defaultPrevented is set. Tasks stays open. With the switch off, Escape closes the Tasks pane.

Fix: Add '#vector-bg-tasks' to the selector in session-side-panel.tsx:4533, or put the class on the Signature aside if no old style attaches to it.

One line in the file U34B edits.

### 40. Narrow window or zoom: the sidebar keeps its full width and squeezes the session to slivers

Owner: **frame-fixes**

Where: packages/app/src/signature/frame/sidebar-store.ts:55-59 (sidebarColumnWidth); pages/layout-new.tsx:4472-4480 (padding-left); docs/vector/design/signature/specs/1-concept.md 7.3

The column width is capped only during a resize, never when the window gets smaller. A 1200 px window at 150% zoom is 800 CSS px: with the start width of 383 the stage is 417 px, the chat takes its 280 px minimum and an open side panel gets about 137 px, or about 60 px with the sidebar at 460. In a 500 px browser window the chat gets about 117 px. Today's design caps the navigation at 260 px at 820 px and below (vector-premium.css:2505-2508), so this is worse than today. The spec's narrow rules (sidebar as an overlay drawer from 640 to 899, side panel over the chat from 900 to 1099) are not built, and no unit in units.md owns them.

Fix: At least limit the drawn width without changing the stored one: min(width, max(SIDEBAR_MIN, windowWidth - SIDEBAR_CHAT_MIN)), and use the rail below about 640 px. Give the drawer behaviour of the spec to a unit.

The drawer for windows under 900 px is a separate step, not part of this fix.

### 41. Previous/Next session and repository do nothing while the sidebar is rail or hidden

Owner: **frame-fixes**

Where: packages/app/src/signature/sidebar/tree/index.tsx:19,29 (only callers of provideNavOrder); frame/nav-order.ts:29-31; frame/frame-context.ts:48-51; commands/frame.command.ts:25-52

Collapse the sidebar with Cmd+B, then press Option+Down or pick "Next session" in the command palette. The tree is the only source of the order and is mounted only while the sidebar is expanded, so navOrder returns an empty list and cycle() does nothing. The commands stay listed and enabled in the palette.

Fix: Provide the order from a part that is always mounted (the tree data hook or the frame) and not from the drawn tree, or disable the commands while there is no order.

### 42. An archived session that was pinned stays under Pinned with no way to remove it

Owner: **frame-fixes**

Where: packages/app/src/signature/sidebar/tree/use-tree.ts:286-311; components/session/session-actions.ts:138-156; signature/sidebar/tree/index.tsx:47-70

Pin a session, then archive it. The store drops it, so the pinned id is no longer in everySession(); the pinnedOlder resource fetches it from the server, which still returns archived sessions, and the row comes back under Pinned. archive() does not unpin, and Pinned rows have no menu. The person has to open the archived session to unpin it from its header.

Fix: In pins(), skip sessions with time.archived, or unpin in archive().

### 47. Next/Previous repository jumps to the first repository from a worktree session

Owner: **frame-fixes**

Where: packages/app/src/signature/sidebar/tree/index.tsx:29-35; signature/frame/nav-order.ts:12-17; signature/sidebar/tree/use-tree.ts:144,404

Three repositories, the open session belongs to the third and runs in one of its worktrees. Its address carries the worktree's own folder (legacySessionHref(session.directory)), or it is a /server/... address, so it does not start with the repository's href. No repository is marked active, and "Next repository" always goes to the first one and "Previous repository" to the last one.

Fix: Mark the repository active when its folder or one of its sandboxes matches the address, or when the selected session is in group.sessions.

Broken for every session, not only worktree ones: each session address becomes /server/<key>/session/<id>, so the check never finds an active repository.

## Small

### 2. After on and off again, today's Settings > Shortcuts keeps redesign commands that do nothing and block their keys

Owner: **U43A**

Where: packages/app/src/context/command.tsx:309-310 and :345 (command.catalog.v1 is only added to); packages/app/src/components/settings-keybinds.tsx:136 (listFor), :358 (used), :247 (conflict check)

In a dev or beta build, turn the switch on through the palette, open a session, then turn it off. While it was on, the frame commands were saved in command.catalog.v1 and are never removed. Today's Settings > Shortcuts lists every catalog entry, so it now shows 'Live' (Cmd+Shift+L), 'Agent or Editor' (Cmd+Shift+E), Back and Forward (Cmd+[ and Cmd+]) and one 'open pane' row per panel. None of them is registered with the switch off, so the keys do nothing. If the person tries to give Cmd+Shift+L to a real command, used() also reads the catalog keybind and the page refuses it as already in use by 'Live'. This stays after a restart. A person who never turned the switch on sees nothing of it.

Fix: Mark commands that come from the Signature registries (for example `catalog: false` on the option) and skip them in the setCatalog reducer. Or drop the known Signature ids from the catalog when the switch is off. Ids that today's app registers too, such as session.new and sidebar.toggle, need no change.

Also: `hidden` is never saved in the command catalog (reducer at context/command.tsx:349), so hidden commands show in Settings, Shortcuts. Add `hidden: opt.hidden`. U41: know this before the new Shortcuts page is joined.

### 3. The old sidebar width is carried over at the first start with the switch off, so a later change is lost

Owner: **frame-fixes**

Where: packages/app/src/signature/frame/stores.tsx:73-79; packages/app/src/signature/frame/sidebar-store.ts:85 (carriedWidth)

SignatureStores is mounted for everyone in app.tsx, and its carry-over effect does not look at the switch. Start this branch with the switch off and vector.navigation-width.v1 = 320 (the old default): the store is written with width 383 and carried:true. A week later the person drags today's sidebar to 420. When the design is switched on, carried is already true, the old key is not read again, and the sidebar opens at 383 instead of 420. The same happens after on, off, a resize in the old look, and on again. A profile that goes straight from today's release to the switched-on build is carried over correctly.

Fix: Run the carry-over only while the design is on: make the first line of the effect `if (!signature() || !sidebar[3]() || sidebar[0].carried) return`, with `const signature = useSignature()` moved above it. That also keeps a switched-off start from writing to the store. Profiles already marked carried need nothing more than a drag.

### 10. "Open" beside Connected tools on the Playbooks page throws the person out of Settings to a new session

Owner: **U39B**

Where: packages/app/src/signature/settings/pages/playbooks.tsx:317; packages/app/src/signature/places/outlet.tsx (`fallback={<Navigate href="/" />}`)

Settings > Playbooks > Connected tools > Open. `ctx.openPlace("connections")` goes to `/place/connections`, no such place is registered, and the outlet sends the person to `/`, which opens a new session draft. Today's Connected tools section stays in Settings > Agents.

Fix: Use `openDoor("connections", {}, () => ctx.bridge.open.settings("subagents"))`, or show the button only when `places.get("connections")` exists, as the sidebar already does for On-call. U31A's place then takes over.

### 15. The Hosts menu can never show in production, because real servers are not listed as hosts

Owner: **U40**

Where: packages/app/src/signature/sidebar/tree/use-tree.ts:184-251 (`switcher = () => hosts().length >= 3`, other hosts only from `signatureSample()`)

Add a second and a third server. The tree still shows one host, the current server; all others come from the dev sample. So the built Hosts menu (switch host, All hosts, Pair a phone, Add server) and the Cloud computer group never appear for a real person. status/u09.md lists this under Left, and no unit in units.md has it. Nothing from today is lost: servers are still added in Settings > Servers (today's dialog, then U40B) and in the status popover when that is switched on.

Fix: Give it a unit: read `global.servers.list()` and each server's projects into `hosts()`, and add the Cloud computer when there is one. Show the menu from two hosts on, or put Add server and Pair a phone where they can be reached with one host.

### 16. Today's page names are not translated when the doors look for a new Settings page

Owner: **frame-fixes**

Where: packages/app/src/signature/frame/doors.ts (`hasSettingsPage`)

`hasSettingsPage` compares the raw id with the registered pages. After U39A and U42B join, a caller that still passes today's tab name (`computer` for `hands`, `vectorscope` for `review`) opens today's dialog instead of the new page. I found no caller with a wrong name today, so this is a trap, not a fault now.

Fix: Map today's tab names to the new page ids once inside the door, with a small test that every tab in settings-registry.ts leads to a page or to today's tab.

### 17. The Help drawer that U36 builds has no door on the desktop

Owner: **U48 session (U36)**

Where: packages/app/src/signature/sidebar/footer/help-menu.tsx:49-52 and 58-68; docs/vector/design/signature/specs/5-app-map.md:533 (D12); build/units.md:63

`bridge.open.help()` is called only by Help > Diagnostics when the app cannot export logs, so on the web build. On the desktop Help > Docs opens the website. Decision D12 says Docs opens the drawer (assistant, documentation, Free models card), but U36's file list has only the overlay files and not help-menu.tsx. The desktop has no door to it today either, so nothing is lost, but U36 would ship a screen nobody can open.

Fix: Add help-menu.tsx to U36 and make Docs call `ctx.bridge.open.help()` once the overlay is registered.

### 21. Browser page ignores a company lock on permissions: it shows the person's own rules as in force and offers controls that cannot save

Owner: **U37**

Where: packages/app/src/signature/settings/pages/browser.page.tsx:46-52 and the disabled conditions at 81, 99, 145, 162

A company policy has local.lock with locked_keys: ['permission']. The engine drops 'permission' from the person's files when it merges (engine config.ts:2247-2262) and refuses any update to it with ConfigLocked (handlers/global.ts, configUpdate). The Browser page shows the values from the person's file, for example 'Vector can use the browser: on' and a site as 'Blocked', although the company's rules apply. Every switch, menu and Remove button looks usable and ends in 'Could not save the browser setting'. The config answer already carries the lock list ('locked'), and VectorScope uses it (vectorscope.tsx:59 and 191).

Fix: When serverSync().globalConfig()?.locked includes 'permission', disable all controls and show the line VectorScope uses ('Your organization manages these settings.'). The Workflows switch on the Playbooks page has the same gap for 'permission' and 'budget', as today's page does.

### 24. 'Restore default settings' leaves the new appearance settings as they were

Owner: **U37**

Where: packages/app/src/signature/settings/pages/general.page.tsx:175-181, calling settings.resetAll() (context/settings.tsx:754-756)

Set Appearance > Frame to 'Inset card' and turn Translucent sidebar off, then use Restore on General and confirm 'Restore every Vector preference on this device to its default?'. The toast says the preferences were restored, but the window still has the inset frame and the opaque sidebar. Frame lives in localStorage 'vector.shell.window-frame.v1' (frame/window-store.ts:9) and Translucent, sidebar mode and density live in the frame's own stores (frame/stores.tsx:56-59). resetAll touches none of them.

Fix: On confirm, also call setFrame('flush'), setTranslucent(true), the default density and the default collapse choice. Otherwise narrow the question and the toast to what is really reset.

### 26. A provider keeps the text 'its key was removed' after a new key is added

Owner: **U37**

Where: packages/app/src/signature/settings/pages/providers.page.tsx:127, 174, 200

Disconnect a provider that is also found on this computer: it stays listed, with a note under its row saying why. Without leaving the page, open 'Show more providers' and add a new API key for it. The tag changes to 'API key' but the row still shows the old note, because stays[item.id] is never cleared.

Fix: Store the source the provider had with the note and show the note only while the source is still the same, or clear stays[item.id] when the provider connects again.

### 27. Browser page says 'Vector asks about any other site' when it does not

Owner: **U37**

Where: packages/app/src/signature/i18n/settings-general.ts:96, shown at pages/browser.page.tsx in the Sites head

Set 'New sites' to Allow. Directly below, the Sites list still says 'Sites you have already decided on. Vector asks about any other site.', while the agent now opens and clicks on any site without asking. With Block it is wrong the other way round. This is a false statement about safety on the page that sets it.

Fix: Keep the second sentence only when newSites(rules()) is 'ask', or add one sentence per choice.

### 28. Every Browser change fails when the config file has permission as one word

Owner: **U37**

Where: packages/engine/src/config/config.ts:676-697 (patchJsonc), reached from signature/settings/pages/browser.page.tsx:61-72

~/.config/vector/vector.jsonc (the default file) contains "permission": "allow". The engine answers GET with { "*": "allow" }, so the page looks normal and all controls are enabled. A save patches the path ['permission','browser'] inside a string, and jsonc-parser throws ('Can not add index to parent of type string', reproduced). Each click ends in 'Could not save the browser setting' and nothing says what to change. The Workflows switch, also today's, fails the same way. status/u37.md lists it as a known limit.

Fix: In patchJsonc, when the parent on the way is a scalar, first replace it with an object that keeps its meaning (for permission: { "*": value }), then apply the patch.

### 29. Playbooks page shows 'Loading…' for ever on an older server, and is blank while the owner check runs

Owner: **U39B**

Where: packages/app/src/signature/settings/pages/playbooks.tsx:45-58, components/settings-v2/use-running-work.ts:18-34

Connected to a server whose engine does not report subagentLimits (before 1.99.113), or whose capabilities request answered with an error: the owner check never starts, owner() stays undefined, and the page says 'Loading…' for good. Today's page leaves the Workflows card out. On a slow remote server the opposite happens: owner() reads the pending resource inside the shell's Suspense, so the page is blank and the 'Loading…' note never shows.

Fix: When serverSync().capabilitiesRead() is true and subagentLimits is off, say that this server's version has no workflow settings. Read ownerCheck through .latest with { initialValue: undefined }, so the note shows while it loads.

### 30. 'View usage' and 'Connected tools: Open' go straight to places that may not exist, past the fallback the doors have

Owner: **U38B, U39B**

Where: packages/app/src/signature/settings/pages/account.page.tsx:593; signature/settings/pages/playbooks.tsx:317

In a production build of this branch with the switch on, Account > 'View usage' navigates to /place/settings/usage. That page is not joined, so shell.tsx:41-45 silently shows General. Connected tools > Open goes to /place/connections, which is not registered, so places/outlet.tsx sends the person Home and out of Settings. openDoor() exists for this: it opens today's Usage tab or Connected tools until the new page is there. Both resolve themselves once U42A and U31A join, so this only matters if the switch is tried before then.

Fix: Use ctx.bridge.open.settings('usage') and openDoor('connections', {}, today's opener) instead of navigating directly.

### 31. Account opened by its address in a browser build checks for ever

Owner: **U38B**

Where: packages/app/src/signature/settings/pages/account.page.tsx:240-242 and 373; signature/settings/shell.tsx:41-45

In the web build, open /place/settings/account (a bookmark or a typed address). The navigation hides the Account row there, but the shell does not ask useSettingsAvailable, so it still draws the page. onMount returns early without a vectorAccount bridge, loaded() never becomes true, and 'Checking your Vector account…' stays for good. I found no button in the web build that leads there.

Fix: Set loaded to true, with a 'needs the desktop app' line, when platform.vectorAccount is missing. Or have the shell open General for a page that useSettingsAvailable says this computer does not have.

### 38. The Live popover can open by itself and take the focus from the message box

Owner: **frame-fixes**

Where: packages/app/src/signature/header/live-popover.tsx:52-90

Sidebar on rail or hidden. Open the Live popover from the header pill and leave it open until the last running session ends. The pill and popover unmount through <Show when={show()}>, but `open` lives outside that Show and stays true. Later a new session starts while the person is typing: the pill mounts with open() already true, the popover opens on its own and moves the focus into itself, so the typed text stops going to the message box.

Fix: createEffect(() => { if (!show()) setOpen(false) }) beside the signal.

### 39. Escape during a sidebar drag also closes the side panel

Owner: **frame-fixes**

Where: packages/app/src/signature/sidebar/resize-handle.tsx (key listener added on press); pages/session/session-side-panel.tsx:4520-4549

Changes is open. Drag the sidebar edge and press Escape to cancel the drag. The side panel's capture listener was registered when the session page mounted, so it runs before the handle's listener, which is added only at the press. Changes closes as well as the drag being cancelled.

Fix: In the side panel's handler, return early while a sidebar drag is on, for example when document.querySelector('[data-vxs-part="sidebar-resize"][data-dragging]') exists.

One line in the file U34B edits.

### 43. View > "Show archived" is a checkbox that changes nothing

Owner: **U58 (U56.4)**

Where: packages/app/src/signature/sidebar/menus/view.tsx:84-89; signature/sidebar/tree/use-tree.ts:161,398 and entry() at 116-146

Archive a session, then open View and tick "Show archived". No row appears. Both places that build the list drop archived sessions first, and entry() never sets `archived`, so the rule in model.ts:239 never has anything to show. status/u09.md says the rows "are not fed" and U56.4 is meant to fill them, so this may only be waiting. The plan itself (build/features/new-screens.md:185) says to hide the row rather than leave a switch that does nothing.

Fix: Hide the row until U56.4 is joined, or do U56.4: read archived sessions while the option is on and set `archived` in entry().

### 44. Option+Up/Down (and with Shift) jump to another session while editing text on a Mac

Owner: **frame-fixes**

Where: packages/app/src/signature/commands/frame.command.ts:25-52; context/command.tsx:289

Mac, a message of several paragraphs in the box. Option+Up normally moves the caret to the start of the paragraph and Option+Shift+Up selects it. The command listener lets any key with a modifier run inside an editable field, Alt included, so the app opens another session or repository instead. The draft is kept in its session, but the person is taken away from it. Today's new layout has no such binding; origin/main binds these keys only in the old layout.tsx.

Fix: Skip these four commands when the event target is an editable field that holds text.

### 45. Lists outside the tree are rebuilt on every session event, so focus and clicks can be lost

Owner: **frame-fixes**

Where: packages/app/src/signature/sidebar/tree/index.tsx:47; signature/sidebar/rail.tsx:83; signature/header/live-popover.tsx:136; signature/sidebar/rail-live.tsx:87

These use <For> over objects that are built anew whenever any session changes. While an agent works, Tab to a Pinned row or a rail tile: the next event replaces the button, the focus falls to the page body, and Enter does nothing. A mouse press that spans such an update does not become a click. The tree already uses Keyed for exactly this reason (tree/keyed.tsx).

Fix: Render the four lists with Keyed by id.

### 46. "Mark as unread" on the open session does nothing

Owner: **frame-fixes**

Where: packages/app/src/signature/sidebar/menus/row.tsx:90-94; signature/sidebar/tree/use-tree.ts:104-108

Open the menu of the session that is on screen and choose "Mark as unread". The effect that marks the selected session as read runs again at once, because it reads state.unread, and removes the mark. Moving to another session afterwards shows no dot.

Fix: Clear the mark only when `selected` changes (on(selected, ...)), not when `unread` changes, or disable the item for the open session.

### 49. Cmd+Shift+L does nothing on Settings while the sidebar is rail or hidden

Owner: **frame-fixes**

Where: packages/app/src/signature/sidebar/rail-live.tsx:19-22; signature/header/live-popover.tsx:66-74

Collapse the sidebar, open Settings and press Cmd+Shift+L. The strip answers only while the sidebar is expanded and the pill lives in the Signature header, which Settings does not draw, so the request has no listener.

Fix: Let the rail's own Live popover answer when no header pill is on screen; with a hidden sidebar and no header, expand the sidebar.

### 50. The Live pill's tooltip shows Mac keys on Windows and Linux

Owner: **frame-fixes**

Where: packages/app/src/signature/header/live-popover.tsx:91

On Windows the tooltip reads "Live" followed by the Mac symbols for Cmd+Shift+L. The other tooltips use the shortcut() helper and show Ctrl.

Fix: Use shortcut(ctx, "⌘⇧L", "Ctrl+Shift+L") from signature/sidebar/keys.ts.

### 51. The new automatic text reading can put a visible API key or card number into the chat and into public shares, while the picture of the same screen is held back

Owner: **U60A**

Where: packages/engine/src/tool/computer.ts:84-90 (controls) and :1003-1065 (reader branch of capture), reached from the handoff at :1158, from take over at :1202 and after every action at :1565; shared by packages/core/src/share/archive.ts:217-222

The chosen model has no image input, the browser app is allowed, and auto-share is on. Vector hands over: "Your turn: create the API key". The user creates it, the page shows the new key (sk-... or ghp_...) as plain text, and the user presses Continue. capture() now reads up to 80 controls of the front window by itself and returns their values, so the key goes to the model, is stored in the tool output, and leaves in the auto-share, because the archive sends a tool's output unredacted. The app says "Auto-shares never include screenshots", so a model that sees pictures does not share this screen. Before this diff the same moment returned only the list of allowed windows; the text came only if the model called read_ui. The desktop already refuses this same text elsewhere: packages/desktop/src/main/computer-executor.ts:430 leaves the clipboard out when ComputerCredential.secret() matches. Checked against it: a field marked secure, or labelled password, card, code, OTP, PIN or API key, IS hidden (computer-frames.ts:445). The gap is only text outside such a field: a page showing a key, a table cell, a note.

Fix: In controls(), replace a value or a name for which ComputerCredential.secret(...) is true with "[hidden: looks like a secret]". That covers the automatic reading and read_ui together. Add a unit test with a static text node holding a made-up sk- key after a handoff.

Also: controls() prints a control's name even when it is marked secure. Mask the matched text in the name as well as in the value.

### 52. Old text readings of a model without image input are never dropped during a long run, though the text itself says their refs no longer work

Owner: **U60A**

Where: packages/engine/src/computer/screens.ts:22-40 (keep counts only parts with an image) with packages/engine/src/tool/computer.ts:1047-1060

A model without image input does 100 computer calls in one turn. Each result now carries up to 4,000 characters (about 1,000 tokens), so up to about 100,000 tokens of dead readings are sent again with every later step, until compaction. For a model that sees pictures, old screenshots are cut in batches. The general clean-up does not help inside a turn: compaction.prune runs only when the turn ends (prompt.ts:2790), and the clearing during a run is off unless compaction.clear is set (compaction.ts:465). In fairness, such a model had to call read_ui for the same information before, and those results were not dropped either, so this is a saving still open and not clearly a new cost.

Fix: Let keep() also count computer parts that have metadata.reading and no image, using the same keep and batch numbers so the cached prefix stays stable between cuts, and send a short line such as "Older reading removed" in place of the dropped ones.
