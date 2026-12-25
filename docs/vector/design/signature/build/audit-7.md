# Audit 7: the parts read together

Ten agents read the shared code of the joined redesign on 24 December 2026 (diff against `main`): five readers, and for each a second one who tried to prove every finding wrong. These are the findings that held. Read, not run, unless a point says so. Most have one cause: a chat, draft or page of another computer asks the server selected in the app, not its own.

`must`: before the first merge. `should`: before `main`. `nit`: when somebody is there anyway.

## U44, Plan

### 207. A phone message into a conversation in Plan mode starts a full Build turn before the plan is approved, and Approve then runs the plan a second time

`must`, `packages/engine/src/session/prompt.ts:2567`

On the computer: turn Plan mode on, ask for a plan, the Plan pane shows it as Ready. On the paired phone, open that conversation and write "ok, go" (or "make step 2 smaller"). The phone route keeps only text parts and drops the agent, so the engine gets input.agent undefined. planMessage: mayStart needs input.agent === "build", so no `typed` marker is set; the redirect to the plan agent only covers messages without the person's own words, so the input is returned unchanged; createUserMessage then takes agents.defaultInfo(), normally build. Wrong result: (a) a message meant as a remark on the plan runs on the agent that may edit and run commands, although the plan was never approved; (b) after "ok, go" the pane stays Ready with no progress, because plan_step is not offered, and pressing Approve later is not refused and carries the same plan out again.

Second reader: Followed the whole path. phone/routes/sessions.tsx:238 sends parts only and remote-routes.ts promptBody returns { parts }. handlers/session.ts promptOptions gives planOwner to the desktop's request, so only the missing agent decides. In planMessage, mayStart needs input.agent === "build", which is false. The redirect to the plan agent covers only messages that are not Plan.spoken, so the input goes on unchanged. createUserMessage then takes agents.defaultInfo(), the first visible primary agent, which is build. The later correction in the run loop (prompt.ts:2983-2990) also skips spoken messages. The build turn starts with the BUILD_SWITCH reminder that says it may change files, so a remark such as "make step 2 smaller" can edit files before any approval. Plan.fold gets no typed marker and stays `ready`, offer() gives no plan_step, and refusal() lets a later Approve through, so the same plan can run twice. A phone message sent while the plan is still being written also takes over that running planning turn. The published app already sends phone messages to the default agent; what is new is the rule that nothing changes before approval. status/u44.md only accepts a guest's ordinary Build prompt while a plan waits and does not mention the phone. No test covers a message without an agent. The severity rests on the skipped approval.

Repair: In planMessage, before the checks: for a root session, when the sender named no agent, the message is spoken and plans(session) is true (the newest spoken message went to the plan agent), use agent "plan" and mark it { op: "request" }, so plan_write is offered and nothing can change. Do not use the reader's second half (a missing agent counts as build straight after a ready plan): "make step 2 smaller" from the phone would still run on build. Approval then stays a press on the computer. Add a plan-safety test with an owner's prompt without an agent, once while a plan is ready and once while it is being written.

### 208. Approve and Continue always run on the agent "build": a chosen custom agent's denials are dropped, and with build turned off the plan can never start

`must`, `packages/engine/src/session/plan-message.ts:30`

(a) Config has a primary agent `careful` with permission bash: "deny". Pick it, turn Plan mode on, get a plan, press Approve. The app names the person's own agent, but agentOf overrides it with "build": the plan runs with build's looser rules, prompt and model, while the composer still shows `careful`. (b) Config has agent.build.disable: true. Approve fails with `Agent not found: "build"` every time. Typing "go ahead" does not start the plan either, because mayStart and PlanSummary.offer both need "build".

Second reader: Confirmed. submit.ts sends the person's own agent for a prepared approve or continue (resolveSubmissionAgent keeps any agent other than plan). planMessage then spreads agentOf(op), "build", over it. createUserMessage and the loop use build's rules only, so a `bash: deny` written under agent.careful no longer applies and nothing says so. On main the go-ahead ran on `careful`. It does not need the Custom agents switch: with `default_agent: careful` in the config the app picks that agent by itself (agents.list sorts it first). Raised to must because a refusal the person wrote for the chosen agent is skipped. Part (b) also holds and alone would be should: with agent.build.disable the agent is deleted (agent.ts:831; build is not a native specialist), agents.get("build") finds nothing and every Approve fails with "Agent not found". A typed "go ahead" on such an agent carries the plan out without plan_step, so the pane stays Ready and Approve can run it again. The override is meant to keep a plan off the quick and plan lanes (plan-offer.test.ts continues with agent "quick"). plan-pane.md says "build agent only" but does not consider custom agents.

Repair: For approve, continue and typed, keep the sender's agent when it is a visible primary agent other than plan, quick and research. Otherwise use agents.defaultInfo(), and never plan. Give mayStart, PlanSummary.offer and the `agentName === "build" && hasPlan` condition at prompt.ts:3536 the same test instead of the literal "build". Tests: approve with an agent that denies bash gets no bash; approve with agent.build.disable starts; continue with "quick" still runs on build.

### 209. Continue after a budget stop, and the browser's Give back, take plan_write away in the middle of planning

`should`, `packages/engine/src/session/plan-summary.ts:61`

