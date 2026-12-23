# Audit 3: the seven bigger parts joined after audit 1, and keyboard and screen-reader use of everything

Read on 23 December at 91798c803 by four agents that built none of it, each checked by a second one. By reading; nothing was run on macOS or Windows. Numbers go on from audit-2.md. The severity is the checker's. 81 and 100 were refuted and are left out. Four findings the checkers added themselves are 107 to 110.

The unit named is the one that fixes it, not always the one that built it.

## 69. The Changes reader is redrawn from nothing whenever any file in the repository changes

should-fix · U31B · packages/session-ui/src/v2/components/session-review-file-preview-v2.tsx:141

Switch on, agent working. The reader shows file A, a fold bar is opened or a line comment is half typed. The agent writes file B: file.watcher.updated runs refreshVcs, every diff object is new, and signatureFileDiff (session-review-signature.tsx:46) builds a new fileDiff for the unchanged A. file.tsx:1111 sees a new identity and resets the viewer. Opened folds close, and the comment field is detached and loses focus. The next letter goes to the message box (session.tsx key handler), so the rest of the comment, with Enter, is sent as a chat message.

Fix: Cache signatureFileDiff per input fileDiff (WeakMap); this fixes the folds and the repeated work only. The comment field also needs file.tsx's DiffViewer draw to stop passing lineAnnotations: [] to an instance it keeps: leave the key out, or pass the current annotations, when fileDiff and options are unchanged. Then the annotation effect finds the cached element and the field stays attached and focused.

## 70. Artifacts made in a worktree of a repository are missing from the full-screen Artifacts page

should-fix · U45 · packages/app/src/signature/screens/artifacts/artifacts-place.tsx:44

Start a session with "New worktree" in the branch chip and let the agent write report.html. The sidebar lists that session under its repository (use-tree.ts:158 reads the worktree and its sandboxes). Open Artifacts from the sidebar: neither "All repositories" nor that repository ever lists report.html. The page asks only for project.worktree, and the engine's recent() keeps only sessions whose directory equals the asked folder (handlers/artifact.ts:60). For the same reason "This repository" in the pane beside the chat shows one checkout only: from the main checkout the worktree sessions are missing, and the other way round.

Fix: Mount one Feed per folder in [project.worktree, ...sandboxes] and show them under the same repository; let the repository filter match any of these folders. Do the same for the pane's "This repository", or name the limit in u45.md.

## 71. A file the agent creates with the edit tool never becomes an artifact

later · U45 · packages/core/src/session/artifacts.ts:78

The edit tool creates a new file when oldString is empty (engine/src/tool/edit.ts:83 and 102). The agent makes page.html or notes.md that way. collect() only calls touch() for edit, which does nothing for a path that write or apply_patch did not create before. So the new page has no row in the pane or on the full screen, and later edits do not add it either. The same file made with write or apply_patch is listed.

Fix: Have edit record in its metadata that it created the file (as write does with exists: false), select that field in the route's partsQuery, and call create() for it in collect().

## 72. "Add to chat" can put a screenshot or report into another session's message box

later · U45 · packages/app/src/signature/screens/artifacts/use-artifact-actions.ts:50

In the pane press "Add to chat" on a screenshot whose picture is not loaded yet, or on a report (it is exported first), then click another session of the same repository before the answer arrives. The session page and the pane stay mounted (session.tsx:311 is keyed on folder only). attach() reads prompt.current() and calls prompt.set() after the wait, and both follow the session open at that moment. The file lands in the second session's draft, the first gets nothing, and the message still says "Added to chat". Adding a file by path is not affected; it happens at once.

Fix: Take the draft with prompt.capture() when the button is pressed, before the wait, and add the file to that captured draft, as the send path in submit.ts does.

## 73. A message that waited for its repository goes out by itself with other settings than the chips showed; a terminal command goes to the model as chat

should-fix · U14 · packages/app/src/signature/session/new-session-page.tsx:143

First run, no repository yet. Type "!" (terminal mode), then "npm test", press Enter, choose a repository. Choosing one rebuilds the page (app.tsx:200, keyed on the directory) and only the text is kept per draft. The new composer starts in normal mode (transient-state.ts:39), so autoSubmit sends "npm test" to the model as a chat message. Deep research (keyed new:<directory>), Full access (per directory), the agent and the model (local.tsx store.draft, in memory) are lost the same way: with a default model in the config, a model picked by hand is replaced by that default, possibly a paid one, and the message is already sent.

