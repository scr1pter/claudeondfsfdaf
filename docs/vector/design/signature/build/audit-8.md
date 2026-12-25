# Audit 8: the new design's own code

Ten agents read the code under `packages/app/src/signature` and the pages it draws on 24 December 2026: five readers, and for each a second one who tried to prove every finding wrong. These are the findings that held; three found by the second readers stand without a third opinion and say so. Read, not run, unless a point says so. Findings already in audit 7 (215, 218, 220, 221, 223) are left out.

`must`: before the first merge. `should`: before `main`. `nit`: when somebody is there anyway.

## U44, Plan

### 234. Approve and run from the plan dock: if the person opens another session while the send waits, that other session loses Full access and is put in Plan mode, and the first keeps Full access although nothing was approved

`must`, new design, `packages/app/src/signature/screens/plan/plan-actions.ts:98`

Two sessions A and B in the same folder. B has Full access. A has a plan that is ready; in the pane choose Run in: Full access. Press Approve and run in the dock above A's message box. approve() turns automatic approval on for A and then waits in target.send (engine check, provider list still loading, the free-model question). Click B in the sidebar during that wait. submit() sees that the session moved and answers false. The code after the wait then runs access("manual") and planMode.setEnabled(true). Wrong result: plan.session() is B by now, so B's Full access is switched off and B's message box is in Plan mode. A stays in Full access although the plan was never sent, against the code's own comment 'back to Plan mode, with nothing accepted on its own'. In the pane (keyed by session) the permission is reset on the right session, but Plan mode is still switched on in B. The success path has the same fault: prompt.context.remove(item.key) acts on the draft that is open then, so A's comments stay in A's box and go out again with its next message.

Second reader: Holds from the dock, though one sentence of the proof is wrong. The conversation column IS built anew per session (pages/session.tsx:527 and 2449, a keyed Show on scope + session id; newLayoutDesigns is always true). That does not save it: the old dock's approve() is still waiting, and its plan.session() reads props.sessionID -> controller.sessionID() -> params.id, which is live and names session B by then. submit.ts:1203-1238 and 1405 answer undefined once moved() is true, so send() gives false. A failed request does the same, because the Plan pane waits for the whole HTTP answer (submit.ts, `return { sending }`). Then access('manual') switches B's automatic approval off, planMode.setEnabled(true) acts on the one app-wide signal, now B's, and A keeps automatic approval although nothing was approved. The success path removes the comments from the draft open then, so A's comments stay and go out again with its next message. From the pane, session() is fixed to its own id, so there only Plan mode and the comments go wrong. The window is short (engine check, provider list, the request itself). It is a must only because automatic approval stays on without an approval; the rest of the damage is a should.

Repair: In approve(), take `const session = plan.session()` and `const draft = prompt.capture()` before the wait. Pass that session to access() both times and remove the comments from `draft`. After the wait touch planMode only when that session is still the open one. Do the same for planMode in keepPlanning() and resume().

### 235. Discard plan while Vector asks a question: the plan is thrown away but the run is not stopped

`should`, new design, `packages/app/src/signature/screens/plan/plan-actions.ts:150`

Approve a plan. While it runs, Vector asks an ordinary question, so the question dock takes the message box's place. Open the Plan pane, More, Discard plan. Wrong result: the plan is emptied and a discard note is written into the conversation, but the turn was never stopped. Once the question is answered, the agent goes on carrying out a plan that no longer exists.

Second reader: Followed through. session-composer-region draws the message box only when promptAllowed() or boxed(); an ordinary question gives neither, the PromptInput goes, and providePlanComposer's cleanup removes its entry. `(await composer()?.stop()) === false` is then `undefined === false`, so the note goes out without a stop. The engine's discard only folds the plan to nothing and aborts no run. The two e2e tests for Discard (plan.spec.ts, running) both have the message box on screen. One correction to the result: the discard note is stored with agent 'plan', so the steps after the answer probably run on the read-only plan agent rather than carrying the plan out. The turn still is not stopped, against the comment two lines above, and while drafting it can write the plan again.

Repair: Require a real stop: `const target = composer(); const stopped = target ? await target.stop() : await sdk().client.session.abort({ sessionID }).then(() => true, () => false)`, and go on only when it is true. Add an e2e case with an open question.

### 236. The plan's buttons and its reload follow the selected server, not the session's own server

`should`, new design, `packages/app/src/signature/screens/plan/plan-action.tsx:49`

Two servers, A selected in the app and B. Open a session of B (route /server/B/session/...). Server A goes offline. Wrong result: Approve, Save, Discard and Keep planning in B's session are all off with the tip that Vector cannot be reached, though B works. The other way round, with B offline and A up, the buttons stay on and fail. When B comes back, a failed read of the plan's older messages is not tried again.

Second reader: plan-action.tsx:49 and use-plan.ts:99 read global.servers.health[server.key] with useServer(), the globally selected server. Opening a session of another server does not call server.setActive, so the two can differ. signature/session/offline.ts and composer/where-chips.tsx use the session's own server. The known list has the selected-server fault only for zero data retention.

Repair: Use ServerConnection.key(useServerSDK()().server) as the health key in both places.

### 237. A slow plan action in one session holds the plan buttons of every other session

`nit`, new design, `packages/app/src/signature/screens/plan/plan-actions.ts:16`

Press Approve and run in session A while the engine is slow or the free-model question stands, then open session B, which has a plan of its own ready. Wrong result: B's Approve, Save, Discard and Keep planning are all shown as busy and do nothing until A's request ends. A request that never ends holds them until the app is reloaded.

Second reader: `pending` is one signal at module level (plan-actions.ts:16), and once() refuses everybody while it is true, so a slow action in A holds B's plan buttons until A's request ends. They are shown as busy, and nothing wrong is sent.

Repair: Keep pending by session id and read it with plan.session()?.id.

### 238. Words typed in a plan edit after Save are thrown away when the save is answered

`nit`, new design, `packages/app/src/signature/screens/plan/use-plan-drafts.ts:248`

Edit a plan, press Save, and go on typing in a step's text while the request is on its way (a slow or remote engine). Wrong result: the new version holds the text as it was at the press, and close() then drops the edit with the words typed since, without a word.

Second reader: save() builds its result before `await actions.save(...)` and then calls close(), which drops the edit whatever it holds by then. The fields in plan-edit.tsx and plan-step.tsx are not read-only while pending. A few typed words can be lost, but only while a short request is on its way.

Repair: Make the fields read-only while actions.pending() is true, or close only when the steps are still the ones that were sent.

## U20, Browser and Sources

### 239. Add a screenshot in the Browser pane puts the picture into another session's message

`should`, new design, `packages/app/src/signature/screens/browser/controller.ts:484`

In session A open the Browser pane's More menu, choose Add a screenshot, and click session B of the same folder before the picture arrives. Wrong result: the picture of A's page is added to B's message box and goes out with B's next message, and A gets none.

Second reader: controller.ts:476-493: screenshot() waits for takeScreenshot, then attach() calls prompt.set([...prompt.current(), image]) on the draft that is open then. prompt.current() and prompt.set() follow the open session, and neither function checks a captured draft or `disposed`. Audit point 72 is the same fault, but only for Artifacts.

Repair: Take `const draft = prompt.capture()` at the start of screenshot() and let attach() read and write that draft.

### 240. Dev servers in the Browser pane start on the remote server but look at and open this computer's localhost

`should`, new design, `packages/app/src/signature/screens/browser/use-dev-servers.ts:60`

Desktop app with a session on a remote server whose package.json has a dev script (Vite, port 5173). Open Browser, Dev servers, press Start. The script runs in a terminal on the remote computer, but the row asks http://localhost:5173 of this computer. Wrong result: after 60 seconds the toast says it has not answered, although it runs. If another project here uses port 5173, the row says running, and Open shows that other project under the remote repository's name. Also, the remembered start is keyed by folder and script without the server: with the same folder path on two servers, Stop asks the wrong engine, takes its 404 for 'already gone', and forgets the server that still runs.