Plan mode on, ask for a plan of a large change, with a run limit that stops the run before the plan is saved. Press Continue on the budget card: it sends "Continue from where you stopped." with agent "plan" and no plan marker. The same happens with the browser panel's Take over and then Give back during planning, which sends its message with the last user message's agent and no marker. offer() looks only at the newest spoken user message, finds no `request` marker, and offers no plan tool. Wrong result: the agent goes on planning without plan_write, writes the plan as prose in the reply, and the Plan pane shows no plan and no Approve.

Second reader: Confirmed. budget-stop.tsx:36-42 sends agent props.stop.agent ("plan") with one plain text part. browser/controller.ts:441-447 sends user.agent with plain text. In planMessage `sent` is undefined and mayStart is false, so the message goes on unmarked. PlanSummary.offer takes the newest spoken message, finds no op and returns no tool for the plan agent. Plan.fold also sets drafting to false, so the pane goes empty while the agent works. The PLAN_WRITE reminder on the earlier request is still in the history, so the model is told to use a tool it does not have. The person can recover with one more message in Plan mode, so should is right. plan-offer.test.ts ("Another thing" with agent plan and no marker gives []) states the marker rule on purpose, but neither the test nor the docs mention these two senders.

Repair: Smallest: both senders copy the marker. When the last user message carries { op: "request" } (Plan.opOf) and the agent is "plan", send the text part with metadata { [SessionPlan.KEY]: { op: "request" } }. The engine-side fix in planMessage also works and covers later senders, but the assertion in packages/engine/test/session/plan-offer.test.ts that an unmarked plan message gets no plan_write must then change.

### 210. Settings > Browser "Read only" does not work in Plan mode: reading and capturing the page is refused

`should`, `packages/engine/src/session/plan-guard.ts:119`

In Settings > Browser set a site to Read only (own global config: browser_interact deny, browser_external allow, browser:read allow). Turn Plan mode on and ask for a plan that needs that page. Opening it works; read, find and screenshot are refused. The same prompt outside Plan mode reads the page.

Second reader: Confirmed by reading, not run. While planning, prompt.ts:3276 sets the agent's rules to PlanGuard.rules(...), whose first entry is { "_", "_", deny }, and passes the session's rules as []. tools.ts denyRules returns every matching denial without regard to order, so that base rule is always in the list. In tool/browser.ts, readOnly() needs every returned denial to stand in the person's own config with the same permission and pattern. The base rule does not, so the answer is false, browser_interact is asked for and their own denial refuses it. PlanGuard's INSIDE list says reading a page is meant to pass there. The tests for browser:read in tool/browser.test.ts do not use the planning rules. The one case u37.md leaves open (another source with the same rule) is a different one.

Repair: In tools.ts denyRules, when input.planning is set, leave out rules whose permission is "_". PlanGuard.rules rewrites every kept rule to a named permission, so only its own base rule still has "_", and a company's or repository's blanket denial stays in the list as browser_interact "\*" and still refuses. Test: the Read only config through PlanGuard.rules reads a page, and with an extra foreign denial it does not.

### 211. An imported session keeps its plan markers: it shows an approved plan this person never approved, and its next plan overwrites the original's plan file

`nit`, `packages/core/src/share/archive.ts:677`

Export a full session file while an approved plan is at step 3, then import it into the same project. Wrong result: the copy shows an approved, stopped plan with Continue, and plan_step is offered to the build agent. Ask for a changed plan in the copy, or edit it in the pane: the copy has no `forked` mark, so the engine takes the plan file's name from the copied messages and writes over .vector/plans/<name>.md of the original session. A fork is protected against exactly this.

Second reader: The code does this: the import of a full local session keeps part.metadata and the tool parts' state, sets no `forked` mark, and PlanFile.named then returns the original's file name, so plan_write or an edit in the copy writes over that file. The harm is small. The file is only a readable copy that Vector never reads back; the original's plan lives in its messages. It needs `vector export` and `vector import` of the same conversation into the same project by command line; the app has no such import. Showing the approved plan with Continue is also what a fork does on purpose, and nothing runs until the person presses it. An archive written by someone else can show "approved", but it still needs that press.

Repair: In the import, drop `file` from the metadata of plan_write results (or let PlanFile.named also skip a writer whose user message carries the OUTSIDE "import" mark), so the copy gets a file of its own. Optionally drop the approve, continue and typed markers from imported text parts, so the plan arrives as Ready.

### 212. The plan's buttons follow the health of the selected server, not the chat's

`should`, `packages/app/src/signature/screens/plan/plan-action.tsx:49`

build-box is selected and goes offline while a chat of this computer with a plan is open: the plan's buttons are off with the offline reason although this chat works. The other way round, a chat of an unreachable server keeps its buttons on. In the plan pane, reading older messages again after a reconnect also waits for the wrong server.

Second reader: plan-action.tsx:49 and use-plan.ts:99 read global.servers.health[server.key] of the selected server, while the plan comes from useSync() of the chat. With the selected server offline, Approve in the dock (plan-dock.tsx:118) and the pane's footer, edit and discard buttons are off in a chat that works, and the reason given is wrong. That blocks approving a plan with its button, so I grade it 'should' and not 'nit'. The opposite case is harmless. status-popover.tsx:124 already does it right for the chat's server. Not in the known lists; the reader of `pages` noted it too.

Repair: Use ServerConnection.key(useServerSDK()().server) as the health key in both places, taking the hook once at the top.

## U31B, a chat, draft or automation of another computer