Fix: Keep mode, model, agent, effort, speed and access with the waiting draft and put them back before onAutoSubmit(true). Or send by itself only when the new page's values equal those at Enter; otherwise leave the message in the composer.

## 74. When creating the session fails, the chosen worktree is forgotten and the next Send runs in the local checkout

should-fix · U14 · packages/app/src/components/prompt-input/submit.ts:1332

In the branch chip choose "New worktree…" (or an existing worktree), type and send. The worktree is made, then onNewSessionWorktreeReset clears the page's choice and the draft's `worktree` before session.create (line 1338). If that request fails (engine restarting, a remote server drops), a toast appears and the text stays. The chip is back on the local branch, so pressing Send again runs the agent in the person's own checkout, over uncommitted work. The new worktree stays behind unused. Today's production app hides this choice (showWorkspaceBar), so the new design exposes it to everyone.

Fix: Call onNewSessionWorktreeReset only after the session was created. After a failure keep the choice, set to the worktree just made, so a retry uses it instead of making another.

## 75. New session from Settings or Artifacts opens the first repository in the list, and does nothing when there is none

should-fix · U31B · packages/app/src/components/titlebar.tsx:326

Work in a session of repository B, open Settings or Artifacts (now places with the sidebar still beside them), press New session or Cmd+N. startTask triggers tab.new; the address is /place/…, so layout.route() is "home", there is no current tab, and openNewTab takes layout.projects.list()[0], the newest added repository A, on the selected server. Today Settings is a dialog over the session, so New session stays in B. On a first run without a repository, go to Settings > Providers to connect a key, then press New session: `if (!fallback) return`, so nothing happens and nothing is said.

Fix: In the bridge's newSession, when on a place, open a draft for the covered session's or draft's server and directory (activeWorkspaceScope already knows the folder). With no repository at all, navigate to "/", which opens the empty draft.

## 76. First run: a sign-in that fails after the browser, or brings no models, says nothing and offers "Sign in to Vector" again

should-fix · U14 · packages/app/src/signature/session/setup-card.tsx:108

The card shows only errors that start() returns. When the link comes back and the exchange fails (timeout, expired link, locked credential store), the desktop reports it through onChange as status.error; accountRow drops it, so the card goes from "Finish signing in" back to the button without a word. Also: signed in, but the free models are unavailable. Step 1 is not done, so the primary button is still "Sign in to Vector"; it opens the browser again and nothing changes, over and over.

Fix: Give the card the whole account status: show status.error under step 1. When signed in without models, show freeModels.start.unavailableShared and make "Use my own API key" the primary button instead of Sign in.

## 77. Send does not wait for the branch just picked: the session can start on the old branch

later · U14 · packages/app/src/signature/session/start-from.ts:65

Type the task, open the branch chip, pick "release", press Enter at once. change() fires vcs.switch and nothing waits for it. In a large repository git needs seconds. The session is created and the prompt sent meanwhile: either the agent reads the old branch while files change under it, or the engine sees a running session and refuses the switch ("An agent is still running in this checkout"), and the run goes on in the old branch. With "New worktree…" picked after the branch, the worktree is made from the old HEAD. No chip shows that a switch is under way.

Fix: Keep the running switch as pending state in createStartFrom: show it on the chip and hold Send (through `needs`) until it is done. After a failed switch leave the message in the composer.

## 78. An account without a name shows its email address in the sidebar row and in the account popover

later · U31B · packages/app/src/signature/sidebar/footer/account.ts:54

An account that has no name (a sign-in saved before names were stored and not refreshed yet, or a Vector account without one). accountChip's label is then the email (vector-account.ts:88), so the full address is always readable in the sidebar row, in its tooltip and accessible name, and again at the head of the new popover, for example while sharing the screen. The rule is no email address on screen. The status files keep it on purpose only for the Account page (u38b.md), not here. Today's sidebar does the same, so this is a rule the new design misses, not a regression.

Fix: In accountRow, without status.name use neutral words such as "Your account", with no email in the title or label. Leave accountChip as it is for the old shell.

## 79. Pressing Enter twice while a new worktree is made creates two worktrees and an empty second session