Second reader: terminal.run creates the terminal with the session's own client, so on a remote session the script runs there. check() and open() in use-dev-servers.ts use http://localhost:<port> of this computer, key() holds no server, and stop() takes a 404 as already closed. Nothing in the hook or the pane asks whether the server is on this computer. Settings > Browser > Local servers (signature/settings/pages/browser-servers.tsx) has the same probing and the same key.

Repair: Offer the rows only when the session's server is on this computer (ServerConnection.local(serverSDK().server); keep WSL in, since its ports reach localhost), and put the server's key into key(). Same change in settings/pages/browser-servers.tsx.

### 241. With the browser in its own window, Open in Artifacts and Open in browser in Sources open nothing, and the page loads by itself much later

`should`, new design, `packages/app/src/pages/session/session-side-panel.tsx:4720`

Desktop app, switch on. Move the session's browser to its own window. In Artifacts press Open on a page or a screenshot that has an address, or in Sources press Open in browser. Wrong result: the main window's Browser pane comes up saying the browser is in its own window, and the page opens nowhere. The request stays stored with no time limit. When the browser is brought back into the panel, perhaps an hour later, that page suddenly loads in the front tab.

Second reader: openInBrowser in session-side-panel.tsx only stores previewRequest and opens the tab. The only reader is the effect in screens/browser/controller.ts:516-521, which needs state.attached. With the browser in its own window browser-pane.tsx draws <Away>, which has no controller, so nothing opens. The signal has no time limit and is taken when the pane attaches again. Chat links avoid this through open-link.ts. No audit or status file lists it.

Repair: In the Signature shell, send onOpenPreview (when it carries an address) and the Sources tab's onOpenInBrowser through openInBrowser of signature/screens/browser/open-link.ts, which knows the browser's window and falls back to the default browser. Keep setPreviewRequest for today's design.

### 242. Open in browser (Sources) and Open (Artifacts) replace the page Vector is working on instead of taking the browser over, and a page that fails to load is not reported

`should`, new design, `packages/app/src/signature/screens/browser/controller.ts:520`

Desktop app, switch on, browser docked in the panel. While Vector drives a page in the Browser pane, open Sources and press Open in browser on a source, or press Open on an artifact that has an address. The previewRequest effect calls go(request.url, true, false) without mine() and without own: true, so openUrl loads the source in the tab Vector is using while its run goes on, and its next step acts on the wrong page. Every other page the person opens takes the run over first, and links in the chat go through follow(), which does that and opens a new tab (audit point 59 was this fault for chat links). As `told` is false, a page that cannot be opened is not reported either. Found by reading, not run.

Found by the second reader; nobody has tried to disprove it yet.

Repair: The same change as for finding 2: in the Signature shell send both through openInBrowser of open-link.ts. Or let the effect call follow(request.url) on the same line as takeLinks() instead of go().

### 243. "Remember sign-ins" in Settings > Browser shows on when its real value could not be read

`nit`, new design, `packages/app/src/signature/settings/pages/browser.page.tsx:251`

The desktop fails to answer remembers(), or answers late. The switch starts as on and stays on, even if the person had turned it off, and the line saying what off means is missing. If the person flips it before the late answer arrives, that answer then flips the switch back on screen although the new choice was saved.

Second reader: Holds by reading. Profile starts createSignal(true) and calls remembers().then(setRemember) with no rejection handler and no check whether the switch was used meanwhile. The desktop answers from browserSites(), which waits for cookies.get and can therefore reject or be slow. It is very unlikely, and the wrong display is the harmless direction (it says kept while sign-ins are cleared). The saved choice itself is not changed.

Repair: Start as undefined with the switch disabled until the answer arrives, show "could not read" on a rejection, and ignore the read once the person has used the switch.

## U33 and U25, agent page and permissions

### 244. Discard stays pressable while the same agent is being merged, and the merge can then delete files from the person's repository

`should`, both designs, `packages/app/src/signature/screens/agents/session/panes.tsx:145`

An installed agent (Claude Code, Codex and so on) is done, working in a copied folder (isolation "copy"). On its page open Changes, press Merge all, then Confirm merge. The button says "Merging…" while the desktop runs the pre-merge checks, makes the checkpoint and waits its turn in the merge queue. Discard beside it is not disabled: press Discard, then Confirm discard. The desktop deletes the agent's folder at once. If the checks have already passed, the merge goes on, finds every changed file missing, reads that as "the agent deleted it" and removes those files from the repository; the record ends as "merged". With a git worktree the diff can come back empty: nothing is merged, the work is gone, and the record can still say "merged". If the folder goes during the checks, the merge normally fails with "Workspace checks failed". Open PR followed by Discard has the same gap.

Second reader: The gap holds. panes.tsx:145-151 gives Discard no `disabled`, today's button (layout-new.tsx:4522-4529) has none either, and neither discardParallelWorkspace in layout-new.tsx (3308) nor the desktop's (parallel-workspaces.ts:3679) looks at a running merge. The mechanism described is mostly wrong, though. Once the discard has FINISHED, updateRecord compacts the closed record to changedFiles: [] (compactClosedParallelWorkspace, 362-377). mergeCopy's refreshParallelWorkspace (1480) then returns an empty list, so nothing is deleted. What remains is a false record: 'merged', 'Merged N changed files', although nothing was merged and the work is gone. A git worktree ends the same way, with an empty patch. Files are deleted from the repository only when the discard's `rm` overlaps mergeCopy itself: its hashing reads half-removed files as deleted (fallbackDiff 1330-1336), or the copy loop finds them missing. That can take seconds for a large managed copy. Every file is first copied to the checkpoint's `overwritten/` (recordMergeStarted, 3093). It takes two contradictory confirmations and that overlap, the files are recoverable, and today's app has it too, so should and not must. The desktop file is in another lane. That lane's joined version still lets a discard run during a merge, and undoUnfinishedMerge then returns early because mergeState is already 'discarded'.

Repair: Add `disabled={props.host.finish.busy()}` to Discard in panes.tsx and on today's button. In the desktop, run the discard's removal and its record update inside serializeMerge(record.sourcePath), read the record again there, and refuse when it is merged by then. mergeCopy and mergeGitWorktree should stop when the record is no longer mergeState 'none'.

### 245. Agent page: a double click or a held Enter key confirms Discard, Merge all, Open PR and Rewind at once

`should`, both designs, `packages/app/src/pages/layout-new.tsx:3105`

Open an installed agent's page, then Changes. Double click Discard, or focus it and hold Enter. The first press arms "Confirm discard"; the second click or the key repeat runs it at once, and the agent's unmerged work is deleted. The same happens with Merge all, with Open PR (which pushes a branch to GitHub), and with Rewind on the edited-files card in the conversation.

Second reader: Followed: confirmTwice (layout-new.tsx:3105-3115) runs the action whenever armedAction() === key, with no minimum time. It reaches the page as host.confirm (4617) for pr, discard, merge and rewind. VxsButton is a plain Kobalte button and keeps the same element while its label changes, so the second click of a double click, or a held Enter, runs the action. Nothing further up stops it. Severity: audit 202 rated the identical fault in the runs drawer 'should', with a larger loss there (all worker copies). Its repair is local to run-detail.tsx (SECOND_PRESS). Audit 202 names confirmTwice only as today's counterpart; the agent page is listed nowhere.

Repair: In confirmTwice remember when the key was armed and ignore a second press within 400 ms. That covers both designs and every caller. Put onKeyDown={onePress} on the four buttons of the agent page (panes.tsx, transcript.tsx).

### 246. Agent page: 'Merge approved' in Changes stays on while the agent works, although Merge all, Open PR and Discard are hidden then

