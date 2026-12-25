# Vector v2 redesign: the plan

This is the only plan. If another file disagrees with it, this one wins. Updated 2026-12-23 by builder A.

## 1. The goal

Vector gets a new look and six new features, and **ships by January 1, 2027**. Every screen is a 1:1 copy of its design board: at most 0.5% of pixels differ, and the words match exactly. Until U55 the new design was behind the switch `shell.signature`; now it is on for everyone. With the switch off, today's app must not change.

**Done so far:** the frame (sidebar, header, message box, session view, side-panel host), the shared parts, and the tools that compare the app with a board. **Left:** 64 units before the release; On-call and the iOS Simulator come after it.

## 2. See the designs

- **Pictures:** branch [`redesign-boards`](https://github.com/scr1pter/claudeondfsfdaf/tree/redesign-boards). 30 boards in 351 states, one folder per board.
- **The boards themselves:** [`canvas/`](canvas). [HOW-TO.md](HOW-TO.md) has the command that draws any state.
- **The live canvas on claude.ai,** if the owner shared it with you: good for clicking through a screen. It matches `canvas/` as of Dec 23. If they ever differ, `canvas/` wins.

## 3. The dates

The owner asked on the evening of December 23 to be finished within 50 to 60 hours. All times are UTC.

| When | What |
|---|---|
| until Dec 25, 06:00 | Build and merge every unit in section 5 |
| Dec 25, 06:00 | Freeze. After this, fixes only |
| Dec 25, 06:00 to 14:00 | Compare every board with the app, use every button, try every feature; list what is off |
| Dec 25, 14:00 to Dec 26, 02:00 | Fix it. Read all the code once more |
| Dec 26, 08:00 | Switch the new design on and open the final pull request into `main` |

The release itself follows when the owner has tried a practice build, by January 1 at the latest. **Check on Dec 24 at 12:00:** at least 25 units merged and no unit without a builder.

**If we run late, cut in this order:** importing sign-ins (U59); the live cloud screen inside the pane (second half of U49); moving the window in U43B; U42B. Each feature file ends with its own smaller cuts. A late feature is hidden, never faked. Never cut the frame, Chat, New session, Changes, Settings, the check with the switch off, or the code review.

## 4. Who builds what

| Builder | Account | Takes |
|---|---|---|
| **A** | Claude (2) | **Everything in this plan.** Every board, copied into the app and working, the Plan and Artifacts features, and since the evening of December 23 also what the lead had: importing sign-ins from Chrome, the browser tests, the frame check, the final check |

The owner gave builder A the whole plan on December 23. **The lead's account builds nothing any more;** if it has unpushed work, it pushes it to a branch and stops.

The two Codex accounts are a reserve. They build nothing unless the owner says so.

**Builder A:** run ten to twelve units at once, each with its own agent and worktree. Take the units that nobody has claimed and whose "After" is merged, the XL ones first. **You merge everything you build into `redesign` yourself,** also when it touches the frame, sidebar, header, message box or registries. An agent that did not build the unit reviews it first (section 7). Finish and merge before you start more.

### What a finished screen is

A copy that only looks right is not finished. A unit is done when:

1. **It looks the same.** Every state in its row passes the compare.
2. **Every control is there and works.** Each button, link, switch, field, tab, menu row and shortcut on the board exists in the app, has the same name, and does its job with a mouse and with a keyboard. Hover, pressed, turned-off, loading and error looks count too.
3. **Nothing is lost.** Every setting and feature today's app has on that screen is still there, or [feature-parity.md](build/features/feature-parity.md) says where it went.
4. **Nothing is faked.** If nothing exists behind a button on the board, build it when your feature file asks for it. Otherwise leave the button out and say so in the pull request. Never ship one that does nothing, and never show sample data as real.

## 5. The work

Size is for one agent: S a quarter day, M half a day, L a full day, XL two days (split it between two or three helpers). "After" is what must be merged first. Which files a unit may touch, with a tip for each, is in [build/units.md](build/units.md).

### Formerly the lead's, now builder A's

| Unit | What | Match these boards and states | After | Size |
|---|---|---|---|---|
| **U16** | Check the whole frame against its boards, then freeze it | Chat (all values in scope), More (open=more and every menu but feedback, notes, update), Simulator (frame only) | U07B, U14 | L |
| **U53A** | Open the draft pull request `redesign` into `main`, read the first full CI run, hand out the failures | no board | now | M |
| **U53B** | Move the old browser tests to the new design | no board | now for step 2; every feature unit for the rest | M |
| **U59** | Import sign-ins from Chrome into Vector's browser, on a Mac ([details](build/features/import-signins.md)). Built; **merge only after the two must-fix points in the [security review](build/status/u59-review.md)** | no board: unit tests with a made-up cookie file | now for steps 1 to 3; U37B and U20 for the rest | L |

`main` is in (M2A, merged Dec 23, [notes](build/status/m2a.md)). The sidebar is done (300 px wide since December 25; the boards draw 383), and each running session shows once, in the app and on every board.

### Builder A: every board, plus the Plan and Artifacts features

**First: other units wait for these**

| Unit | What | Match these boards and states | After | Size |
|---|---|---|---|---|
| **U17** | Settings frame, navigation and the shared page parts | Settings-General shell=route, page=general (frame and nav only), branches=true, false | now | M |
| **U07B** | Shortcuts, links and other screens open the new places; `ctx.openPanel(id)`, pane badges and Live marks ([details](build/features/shared.md), section 2) | no board; the old design must not change | now | L |
| **U14** | New session and Home | Chat view=new with sidebar=expanded, rail, hidden; Onboarding step=welcome (stage only) | started | L |
| **U24A** | Model picker | Models view=picker, search; account=codium, free, keys; local, limit=true | now | M |
| **U57** | Button check: a tool that compares every control on a board with the app, then clicks each one and reports those that do nothing | no board: unit tests on two small test pages | now | M |
| **U58** | A handle to drag the sidebar smaller, down to the rail or hidden | Chat sidebar=expanded, rail, hidden must not change | started | S |
| **U60A** | Computer use that works for everyone: the desktop app and the Mac helper | no board | started | M |
| **U60B** | Computer use on Windows: recovers from a slow app or an unconfirmed click | no board | started | M |
| **U60C** | Computer use in the engine, and a practice build | no board | started | M |

**Settings: every page**

| Unit | What | Match these boards and states | After | Size |
|---|---|---|---|---|
| **U37A** | Settings: General and Providers | Settings-General page=general, providers | U17 | M |
| **U37B** | Settings: Appearance and Browser | Settings-General page=appearance, browser | U17 | M |
| **U38A** | Settings: Default models | Settings-Models menu=none, review-model; local=true, false | U17 | M |
| **U38B** | Settings: Account and billing | Settings-Account signedIn, plans, change, payment, codium, founding, delete, branches (every value) | U17 | M |
| **U39A** | Settings: Hands and Vector Local | Settings-More page=hands, local; dialog=hands-setup, hands-try, local-setup, local-allow, network-log; state=local-check, hands-record | U17 | L |
| **U39B** | Settings: GitHub and Playbooks | Settings-More page=github, playbooks; dialog=github-run, stop-work; state=github-signin, github-bind, github-workflow, github-preview | U17 | M |
| **U40A** | Settings: Remote and Production | Settings-More page=remote, production; dialog=pair | U17 | M |
| **U40B** | Settings: Servers, Trust, Spend | Settings-More page=env, trust, spend; dialog=add-server, edit-server | U17 | M |
| **U41** | Settings: Shortcuts, Notifications, Accessibility, Roadmap, About | Settings-More page=keys, notify, a11y, roadmap, updates; state=keys-recording, keys-conflict, updates-downloading, updates-ready, updates-failed | U17 | M |
| **U42A** | Settings: Usage and Subagents | Settings-General page=usage, agents (drawn parts) | U17 | M |
| **U42B** | Settings: Vector everywhere and VectorScope | no board: recipe audit against Settings-More page=hands | U17 | M |

**The panes beside the chat**

| Unit | What | Match these boards and states | After | Size |
|---|---|---|---|---|
| **U18** | Changes panel states | Changes view=list, expanded, reader, empty; mode=git, branch, turn | now | S |
| **U19** | Tasks pane | Tasks mode, hands, cloud, scroll, empty (every value) | now | L |
| **U20** | Browser, beside the chat | Browser-A state=empty, idle, driving, control, waiting; steps, tabs=true, false | now | L |
| **U21** | Browser: Run view | Browser-B state (5), card=chat, steps, minimized | U20 | M |
| **U22B** | Browser logs for Inspect (desktop) | no board: unit tests on the reader | now | S |
| **U22A** | Browser: Inspect view | Browser-C state (5), device (4), drawer (4), pick=true, false | U20 | L |
| **U44** | Plan pane ([details](build/features/plan-pane.md)) | Plan state=ready, drafting, running, done, stopped, empty; edit=true | now | XL |
| **U45** | Artifacts pane, and its row in the sidebar where the boards show On-call ([details](build/features/artifacts.md)) | Artifacts view=list, preview, empty; scope=session, project | now | XL |
| **U49** | Cloud computer pane ([details](build/features/cloud-computer.md)) | Codium view=watch, control | now | L |

**The session: editor, terminals, menus and dialogs**

| Unit | What | Match these boards and states | After | Size |
|---|---|---|---|---|
| **U34A** | Context, not found, child session | SessionTools view=context, notfound, child | now | M |
| **U34B** | Editor and terminals | SessionTools view=editor, terminal | now | M |
| **U34C** | Docks above the composer | SessionTools view=docks, docks2 | now | L |
| **U35** | Session dialogs | SessionTools overlay=find, status, share, fork, push, push-new, delete, watch | now | M |
| **U24B** | Model dialogs | Models view=training, manage, sent | U24A | M |
| **U23** | Search palette | Search query=empty, model; scope=all, files | U17 | M |
| **U43A** | Commands: the grouped "/" menu and the same rows in ⌘K. Also makes the ⌥⌘ pane shortcuts fire on a Mac (match the physical key) ([details](build/features/commands.md)) | Commands state=menu, palette, cloud | now | L |
| **U43B** | Commands: `/hands` (Vector Hands, real), its first-run question, the running state, and Vector beside another app ([details](build/features/commands.md)) | Commands state=firstrun, running; mode=alongside | now | L |
| **U33** | Deep research ([details](build/features/research.md)) | Research view=plan, running, report | now | XL |
| **U48** | Walkthrough ([details](build/features/walkthrough.md)) | Walkthrough step=welcome, 1, 2, 3, 4, replay | now | L |

**Full screens**

| Unit | What | Match these boards and states | After | Size |
|---|---|---|---|---|
| **U27** | Vectorscope overview | Vectorscope-Home state=idle, running, estimate, signedout, local; evidenceNotes=true | now | M |
| **U28** | Vectorscope review run | Vectorscope-Review state, filter, evidence, peek, menu (every value) | U27 | L |
| **U25A** | Agent Dashboard | AgentDashboard view=board, list, empty; card=review; conflict, messages=true, false | U24A | M |
| **U25B** | Installed agent session | AgentDashboard view=agent, opening; picker, failed=true | U25A | M |
| **U26A** | Coordinated runs and the launcher | Workflows surface=drawer (running, failed, empty), launcher (agent, together, run, installed) | U07B, U19, U25A | M |
| **U26B** | Workflow and Race dialogs | Workflows surface=workflow (list, form, sent), race | U19, U25A | M |
| **U26C** | Review sheet and merge | Workflows surface=review, merge | U07B, U19, U25A | M |
| **U32** | Codium: Done by Morning, jobs, alert, limit | Codium view=morning, jobs, alert, limit | U19, U38B | M |
| **U31A** | Connections | Connections filter (5), selected (4), local=true, dialog=mcp, plugins | now | M |
| **U31B** | Automations | Automations view=list, create, created, empty | now | M |
| **U36** | Getting started, Help drawer, feedback, notes, update | More open=getting; menu=feedback, notes, update | now | M |
| **U29A** | Memory page (Brain) | Brain tab=skills, memory, insights, documents, document, backup; guard=true | U17 | L |
| **U29B** | Memory in a session | Brain tab=chat, consent | U29A, U34C | S |
| **U30A** | First run steps | Onboarding step=signin, connect, connect-key, connect-oauth, connect-custom, folder, clone, trust, ready | U14 | M |
| **U30B** | Launch, error, unreachable, crash | Onboarding step=launch, error, unreachable, crash | U14 | M |
| **U56** | Screens no board shows: Permissions, Zero data retention, engine stopped, MCP sign-in, notices ([details](build/features/new-screens.md)) | no board: recipe audit; the states come from its document | now for steps 2, 13, 14 and 16; U17 for the rest | XL |

### Finish: from Dec 25, 06:00

| Unit | What | Match these boards and states | After | Size |
|---|---|---|---|---|
| **U50** | Compare every board with the app, and run the button check on it | all 30 boards, every state | every feature unit | S |
| **U51** | Fixes: frame, session, panes, overlays | the failures U50 lists | U50 | L |
| **U52** | Fixes: Settings, places | the failures U50 lists | U50 | L |
| **U54** | Read all the code once more | no board | U51, U52, U53B | M |
| **U55** | Switch the new design on for everyone, put the old deploy console out of reach, open the final pull request. The console's code goes in the first change after the release | flag on by default | U54 | M |

### After the release: On-call and the iOS Simulator

Do not start these before Jan 1. The owner moved both to after the release on Dec 23.

| Unit | What | Match these boards and states | After | Size |
|---|---|---|---|---|
| **U47A** | On-call: requests, rules, sources, setup ([details](build/features/oncall.md)) | Oncall view=inbox, rules, sources, setup, empty; request (4); duty=on, off | the release | XL |
| **U47B** | On-call: the real list of requests ([details](build/features/oncall.md)) | no board: engine unit tests | the release | L |
| **U46A** | iOS Simulator: the pane, on a fake simulator ([details](build/features/simulator.md)) | Simulator state (8), logs=true | the release; started on the branch `redesign-u46a` | XL |
| **U46B** | iOS Simulator: the real one on the Mac ([details](build/features/simulator.md)) | no board: unit tests with a fake `xcrun` | the release | XL |
| **U46C** | iOS Simulator: letting the agent drive it ([details](build/features/simulator.md)) | no board: tool unit test | U46B | M |

## 6. The new features

Each has one file with its states, data, safety rules and tests. Read it before you build, after [shared.md](build/features/shared.md), which holds what they have in common. Steps such as U44.2 are for your own helpers; **only the whole units in section 5 can be claimed.**

| Feature | What a person gets | To see it on Jan 1 |
|---|---|---|
| [Commands](build/features/commands.md) | Type "/" for a grouped list. `/hands` lets Vector take over your computer (`/computer` works too), `/cloud` runs work on the cloud computer, `/browser` opens the browser, `/plan` asks for a plan first. Once you type, "/" also finds every other command. Vector Hands is a command, not a button. | Nothing extra. `/hands` needs Vector Hands set up; `/cloud` needs a plan with a cloud computer |
| [Plan](build/features/plan-pane.md) | Vector writes numbered steps and changes nothing until you approve. You can edit or comment on a step, then watch each one run. | Nothing extra |
| [Artifacts](build/features/artifacts.md) | One pane with everything Vector made that you can look at: pages, documents, diagrams, reports, screenshots. | Nothing extra |
| [Walkthrough](build/features/walkthrough.md) | A 30-second tour of four places after the first reply. | Nothing extra |
| [Cloud computer](build/features/cloud-computer.md) | Watch Vector work on the cloud computer beside the chat, take over, give it back. | A plan with a cloud computer |
| [Import sign-ins](build/features/import-signins.md) | Bring your sign-ins from Chrome into Vector's browser, for the sites you pick. | A Mac with Chrome |

**Build the "/" menu first** (U43A step 1): each command appears by itself once its feature is merged.

[On-call](build/features/oncall.md) and the [iOS Simulator](build/features/simulator.md) come after the release: their files wait there.

Two more files cover what is not new: [Research](build/features/research.md), which gets the new look, and [screens no board shows](build/features/new-screens.md). [feature-parity.md](build/features/feature-parity.md) lists every feature of today's app and where it lives in the new design. Use it to make sure nothing is lost.

## 7. How we work together

We talk only through GitHub. Commands are in [HOW-TO.md](HOW-TO.md).

1. **Claim a unit** by pushing the branch `redesign-uNN`. If it exists, the unit is taken.
2. **One pull request per unit, into `redesign`,** opened as a draft at the start.
3. **Finish** with the compare result of every state, the button check once U57 is merged, board and app pictures side by side, the tests you ran, and what is left.
4. **Merge your own unit into `redesign`** when it is finished (section 4), an agent that did not build it has reviewed it, and checks are green. Merge one at a time. If it touches the frame, sidebar, header, message box or registries, that agent also compares the Chat, More and Simulator boards before and after. Only builder A opens and merges the pull request into `main`, at the very end.
5. **Never wait for an answer.** Take the default in section 8, or what the board shows. Write it in the pull request and go on.
6. **Push at least every two hours.** When your usage runs low, push and write the next step in your status file, so anyone can take over.

**Never:** push to `main`, force-push, turn on a feature switch, skip a test, use a real outside service in a test, touch tokenomics or benchmark files, or put an email address, a key or a personal path in this public repository.

## 8. Decided

**By the owner**
- Match the boards exactly. Fewer controls, never clutter.
- The sidebar starts at 300 px (the owner, December 25; this wins over the 383 px the boards draw). Every screen must work from 228 to 460. People can make it smaller by dragging its edge, down to a slim row of icons or away completely (U58).
- **On the Mac and on Windows a strip of 40 px runs along the top of the window** (the owner, December 25; the boards do not draw it): the same strip as in today's Vector, a little lighter than the sidebar and a little purple, with a line under it, with the Mac's three dots at its left or the Windows buttons at its right. Everything starts under it, so no header keeps room for the window's buttons any more. A browser and Linux have none.
- **Vector's logo is the app icon, wherever it stands** (the owner, December 25): the Agent and Editor switch, the new session page, the start and error screens and the tour's welcome. The boards draw a chip of their own there, with a smaller body and no square in it. One picture for all (`packages/ui/src/signature/vector-logo.tsx`), and the same chip as a line glyph for rows whose other glyphs are lines.
- **The app's own surfaces carry the purple of the boards** (the owner, December 25). The boards are drawn on a purple wallpaper that shows through their sidebar; the app stands on any wallpaper or none. So the sidebar, the strip, the stage and what lies on them are a little more purple than the values written on the boards. The values are in `packages/ui/src/signature/tokens.css`; the tool that compares boards puts the boards' own values back for its pictures.
- A running session shows once in the sidebar: in Live while it runs, otherwise in its repository.
- **Vector says "repository", never "project",** also where a board writes "project" (Dec 23). It is the one wanted difference in words. The boards are not redrawn: `board-shot.ts` reads them that way, so pictures and words are still compared exactly. Another product's own project (Vercel, Supabase, GitLab) keeps its word; names in code and translation keys stay as they are.
- The Vector Cloud deploy console goes away. The cloud computer, cloud workspaces and cloud agents stay. Since U55 nothing in the new design leads to it, and `/cloud` opens the start. Its code is removed in the first change after the release.
- Codium shows percentages only, never tokens or prices.
- On-call comes after the release. **Artifacts takes its place:** the fourth row of the sidebar is Artifacts, where many boards draw On-call. Until then nothing in the app mentions On-call, and the Live row that came from Slack is left out too. The boards are not redrawn. For the sidebar's position compare with the More board, which also has six rows; the Chat board has five, so its lower rows sit 30 px higher.

**Defaults, until the owner says otherwise**
- If two boards disagree about a shared part, the Chat board wins. A unit's own board wins for its own content.
- The New session headline is "What should we build?".
- More has: Agent Dashboard, Coordinated runs, MCP, Plugins, Connected tools, Getting started. Ignore older lists on some boards.
- **Settings opens as its own full screen, without the sidebar** (the owner, December 24; this wins over every text that says otherwise). It is the look the Settings boards draw with `shell=takeover`: the Settings navigation, as wide as the sidebar starts (300 px), with "Back", the person and "Settings", the search and the groups on the left; the page on the right; no header bar. The pages of Settings-More use the same frame.
- The boards' other alternate looks (`pickers=inside`, `attach=right`, `active=neutral`) are not built.
- After launch, the old design stays in the code for one release. The new one is on for everyone since U55, by one word in `packages/app/src/signature/default.js`. The old one comes back for everyone by a release that changes that word; a released build has no switch for a person. Where a person does see the old design, a command leads to the new one.
- The side panel opens as wide as the board of the first pane opened in it (656 px for Plan and most panes, 537 for Changes) and keeps that width while tabs change. The chat takes the rest. Once a person drags it, their width wins.
- `/cloud` says "run a job on your cloud computer". Moving a whole session comes after v2.
- Control of the cloud computer ends after 30 minutes, a server limit. The screen says so.
- **Vector Hands is real in this release, and its command is `/hands`** (the owner, December 24). The boards write `/computer`, which still works when typed. Nothing a person reads says "computer use": the name is Vector Hands, always from `Hands.NAME`. Consent, permissions, per-app questions, Stop, Esc and Take over stay as strict as they are.
- **"/" reaches everything.** With nothing typed the list looks like the board; once you type, matches from every other command follow below.
- The iOS Simulator comes after the release too. Until then it has no pane, no "/simulator" row, no shortcut and no icon in the header, even where a board draws one. The Simulator board still counts for comparing the frame around it.
- The Artifacts row opens a full screen, as On-call would have: the same list on the left and the same preview on the right. Inside a session the pane beside the chat stays as its board shows.
- Plan files are ignored by git. Delete in Artifacts removes the list entry, never the file. Public links leave pictures out.
- Publishing from this computer waits for a security review. When On-call is built, it registers Slack first.
- **Decided by the owner on 24 December:** "Manual" really asks before Vector edits a file or runs a command, in both designs. It is built on the branch `manual-asks`. Until that is joined, write nothing new that claims it asks; afterwards the boards' words are true and are used.

## 9. Also needed before release

- **Pull requests into `main`:** #190, #192 and #193 are merged, and `redesign` has them. #191 has seven commits left.
- **Only the owner can do:** Stripe and the app signing certificates.
- **From the lead's account:** the website, two billing jobs that must be done before Codium goes on sale, and older branches: [lead-handover.md](build/status/lead-handover.md).

## 10. Where to look things up

| Need | File |
|---|---|
| Commands: set up, claim, compare, merge | [HOW-TO.md](HOW-TO.md) |
| Working from a cloud session | [build/cloud-session.md](build/cloud-session.md) |
| Files and tip for each unit; who owns shared files | [build/units.md](build/units.md) |
| Code to plug into | [build/contracts.md](build/contracts.md) |
| Every state of every board | [build/maps/board-index.md](build/maps/board-index.md) |
| Exact sizes and words | [specs/](specs) |
| What each finished unit did | [build/status/](build/status) |

Older notes mention `plan.md`, `lanes.md` and `OWNERS.md`. This file replaced them.