should-fix · U14 · packages/app/src/components/prompt-input/submit.ts:1297

"New worktree…" chosen, Enter, and Enter again because nothing changes yet (a slow disk or a remote server). The text is cleared only after the session exists and handleSubmit has no in-flight check, so the second Enter runs worktree.create again. The first send turns the draft into its session. The second creates another session and then tabs.draft(draftID) (line 1367) throws "Draft not found": an unhandled error, an empty session in the sidebar and a worktree nobody uses. Today's code has the same gap, but its production build never offers a new worktree, so the wait is much shorter there.

Fix: Hold a per-draft "first send under way" flag from the start of handleSubmit until the session exists or the send fails, ignore further submits and show Send as busy. Read the worktree choice once at the start, and move onNewSessionWorktreeReset to after session.create succeeded (the same change as for the failed-create finding).

## 80. More > Getting started counts differently from the card and the checklist it opens

later · U31B · packages/app/src/signature/more/getting-started.more.ts:13

First run with a model connected and a repository open, before the first task. The card on New session says 2 of 3 done, and the checklist that this row opens also marks two steps done (layout-new.tsx:3439 counts a connected model). The More row says "1/3" with a smaller ring and tooltip, because it counts flags.providerVerified. That flag is only set together with taskCompleted, after the first finished task, so the row can never show 2/3 on the way: it goes from 1/3 straight to gone.

Fix: Use ctx.bridge.gettingStarted.done(), which the bridge already offers, instead of counting again in this file.

## 82. A path of another user is shortened wrongly with "~"

later · U14 · packages/app/src/signature/composer/where-chips.tsx:79

The home folder's name (sam) is the start of another folder's name (samuel), and the repository is in samuel/app. homePath tests path.startsWith(home) without a separator, so the project chip's tooltip, the picker's rows and step 2 of the setup card show "~uel/app", a folder that does not exist.

Fix: Shorten only when the path equals home or continues with "/" or "\" right after it.

## 83. Windows: zooming in the browser's own window raises an error in the main process

should-fix · U20 · packages/desktop/src/main/windows.ts:129

Windows, new design, Browser > Open in a window. createBrowserWindow makes a normal framed window without titleBarOverlay but calls wireZoom (line 304). Pinch zoom is off by default, so Ctrl+mouse wheel there reaches zoom-changed > updateZoom > updateTitlebar > win.setTitleBarOverlay. Electron throws "Titlebar overlay is not enabled" for such a window (Electron behaviour from knowledge, not run). Nothing catches it in main, so Electron shows its JavaScript error box on each notch. Ctrl + plus also stops after one step, because set-zoom-factor zooms and then rejects.

Fix: Keep a WeakSet of the windows created with an overlay (createMainWindow) and return early in updateTitlebar for any other. That also covers the hidden helper windows in setPinchZoomEnabled's loop and set-titlebar, which rejects at every load of the browser window.

## 84. Private page: Vector's open_tab takes the page away while the user types in it

should-fix · U20 · packages/desktop/src/main/browser-agent.ts:1108

Vector drives; the user sets the page to Private and starts signing in on it. The run is not stopped, and PAGE_PRIVATE tells Vector to "work in another tab". Its open_tab is allowed (BESIDE_PRIVATE) and calls activate > place, which moves the private view to the hidden park window under the user's hands and shows Vector's new tab at the same spot. Vector's next type or press calls contents.focus() (lines 1222, 1263, 1321), so the keyboard is now in Vector's page. Keys the user is still typing, such as a password, can land there, where Vector may read the field and take screenshots.

Fix: Treat switchTab the same way as openTab: while the shown tab is private, the agent's tab change must not alter what the panel shows or where the focus is.

## 85. In the full view every toast of the main window is hidden under the page

should-fix · U20 · packages/app/src/signature/screens/browser/browser-pane.tsx:172

Desktop, Browser in full view. The native page fills the stage down to the window's bottom edge (the Steps drawer is not drawn there). The toast region stands bottom centre of that stage, 16 px up, so the page paints over it. The pane hides the page for popovers only (look() matches data-popper-positioner), not for toasts. Press Give back, Stop, the Shared switch or Take a screenshot and let it fail: controller.failed() (controller.ts:238) shows its only message where nobody can see it, so the button seems to do nothing. Error toasts from the sidebar, which stays usable, are lost the same way.