`should`, new design, `packages/app/src/pages/layout-new.tsx:2151`

An installed agent is done and has changes. Send it a follow-up on its page, so it works again. Open Changes: the foot shows only Stop, but the review above it still has Approve on every part and 'Merge approved', because `disabled` looks at mergeState alone. Approve all parts of the earlier diff and press Merge approved. In this copy the desktop's mergeParallelWorkspaceSelection (parallel-workspaces.ts:3623) does not check that the agent is running. When nothing is left over at that moment, it calls cleanupIsolation, removes the folder under the working agent and marks the record merged, so what the agent writes afterwards is lost. Read in the code, not run. Today's page has the same. The desktop lane's repair of audit 191 (requireIdle) refuses this, so after that join only a control that can do nothing but fail is left, which is then a nit; it also clears the approvals the person made.

Found by the second reader; nobody has tried to disprove it yet.

Repair: In renderDiffReview use `disabled={recordAccessor().mergeState !== "none" || isParallelWorkspaceRunning(recordAccessor())}`, and make sure the desktop lane's requireIdle is joined.

### 247. Agent page goes completely blank when Main, Side-by-side or Refresh main is pressed in Changes

`should`, new design, `packages/app/src/pages/layout-new.tsx:2156`

On an installed agent's page open Changes and press "Main" or the side-by-side mode, and later "Refresh main". Until git has produced the diff, which can take seconds in a large repository, the whole page disappears: transcript, message box and panes. The focus is lost, and the text "Loading main working tree…" can never be seen.

Second reader: Followed: renderDiffReview calls mainWorkingTreeDiffResource() inside Show conditions (layout-new.tsx:2156, 2158, 2173, 2175). It is drawn under ChangesPane, and the only Suspense above it is the one without a fallback in agent-dashboard.place.tsx:20. Solid's read() counts a pending load or refetch on the nearest Suspense, so the whole agent page is taken out until git answers, and the focus is lost. The loading sentence cannot show. For a small repository it is a flash; the length depends on the desktop's git diff. Today's page has the same read, but its Suspense has a fallback ('Loading agent workspace…', layout-new.tsx:5067), so there the page is replaced by that line. Audits 1 and 4 name this kind of fault on Settings pages, not here.

Repair: Read the resource through `held(...)` from utils/resource.ts at the four places. `.latest` alone does not help: before the first answer Solid's `latest` falls back to the suspending read, as the comment on `held` says.

### 248. Agent Dashboard with another server open: this computer's agents are looked up on that server

`should`, new design, `packages/app/src/pages/layout-new.tsx:4799`

The desktop window is connected to another server and the dashboard is opened over no task, for example after a reload. It lists every agent of this computer. (1) Click a Vector agent: the toast says "Agent session is reconnecting. Wait a moment, then open the workspace again", and it never opens. (2) Review & merge: the branch in the question comes from the other server. If the same path exists there, it names that computer's branch, while the merge goes into this computer's checkout. (3) An agent that works again in its own chat is not seen as working, and Stop asks the wrong engine to stop its sessions.

Second reader: The main claim holds. dashboardAlone lists the records of the desktop bridge for every task, whichever server is selected. openParallelWorkspace then resolves the agent's session through serverSync(), the selected server (2839-2850). For an agent of this computer that fails, and the toast says 'Agent session is reconnecting. Wait a moment…', which is not true and never ends. vcs.branches() (4799) and the live state (1656 on) ask the selected server too. Two details are weaker. A wrong branch is named only when the same path is a repository on both computers; otherwise the sheet names no branch. And Stop asks the other engine nothing, because no live session is found there. Audit 204 mentions the same toast as a side effect, but its repair covers launching only. Audit 129 is the same class and was rated 'later'. Nothing is lost.

Repair: Take the SDK, sync and server key of the built-in server for workspace records, as `thisComputer` in automations/screen.tsx:78 does. As a minimum, replace the reconnecting toast by one that says the agent is on this computer while another server is open.

### 249. "Main working tree is clean." is said when the main diff could not be read

`nit`, both designs, `packages/app/src/pages/layout-new.tsx:2096`

On an agent's page, Changes, press "Main" while git fails there (the repository was moved, git is missing, an index lock) or the desktop has no mainDiff. The pane says "Main working tree is clean.", although nobody could look and there may be uncommitted work.

Second reader: Holds: the fetcher returns '' for a missing api and for every error (layout-new.tsx:2095-2096), and line 2131 says 'Main working tree is clean.' for any empty answer. The proposed repair is not enough. The desktop swallows git's failures itself: mainWorkingTreeDiff returns '' when gitRoot finds nothing (not a repository, git missing) and runs the diff with allowFailure, so the app never sees an error for the named cases. A managed copy of a folder without git also reads 'clean'. The new review sheet already has its own words for a failure and for a folder without git (review-sheet.tsx:250-285).

Repair: Let mainWorkingTreeDiff throw when git fails and tell 'not a repository' apart from 'clean'. Return undefined for an error or a missing api in the fetcher, and show 'Vector could not read the main working tree.' for it.

### 250. Merge all says "Merging…" while a pull request or something else is running

`nit`, both designs, `packages/app/src/signature/screens/agents/session/panes.tsx:158`

On an agent's page press Open PR, then Confirm GitHub PR. The Merge all button beside it reads "Merging…" until GitHub answers. It does the same while another agent is merged or a coordinated run is launched, although nothing of this agent is being merged.

Second reader: Holds: panes.tsx:158 draws 'Merging…' whenever host.finish.busy() is true. That is the one parallelBusy flag of the window (layout-new.tsx:750), set by createParallelWorkspace, createSwarm, openWorkspacePullRequest and mergeParallelWorkspace. Disabling the button is right, the word is not. Today's button is the same (4537). Nothing wrong happens beyond the label.

Repair: Keep the id and the kind of the running step beside the flag, and show 'Merging…' only for this agent's merge; otherwise only disable the button.

## U14, message box

### 251. "@" list: the arrows go to rows that are not drawn, and Enter inserts a file nobody saw

`should`, both designs, `packages/app/src/components/prompt-input.tsx:2355`

In a repository with many files type @s, so that the search finds more than ten. Press Arrow up once (or Arrow down ten times): no row is marked any more. Press Enter or Tab: a file that was never on the screen (after Arrow up, the last match) goes into the message as a chip and is sent with it.

Second reader: useFilteredList moves over the whole flat() list with loop: true, while both popovers draw slice(0, 10). Enter and Tab (selectPopoverActive) take the active key from the whole list. One detail of the steps is wrong: the engine's file search returns at most ten by default (handlers/file.ts:81), so many files alone do not pass ten rows. Ten files plus one matching agent, the Hands row, an app, a reference, an MCP resource or an open file do. An empty '@' with many apps does it too. activeOption() in prompt-input.tsx already cuts at AT_ROWS, so then a screen reader hears nothing either. main has the same fault.

Repair: Give the hook only the rows that are drawn. The cut must come after its filter, grouping and sorting, for example an optional `limit` in useFilteredList applied in flat(), set to AT_ROWS for the '@' list. Cutting inside items() is too early, because the hook still filters and reorders after that.

### 252. The project chip's "Show in Finder" opens a remote server's path on this computer and says nothing when it fails

`should`, new design, `packages/app/src/signature/composer/where-chips.tsx:191`

Desktop app, a session or new-session draft on a remote server. Press the project chip > Show in Finder (Explorer / file manager). If the same path exists here, the wrong folder opens; if not, nothing happens and nothing is said. A local repository whose folder was moved or deleted also fails without a word.

Second reader: where-chips.tsx:191-197 only checks platform.openPath and calls it with void. The desktop's open-path handler throws for a folder that does not exist, and no unhandledrejection handler in the app shows it, so the press does nothing without a word. With the same path on both computers the wrong folder opens. One part of the report is wrong: a new-session draft uses ProjectPickerChip, which has no such row. Only sessions are affected (SignatureWhere, line 613).