### 213. In a chat of another server, Vector Local is read from, and allowed on, the server selected in the app

`must`, `packages/app/src/components/prompt-input.tsx:781`

A: Vector Local is on for this computer (selected) and off on build-box. Open a build-box chat from the sidebar. The composer shows the "Local" pill with "Vector Local is on", although this chat's messages go to cloud models. Clicking it asks this computer's engine for the build-box session and says "Model calls: none yet", "Memory sent: none". B: the other way round, a chat under Vector Local shows no pill. C: in the same chat open Share or the MCP dialog and press "Allow…" beside "Off in Vector Local": the exception is written to this computer's policy, so this computer is loosened and build-box is not.

Second reader: useLocalStatus (use-local.ts:18-19) reads only useServer().current. prompt-input.tsx:781 calls it without a server, and status, client, events and remote() all come from there. So the pill, the popover's counters (asked with the chat's session id on the wrong engine, answered 'none yet') and the network log belong to the selected server. OffInLocal without a `status` uses the same hook, and Allow… then sends confirm to that client, which loosens the selected server's policy. dialog.show runs in the caller's owner, so useServerSDK would be available there. It is also more than a wrong label: the only app-side Vector Local check before a cloud job (slashNotes, prompt-input.tsx:1194-1213) reads this status, so words can really leave; see the first extra. Same code on origin/main. The zero-data-retention twin was repaired in ce10cbc09; no branch I looked at repairs this one. Not in the known lists. Read, not run with two servers.

Repair: Give useLocalStatus an `sdk` option as useZdrStatus has, and pass useServerSDK() in prompt-input.tsx:781. In OffInLocal use useOptionalServerSDK(), because some fixtures mount it without a provider. remote() must name that server: ServerConnection.local(conn) ? undefined : serverName(conn). Leave the Settings readers and layout-new.tsx:742 on the selected server. Test with two servers, one on and one off, both ways round.

### 214. In a chat of another server that is under Vector Local, "/cloud" sends the words to Vector's cloud computer

`must`, `packages/app/src/components/prompt-input.tsx:1195`

New design, desktop app, a plan with the cloud computer. This computer is selected with Vector Local off; build-box has Vector Local on. Open a build-box chat from the sidebar, type "/cloud" with a task, Enter, then Start now. Expected: 'Off in Vector Local', as in a chat of this computer. Wrong result: the job with the typed words goes to vectordev.ai. Path: slashNotes reads localMode.status(), the selected server's status, so the row is not blocked and openCloud (line 1469) goes on. cloudShut asks only about zero data retention. Start now sends computer.request({ kind: "start", prompt }) from this computer's main process (hosted-composer.tsx send, hosted-client.ts), whose network guard follows this computer's policy, which is off. build-box's engine is not asked at all. The "Run on" chip takes the same openCloud. Same cause as finding 1, but here words really leave. Read in the code, not run with two servers.

Repair: Read Vector Local from the chat's server (the `sdk` option of finding 1). In openCloud, and again at Start as `shut` does for zero data retention, refuse while that status is on or not known: for another server no second guard exists on this computer. Test: two servers, only the chat's one under Vector Local; "/cloud words" must send no hosted request.

### 215. A file's full path on this computer goes to another server, and a PDF is counted from that server's own file

`should`, `packages/app/src/components/prompt-input.tsx:1952`

Desktop app, this computer selected, a build-box chat open. Attach ~/Clients/Secret/offer.pdf. Wrong result: the composer at once sends this path to build-box to have the PDF counted. If build-box has a file at that path, its page and token counts are shown for the attached one. On Send the file part's name is the whole path, not "offer.pdf", so user name and folder names of this computer are stored in a session on another computer, where its guests can be too.

Second reader: Both halves hold. prompt-input.tsx:1949-1952 decides with server.current, but the probe goes to sdk().client, the chat's server, which reads that absolute path on its own disk (handlers/memory.ts:541). build-request-parts.ts:237 sends sourcePath as the filename for every server. That is deliberate for this computer's own engine (test 'preserves an external attachment source path for the model'), and the engine also writes the name into text for the model (message-v2.ts:254, compaction.ts:676). On another server the path is of no use there and shows user and folder names. The file itself goes to that server anyway and today's app does the same, so 'should', not 'must'. Not in the known lists.

Repair: Ask ServerConnection.builtin(serverSDK().server) for the probe. Give buildRequestParts the same answer, so that filename is attachment.sourcePath only then and attachment.filename otherwise. Its test keeps the path for the built-in engine and gains one case without it. submit.ts, which calls it, is being changed by others: tell them.

### 216. "Settings" on the zero data retention banner of another server's chat opens the selected server's page, without saying so

`should`, `packages/app/src/components/prompt-input.tsx:802`