Fix: Hide or shorten the page while a toast lies over it, for example by letting look() match toasts too. Sending them to the chat card does not work yet: the card's own toast region stands outside its 380 px page (see missed).

## 86. Second copies of the app play every sound again

should-fix · U20 · packages/app/src/context/notification.tsx:351

Default sounds on. Open the Browser's full view, or its own window. That is a second copy of the whole app, with its own NotificationProvider and useAskNotificationAlerts. When any session finishes, fails or asks for permission, the main window and the copy each call playSoundById (notification.tsx:351 and 406, ask-notifications.ts:57). The user hears the sound twice, slightly apart, and three times with the full view of one task and another task's own window open. The system notification is guarded for this (renderer/index.tsx:311, "The main window says it once") and phone alerts are deduplicated in main, but the sounds are not.

Fix: Skip playSoundById for alerts when platform.surface is set, in notification.tsx and ask-notifications.ts, as platform.notify already does. Add a test with a surface platform.

## 87. In the desktop chat card, Review and Open diff do nothing

should-fix · U20 · packages/app/src/signature/screens/browser/browser-stage.tsx:113

Desktop, full view, and Vector edited files in this turn. The card shows the edited-files row with Review and "Open diff" (diff-summary-row.tsx:83 and 124). Both call openReviewPanel (session.tsx:638), which opens this copy's side panel. The card is 380 px wide, so SessionSidePanel is not mounted, ChatCard's effect closes the panel again at once, and this copy never saves its layout. Nothing happens anywhere. The sources and report buttons of a Deep research card dispatch OPEN_SOURCES, which only that unmounted panel hears. In a web build the same click ends the full view and shows Changes. u21.md does not list these.

Fix: Add a BrowserAct such as { do: "panel", id } and send it from the card when its side panel is asked to open, with OPEN_SOURCES' detail. The main window then leaves the full view and opens that pane.

## 88. The chat card never hears the desktop's status messages

later · U20 · packages/desktop/src/main/trusted-broadcast.ts:19

Full view open, computer use turned on. Vector starts using an app, pauses, or finishes. broadcastComputerState goes through broadcastToTrustedWindows, which sends to BrowserWindow.webContents only. The card is a WebContentsView (browser-window.ts addCard), so computer-state-changed never reaches it. The card keeps the state it read once when it loaded: its working line and live row (session-composer-region.tsx, message-timeline.tsx:758 and 998) miss the run, or keep saying the computer is in use after it ended. engine-exited, remote-changed, vault-changed and zoom-factor-changed miss the card in the same way.

Fix: Give the broadcasts one shared list of targets: all ordinary windows plus the live chat cards' web contents, exported from browser-window.ts. Keep the trusted-address check on each.

## 89. A crashed chat card stays blank over the page

later · U20 · packages/desktop/src/main/browser-window.ts:125

Full view on the desktop. The card's renderer crashes or runs out of memory (a very long transcript is loaded twice in this mode). addCard and loadSurface register no render-process-gone handler for the card's web contents; watch() listens only to the window's own page. The card stays as an empty rounded box above the page. The main window's conversation column waits invisible under it, so the user cannot read the chat, answer a permission question or type until they think of leaving the full view.

Fix: On render-process-gone of the card, drop it and add it again once at the same bounds. If it goes again soon, tell the main window to leave the full view.

## 90. A site set to Blocked can still be asked about under Vector Local

later · U37 · packages/engine/src/tool/browser.ts:774

Settings > Browser: https://example.com is Blocked, New sites is Ask, Vector Local is on. The conversation read a web page, then Vector opens a new address on example.com. The ask's pattern is then "after-web https://example.com/..." instead of the site's origin. The deny rule that the new page writes is the exact origin, which that pattern does not match (permission/index.ts:59), so the rule falls to "*" and the user is asked. One click on Allow opens a site the page calls Blocked. The engine line is older; the Blocked choice that promises more is new. Only a deny on "*" still holds.

Fix: Before the after-web ask, evaluate browser_external for the plain origin and refuse when it is deny. Keep asking in every other case.

## 91. High contrast mode does nothing in the new design

should-fix · U31B · packages/ui/src/signature/bridge.css:6