Repair: Show the row only when ServerConnection.local(serverSDK().server), and catch the promise with the same request-failed toast as useOpenIn. signature/screens/agents/session/composer.tsx:295 has the same call without a catch.

### 253. The project picker shortens the folders of every server with one server's home folder

`nit`, new design, `packages/app/src/signature/composer/where-chips.tsx:362`

New session with two servers connected, home folders ~ here and ~ there. The picker lists repositories of both: those of the second server are shown with their whole path, and if a path there happens to lie under ~ it is shown as ~, which is not that server's home.

Second reader: createPromptProjectControls lists the repositories of every server when there is more than one. where-chips.tsx:362 shortens all of them with serverSync().data.path.home, the home of the draft's server. Audit 3's point on homePath is about a missing separator and is already repaired. Only the shown text is wrong; the choice itself carries the right server.

Repair: Use the home of the row's own server (global.ensureServerCtx(conn).sync.data.path.home for project.server?.key), or leave the path whole for the other servers.

## U34C, conversation

### 254. Forking a session of another server opens the fork on the selected server, and also pulls the person back after they left

`should`, both designs, `packages/app/src/components/session/fork-session.ts:60`

(1) Server A is selected; open a session of server B by its /server/B/session/id address (a notification or a link). Three dots > Fork… > Fork. The fork is made on B, but the app goes to /<dir>/session/<new id>, which becomes /server/A/session/<new id>: the session is not found, and the fork can only be found by switching to B. (2) Press Fork, close the dialog with Escape while the server still answers, open another session: when the answer comes, the app jumps to the fork.

Second reader: fork-session.ts:60 navigates to /<dir>/session/<id>. LegacyTargetSessionRoute (app.tsx:997-1016) turns that into sessionHref(legacySessionServer(open tabs, id, server.key), id). A new fork has no tab yet, because selectPromptTab only builds one and does not store it, so the selected server wins. The sidebar opens other servers' sessions without selecting that server (server-hosts.ts:290), so this is easy to reach. The second part also holds: ForkDialog has no guard against closing while busy, and nothing after the await checks the route or the dialog before navigate. main has the same line. The fork itself is not lost; it stands on server B.

Repair: Navigate with sessionHref(ServerConnection.key(serverSDK().server), forked.data.id). prompt.set already stores the text under the route's server, but it reads the route after the wait, so take the server before the call. Remember params.serverKey and params.id before the call; if either changed or the dialog is closed when the answer comes, show only the toast and do not navigate.

### 255. After computer use, the command question lists a second command "#after-screen …" and never says why it asks

`should`, both designs, `packages/app/src/signature/composer/docks.tsx:84`

In one turn let the agent use the computer, then run a command such as git push. The dock shows two commands, "git push" and "#after-screen git push", and a screen reader hears both. The reason the engine sends ("This conversation used your computer. Check this command before it runs; text on screen can influence the agent.") is shown nowhere, and Allow always is missing without a word. When the shell scan found no pattern, only the line with the internal marker is shown.

Second reader: shell.ts:1050 returns the patterns plus the same ones with the '#after-screen ' prefix, and lines 1127 and 1909 send them with always: [] and metadata.reason. Nothing strips the prefix before the app: commandPattern is only used in engine/permission and core/permission for matching rules. docks.tsx:84, session-composer-region.tsx:126 and session-permission-dock.tsx:290 print every pattern. No bash dock reads metadata.reason. The phone is not affected, because it shows metadata.command.

Repair: In the three places map the patterns through PermissionPolicy.commandPattern(request.permission, pattern) and drop doubles. Show metadata.reason under the hint when it is a string. Do the same where the sidebar prints patterns[0] (signature/sidebar/tree/use-tree.ts:234-235 and server-hosts.ts:263), which show the marker when the scan found no pattern.

## U49 and U32, cloud, remote and other servers

### 256. The Vector Remote switch does nothing, and says nothing, while another Remote action is on its way

`should`, both designs, `packages/app/src/signature/settings/pages/remote.tsx:128`

On a slow connection press Pair a phone, close the dialog while the code is still being made, then turn Vector Remote off. The switch stays on, no message appears, and this computer stays reachable. The person has to notice and press again. The same happens while Remove or Disconnect all is still running.

Second reader: Holds. onChange calls remote.act(), and act returns at once with no message while busy() (use-remote.ts:43). The switch gets neither disabled nor aria-disabled, unlike the page's other action buttons. There is a simpler way to meet it: turn Vector Remote on and off again at once. setEnabled(true) waits for evaluate() > open() > the ticket request (up to 15 s), and the status event already shows the switch as on, so the press that turns it off is dropped. The switch does show the true state and a second press works, so it is at the light end of should. Today's page has the same guard.

Repair: Let turning off bypass act's busy check: call bridge.setEnabled(false) directly and hand the result to setStatus or setProblem, as usePairing.stop does. Disable the switch for turning on while busy.

### 257. "Bind this repository" deletes its own answer and link at once, so a failed or pending binding looks as if nothing happened

`should`, both designs, `packages/app/src/features/github-agents/use-setup.ts:193`

Settings > GitHub, a repository that needs binding. Press Bind this repository, and the desktop answers "pending" after its two minutes, or "failed" with the link of the workflow update. The page goes to "Checking GitHub" and then shows the same Bind button, with no message and no link. Pressing it again starts another Actions run with a new operation id. The link to the run or to the workflow pull request is lost.

Second reader: Holds. In bind()'s .then, setState("error") and setState("opened") run first and status.reload() follows in the same tick. reload() calls retire(), whose onRetire callback (use-setup.ts:43-53) sets opened and error to undefined. The authorityEpoch change then re-runs the effect at 106-118, which clears them again and makes a new bindOperationId. In the desktop, mutate() has already removed the repository from `pending` and does not mark it uncertain, so a second press dispatches another Actions run. The usual case is "pending" after two minutes; "failed" is rarer because the guard compares authorityId first. origin/main's setup-card.tsx has the same order, so both designs. u39b.md lists only "Check again" pressed while a bind waits, which is a different case. The browser tests only check that bind is called.

Repair: Call status.reload() only for "bound". For "pending" and "failed" keep error, opened and bindOperationId, so the message and the run link stay and Check again is the person's own step.

### 258. In the web build the new Settings have no way to change the organization

`should`, new design, `packages/app/src/signature/settings/pages/providers.page.tsx:52`

Open Vector in a browser (vector web) with the new design on, on a server where an organization is active. Today's Providers page shows the team picker there. The new Providers page has only the comment "The team choice is not on the board: it stays, under the providers" and draws nothing. The new choice sits on Account, which this build hides, and opening /place/settings/account shows General. The person stays on the organization's providers and permissions with no way back in the app.

Second reader: Holds. entry.tsx's web platform has no vectorAccount (only the desktop renderer sets it), so available("account") is false and shell.tsx opens General for /place/settings/account. <Organization /> is rendered only in account.page.tsx:828, and the Providers page has only the comment. listOrgs and switchOrg are engine calls that work without the account bridge, and today's providers.tsx renders SettingsVectorTeams in every build. All ordinary Settings doors lead to the new pages, so no normal way back remains. Correction: today's dialog, with its team picker, can still open from the spend-stop card (budget-stop.tsx). u37.md and todo line 304 record the move to Account but not the web build. It affects only browser users whose server has an organization.

Repair: In providers.page.tsx render <Organization /> at the end when !platform.vectorAccount, and drop the comment that says the choice stays there.

### 259. Choosing another organization and going straight back to the old one is ignored, and the new one stays active

`nit`, new design, `packages/app/src/signature/settings/pages/organization.tsx:75`