This computer is selected with zero data retention off, build-box has it on. In a build-box chat a model that is not allowed holds Send, and the banner says zero data retention is on. Press its Settings button (also in the chip and in the refused cloud job's toast). Wrong result: Settings > Zero data retention shows this computer's state, off, and names no server. A switch or an agreement pressed there changes this computer, and the chat stays held. openZdrSettings passes only { rest: "zdr" }; signature/settings/pages/zdr.page.tsx:64 calls useZdrStatus() for the selected server. The Vector Local pill's Settings link (features/local/status-pill.tsx) goes the same way. Correcting which server the composer asks makes this visible, because banner and page then disagree. Read in the code, not run.

Repair: When the chat's server is not the selected one, do not open the page: show a toast that says the setting belongs to <server> and is changed with that server selected. Or at least name the server at the top of the Zero data retention and Vector Local pages.

### 217. The repair of audit point 204 asks the selected server, not the one of the draft or session on screen: an agent can still start on the wrong computer, and the draft and its text are lost

`should`, `packages/app/src/pages/layout-new.tsx:2766`

Selected server: this computer. On Home, focus server B (no server switch happens) and press New session in B's repository /work/app; the same folder path also exists on this computer. Type some text, open the launcher, launch one agent or a run. launchElsewhere() reads server.current, says local, and lets it through. ensureTaskWorkspaceParent (1318-1343) creates the parent session on the selected server, then promotes the draft with draft.server = B. Result: the agent works in this computer's repository, the tab points at a session B does not have, and the draft's text is deleted. Editor on such a draft (3539) takes the same path. Reverse case, no shared path needed: with a remote server selected and a chat of this computer on screen, the launch is refused with 'this session is on <remote>'. A session (not a draft) of B ends in 'Open a task session before launching an isolated agent', which is not the reason. In today's design submitParallelLaunch (5143, 6624) makes no server check at all.

Second reader: Followed to the end; it holds. The read copy stands at 79507bd4a, not 5e92b02b0; the newer joined branch (09b646d00) has the same launchElsewhere().
launchElsewhere() (layout-new.tsx 2766-2774) reads server.current. NewLayout sits under SelectedServerProviders (app.tsx 580-582), so serverSDK() and serverSync() there are the selected server too. A draft carries its own server (home.tsx 440, sidebar/menus/project.tsx 50) and neither path selects it.
Launch from a draft of B while this computer is selected:

- The check says local. resolveTaskWorkspace takes activeDraftDirectory() and pathExists looks on this computer.
- createSession (1323-1331) makes the parent on the selected server, then promoteDraft (1333-1335) turns the tab into {server: draft.server = B, sessionId: a session B does not have}.
- tabs.tsx 234-235 deletes the draft's saved text.
  Reverse case: with a remote selected and a chat of this computer on screen, the launch is refused with 'this session is on <remote>'. That sentence is false and needs no shared path.
  A session (not a draft) of B does not start anything. lineage.resolve fails on the selected server and it ends in 'Open a task session before launching...'. Safe, but the wrong reason.
  Editor on a draft of B (3528-3559) has no check. With the same path on both computers it makes the same broken tab. Without it, it says 'Editor couldn't start', because the engine refuses the missing folder (instance-context.ts 30).
  The missing check and the mixed servers are the same on origin/main (1109-1126). Audit 204 names the root, but status u26a line 86 calls it repaired, so the gap in the repair is not listed. 'Should' is right: the wrong-repository half needs the same path on both computers.

Repair: In NewLayout compute one connection for the task on screen: the :serverKey of the address, else the draft's server, else the selected one. Use resolveRouteServer, as signature/screens/help-drawer/servers.ts does, and the covered page's address when a place is open. Use that connection in launchElsewhere, for the client and for rememberSession in ensureTaskWorkspaceParent, for the lineage lookup in resolveTaskWorkspace, and as the server in onAskAgent (4725). Put the refusal in submitParallelLaunch so both designs ask it. Test two servers in both directions, with a draft and with a session.

### 218. Opening the Editor or launching an agent from a new session's draft throws away the text typed there

`should`, `packages/app/src/pages/layout-new.tsx:1335`

New session page, type a long message, do not send it, press Editor (or launch one agent or a run from the launcher). launchCodespace (3528-3549) and createParallelWorkspace / createSwarm call ensureTaskWorkspaceParent, which makes an empty session and calls tabs.promoteDraft. promoteDraft (context/tabs.tsx 234-235) removes the draft's memory and its saved prompt, comments and model choice. Nothing copies them to the new session, whose box is a different store (context/prompt.tsx 219-232). The session opens with an empty box and the text is gone. submit.ts is the only other caller, and there the text was sent. Both designs, and the same on origin/main, so an old fault, but it loses the person's words. Read, not run; not found in an audit or status file.

Repair: Before promoteDraft in ensureTaskWorkspaceParent, move the draft's prompt, context items and model choice into the new session's stores (the session tab on draft.server), and delete the draft's copies only after that. Test: type in a draft, press Editor, expect the same text in the session's box.

### 219. Creating an automation reads the models from the selected server, although the repository comes from the server Home is focused on

`should`, `packages/app/src/features/scheduled/use-automations.ts:66`

Desktop app with a remote server selected. On Home, focus 'This computer', open Automations and create one for a repository of this computer. createAutomation asks the remote server for that folder. Where the remote has no such folder, the result is 'Vector could not read this repository's models. Nothing was scheduled.' and nothing is created. If the path exists there too, the model is chosen from the remote server's providers, although the run happens on this computer.

Second reader: Holds. useAutomations takes useServerSync() (use-automations.ts 19). Both callers, pages/home.tsx 310 and signature/feeds/automations.feed.ts 13, sit under SelectedServerProviders, so that is the selected server. The folders offered come from useHomeServer().focusedServer (home-data.ts 32-41, use-automation-sources.ts 17-19).
With a remote selected and 'This computer' focused:

- providersSettled(directory) asks the remote. Its engine refuses a folder that is not there (instance-context.ts 21-30).
- provider_loaded stays false, so the toast 'could not read this repository's models / Nothing was scheduled' appears.
  origin/main checked models.find on the app's list and asked no server for the folder, so an automation could be created there before. The change hits today's design as well. It needs a second server selected and another one focused, so 'should', not 'must'.
  One limit on the proposed fix: the scheduler always runs on this computer's own engine (audit-4 line 183), so asking the focused server is only right when that is this computer.

Repair: Pass a sync accessor into useAutomations and use it for providersSettled and child: home.focusedSync() from Home, the same from the feed. When the focused server is not the built-in one, refuse with the true reason (automations run on this computer), or read the built-in engine's sync, since that engine runs them. Test with two servers: remote selected, local focused, folder only local. The automation must be created.

## U17, session menu and Settings on another computer

### 220. "Push to GitHub…" in a chat of another server commits and uploads this computer's folder with the same path

`must`, `packages/app/src/components/session/session-actions.ts:276`

Desktop app, this computer selected. In the sidebar open a chat of another server (its host group, address /server/<key>/session/<id>) that works in ~/app. A folder ~/app also exists on this computer. "…" > Push to GitHub… (or Cmd+K > Push to GitHub… / Push to GitLab…, line 280) > Commit & push. Wrong result: the desktop runs `git add -A`, commit and push in THIS computer's ~/app, possibly into a newly made repository, and says it pushed. The chat's own work is not pushed, and files the person never meant to send are uploaded. Without such a folder here it only says "Open a repository folder before pushing to GitHub."

Second reader: Followed the whole path and found no guard. The sidebar row of another server links to /server/<key>/session/<id> (server-hosts.ts:290), and nothing on that way calls setActive. TargetSession gives the page the chat's own server, so sdk().directory is a folder on that server. session-menu.tsx (the push row) and push-commands.ts:18,26 have no server condition; push-commands only checks that the desktop API exists. createGithubPush passes projectPath straight to publish or pushOauth. In desktop github.ts, publishToGithub and pushWithOauth only check that the path is a folder on this computer, then prepareCommit runs `git add -A` and a commit, followed by the push. Neither dialog names the server. The same happens when the other server is the selected one, not only through a sidebar host. On origin/main only the cloud console opened this dialog, so this is new. It needs the same path on both computers. Audit 204 graded a comparable case 'should' for that reason, but here somebody's own files are committed and uploaded, which cannot be taken back. Not in an audit, status file or the open list. Read in the code, not run. Note: ~/user/wt/read now stands at 79507bd4a, not 5e92b02b0; the lines named in these findings are the same in both, apart from a shift of about 7 lines in prompt-input.tsx.

Repair: In pushToGitHub and pushToGitLab (session-actions.ts:274-281), return with a toast that names the server when !ServerConnection.local(serverSDK().server). Hide or disable the menu row and both palette commands on the same condition; the browser run card uses the same menu. Test: a chat on a server that is not local must send no publish or pushOauth call.

### 221. "Open in" opens this computer's folder for a chat of another server

`should`, `packages/app/src/components/session/session-header.tsx:193`

Desktop app, this computer selected. Open a build-box chat in ~/app from the sidebar, "…" > Open in > VS Code (or Finder, Terminal). Wrong result: this computer's ~/app opens, another copy of the code, and edits made there never reach the chat. If the folder does not exist here, an error shows. The other way round (another server selected, a chat of this computer open) the whole list is missing.

Second reader: canOpen is server.isLocal(), which is ServerConnection.local(current()) of the selected server (server.tsx:506). openDir passes the chat's folder to platform.openPath on this computer. Both callers sit inside the chat's route (SessionHeader, and session-menu.tsx:36 with sdk().directory). Nothing further up stops it. The other way round, canOpen is false for a chat of this computer, so the list of apps is missing and only Copy path stays. The line is the same on origin/main. Not in an audit, status file or the open list.

Repair: In useOpenIn take useServerSDK() and use ServerConnection.local(serverSDK().server) in place of server.isLocal().

### 222. Settings opened over a draft of another server shows and changes trust, permissions and memory of the same path on the selected server

`should`, `packages/app/src/components/settings-v2/use-repository-trust.ts:33`

This computer is selected. In a build-box chat in ~/app press New session (the draft belongs to build-box), then Settings > Repository trust. The page shows "app", ~/app, with THIS computer's answer. "Trust" trusts this computer's ~/app, so its own agents, commands and MCP servers may run code here, while build-box still ignores its settings. The page does not name the server. Settings > Permissions lists and removes this computer's Always allow answers in the same way, and Memory gets the same folder.

Second reader: New session in a chat of another server keeps that server (titlebar.tsx:337, session-actions.ts:119). In layout-new.tsx, activeDraftDirectory (1172) and taskRepository (its draft line) return the draft's folder without looking at draft.server, and the page then asks server.current. This holds for trust (use-repository-trust.ts:33), permissions (permissions.page.tsx) and memory (memory.tsx:103). Trust approves with the selected server's client, and the page names no server. An open session of another server is safe, as the reader says: its folder is looked up in the selected server's list, so the page says none is known. origin/main reads a draft the same way. Not in the known lists.

Repair: Make the draft count only when draft.server === server.key in taskRepository and in activeSessionDirectory. Do NOT put the condition into activeDraftDirectory itself: resolveTaskWorkspace and projectPathCandidates use it too, and launchElsewhere still asks only the selected server. Without the draft's folder, a launch from that draft would fall back to the last project on this computer. Change it there only together with launchElsewhere asking the draft's server.

### 223. Signing in to an MCP server from a chat of another server opens the sign-in page on that other computer

`should`, `packages/app/src/context/mcp.ts:75`

This computer is selected. In a build-box chat open the status chip > MCP (or today's MCP dialog, or Connected tools) and switch on a server that needs sign-in. Wrong result: build-box opens the browser on its own screen and waits up to 5 minutes for it to come back there. Here the switch only stays busy and then fails. The question that lets the person paste back the address never appears.

Second reader: useMcpToggle (context/mcp.ts:73-78) decides with server.current, while sync().mcp.toggle and signIn go to the chat's server. With this computer selected the first branch runs, and the server calls mcp.auth.authenticate. The engine's authenticate opens the page with open() on its own computer, then waits for the callback, up to 5 minutes (oauth-callback.ts:24). If the browser does not open there, it publishes BrowserOpenFailed, which nothing in the app listens to. The reverse case is wrong too: another server selected and a chat of this computer asks for a pasted address without need. Same check on origin/main. Not in an audit, status file or the open list; the reader of `pages` found it too, so repair it once.

Repair: const serverSDK = useServerSDK() in useMcpToggle, and test serverSDK().server.type === "sidecar" || ServerConnection.local(serverSDK().server). mcp.test.ts must then provide that context. Add a case with another server's chat while this computer is selected.

### 224. Add custom provider says "on this computer" while it searches the chat's server

`nit`, `packages/app/src/components/dialog-custom-provider.tsx:83`

This computer is selected. In a build-box chat open the model picker > connect > custom provider. The button says "Find servers on this computer" but lists the model servers that run on build-box. If none runs there it says that none answered on this computer, although one may be running here.

Second reader: dialog-custom-provider.tsx:83 takes the place from server.isLocal() and server.name of the selected server, while detect and identify in the same function use serverSDK().client. The dialog runs in the chat's owner, so that is the chat's server. The Signature dialog shows the same words (dialog-custom.tsx:82). Only the words are wrong; the search and the saving go to the right server. Same on origin/main.

Repair: place = () => enginePlace(ServerConnection.local(serverSDK().server) ? undefined : serverName(serverSDK().server)), and drop useServer from that function.

## U34B, the conversation

### 225. A shell command that timed out, or only started in the background, is shown as 'passed'

`should`, `packages/session-ui/src/signature/copy.ts:28`

New design. Case 1: the agent runs a command that hits its timeout and is killed; the row says 'passed · 2m 0s'. Case 2: the agent starts a background command, such as a dev server; the row says 'passed · 0s' while it is still running, and keeps saying so if it later fails.

Second reader: Holds. engine/src/tool/shell.ts ends a timeout with code null and returns a normal result with metadata.exit = null (2157, about 2205-2214). The part is therefore 'completed'. The words 'shell tool terminated command after exceeding timeout' are only in the output text. A background start returns exit: null, background: true at once (2255-2260), and task/shells.ts reports the end as a new message and never changes that part.
message-part.tsx 2576-2580 passes metadata.exit and status only. vxsShellResult (copy.ts 27-31) says 'passed' for everything that is not an error or a non-zero number, and signature-skin.test.ts 148 pins vxsShellResult({}) as 'passed'. BasicTool draws it at line 272 of basic-tool.tsx. A default timeout is 2 minutes, so people will meet 'passed · 2m 0s' on a killed command.
New design only: today's row shows no result word. Not in any audit or status file. The same function is also wrong for commands the user types with '!' (see extra).

Repair: Say 'passed' only for exit === 0 and 'failed' for a non-zero number or an error. For metadata.background say 'started' with no time. For a null or missing exit show only the time, or 'timed out' when the engine says so: add `timedOut: true` to the shell result's metadata when `expired`, instead of guessing from the text. Change the pinned test and add the three cases.

### 226. A command the user runs with '!' is always shown as 'passed', also when it failed or was stopped

`should`, `packages/engine/src/session/prompt.ts:1762`

New design. In the message box switch to terminal mode with '!', type a command that fails, such as `false` or `npm test` with a failing test, and press Enter. The engine reads handle.exitCode (line 1794) but drops it: the finished part has status 'completed' and metadata { output } with no exit. message-part.tsx 2576-2580 passes exit undefined to vxsShellResult, which answers 'passed'. The row says 'passed · 3s' over a failed test run. Stopping the command (`aborted`) also ends as 'completed', so it reads 'passed' too. Today's design shows no result word, so this wrong claim is new. Read, not run; signature-skin.test.ts 148 pins vxsShellResult({}) as 'passed'.

Repair: Keep the exit code in SessionPrompt.shell and store it as metadata.exit (null when aborted), as tool/shell.ts does. In copy.ts say 'passed' only for exit 0, so older saved parts without an exit show just the time.

## U35, Sources and saved workflows

### 227. The Sources pane of one conversation shows another conversation's research

`should`, `packages/app/src/pages/session/session-side-panel.tsx:4880`

Conversation A has a research report. Click a citation or Sources, so its Sources pane opens on run A. Switch to conversation B in the same folder, which has its own research, and open B's Sources tab. The pane applies A's old request again and shows A's question, sources and (if the report was asked for) A's report under B. If Sources was already the open tab in both conversations, the pane is not rebuilt and keeps A's picked run as well. The new design has no run picker, so the person cannot get to B's own run from the pane until another link in B names it.

Second reader: Read only; a small script to replay it waited for the lock and was stopped. Followed the whole path. sourcesRequest (session-side-panel.tsx:4689) is set only at 4700 and never cleared. Opening the tab by hand calls openSourcesTab() without a request, so A's stays, and 4880 passes it whatever params.id is. SessionPage is keyed on scope and folder only (session.tsx:314, and its comment says why), and SessionSidePanel stands outside the part keyed on the session (2491 against 2449), so the signal lives on in B. The pane mounted in B runs its request effect at once (no defer) and does setPicked(A's run) (signature-sources.tsx:87-98, sources-tab.tsx:66-75). use-research-run.ts:47 takes input.runID() before runs().at(-1), with no check that the run belongs to the session, and get({ runID }) answers for any run of the server. The new-run effect (100-111) does not repair a fresh mount: solid's on() with defer has no previous value at its first real call, so `if (!before) return` stops it. In today's design the way out is the run list, drawn only when B has more than one run; the new design has none. One clause is wrong: when Sources was already open in both conversations, the NEW design repairs itself, because by then the effect has a previous value (the list's answer ran it once) and clears the pick. Only TODAY's pane, which has no such effect, keeps A's run then. The same on origin/main, so not caused by the join. No test covers a switch between two conversations with research. Same person, same server, so no privacy fault. Not in the audits, u33.md, m2a.md or todo-before-push.md.

Repair: Keep the page's session ID with the request in openSourcesTab (setSourcesRequest({ page: params.id, request })) and pass it at 4880 only while page === params.id. Key the pane on the session ID as well (keyed Show around ResearchSourcesTab), so that today's `picked` and `viewing` do not survive a switch. Test: open a citation in A, switch to B with its own run, open Sources: B's question shows, in both designs.

### 228. Saved workflow: after an edit during the check, the old plan is shown and Run starts other values

`nit`, `packages/app/src/features/background-tasks/saved-workflow.ts:96`

Type /workflow, pick a saved workflow with an input, enter A and press Check plan. While the button reads "Checking…", change the field to B (or press Back and pick another workflow). change()/back()/pick() clear the plan, then the answer for A arrives and sets it again. The dialog shows A's plan and offers Run, and Run starts the workflow with B (or starts the other workflow), which was never checked or shown.

Second reader: Read only, not run. The path holds: check() (saved-workflow.ts:83-102) sets plan, issues and warnings after its await without testing that name or values are still the ones it asked about. change(), pick() and back() clear the plan but raise nothing. In workflow-dialog.tsx the TextFields and Back stay usable while state.checking; only the submit button is off (186). run() then needs only state.plan and sends selected() and inputs() as they are now. Lowered to nit: the edit has to fall inside one request to the engine that only builds a preview (orchestration/owner.ts:124-128), usually very short. What then starts is what stands in the visible field, or the workflow whose name stands above the form. The engine builds and checks the plan again at start (owner.ts, start: runs.preview, refused when not ok), so nothing invalid runs; the person only sees the plan for other values. check() is line for line the same on origin/main. The new design is not reached: its field is read-only and Back is off while it works (signature workflow.tsx:179, 209). The sibling, create-race.ts, is safe: today's race dialog disables its fields while it checks. Not in u26b.md, the audits or todo-before-push.md.

Repair: In check(), drop the answer when it no longer fits: count a revision that change, pick and back raise, note it before the request, and set only checking: false when it has moved, for the error branch too. Disabling the fields and Back while state.checking, as today's race dialog does, is the smaller change.

## Others

### 229. Changing a skill in Settings reloads the folder without carrying its running terminals: they live on but cannot be listed, read or stopped

`should`, `packages/engine/src/server/routes/instance/httpapi/lifecycle.ts:66`

Start a dev server in a terminal of the project. Open Settings > Memory & skills and change a skill. Once sessions are idle, the page calls POST /instance/dispose. Wrong result: the terminal's process keeps running and holds its port, but it is gone from the terminal list and cannot be read or stopped until Vector quits.

Second reader: Confirmed, with two corrections. POST /instance/dispose marks the folder without `idle`, disposeMiddleware calls store.dispose directly, and the disposer in handlers/pty.ts:45 invalidates the location. PtyHold keeps the process, but `carried` stays false, so PtyHold.over shows nothing and get or remove answer 404. The other reload paths call keepTerminals or PtyHold.carry first. Correction 1: not every change to a skill triggers it. Only the Share button of a learned skill calls reloadWhenIdle (memory-skills.tsx:569); the terminal UI's provider dialog and the reset of a workspace (layout.tsx:1214) use the same route. Correction 2: the terminal is not always lost until Vector quits, because any later settings reload marks it carried and it comes back. It is narrow and happens on main too, but it is the one path the U38A/U38B repair missed.

Repair: In disposeMiddleware's branch without `idle`, call GlobalLifecycle.keepTerminals(item.ctx.directory) before item.store.dispose(item.ctx). Test: start a terminal, POST /instance/dispose, then list and remove it.

### 230. The "Stop shortcut is taken" notice and the setup request also run in the chat card and in the browser's own window

`nit`, `packages/app/src/app.tsx:586`

New design on, with the browser in full view (chat card open) or in its own window. A computer-use run ends because another app holds the Stop shortcut. The notice, which stays until closed, appears in the main window and again in each second copy. In the small chat card it covers the conversation, and its button opens Settings inside the card. Also, a copy that starts while a setup request is waiting takes that request, and the main window then no longer gets it.

Second reader: The doubled notice holds. NewAppLayout mounts ComputerSetupRequests in every copy (app.tsx:584 in the read copy), and the function checks only computer.supported, which the shared preload sets for every copy. State broadcasts go to BrowserWindow.getAllWindows() plus getChatCards() (computer-electron.ts:90). listenForSetup shows the persistent toast when problem is "stop_shortcut", and setupNotice lives in one copy's memory. Audit-5 point 171 covers asks, session errors and tool toasts, not this one, and audit-5 line 173 wrongly says no second notice comes from that broadcast. Two parts of the report are weaker than stated. (1) The button does not open Settings inside the card: signature/settings/pages/hands.page.tsx exists, so openDoor navigates to the place, and the copy's router sends any path but its own session to the main window (renderer/index.tsx, showChat). (2) A copy taking a waiting request is close to impossible: only the main window is sent computer-setup-request, it takes the request at once, and copies close with the window they came from. It needs a second copy open and a taken Stop shortcut together, so it is a nit.

Repair: Return null from ComputerSetupRequests when usePlatform().surface is set, and add the case to the test that sends the point-171 toasts to both copies.

### 231. The 80% Codium usage notice is said again in every second copy of the app

`nit`, `packages/app/src/signature/feeds/codium-alert.feed.ts:12`

New design on, the 80% usage alert switched on, the browser in full view or in its own window, plan use at 80% or more. When a Codium turn ends, each copy of the app reads the plan about 15 seconds later and shows its own toast: one in the main window, one in the chat card, one in the browser's window. Each copy also asks for the plan status once more.

Second reader: Holds as described. SignatureFrame mounts SignatureFeeds in every copy (signature/frame/frame-root.tsx:111). NewLayout starts watchUsageAlerts (layout-new.tsx:3685) and observeCodiumTurns (3682) there with no surface check. sendUsageAlert calls the onUsageAlert listeners before platform.notify and removes repeats only through usageAlertsSent.shown, a Set in that one renderer's memory. The desktop's notify and sendPhoneAlert return early for a surface, but the toast does not. The memory also starts empty, so a chat card opened after the main window has already said it says it again after the next Codium turn. status/u32.md promises "once per billing period". The switch is off by default (codium.alert80: false) and the toast goes after 10 seconds, so it is a nit. Not found in the audits, the status files or todo-before-push.md.

Repair: In layout-new.tsx, start watchUsageAlerts only when platform.surface is not set. That also saves the extra plan reads.

### 232. The new count of sessions compares folder paths as exact text and can leave out a session created during the read

`nit`, `packages/app/src/context/server-sync.tsx:335`

Windows, a repository whose saved path is written C:/work/app while the engine reports C:\work\app. A session is created while the sidebar reads all root sessions. applyRoots drops it from the rows because an event named it, then does not add it back because the two spellings differ, so 'Show N more' counts one too few until the next event for that session or the next full read.

Second reader: The mechanism holds, but it is very narrow. applyRoots drops every row an event named (server-sync.tsx 329) and adds it back only when item.directory === directory (335). The engine lists by its own resolved folder (experimental.ts 446-448, FSUtil.resolve), so the rows do come even when the app's spelling differs, and children are found by directoryKey. The two spellings can therefore meet on this line.
How the app gets such a spelling: not from Vector's folder picker, which turns paths into native ones (directory-picker-domain.ts 243-245). A vector://open-project?directory=C:/work/app link is stored as given (deep-links.ts, layout-new.tsx 1449). A trailing slash in such a link does the same on every system.
It also needs a session event during the read of all root sessions, which happens only after a reconnect or with Show archived. The next event of that session puts it right (event-reducer.ts 120-124 adds the id to `active`), and a new session sends one almost at once. Only the number in 'Show N more' is off by one for that time. Not tried on Windows.

Repair: Compare directoryKey(item.directory) === key in applyRoots.

### 233. After a selected WSL server stops and comes back, Home stays on this computer's repositories and a new automation there is refused

`nit`, `packages/app/src/pages/home.tsx:396`

Read only, not run. Windows desktop app, new design off, a WSL server selected (not the startup server), Home open. The WSL server exits or is started again from its settings: servers.ts sets 'failed' or 'starting', and readyWslConnections drops it from the list. The effect at home.tsx:396-401 finds neither the selection nor server.key in the list and saves the first server, this computer, as Home's selection. When WSL is ready again, server.current is WSL, but the selection is a listed server and stays; no control on Home changes it (HomeProjectColumn is never drawn). Home now shows this computer's repositories. New automation on one of them: use-automations.ts:66 asks the WSL engine for a Windows folder, which it refuses, and the toast says 'Vector could not read this repository's models. Nothing was scheduled.' On origin/main the automation is created when a recent model is also connected in WSL. The wrong selection itself is the same on origin/main.

Repair: In createAutomation read the repository's models from this computer's server (servers.find(ServerConnection.builtin) ?? servers.find(ServerConnection.local), as in signature/screens/automations/screen.tsx:78-81) through global.ensureServerCtx(conn).sync. In home.tsx:396-401 do nothing while server.key itself is missing from the list, so that a server that is only restarting does not move Home's selection.