Settings > Accessibility > High contrast on, switch on. packages/app/src/vector-premium.css:106 raises only --vx-*, --text-*, --border-* and --v2-*. No Signature file knows data-vector-high-contrast: sidebar, header, composer, menus and Settings keep --vxs-text-3 #95929c, 7-12% white lines and 38% white icons. bridge.css also points --text-* and --v2-* on the stage back to --vxs-*, so chat text and diffs, which today's app raises to at least 7:1, fall back too. The switch in Settings still works and saves, but changes nothing in these places. A person who relies on it loses it on January 1. No status file names it.

Fix: In tokens.css add html[data-shell="signature"][data-vector-high-contrast="true"] with the values the design already gives in specs/1-concept.md 8.3 (text-row #ECEBEF, text-2 #C8C6CE, text-3 #AFACB6, hairline .22, strong .30, selected row .14). Raise them further where high-contrast.test.ts asks for 7:1 and 3:1. The bridge then carries them on.

## 92. During a browser run every single step is read out, twice in the full view

later · U20 · packages/app/src/signature/screens/browser/browser-pane.tsx:738

Vector uses the browser for 40 steps. The hidden role="status" holds browser.who(), which contains the last step's name and the text being typed (controller.ts:162-183), so it changes with every action and is announced each time. In the full view run-view.tsx:131-147 adds a second role="status" pill, rebuilt for every step. The minimized card repeats it (run-card.tsx:196). A screen reader user hears dozens of sentences and cannot read the chat meanwhile. Today's preview panel has no live region.

Fix: Use the phase words of row 1 (vxs.browser.run.*) in the hidden status at line 738. Take role=status off the step pill while its tone is driving, and off the minimized card's label.

## 93. The working line is a live region that changes every second

should-fix · U57 · packages/app/src/pages/session/composer/session-working-status.tsx:64

A turn runs for five minutes. The line "1m 12s · 14.2K tokens · 2 running tasks" sits in role="status" aria-live="polite" and its seconds are set every 1000 ms. The new design puts exactly this element inside SignatureWorkLine (session-composer-region.tsx:120). A screen reader therefore gets a new sentence each second for the whole turn. Today's app does the same, so this is not a regression, but the new shell takes it over unchanged.

Fix: Take role="status" off the ticking text. Announce only the start, a changed phrase or a changed task count from a separate sr-only status without seconds and tokens.

## 94. A command waiting for permission is never announced to someone who has a draft

should-fix · U57 · packages/app/src/signature/composer/docks.tsx:51

The user types a follow-up while Vector works. A command ask appears. The dock takes the focus only when the editor is empty; with a draft it deliberately leaves the focus where it is. The section has only an aria-label, no role="alert" or status. The header's status still says "Agent working", because sessionActivity knows only testing, working and ready. A screen reader user hears nothing, and the turn stands still until they find the dock by chance.

Fix: Put one visually hidden role=alert in session-composer-region.tsx for every permission ask, so SessionPermissionDock (edit, web, browser asks) is covered too; it never takes the focus. Leave the question dock as it is.

## 95. After closing a dialog opened with dialog.show the keyboard is nowhere

should-fix · U31B · packages/ui/src/context/dialog.tsx:176

Tab to the ring chip, Enter, Escape: the focus ends on the page body. show() mounts without restoreFocus (only push() has it) and there is no trigger. new-session-page.tsx:146-165 repairs this for its own page and says why. Without a repair: composer/ring-chip.tsx:63, where-chips.tsx:140, settings/pages/providers.page.tsx:255,263,290, sidebar/menus/view.tsx:116, sidebar/menus/hosts.tsx:110, screens/tasks/index.tsx:88,136, tasks/cloud-cards.tsx:271, screens/artifacts/from-chat.tsx:66, screens/commands/hands-setup.tsx:36. A screen reader starts again at the top of the page. Today's app has the same gap.

Fix: Move the restore of new-session-page.tsx (remember the last focus outside dialogs, give it back when dialog.active ends) into frame/frame-root.tsx, with the composer as the fallback. Then remove the copy.

## 96. Pressing a control that removes itself drops the focus to the page body

later · U57 · packages/app/src/signature/sidebar/top/chrome-row.tsx:26

With the keyboard, Hide sidebar removes the whole sidebar and with it the pressed button; nothing takes the focus. Same at sidebar/rail.tsx:30 and frame/hidden-chrome.tsx:32 (Show sidebar), session/panel-host.tsx:99 (close a panel chip), screens/browser/run-card.tsx:118,217 (minimize and open the chat card: the pane's own repair listens only inside its section), settings/pages/general.page.tsx:172,183 and browser.page.tsx:246,256 (both answers of the inline question), browser.page.tsx:329 (Remove site), composer/box.tsx:93 (mic replaced by the dictation pill). A screen reader loses its place each time.

Fix: Focus the control that takes its place: Show or Hide sidebar, the neighbouring tab, the card's other button, the button that opened the question, Stop dictation. One small shared helper that runs after the redraw is enough.

## 97. The @ list never says which row is active

should-fix · U43A · packages/app/src/components/prompt-input.tsx:2431

Type @ and press Arrow down. The editor sets aria-controls and aria-expanded for both lists, but aria-activedescendant only when store.popover is "slash". The @ options in signature/composer/popover.tsx:130 have no id either, and the hidden "no results" status (2461) also exists only for "/". A screen reader user hears that a list is open, then nothing while moving, and Enter inserts a file they never heard named. The / list beside it works. Today's app announces neither list, so this is not a regression.

Fix: Give the @ options ids and tabIndex -1 as the / rows have, set aria-activedescendant from the active @ key, and use the hidden status for "no results" there too.

## 98. In the repository and branch pickers Enter takes a row that is not announced, in one case not even marked

should-fix · U14 · packages/app/src/signature/composer/where-chips.tsx:290

Repository picker: type "api" and press Enter. The first match is chosen, but no row is marked as the one Enter will take, by colour or by role. With two repositories of similar names the wrong one is picked. Branch popover (header/branch-popover.tsx:170-215): arrows move a data-active colour while the focus stays in the search field, without combobox, listbox or aria-activedescendant. A screen reader user hears nothing while moving, and Enter switches the branch of the working folder.

Fix: In ProjectPickerChip use the controller's existing active(), moveActive() and activeProject(): draw the active row, start on the selected repository, and let Enter take activeProject(). Then add combobox and aria-activedescendant to both fields.

## 99. Signature menus and popovers are never limited to the window: the repository picker's search field ends up off screen when zoomed

later · U57 · packages/app/src/signature/composer/chips.css:301

New session with ten or more repositories, a 900 px high window at 200% zoom (450 CSS px). The picker is fixed at up to 420 px, opens above a chip at about y=330 and flips nowhere, because below there is even less room. Its top 90 px, with the search field that has the focus and the first repository, lie above the window and cannot be scrolled to. No Signature rule uses --kb-popper-content-available-height, and menu.css sets no max-height or overflow. The branch popover (header/header.css:335, 320 px list plus search and Create) loses its last row the same way. Worked out from the CSS, not measured.

Fix: In recipes/menu.css give menu and popover max-height: var(--kb-popper-content-available-height) and overflow-y: auto. In chips.css:301 and for the branch popover use min(420px, that variable), so only the inner list scrolls.

## 101. Composer tooltips open only for the pointer, also where they carry the only explanation

later · U57 · packages/ui/src/signature/recipes/tooltip.tsx:64

Tab to a composer control: no tooltip appears. The Kobalte trigger is a span around the button and listens to focus, which does not bubble; aria-describedby also lands on that span, so the button is not described. Lost for keyboard and screen reader: why Send is off ("Choose a repository to send"), the full path on the repository chip, shortcuts on the chips, and the research cap, which is a plain span that cannot be focused (composer/box-rows.tsx:225). The header's usage button uses the button itself as trigger and works. Today's tooltips have the same limit.

Fix: Open on focusin when the target matches :focus-visible, and give the cap pill an sr-only explanation. Send needs nothing: a disabled button cannot take the focus.

## 102. Arrow keys on the panel tabs get stuck at Browser

later · U57 · packages/app/src/signature/session/panel-host.tsx:196

Changes, Browser and Artifacts are open. Focus Changes, press Arrow right: it selects as it goes, so Browser opens. browser.css:28 then hides the strip, and browser-pane.tsx:121 moves the focus to the browser's own page tabs. The next Arrow right walks pages, not panes; Artifacts is reachable only with End, a shortcut or the Panels menu. Walking past Browser also starts the pane without the user wanting it.

Fix: Let the arrows only move the focus and let Enter or Space select (manual tab list), or skip panes that hide the strip while roving.

## 103. Attached pictures and comment chips open only with the mouse

later · U43A · packages/app/src/signature/composer/box-rows.tsx:58

Attach a screenshot, then use only the keyboard. The picture is a div with role="img" and onClick, so there is no way to look at it in full size before sending; only its remove button can be reached. The file and comment chip (box-rows.tsx:114) is a div with onClick that jumps to the comment, again without focus or role. Today's app has the same two places.

Fix: Make the picture a button named "Open <file name>", and the chip's file part a button named "Go to comment in <file name>", beside the existing remove buttons.

## 104. Colour pairs under 4.5:1 (text) and 3:1 (controls), from the tokens

later · U31B · packages/ui/src/signature/tokens.css:101

Dark set only. Text: --vxs-avatar-text on --vxs-avatar 3.54; --vxs-tile-letter on teal 4.03 and ochre 4.30; --vxs-text-3 for the count in the Panels menu (panel-host.css:155) on a hovered row 4.12, on the keyboard row 3.62. Controls: keyboard row --vxs-row-selected on --vxs-menu 1.30, and it is the only sign of the focus (recipes/menu.css:99); field focus border rgba(182,159,247,.45) 2.2 to 2.6, while settings.css:114 and account.page.css:503 also switch off the general focus ring; the branch search (header.css:36) shows no focus but the caret; field edge --vxs-hairline 1.2; switch off track 1.46.

Fix: Change panel-host.css:155 to --vxs-text-2 now, since the design's own rule asks for it. Take the board colours (avatar, tiles, field focus, keyboard row) to the designer.

## 105. The status legend in the View menu cannot be read with a keyboard or screen reader

later · U57 · packages/app/src/signature/sidebar/menus/view.tsx:91

Open View, move to the legend row, press Arrow right. A submenu opens whose rows are VxsMenuInfoRow, which cannot take the focus. The arrows do nothing, and a screen reader announces an empty menu, so the meaning of the sidebar's marks is available only to people who see it.

Fix: Tie the rows' text to the submenu with aria-describedby on its surface, or make the rows focusable disabled menu items, so opening the submenu reads the list.

## 106. Connect and Disconnect on the Providers page do not say which provider

later · U37 · packages/app/src/signature/settings/pages/providers.page.tsx:203

Tab through Settings > Providers with three connected and four popular providers. A screen reader says "Disconnect, button" three times and "Connect, button" four times (line 255). Disconnect acts at once on whichever row has the focus. The Browser page beside it names every site in its controls. Today's page has the same names.

Fix: Add an aria-label with the provider's name, for example "Disconnect <name>", as browser.page.tsx does for sites.

## 107. A half-typed line comment loses the focus whenever Vector writes any file

should-fix · U31B · packages/session-ui/src/components/file.tsx:1149-1158

In today's design too. The diff viewer redraws with an empty list of line annotations each time the changes refresh. The draft comment's box is taken out and put back, so it loses the focus. The next letters go to the message box, and Enter sends them as a chat message.

Fix: Do not pass an empty list to a viewer that is kept: leave the key out, or pass the current annotations, when the file's diff and options are unchanged. Together with 69.

## 108. With "New worktree…" chosen, a second Enter can run the prompt in the person's own checkout

must-fix · U14 · packages/app/src/components/prompt-input/submit.ts:1291-1367

A second Enter after worktree.create returned but before the first session.create answers: the choice is already cleared, so the second submit reads "main", creates its session in the local checkout and sends the prompt there. The first submit then fails with "Draft not found".

Fix: One change with 74 and 79: read the choice once, block further submits while the first is under way, and reset only after the session exists.

## 109. Toasts in the desktop chat card and in the browser's own window are drawn outside the page

should-fix · U20 · packages/app/src/signature/frame/frame-root.tsx:60

The card is a full copy of the app and keeps the saved sidebar width (383 px) as the toast's left edge, but its page is 380 px wide. Together with 85 no toast is visible anywhere in the full view.

Fix: Set --vxs-toast-left to 0 when a surface is set, and give the own window the same treatment as the full view.

## 110. The new design ignores the system's own contrast setting

later · U31B · packages/ui/src/signature/tokens.css

specs/1-concept.md 8.3 asks for a prefers-contrast: more block. No Signature file has one.

Fix: The same values as the High contrast switch, with 91.