Settings > Account > Organization, "Settings from" on Personal. Choose organization B by mistake, then choose Personal again before the server has answered. SettingsSelect drops the second choice because its value is still Personal (parts.tsx, option.value !== props.value). A moment later B is active and its providers and permissions apply. Choosing two different organizations quickly sends two switchOrg calls at once with no order. Today's TeamsPicker has a busy state. New design only.

Found by the second reader; nobody has tried to disprove it yet.

Repair: Disable the select from the choice until switchOrg and the list read after it have finished.

### 260. Stop for a cloud computer does nothing while any other cloud action is on its way, even one on another computer

`nit`, both designs, `packages/app/src/signature/screens/tasks/cloud-cards.tsx:97`

Two live cloud computers in the Tasks pane. Press Files or Take over on computer 1 while the service is slow, then press Stop and Stop now on computer 2. Wrong result: nothing is sent and nothing is said, and the button does not look off, because only computer 1's buttons are disabled. When computer 1 answers, computer 2's button falls back from Stop now to Stop. In the pane beside the chat and the bar, Stop is dead for the same reason while Files, Watch or Take over waits, up to the request's 30 second limit.

Second reader: The code is as described: one busy flag for all cards, a silent return, buttons off only for that id, and setConfirming(undefined) after any action. But it needs two live cloud computers (at most three, Ultra only) and a press during the other one's request and refresh. Nothing wrong is sent, the button visibly falls back to Stop, and the next press works. For one and the same computer the buttons are shown as off, which is deliberate and the same as today.

Repair: Keep busy per computer id, clear only that id's confirmation, and let Stop pass while another action of the same computer is on its way.

### 261. With Vector Local on, the Tasks pane keeps showing the cloud computer as working, with buttons that are all refused

`nit`, new design, `packages/app/src/signature/screens/tasks/cloud-cards.tsx:151`

A cloud computer runs. Turn on Vector Local without allowing the cloud computer. The next status read is refused. Wrong result: the bar above the message box, the Cloud computer pane and its chip all go or say why, but the card in Tasks stays as last read, its clock goes on counting, and Watch, Take over, Files and Stop each end in a refusal. The same happens when the sign-in has run out.

Second reader: The missing check is real (cloud-cards.tsx:151 and tasks/index.tsx:157 read live() without settled(failure), which the bar, the pane and the sidebar row do ask). The steps as written do not reach it in one window, though. Vector Local is switched in Settings, a place that unmounts the session and its Tasks pane. On the way back the account's plan is read again through the desktop's guarded fetch (desktop/src/main/index.ts:1 installs the backstop), is refused, and the computer card is not shown at all. It is left for a Tasks pane that stays on screen while the sign-in runs out, or while Vector Local is turned on from a second window or the command line.

Repair: settled(computer.failure()) ? [] : computer.live() in cloud-cards.tsx and at tasks/index.tsx:157.

### 262. Holding Enter on a cloud card's Stop in Tasks confirms it at once

`nit`, new design, `packages/app/src/signature/screens/tasks/cloud-cards.tsx:249`

Tab to Stop on a cloud computer's card in the Tasks pane and hold Enter a moment too long. The first press turns the button into Stop now and the key's repeat presses it. The computer stops without the second decision the button is there for.

Second reader: Stop and Stop now are one native button (cloud-cards.tsx, 'One button for both presses') without an onKeyDown, so Enter's key repeat clicks it again and confirms. The bar and the pane use onePress for exactly this.

Repair: Add onKeyDown={onePress} to the card's buttons, at least Stop, Take over and Give back.

## U43A and U23, limits and notifications in Settings

### 263. A dollar cap typed with a decimal comma is saved 100 times too high on the Agents page and in the workflow limits

`should`, both designs, `packages/app/src/components/settings-v2/subagent-limits.ts:71`

Settings > Agents > Spend ceiling for your own keys > Other, type 0,50 and Save: a ceiling of $50 is saved. 12,50 becomes $1,250. The same in Settings > Agents > Playbooks, "Spend per run (USD)": 0,50 saves $50 (components/settings-v2/workflow-settings-model.ts:138). No warning in either place. The new Spend limits page already refuses exactly this (signature/settings/pages/spend-model.ts:14, whose comment says "1,5" would be $15), so the pages disagree about the same text.

Second reader: Followed it by reading (the shared bun lock was held by another job, so I ran no probe). subagents.tsx Limits > Other > Save calls limits.pick("usd", typed()), which calls parseSubagentLimit. That does input.replace(/[$,\s]/g, ""), so "0,50" becomes "050" and is saved as 50 through budget.subagents.usd. The Playbooks page goes form.save > workflowCeilingsPatch > parseCeiling with the same replace, so "0,50" becomes 50. Nothing earlier refuses a comma, and the field is plain text with inputmode decimal. status/u40.md records the refusal only for the Spend limits page (signature/settings/pages/spend-model.ts). The saved $50 does show in the menu afterwards, but nothing warns. Today's cards use the same parsers.

Repair: Move the THOUSANDS check from spend-model.ts next to parseUsd and call it in parseSubagentLimit and parseCeiling (every field, since "1,5" also reads as 15 in the whole-number fields). A comma that does not separate thousands is refused with a sentence.

### 264. Workflow limits that are typed but not saved vanish when the person changes "Before a run" or the Workflows switch

`should`, both designs, `packages/app/src/components/settings-v2/use-workflow-form.ts:33`

Settings > Agents > Playbooks, workflows on. Type 5 in "Spend per run (USD)". Then choose "Run within these limits without asking" under "Before a run". That choice saves at once, the config changes, and every limit field is rewritten from the saved config: the 5 is gone and nothing is said. Workflows now run without asking, and spend is held only by the subagent ceiling ($25 by default) instead of the $5 the person had typed. Any other config change that arrives, for example from another window, wipes the fields the same way.

Second reader: Holds. The effect in use-workflow-form.ts:33 listens to settings().ceilings. readWorkflowSettings builds a new ceilings object each time and also reads permission and tools, so a permission-only change re-runs it and on() always calls setDraft for all eight fields. pickMode and toggle save straight away (use-running-work saveConfig > updateConfig). server-sync.tsx onSuccess puts the new config in the query, props.config changes, and the draft is rewritten from the saved values. Nothing keeps edited fields and no message appears. Not in u39b.md or u42a.md. The same effect sits in use-subagent-limits.ts:30-34, which only today's card uses with a draft.

Repair: Listen to the values, not the object: reset a field only when its own saved ceiling text changed and the field still shows the previously saved text. Do the same in use-subagent-limits.ts for today's card.

### 265. Quiet hours switch themselves off when From and Until become the same time

`should`, both designs, `packages/app/src/signature/settings/pages/notifications.page.tsx:182`

Settings > Notifications, Quiet hours on (22:00 to 07:00). To move them to 07:00 to 12:00, choose From = 7:00 AM first. Start now equals end, so the hours are saved as off: the switch flips to off and both rows disappear without a word. If the person does not notice, phone alerts come at night. Choosing Until equal to From (line 193) does the same.

Second reader: Holds. Both menus list all 48 times (QUIET_TIMES). setQuietHours stores validQuietHours(value), which returns null when start === end (context/settings.tsx:299), and null means off. The switch reads quietHours() !== null, so it flips off and the Show removes both rows, and the other saved time is lost too. phoneAlertAllowed then lets every alert through. The unit test covers validQuietHours only for reading saved data; it does not say that choosing equal times should turn the feature off. Today's page calls the same setter. The switch does show off on screen, so it is not a must.

Repair: Leave the other end's time out of each menu. Also make setQuietHours ignore an invalid non-null value instead of storing null.

### 266. Saving one spend limit puts back the other limits of that column as this window last read them

`nit`, both designs, `packages/app/src/components/settings-v2/use-spend-limits.ts:41`

Two desktop windows, both on Settings > Spend limits. In window 2 set "Left alone" Per day to $5. In window 1, which still shows no daily cap, set "Left alone" Per run to $2. The $5 daily cap is gone and automations are no longer held by it. Window 1 never showed that it existed.

Second reader: The path holds. save() builds the whole column from policy(), which is read once when the page mounts and changed only by this page's own saves. setPolicy in the desktop replaces the column (next.unattended ?? current). File > New Window exists, so two windows are possible. It needs both windows on the Spend limits page at the same time, because opening the page reads the policy again. That is rare, so I lower it to nit even though a cap is lost.

Repair: Inside the queued run, read `const current = await api.limits()` and apply change(current[column] ?? {}) to that.

### 267. "Reset to defaults" keeps the spend and token limits of workflows and does not say so

`nit`, both designs, `packages/app/src/components/settings-v2/workflow-settings-model.ts:203`

Settings > Agents > Playbooks, with Spend per run saved as 5. Press Reset to defaults and confirm. The other six limits go back to their defaults, but Spend per run still reads 5 and nothing explains it. Emptying the field and saving is refused with a line about editing the config file.

Second reader: Holds. workflowCeilingsResetPatch writes only the six limits that have a default. The code comments say spend and tokens keep their value, but no string on the page does (settings-playbooks.ts). The kept value stays visible in its field, and clearing it by hand is refused with a sentence, so this is only a missing explanation. The status files do not list it.

Repair: When usd or tokens has a saved value, add one line under the buttons saying that Reset keeps it.

### 268. Emptying "Agents per run" and "Model steps per run" together saves a step limit made from the old agent count

`nit`, new design, `packages/app/src/components/settings-v2/workflow-settings-model.ts:183`

Settings > Agents > Playbooks with saved limits Agents per run 500 and Model steps per run 3000. Empty both fields and press Save workflow limits. Agents goes back to 100, but steps is saved as 20000 (the old 500 x 40) instead of 4000. The step limit rises to almost seven times the old one although the person asked for the defaults. Both designs. Found by reading, not run.

Found by the second reader; nobody has tried to disprove it yet.

Repair: In workflowCeilingsPatch compute the steps default from the agent count that will be saved: typed.max_agents, or the default when that field is empty. Do not use the saved count.

## U57, shortcuts of the panes

### 269. The Plan pane kept Ctrl+Alt+3 while the other panes moved to Ctrl+Shift+digit

`should`, new design, `packages/app/src/signature/panels/plan.panel.tsx:11`

Windows or Linux, a session open. Ctrl+Shift+2 opens the Browser pane; Ctrl+Shift+3 does nothing. The Panels menu lists Ctrl+Shift+2, then Ctrl+Alt+3. On keyboards where AltGr+3 types a character, that key cannot open Plan at all, because shortcuts are not run while AltGr is held.

Second reader: plan.panel.tsx:11 still has 'mod+alt+3', while preview.panel.tsx uses panelKey(2) and artifacts.panel.tsx panelKey(4). altGraphHeld() in context/command.tsx blocks every shortcut when AltGr is reported, so on Windows layouts where AltGr+3 types a character Plan has no working key. Audit 2 point 67 names only the Artifacts pane, and that one is repaired. Same severity as that point.

Repair: import { panelKey } from "../registry/panel-key" and set shortcut: panelKey(3). Also update the sample row in packages/app/e2e/tools/signature-scenarios/settings-u41.ts:26.

### 270. The Panels menu, its button and the pane chips show the default shortcuts, not the ones the person recorded

`nit`, new design, `packages/app/src/signature/header/panels-button.tsx:96`

Settings > Shortcuts: record another key for Browser, Plan, Artifacts or the side panel, or clear one. The new key works, but the Panels menu, the tooltip of the Panels button and the tooltips of the pane chips still show the old key, which now does nothing or something else.

Second reader: panels-button.tsx:89, 96 and 230 and panel-host.tsx:256 format the default key. The commands panels.toggle and panels.open.<id> are registered with ids that the Shortcuts page can record again (shortcuts.page.tsx:41-44), and command.keybind(id) returns the recorded key. The recorded key works; only the label is wrong.

Repair: Use command.keybind("panels.toggle") and command.keybind(panelCommand(panel.id)), and command.keybind("review.toggle") for Changes, in those places. An empty string means no key is shown.

## U45, Artifacts

### 271. Forgetting a report closes the preview of the session or report the person has gone on to

`nit`, new design, `packages/app/src/signature/screens/artifacts/artifacts-pane.tsx:562`

Artifacts pane, open a report, More, Forget, confirm. While the engine forgets it, open another session of the folder, or step to another artifact with the pager. Wrong result: when the answer comes, gone() writes to viewID() as it is then, so the preview just opened closes and the focus jumps to the first row of that list. The first session's view still points at the forgotten report.

Second reader: gone() runs after the engine's answer and calls walk() and viewID() as they are then, so after a switch it closes the preview now open and moves the focus. Only a view is lost, and only within the length of one request.

Repair: Take viewID() before the wait. Afterwards hide the report, and change the view and the focus only when that view still shows item.id.

### 272. Show in session pulls the person back after they went elsewhere

`nit`, new design, `packages/app/src/signature/screens/artifacts/use-artifact-actions.ts:211`

On the full-screen Artifacts page choose Show in session for an older session on a slow server, then click another session before anything happens. Wrong result: when the message has been read, the app leaves the session just opened and goes to the artifact's.

Second reader: showInSession() waits for client.session.message and then navigates without looking at where the person is. copy() can open the share dialog in the same way. It needs a slow server and a click elsewhere within that wait.

Repair: Remember ctx.pathname() before the wait and navigate, or open the dialog, only when it is unchanged.

### 273. Download of a file that is gone by now saves an empty file and says it was saved

`nit`, new design, `packages/app/src/signature/screens/artifacts/artifact-body.ts:225`

Artifacts lists report.pdf. Delete or move the file outside Vector (the list is asked again only when a session stops), then press Download on its row. Wrong result: a file of 0 bytes is saved, and the pane says 'Saved report.pdf to Downloads'.

Second reader: Confirmed at both ends. packages/engine/src/server/routes/instance/httpapi/handlers/file.ts:137 answers a missing file with { type: 'text', content: '' }, and file(path) in artifact-body.ts passes it on without the exists() check the preview in the same file makes. The row is off only when the list itself already says exists: false.

Repair: In file(path), when the content is empty text, ask exists(path) and throw when the file is not there. A really empty file then still downloads.

## U35, research

### 274. Research report card: a double click on Forget deletes the report, its sources and notes at once

`should`, new design, `packages/app/src/features/research/signature-report-card.tsx:173`

On a finished report in the chat, double click "Forget" at the right end of the card. The first click replaces the button by the question, "Keep it" and a second "Forget" that stands at the same right end. The second click of the double click lands on it and forgets the research. The question was never readable, and there is no undo.

Second reader: Followed: signature-report-card.tsx:145-184. The first Forget is the last item of the row after a flex-1 spacer. The confirming Forget is also last, with the same text and size, so it stands in the same place whenever the row does not wrap. Its onClick has no check of time or event.detail and calls memory.research.forget at once. No test double clicks it. By my estimate the asking row needs about 540 px. With a pane beside the chat (482 px in the boards) it wraps and the second click misses; in a wide chat without a pane it hits. The status file promises that Forget asks first, and there is no undo. Same class and weight as audit 202, so should.

Repair: Remember when the question appeared and ignore the confirming press within 400 ms, or when event.detail > 1.

### 275. Sources pane shows "This research was forgotten" instead of the newest run once an older run is gone

`should`, both designs, `packages/app/src/features/research/use-research-run.ts:45`

A chat has research A and, later, research B. Forget A, or wait until A is older than the 30 days an unkept run is stored. Open Sources: it shows A as forgotten, not B with its sources. It does so on every opening, also while B is still running. If B's report or a source was open when A was forgotten, it is thrown out too. Today's look has a select to pick B; the new design has none.

Second reader: Followed: use-research-run.ts:38-47. With A gone from the store, stored = [B] and named = [A, B], so new Set([...stored, ...named]) is [B, A] and runs().at(-1) is A. ResearchStore.list returns only existing rows (store.ts:1280), and unkept runs are removed after 30 days (LIMITS.retain). The chat's tool parts keep A's runID. get(A) then answers not-found, so the pane shows the 'forgotten' note. When A is forgotten while the pane is open, signature-sources.tsx:100-111 takes the change of the last item for a new run and resets picked, reading and viewing. The new design has no picker; a citation or report card of B still leads to it. In no audit or status file.

Repair: Order by the chat: named() first in its own order, then stored runs that no part names, placed by created_at. Once the list has loaded, default to the newest run that is still stored, and fall back to a forgotten one only when there is none.

## U27 and U28, Connections

### 276. MCPs and Plugins dialogs: a double click or a held Enter on Remove removes the server and its sign-in

`should`, both designs, `packages/app/src/signature/screens/connections/mcp-dialog.tsx:306`

Connections, MCPs (or Plugins): double click "Remove" on a server, or focus it and hold Enter. The first press turns the same button into "Remove server?"; the second click or the key repeat removes the server from the repository's settings and deletes its stored credentials. It has to be added and signed in to again.

Second reader: Followed: RemoveButton (mcp-dialog.tsx:288-315) is one plain button that stays the same element. onAsk sets `removing`, and the next click calls onRemove with no check of time, event.detail or repeat. `pending` is false between the two presses. plugins-dialog.tsx:112-122 uses it too. The engine's MCP.remove deletes the config entry and calls auth.remove(name) (engine/src/mcp/index.ts:1073-1088). Today's dialog has the same pattern (dialog-select-mcp.tsx:196). The server can be added again, but the sign-in or token is gone. Same class as audit 202, which does not name this place.

Repair: In RemoveButton remember when it was asked, ignore a press within 400 ms, and add onKeyDown={onePress}.

### 277. Connected tools promises that every tool asks before it acts; MCP tools run without asking by default

`should`, new design, `packages/app/src/signature/i18n/connections.ts:13`

Default settings. Open More > Connected tools with an MCP server in the list. The lead sentence says: "Every tool still asks before it acts, as it does today." Then ask the agent for something that uses one of that server's tools (create an issue, send a message). The tool runs with no question. Someone who trusts the sentence connects a server that can write, and it writes unasked.

Second reader: The sentence is false. The lead is drawn unconditionally at connections.tsx:409. An MCP tool asks under its own name with pattern "_" (engine session/tools.ts:775). The defaults start with "_": "allow" (agent/agent.ts:349), evaluate() takes the last matching rule and ask() then skips the question (permission/index.ts:55-69 and 111-125). Only Vercel and Supabase tools ask a second time. The words are the board's own (Connections.dc.html:413, specs/3-screens.md:651), and no audit, status file or the open list names the sentence. Only the general fact that Manual does not ask is known. Severity lowered from must to should: no permission is skipped by this code and the engine behaves as it does today; only the promise is wrong. The manual-asks branch is not in this copy and does not touch this file. After it joins, MCP tools ask in Manual, but not in Full access, not after the person's own allow, and not for tools marked read-only in the person's own settings, so "Every tool" stays untrue.

Repair: In signature/i18n/connections.ts:13 end the lead after "whether it can work right now." and record the word difference from the board. If a sentence about asking is wanted after manual-asks joins: "In Manual, a tool asks before it acts unless your settings already allow it."

## U48 and U36, starting and help

### 278. Dialogs that open by themselves land on top of Getting started, Send feedback and the restart question

`should`, new design, `packages/app/src/signature/screens/dialogs/board-dialog.tsx:23`

First start with a Codium account whose helper setting is "ask". Getting started opens after 600 ms. The account answers a moment later and the brain question opens over it (layer 300 over 200). Two modal dialogs now each hold the keyboard and hide the other from a screen reader. The same happens with the repository trust question when its status arrives late, and while someone is typing a bug report. A late MCP sign-in opens the other way round: it is drawn at layer 70, out of sight under these dialogs, and takes the focus, so what is typed goes into a hidden field.

Second reader: I followed the whole path. BoardDialog and borrow.ts never call hold(); the only caller in the app is screens/codium/modal.ts:17. dialog.active is therefore empty while Getting started, Feedback or the restart question is open. CodiumBrainConsent (memory-brain.tsx:436-454) and ProjectTrustPrompt (project-trust-prompt.tsx, "if (!prompt || dialog.active) return") check only dialog.active and call dialog.show, which draws at layer 300 over 200. There is a more common way in than the one reported: "Start free" in Getting started (layout-new.tsx:3813) keeps the dialog open while the person signs in in the browser. The account change then re-reads the brain settings, whose default is "ask" (core brain.ts:1491), and for an account with a Codium plan the question opens over Getting started. The inert guard in dialog.tsx covers only its own stack, so it does not help here. That two such modals keep the keyboard from each other was not run by me; it is recorded in packages/ui/src/context/dialog.tsx and in U32's review. The MCP sign-in part also holds: askMcpSignIn sees no active dialog, takes the door, and its VxsDialog sits at z-index 70 under 200. That case is rare. U32's status gives only the general rule ("a modal overlay must call hold") and does not name these dialogs.

Repair: Call useDialog().hold(props.close) in getting-started.overlay.tsx and feedback.overlay.tsx, and hold(props.onClose) in restart-dialog.tsx. Use props.close and not leave() in Getting started, because a dialog that takes its place must not count as seen (first-start.ts). Do not put it in BoardDialog: release notes would hide themselves. With the hold, layout-new.tsx hides the browser page and askMcpSignIn takes today's dialog on top. The same call is missing in launcher, coordinated-runs, palette, zdr-agreement and zdr-confirm. Add a browser test: Getting started open, brain question arrives, only one dialog is left and it takes typing.

### 279. Open a folder hands on a Windows path with forward slashes, so an open repository is listed twice

`should`, new design, `packages/app/src/signature/screens/onboarding/dialog-folder.tsx:100`

The engine runs on Windows and is reached from the browser or as a remote server. C:\Users\x\app is already open. Choose Open a folder, pick the same folder and press Open. The dialog hands on C:~/app. The repository appears a second time in the sidebar, and the new entry finds no saved name or details.

Second reader: dialog-folder.tsx builds every path with joinPickerPath, walkFolders or pickerAbsoluteInput, all of which write forward slashes, and open() at line 98-102 hands that on unchanged. Neither useDirectoryPicker nor the callers convert it. Today's DialogSelectDirectory uses displayPickerPath (toRow) and the V2 picker uses nativePickerPath, so both give backslashes. projects.open compares exact strings (context/server.tsx:179), layout.projects.list() and the sidebar tree do not remove duplicates, and rootFor maps only worktrees, so the repository is listed twice. The half sentence about the missing saved name is too strong: the store key folds slashes (utils/path-key.ts), so the second entry shares the open repository's store and normally finds its details through childStore.project. It happens only with an engine on Windows reached from the browser or as a remote server, because the desktop app with a local server uses the native picker. U30A's status does not list it.

Repair: In dialog-folder.tsx open(): props.onSelect(nativePickerPath(directory)), imported from directory-picker-domain. It changes only drive and UNC paths; Linux and macOS paths stay as they are. Add a test with a Windows home folder that opens a repository that is already open.

### 280. Help says each changed file shows a Low, Medium or High risk; the Changes panel shows none

`nit`, both designs, `packages/app/src/signature/screens/help-drawer/docs.ts:28`

Help > Docs > Documentation > Review changes. The text says "Each file shows its additions and deletions with a Low / Medium / High risk read". Open Changes in the header: no file shows a risk. The assistant answers from the same text, so it repeats this.

Second reader: The entry "Repository tools::Review changes" has no body of its own (help-drawer/docs.ts:28), so drawerDocs passes on onboarding.tsx:191 unchanged to the Documentation tab and, through contextFor, to the assistant. No per-file risk is drawn anywhere in Changes: session-ui's review components have none, estimateDiffRisk feeds only a report and the timeline events, and filteredEngineeringTimeline in session-side-panel.tsx:4216 is never used. The risk label that exists belongs to an agent workspace in the review sheet, not to files. U36's review corrected other untrue lines of the guide but not this one, and it is listed nowhere.

Repair: In features/onboarding/onboarding.tsx:191 change the sentence to "Each file shows its additions and deletions, so you know where to slow down." This repairs both designs.

### 281. GitHub sign-in: "Try again" shows the expired code with "Waiting for you to authorize"

`nit`, both designs, `packages/app/src/signature/screens/onboarding/dialog-clone.tsx:304`

Open from GitHub > Connect GitHub and let the code expire. Press Try again on a slow or broken connection. Until GitHub answers, the dialog shows the old code with its Copy and Open GitHub buttons and says "Waiting for you to authorize...". Entering that code on GitHub fails.

Second reader: startAuth (github-connect.tsx:155-167) clears the error but not deviceCode. In dialog-clone.tsx the code block shows whenever deviceCode() is set, and the line below says "waiting" instead of "contacting" for the same reason. After an expired code, Try again therefore shows the old code with Copy and Open GitHub until GitHub answers, and that code no longer works. The desktop has also already dropped the old flow. On a normal connection it lasts under a second. The old code also stays on screen beside the expiry message. Not listed in U30A's status or an audit.

Repair: Call setDeviceCode(undefined) at the start of startAuth, next to setAuthError(undefined). The new dialog then says "Contacting GitHub..." and today's dialog shows its disabled "Contacting GitHub…" button.

### 282. Closing the GitHub sign-in while the code is being fetched starts a poll that nothing stops

`nit`, both designs, `packages/app/src/components/github-connect.tsx:161`

Open from GitHub > Connect GitHub, then press Escape or Back before the code appears. When the code arrives, the closed dialog still starts waiting for the authorization. The desktop app keeps asking GitHub until the code expires (15 minutes by default), though nobody saw the code.

Second reader: onCleanup cancels only when `waiting` is true (github-connect.tsx:149-153). While auth.start() is still under way it is false, so nothing is cancelled. When the answer comes, startAuth sets the code and calls waitForAuthorization() without looking at `disposed`, and completeDeviceLogin in the desktop polls GitHub about every 5 seconds until the code expires (15 minutes by default) or another sign-in starts. Nobody saw the code, so nothing can be authorized with it; the cost is only the useless requests. createGithubClone does not cancel it either. The same missing check lets the "Could not reach GitHub" toast appear after the person left. Today's design has the same fault.

Repair: In startAuth after the await: if (disposed) return void auth.cancel().catch(() => {}), before setDeviceCode. In the catch branch return early when disposed, so no toast appears for a dialog that is gone.

## Archived rows, Live

### 283. The Live button on another server's session mixes the two servers: it asks B for A's folders and hides B's running sessions

`should`, new design, `packages/app/src/signature/data/live-items.ts:46`

Server A is selected, with repositories a1 and a2. Open a session of server B. The header's Live button asks server B to open a1 and a2 and to list their sessions, folders B may not have, again each time the button is made anew. Sessions of B that run or wait for an answer in B's repositories which A does not have are missing from the list. When A has no repository at all, the button is not shown, whatever runs on B.

Second reader: layout.projects.list() comes from server.projects, the selected server (context/layout.tsx:512 and 618). LayoutProvider sits above the route in NewAppLayout. serverSync() and serverSDK() in the header are the route's server, through TargetSession's providers. sync.child(worktree) bootstraps by default (child-store.ts:326), so server B is asked to load A's folders. The list, unlisted() (it filters by directories) and the button all depend on A's repositories. The comment at line 62 says the header should list that server's sessions. The note in u40.md about Live with three hosts is about the sidebar on the selected server, not this. It is only reached while the sidebar is not expanded, because the pill is drawn only then.

Repair: Take the projects of the same server as the sync: global.ensureServerCtx(serverSDK().server).projects.list(), as session-composer-controls.ts and server-hosts.ts do. Use it in all four places (lines 46, 68, 89 and 139).

### 284. "+N more" under Live promises every live item and opens a Search with none of them

`should`, new design, `packages/app/src/signature/sidebar/top/live-strip.tsx:110`

Have five or more live items, so Live draws four and "+1 more". Its tip says "Show every live item in Search". Press it: Search opens with an empty field and lists only common commands and recent files. The fifth item is not there. If it is a launched agent or a cloud run and not a session of the tree, the button leads nowhere.

Second reader: live-strip.tsx:108-113 has the tip "Show every live item in Search" and calls ctx.bridge.open.find(), which is openDoor("palette", {}). palette.overlay.tsx passes only `close`. With an empty query findSessions, findArtifacts and findSettings return [], so only common commands and recent files show, and no group or scope for live items exists. specs/1-concept.md:315 asks for Search filtered to Live. Audit-1 point 14 names this button only because Search did nothing at all then; it does not cover this. One part of the finding is wrong today: there is no live item outside the tree. The only extra source is plan.feed.ts, which names a session, and unlisted sessions get a row from the tree. The hidden item therefore still has its row in its repository, and typing its title finds it. The file is in signature/sidebar/\*\*, which others are repairing now.

Repair: Give the palette door a "live" scope that lists useLiveItems().items() while the query is empty, and pass it from this button. The smaller step is to change vxs.sidebar.live.moreTip to "Open Search". Hand it to whoever is repairing signature/sidebar.

## U53, launcher

### 285. The launcher's core warning says every agent spends on your own provider keys, also for Codium and installed agents

`nit`, new design, `packages/app/src/signature/overlays/launcher.overlay.tsx:198`

On an 8-core computer with 8 agents running, open the launcher with a Codium model, or choose an installed agent. The warning reads "... and every agent spends on your own provider keys." That is not true for either. In a coordinated run on Codium, the same dialog says a few lines higher that Codium shows the usage as a share of your month.

Second reader: The sentence is shown whenever total() > cores(), whatever the model or runtime (launcher.overlay.tsx:197-199, workflow-runs.ts:198-199). "every agent spends on your own provider keys" is wrong for a Codium model and for an installed agent, and launcher-run.tsx:133-138 separates the two cases a few lines higher. Lowered to nit: it appears only when working agents plus this launch exceed the core count, nothing is charged differently, and today's launcher has the same sentence (layout-new.tsx:5854-5855), so it was carried over and not added. U26A's status only records that the core warning was kept, not that part of it is untrue.

Repair: End vxs.launcher.cores after "builds and tests will wait their turn for CPU." For a single agent on a Vector model with the person's own keys nothing needs to replace it. The same half sentence can go from layout-new.tsx:5855.

## U24A, models

### 286. A default model for a job that is changed and changed back quickly stays on the wrong model

`nit`, new design, `packages/app/src/signature/settings/pages/models.page.tsx:961`

Settings > Default models. A job has model A. Choose B, then choose A again before the page has read the config again. The second choice is ignored: the row still shows A, then turns to B a moment later, and B is what is saved.

Second reader: Holds by reading. save() returns early when model === roles()[role]. roles() comes from config.latest, which changes only after the refetch that starts once the update has answered. The menu is disabled only by `locked()`, so choosing A again in that window sends nothing and B stays saved. The window is short and the row soon shows B, so nit is right. u38a.md does not mention it.

Repair: Keep the last model sent per role until the refetch settles and compare with that, or disable the role's trigger while its save and refetch are running.
