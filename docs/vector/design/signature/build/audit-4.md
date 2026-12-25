# Audit 4: the editor, automations, eight Settings pages, the search palette, and how all parts meet

Read on 23 December at 30591214d by four agents that built none of it, each checked by a second one. By reading; nothing was run in a browser, on macOS or on Windows unless it says so. Numbers go on from audit-3.md (111 was found by U14). The severity is the checker's. Points the checkers added themselves are 153 to 158.

The unit named is the one that fixes it, not always the one that built it.

## 112. When Vector edits above the caret, the user's next letters go into another line and are saved there

must-fix · U34B · packages/app/src/components/monaco-code-editor.tsx:838-848

Switch on. The user types in a.ts at line 50, pauses a second (the text is saved), and keeps the focus in the code. The agent adds three import lines at the top of the same file. The text counts as untouched, so applyExternal replaces the whole file and then puts the old selections back by line and column. The caret is still at line 50, but that is now the code that stood at line 47. The user goes on typing. The letters land three lines above their own code and are written to disk by themselves. Before U34B a focused editor kept its old text, so this is new. The test only uses a one-line file, where it cannot show. Read from the code, not run in a browser.

Checked: Read, not run. Once the text is saved, `given` equals the model, so the text counts as untouched. applyExternal then replaces the full range and setSelections(kept) puts the caret back on the same line number, whatever moved above it. The next letters go through onChange into the save queue and are written after 650 ms. main only did this on a reveal. The status file does not name it.

Fix: Replace only the span that differs (common start and end, as typingPlan already works out) instead of getFullModelRange, and do not restore the selections. Monaco then moves the caret, selections and marks with the text. Test: caret on line 5, insert two lines at the top from outside, type, check the line.

## 113. Following the agent swaps the file under the user's hands while they type

must-fix · U34B · packages/app/src/pages/session/session-side-panel.tsx:2153-2167

Following is on by default. The user types in a.ts while the agent starts an edit in b.ts. The effect only checks saving(), so it calls openFile(b.ts). If b.ts was loaded before, the same Monaco editor gets the other model and keeps the focus. The rest of the word goes into b.ts, the file the agent is writing, and is saved there. If b.ts was not loaded, the editor is taken away while it loads, the focus falls to the page, and the letters go to the message box, or into the shell when a terminal is open. It repeats with every edit call. Today's app has the same effect, but there typed letters did not reach the file reliably. Read from the code.

Checked: The effect checks only followAgent (default on), saving() and followedWorkspace. Monaco's setModel gives the focus back, so letters land in b.ts. It is worse than reported: a letter typed there before the agent's write makes a conflict, and the next key decides for the draft. The saver then writes the old text plus stray letters over the agent's edit. Traced in file-saver.ts, not run in a browser.

Fix: Do not switch files while the code has the focus and a key was typed in the last few seconds, or the open file has unsaved text. Show the agent's file in the header's Following text as a button that goes there, and switch once the user has stopped or left the code.

## 114. Switching between Agent and Editor with a terminal open puts the keyboard into the shell

should-fix · U34B · packages/app/src/pages/session.tsx:610 (and 2461, 2513); packages/app/src/pages/session/terminal-panel.tsx:124-133

Switch on, terminal open. The user writes in the message box and presses Editor. terminalInColumn turns false, so the TerminalPanel in the chat column is destroyed and a new one is made under the stage. A new panel focuses its terminal on mount, then again after 120 and 240 ms, and Terminal has autoFocus. The user types on beside the editor: the words go into the shell and Enter runs them. Back to Vector Agent does the same: focusNext(messageBox) gives up because the terminal already has the focus. Changing the Browser's full view moves the panel too. In today's app the panel is mounted once and never takes the focus here. Read from the code.

Checked: terminalInColumn flips, so one TerminalPanel is destroyed and another mounts already open. Its focus effect is not deferred and quiet() is undefined on a fresh mount, so it focuses at once, then after 120 and 240 ms, and autoFocus follows. main mounts the panel once. Not must: nothing is lost, the caret visibly sits in the terminal, and it takes an open terminal plus a mode switch.

Fix: A panel that mounts already open because it changed places must not take the focus, unless the terminal had it before the move. Pass that on to both the focus effect and autoFocus. Test: terminal open, focus the message box, toggle Editor and back, the message box still has the focus.

## 115. Undoing your own text after "Workspace file changed" deletes the other side's change

should-fix · U34B · packages/app/src/pages/session/file-saver.ts:178-190

The file holds A. The user types, giving A1. Before it is saved the agent writes B. The toast says Vector kept both. The user prefers the agent's version and presses Ctrl+Z until their text is gone. typed() takes that as a decision for the draft: base becomes B, draft is A, and A is written over B. I ran the module: disk B, then "write A", with no further notice. The status file says the next key decides for the draft. It does not say that undo destroys the other text, or that there is no way to take the version on disk. Closing and reopening the editor keeps the draft, and only an app restart drops it.

Checked: Traced: typed() with an open conflict sets base to B and draft to A, then save finds the disk equal to base and writes A. The status file names the rule that the next key decides for the draft, but not that undo wipes the other version. Closing the tab or the editor keeps the draft, so nothing in the editor brings B back. It needs an outside write while text is unsaved, so it is not frequent.

Fix: The proposed check works only when one undo step gets back to the old text, because the first undo key already clears the conflict. Keep the old base and the disk's text in the entry until the draft is really saved, and take the disk's text when the draft returns to that base. The toast action "Use the version on disk" is the reliable part; let it restore the kept text.

## 116. The editor follows any session at work in the same repository, not this chat's

should-fix · U34B · packages/app/src/pages/session/session-side-panel.tsx:2153 (used by 2131 and 2912-2921)

Two sessions run in the same checkout. The code editor of session A is open. Session B's agent edits z.ts. The follow store takes every edit event of the directory and the effect does not look at the session, so A's editor opens z.ts, scrolls to B's change, and the header says "Following build" beside A's conversation. With both running, the editor jumps between the two agents' files. The toast a few lines below (4622-4627) has exactly this check, with the comment that another tab's session in the same directory is not this chat's. Today's editor does the same.

Checked: createAgentFollow listens to every event of the directory without a session filter, and the effect at 2153 does not look at target.sessionID. The offer-to-watch toast in the same file does filter by lineage, with a comment giving this very reason. Sessions share the local checkout by default, so it can happen.

Fix: Use the toast's rule: act on a target only when sessionLineage(target.sessionID ?? target.agentId, sessionParent) includes the open session, both in the effect and in what the header and the Live agents row name. Other sessions' marks and carets in a file can stay.

## 117. The editor's Search tab never finds more than ten lines, and does not say so

should-fix · U34B · packages/engine/src/server/routes/instance/httpapi/handlers/file.ts:54; packages/app/src/signature/screens/session-tools/explorer.tsx:28

Open the editor, choose Search, type a word that stands in 60 places, such as "useLanguage". The server's /find stops at 10 matches in all, and ripgrep returns whichever ten come first. The panel lists ten lines, often from one or two files, and nothing more. Its own note "more than 200" can never appear because the answer has no more than ten. The user takes the list for complete and misses the other 50 places, for example before renaming something by hand. The tests use a fake answer, so they do not see it. The tab is new with this unit, and nothing else in the app calls find.text.

Checked: findText passes limit: 10 to ripgrep.grep, which cuts the whole result, not each file. The handler drops the information that it was cut. The panel says there are more only above 200, which can never happen. This is the only caller of find.text in the app. The status file does not mention the limit.

Fix: Add an optional limit to /find as proposed. The app calls it through @vectordevai/sdk/v2, so also regenerate the JavaScript SDK with ./packages/sdk/js/script/build.ts; generating packages/client alone does not reach the app. Until then show "First 10 results" when ten come back.

## 118. In the editor, picking a file by name in the palette closes the editor

should-fix · U43A · packages/app/src/pages/session/use-session-commands.tsx:194-201; hint in packages/app/src/signature/i18n/editor.ts:56

Switch on, a session without changes, editor open. The page says "Open a file to begin. Pick a file in the Explorer, or press Ctrl+K to search." The user presses it, types a name and Enter. The palette's open() makes a file tab in the side panel and sets it active, so the active tab is no longer "codespace": the editor and its open tabs go away and the file shows in the read-only viewer. Opening the editor again starts with nothing open. Today's editor has two "Search files" buttons (session-side-panel.tsx:3041 and 3128) that open the chosen file in the editor. The new editor has no way to do that.

Checked: registerSessionFiles.open opens a file tab and sets it active. The codespace slot is drawn only while the active tab is "codespace", so the workbench unmounts, and its open files are local signals that go with it. The empty editor's own hint names this key. main's editor has two search buttons that open the file inside the editor. The status file leaves file pickers to the palette but does not mention this result.

Fix: When the active tab is "codespace", let registerSessionFiles' open hand the path to the editor (the workbench registers its own openFile while mounted) and leave the tabs alone. Test: empty editor, Ctrl+K, a name, Enter, the file is open in the editor.

## 119. One file that cannot be saved brings a new error toast at every pause of the caret, in every file

should-fix · U34B · packages/app/src/pages/session/file-saver.ts:222; packages/app/src/pages/session/session-side-panel.tsx:2966

The user types a letter by mistake in a file they may not write (owned by root, or locked on Windows), or the server is unreachable. The save fails with "Could not save edit". Monaco asks for quick fixes 250 ms after every caret move on code, and that calls syncFile, which is saveAll(). It tries the failed file again each time and raises a new toast each time. It goes on when the user reads another file and after they close the file's tab, because the entry stays in the saver. I ran saveAll() four times on such a file: four more error toasts. Only undoing the letter ends it, and nothing says so. Today's editor failed silently on this path.

Checked: Monaco 0.55.1 asks for code actions 250 ms after each caret move on code. The provider first awaits syncFile, which is saveAll(). Every unsaved entry without a conflict is tried again, and each failure calls failed(), which shows a new toast; showToast does not merge equal ones. The client throws on errors. Closing the tab leaves the entry in the saver, so it goes on in other files.

Fix: After a failed save, do not retry from saveAll until something changed: remember the failed text and skip it, retry on the next key, on an explicit save, or when the connection returns. Report the same file and error once. In syncFile save only the file asked about, and all of them only for a rename.

## 120. Escape in the code closes the whole editor, or never closes it, depending on hidden parts of Monaco

later · U34B · packages/app/src/pages/session/session-side-panel.tsx:4775-4806

Monaco types through a plain element with role="textbox", so the check for contentEditable or textarea does not see it. The listener runs first, in the capture phase. While the language server has not answered yet, or in an agent's read-only copy, the user selects text or has several carets and presses Escape: the whole editor closes instead of the selection. After the first quick-fix answer Monaco leaves its hidden light bulb (role="listbox", lightBulbWidget.js:78) in the page. The guard then finds a "listbox" for good, so Escape on the Explorer or a tab does nothing, although the test for an empty editor expects it to close. U33 fixed the same blind spot in session.tsx and command.tsx, not here. Today's app has it too.

Checked: Both halves hold: the field is no textarea, and the hidden light bulb keeps role="listbox" in the page. But the bulb is made after the first answer, also an empty or cancelled one, so in an editable file the editor can close only in the first moments. What stays is Escape in a read-only copy closing the editor, and Escape on the Explorer doing nothing. main behaves the same.

Fix: Under the switch, leave Escape to Monaco when the target is inside .monaco-editor (or any [role="textbox"] in the panel). In the guard, ignore listboxes and dialogs inside .monaco-editor. Test both: Escape in the code keeps the editor, Escape on an Explorer row with a file open closes it.

## 121. Windows: a rename throws away unsaved text, because the guard looks for the file under another name

later · U34B · packages/app/src/pages/session/session-side-panel.tsx:2760-2766, used at 2969-2971

Repository C:\repo. The user has text in a.ts that conflicts with the agent's version, or that could not be saved, and presses F2 on a name in it. Monaco's fsPath gives "c:\repo\a.ts" with a small drive letter (uri.js:494). workspacePath compares with "C:/repo/" by case, does not match, and returns the absolute path. unsaved() finds no entry under it and answers false. matchDisk then sets the model to the text on disk: the user's text is gone, with its undo history, and the change counts as typed. On Mac and Linux the rename is refused with a message. The new text is also saved through a second queue under the absolute name. Read from the code; not tried on Windows.

Checked: uriToFsPath lowers the drive letter and workspacePath compares by case, so unsaved() looks up an unknown name and answers false; matchDisk then sets the disk's text. But rename saves everything first, so only text in conflict or text that failed to save is at risk, in a file the rename touches, on Windows. That is rare. Read, not tried on Windows.

Fix: file.normalize() ignores the case of the root but keeps backslashes, so C:\repo\src\a.ts becomes src\a.ts while Changes and Search say src/a.ts. Turn backslashes into slashes as well, and use that one form for every saver path and key. Test a file in a folder, not only one at the root.

## 122. Going back to the tab of an image says "Could not save edit", though nothing was edited

later · U34B · packages/app/src/pages/session/session-side-panel.tsx:2406 with 2361 and 2389

Open logo.png in the editor, open another file, click the logo's tab again. Choosing a tab calls saver.check(), which reads the disk. The server answers "binary", read() throws "logo.png is not a text file.", and the queue reports every error through failed: a red toast "Could not save edit". I ran the module: the first visit is quiet, the second raises the toast. The same words appear when any tab is chosen while the server cannot be reached, and when a tool rewrites the open image. The user looks for an edit that was lost and there is none. That the picture itself is not drawn yet is known (U56.14).

Checked: /file/content answers type "binary", diskFile.read throws, and enqueue sends every error to failed(), whose words are always "Could not save edit". On the first visit no entry exists yet, so check() returns quietly; choosing the tab again runs it. Nothing is lost, and image files are not usefully shown in this editor yet (U56.14), so few will meet it.

Fix: Report a failed read in check() separately from a failed write: stay silent when the entry has no unsaved text. Do not give binary files to the saver at all, and open them read-only in Monaco.

## 123. Pasted text can end the terminal's paste mode and run by itself

should-fix · U34B · packages/app/src/components/terminal.tsx:116

A web page puts hidden characters into what the user copies: a harmless-looking command, then ESC[201~, then a line break and a second command. handlePaste passes the text to ghostty-web's paste(), which only puts ESC[200~ and ESC[201~ around it (ghostty-web.js:2853) and does not clean what is inside. The shell takes the hidden ESC[201~ as the end of the paste and runs the rest, although the paste mode exists so that nothing runs before the user presses Enter. Today's app has the same gap, so it is no fault of this unit, but this unit owns the terminals. Read from the code of both, not tried in a shell.

Checked: handlePaste passes the clipboard text unchanged, and ghostty-web's paste() (line 2853) only wraps it in ESC[200~ and ESC[201~. An ESC[201~ inside ends the paste for the shell, and what follows runs. main has the same gap, so it is no regression, and it needs a hostile page. But the result is a command run without Enter, so I would not leave it for later. Not tried in a shell.

Fix: Before term.paste, replace every ESC (and the C1 character U+009B) in the text with a visible sign, and turn CRLF and LF into CR, as other terminals do. This is a safety fix for both designs, so list it in the status file.

## 124. Editing a file that starts with a byte order mark removes the mark

later · U34B · packages/engine/src/server/routes/instance/httpapi/handlers/file.ts:140; packages/app/src/pages/session/session-side-panel.tsx:2359-2366

A PowerShell script or C# file is saved as UTF-8 with a byte order mark. The server's TextDecoder drops the mark without saying so. The user changes one letter in the editor, and the saver compares and writes the text without it. Windows PowerShell 5.1 then reads the file in the old Windows encoding, and every é or ü in its messages breaks. The diff shows a change on line 1 that the user did not make. The saver cannot notice, because both of its reads lack the mark. A rename across files does it to every file it touches. Today's editor does the same.

Checked: new TextDecoder("utf-8", { fatal: true }) drops the mark, and the write route stores the text as it is sent. Both of the saver's reads lack the mark, so it cannot notice. The agent's own edit tool keeps the mark through util/bom.ts, so only the editor loses it. main does the same, and such files are uncommon outside Windows projects.

Fix: Do it in the write route: if the file on disk starts with the mark, write the new text with it, using join and readFile from packages/engine/src/util/bom.ts as the edit tool does. That also covers today's editor. Returning the mark from /file/content would change what every other reader of that route gets.

## 125. The form says "Start a new session each run" but saves the session picked earlier, once that session has been archived or deleted

later · U31A · packages/app/src/signature/screens/automations/form.tsx:414

New automation, tick a repository, pick "Continue: Fix login". While the form is open, archive that session in the sidebar beside it. The archive event takes it off the list, so choice() no longer finds it and the button reads "Start a new session each run". The form's selection still holds its id (use-automation-form.ts:65), so Create saves that id. Every run then writes into the hidden archived session. If the session was deleted, every run fails instead. The card says only "existing session". Today's panel covers the whole window, so this could only happen from another window; now the sidebar is always next to the form.

Checked: The event reducer drops an archived or deleted session, so choice() (form.tsx:414) falls back to "new session". drafts() in use-automation-form.ts:68 still sends the stored id, and neither submit nor scheduler checks it. Nothing in the V2 prompt route refuses an archived session. It is wrong, but needs someone to pick a session and then archive that same one before pressing Create, so rare.

Fix: In signature form.tsx, once sessions are loaded, call form.pickSession(repository, "") for any chosen id no longer in props.sessions. It already resets the folder too, and today's panel stays untouched. Say so in the form's summary line, so the change is not silent.

## 126. A half-written automation is lost without a word on any click in the sidebar, and a suggestion overwrites it

should-fix · U31A · packages/app/src/signature/screens/automations/screen.tsx:66

Write a long task, then click a session in the sidebar to check whether it is the one to continue (or a Live row, a ⌘K result, New session). The place unmounts; coming back shows a closed, empty form. Nothing guards it: there is no useBeforeLeave in the app, and no draft is kept. The screen itself treats these words as worth keeping, since Escape refuses to close a written form and only Cancel may discard it. Clicking a suggestion below the form also replaces task and name at once and sets written to false. Today's panel covers the window, so leaving by accident is not possible there; the suggestion overwrite is as today.

Checked: The leaving half holds: /place/automations unmounts on any navigation, all form state is local, and no leave guard or draft exists. Today's panel is a full-window modal, so this is new. The suggestion half is not a fault: the board spec says clicking fills the form "(today)", and automations.spec.ts:276 deliberately replaces typed words with a suggestion.

Fix: Keep only the first half: hold the draft (task, name, repositories, schedule) in window-wide state until Create or Cancel, and reopen the form with it. Leave the suggestion behaviour as specified and tested.

## 127. With zero data retention on, automations can be created and look scheduled, but every run is refused

should-fix · U31A · packages/app/src/signature/screens/automations/form.tsx:132

Zero data retention is on. The form offers Create, the pill says "Automation created · first run…", and the sidebar shows the next run. The scheduler uses the V2 session API, which answers 403 to every prompt while it is on (server/src/handlers/session.ts:94; desktop test "shows the engine's own 403 message"). The person learns this only from a failed run, perhaps at 2 AM. The scheduler creates the session before the prompt is refused (scheduled-agents.ts:481), so each run also leaves an empty session in the sidebar. The engine limit is known (vectorscope-remaining.md, F1), and today's page is silent too. U43A and U23 closed the cloud ways for this setting; this new page was left out.

Checked: session.ts:94 refuses every V2 prompt while it is on, but session.create is not refused, so each fresh run leaves an empty session. The form never reads the setting. The limit itself is documented (F1, and docs/zdr.astro: refused, "show why in their run status"), and the card does show that reason afterwards. What is missing is any warning before creating.

Fix: Show a clear notice in the form and on the cards while it is on, but do not block Create: the setting may be off by run time, and the form's GitHub Actions way does not use this engine. In the scheduler, avoid opening a session whose prompt will be refused.

## 128. Pause then Resume during a run: the card says "due now" while it works, and a restart runs it a second time

later · U31A · packages/desktop/src/main/scheduled-agents.ts:163

A daily automation is running. Press Pause, see that the run goes on, press Resume. pausedStatus returns "scheduled" for any recurring record, also a running one, and runAt stays in the past. The card then reads "due now" for the rest of the run, and Delete no longer warns that it stops the run. If Vector closes during it, the next start sends the prompt again. I ran it: 1 new prompt after the restart; without Pause and Resume, 0 (marked interrupted). The desktop test at line 1099 expects "running", but its failure is thrown inside the fake request and swallowed. Same code on origin/main.

Checked: Reproduced with the real scheduler: Resume during a daily run gives status "scheduled" with the old runAt; after a restart 1 more prompt is sent, against 0 without Pause and Resume. The unit test's checks throw inside the run and are swallowed. Identical on origin/main. It needs both presses within one run, and the second prompt also needs a quit in that run, so rare.

Fix: Return "running" from pausedStatus for a running record, but also adapt setAllPaused(false) and workState().pausedTasks. Both filter on pausedStatus(...) === "scheduled", so the tray's Resume all would otherwise skip a paused automation that is still running.

## 129. "Open run" looks for the run on the connected server, not on this computer

later · U31A · packages/app/src/signature/screens/automations/screen.tsx:246

The app is connected to another server (the sidebar then shows that server, with "Disconnect" in its View menu). Automations still lists this computer's automations, and one has failed. Open run goes to legacySessionHref(directory, session), which app.tsx turns into a link on server.key, the active server. The scheduler ran the session in this computer's own engine, so the page says the session was not found. The status file names only that the form lists the repositories of Home's server; this button is new and not covered there.

Checked: legacySessionHref carries no server. app.tsx resolves it through legacySessionServer, which returns server.key unless exactly one open tab already holds that session. The scheduler always runs on this computer's own engine, so with a remote server active the link opens the wrong server. The status file covers only the form's repository list. It needs a remote server plus a failed local run.

Fix: Use sessionHref with the key of this computer's own server, the one the scheduler runs on.

## 130. After travelling west, a daily automation runs twice on the same day

later · U31A · packages/desktop/src/main/scheduled-agents.ts:131

"Every day at 9:00 AM" is created in New York, so the next run is stored as 14:00 UTC. The laptop is in Los Angeles the next morning. It runs at 6:00 AM local time. advanceSchedule then takes the next 9:00 AM after that slot, which is the same day, so it runs again at 9:00. I ran this with the real scheduler: 2 prompts on Dec 24. Travelling east makes the first run hours late. The card shows "Every day at 9:00 AM" beside "next in 3h". Same on origin/main.

Checked: Reproduced with the real scheduler under Los Angeles time and a slot saved from New York: prompts at 6:00 and 9:00 AM on Dec 24, then Dec 25 at 9:00. advanceSchedule walks from the old slot to the next local 9:00, which is the same day. No code recomputes runAt when the zone changes. Same on origin/main, and only when travelling.

Fix: Store the time zone offset with runAt. When the offset has changed, recompute pending recurring runs from the rule before the tick picks due ones. Leave one-time runs alone.

## 131. Resuming a one-time automation whose time has passed starts it at once, without a word

later · U31A · packages/desktop/src/main/scheduled-agents.ts:744

A one-time automation for Dec 20, 2:00 AM is paused on Dec 19. On Dec 23 the person presses Resume. setPaused sets it to "scheduled" and keeps the old runAt, so the next tick, at most 20 seconds later, starts the unattended run. I ran it: 1 prompt. The form refuses the same moment with "That time has already passed. Pick a moment in the future.", and the paused card gives no hint that Resume means now. Same engine behaviour on origin/main.

Checked: Reproduced: paused Dec 19, slot Dec 20 2:00 AM, resumed Dec 23; status becomes "scheduled" with the old time and the next tick sends 1 prompt. setPaused moves only recurring records forward. The card does show the past date ("Once on Dec 20…") and then "due now", so there is a small hint, but nothing says Resume means now. Same engine on origin/main.

Fix: For a paused one-time automation whose time is past, show a button that says what it does ("Run now"), or ask before it starts.

## 132. A double click on Pause pauses two automations

later · U31A · packages/app/src/signature/screens/automations/screen.tsx:235

Two active automations, A above B. Double-click Pause on A. The first click pauses A; the scheduler answers within milliseconds and the sorted list moves A to the end, so B's card takes A's exact place. The second click lands on B's Pause. B is paused too and will not run tonight; only the small "Paused" tag shows it. Delete is safe, because it asks first. Read in the code, not tried in a browser. Today's list sorts the same way.

Checked: Read in code, not tried in a browser. togglePause waits only for two quick IPC calls, then sortAutomations moves the paused record to the end and the next card takes its place, so the second click can land on that card's Pause. No guard exists for a second click or a pending toggle. It needs a double click on a single-click button; today's list sorts the same way.

Fix: Ignore the second click of a double click (event.detail > 1), or leave the card in its place until the pointer has left it.

## 133. The header counts finished automations as scheduled

later · U31A · packages/app/src/signature/screens/automations/screen.tsx:56

The only automation is a one-time one that ran yesterday. Its card says "no further runs", and the sidebar row shows no next run. The header says "1 scheduled", because it counts every record. The code already knows better: paused() on line 50 uses standing(), and the words "Nothing scheduled" exist but show only for an empty list. Finished one-time automations stay until deleted, so the number only grows. Today's header counts the same way; today's Home row leaves finished ones out.

Checked: subtitle() counts records().length, while the card of a finished one-time run says "no further runs". The scheduler keeps finished records until deleted, so "1 scheduled" can stand over nothing scheduled. The board's "3 scheduled · 1 paused" shows that paused ones count, but has no finished one, so it does not justify this. Today's header does the same. Cosmetic.

Fix: Count only the records whose standing() is not "done", and use "Nothing scheduled" when none is left.

## 134. Shortcuts: a key freed from one of the new frame's commands stays refused, or its new owner reads Unassigned

should-fix · U38A · packages/app/src/signature/settings/pages/shortcuts.page.tsx:95

`claimed` is built from the frame commands' default keys, never from what the person recorded. (1) Change Toggle sidebar from Cmd+B to another key, then record Cmd+B elsewhere: refused as 'already assigned to Toggle sidebar', though Cmd+B runs nothing. The same goes for New session, Agent|Editor, Live, Search, Back and Forward. (2) Clear Toggle sidebar and give Cmd+B to command X: it is saved and runs (overrideKeymap lets it through), but X's row says Unassigned (line 112), and a third command can take Cmd+B without a warning. (3) The common.goBack and goForward rows say Unassigned although Cmd+[ and Cmd+] work. After Back gets a new key, Cmd+[ stays refused.

Checked: `claimed` (line 95) reads only def.keybind. keysOf() of a changed command is still non-empty, so used() keeps refusing the old default. A cleared one is freed, but the new owner hits line 110 and reads Unassigned, although overrideKeymap runs it. vxs.history.back never looks at common.goBack. One correction: after a change Cmd+B is not idle, the titlebar's hidden home.toggle runs. u41.md does not name this.

Fix: As proposed (claimed and winners from the saved-first rule, `replaces` counted as one command). Also drop home.toggle's mod+b in the new design. Otherwise the corrected page refuses Cmd+B because of a command that has no row.

## 135. Changing a Browser setting stops running background commands without asking

should-fix · U38A · packages/app/src/signature/settings/pages/browser.page.tsx:75

The agent started `npm run dev` as a background command and its turn has ended. The person opens Settings > Browser and sets a site to Blocked, changes New sites, or turns on 'Check changes in the browser' (line 344). updateConfig makes the engine reload every folder, and that reload stops background commands (engine server/global-lifecycle.ts:42 and 68). The dev server dies and the page only says the change was saved. The Agents, Playbooks, Vectorscope and Connected tools pages ask first for this same save ('Changing this setting stops the background commands', subagent-switches.ts:139). Today's app has no such page, so this is new.

Checked: browser.page.tsx lines 75 and 344 call updateConfig directly. The global config handler (global.ts:172) forks disposeAllInstancesAndEmitGlobalDisposed on any change. Running shell jobs do not hold that reload off, by its own comment, so their process tree is stopped. Agents, Playbooks, Vectorscope and Connected tools all ask first with useStopWorkQuestion. u37.md does not mention it.

Fix: Use useRunningWork().currentWork() and useStopWorkQuestion() around both saves on the Browser page, as the Agents page does. Alternatively, let the engine apply permission and browser_check changes without disposing folders.

## 136. Local servers: Stop cannot stop a server once any setting was saved after it started

should-fix · U38A · packages/app/src/signature/settings/pages/browser-servers.tsx:78

Start a dev server from the Browser pane, then save any engine setting, for example a site choice on this same page. The engine drops the folder's services from its map (global-lifecycle.ts:28). The running terminal holds the old services (core pty/hold.ts), so the server keeps running, but a new lookup gets an empty terminal list. Stop now gets 404 from pty.remove. The port still answers, so the page says 'Could not stop' every time. In the Browser pane, Stop forgets the terminal first (use-dev-servers.ts:117), so its button disappears while the server runs on. Read from the code, not run.

Checked: A changed global config invalidates every location. RcMap.invalidate removes the entry but leaves services alive while PtyHold holds a reference, so the terminal survives in services no lookup reaches. pty.remove then builds fresh services and answers 404. The page says it could not stop; the pane forgets the terminal first and terminal.close only logs the error, leaving the server unstoppable from Vector.

Fix: In the engine, keep a folder's terminals reachable across a reload: do not invalidate a location that a running terminal holds, or hand its terminals to the new one. In the pane, forget the terminal only after the removal succeeded.

## 137. Notifications page is blank until vectordev.ai answers, and goes blank again at every plan refresh

should-fix · U38A · packages/app/src/signature/settings/pages/notifications.page.tsx:82

Desktop app, signed in, slow or no connection. `offered()` reads plan() from a createResource inside the shell's Suspense, which has no fallback (shell.tsx:161). The whole page, including the plain desktop notification and sound switches, stays empty until the Codium status call returns or times out. Each onCodiumChange refetch empties it again and drops the focus. This is what audit 1 #19 describes for General, on a page that joined later. `remote.latest` (line 89) has the same first-load effect, for a shorter time. The web build has no vectorAccount, so the browser tests do not show it.

Checked: `offered()` calls plan() inside a Show, so the read suspends the shell's Suspense, which has no fallback. Solid's createResource counts a pending read on first load and on each refetch. The desktop codium() call goes to vectordev.ai uncached, so each visit while signed in starts blank. Refetches come only after a purchase or a refresh.

Fix: Use the page's own usePlanStatus() (plan-status.ts), which reads only a settled answer. Create the remote resource with an initialValue. A fallback with the page title in the shell's Suspense would protect every page.

## 138. The shortcuts for Cmd+T, Cmd+W and Home can no longer be changed or freed

should-fix · U38A · packages/app/src/signature/settings/pages/shortcuts.page.tsx:146

Titlebar stays mounted in the new design and registers tab.new (Cmd+T, 'New task'), tab.close (Cmd+W) and home.toggle as hidden commands. Today's Shortcuts dialog lists them; settings-keybinds.tsx says they 'can be changed in today's dialog and nowhere else'. The new page filters hidden commands out, and with the switch on every entry opens the new page. Example: record Cmd+T for the terminal. It is refused as 'already assigned to New task', but the page has no such row (New session shows Cmd+N), so the key can never be freed. A key someone changed earlier for these can only be undone with Reset all. u41.md does not name this.

Checked: Titlebar stays mounted (layout-new.tsx:4488) and registers tab.new, tab.close and home.toggle as hidden. The page's list filter drops hidden ids that are not board rows, while used() still counts their keys, so Cmd+T is refused as 'New task' with no such row. On origin/main the catalog lists them. Today's dialog is reachable only through Settings pages not built yet. u41.md claims every other command is listed.

Fix: Keep rows under More commands for hidden commands that have a title and a key (tab.new, tab.close, home.toggle), or stop registering them with keys in the new design and leave them out of `used`.

## 139. Agents and Vectorscope pages are blank while the owner check runs

later · U38A · packages/app/src/signature/settings/pages/subagents.tsx:86

Active server on a slow connection. Open Settings > Agents. `owned()`, `scope.offered()` (line 216) and `work.owner() === false` (line 230) read the pending ownerCheck resource while the page is drawn. The shell's Suspense has no fallback, so there is no title and no switch until experimental.workflow.saved answers. review.tsx:32 (Vectorscope, U42B) reads it the same way, so its own 'Loading' note, written for this state, never shows. The Playbooks page was given its own Suspense for this same check (audit 1 #29); these two pages joined without it.

Checked: owner() is ownerCheck()?.owner, a suspending read. subagents.tsx reads it through owned(), scope.offered() and line 230; review.tsx reads it through scope.offered() in its Show. Neither has a Suspense of its own, unlike playbooks.tsx, so the shell's empty one hides everything and review's Loading note cannot appear. The local engine answers quickly, so only a slow remote server shows it.

Fix: In use-running-work.ts, let owner() return ownerCheck only when its state is ready or refreshing, and undefined otherwise. That fixes both pages, and Playbooks then no longer needs its own Suspense.

## 140. Updates: opening the third-party notices blanks the whole page and jumps to its top

later · U38A · packages/app/src/signature/settings/pages/about.page.tsx:204

Scroll down on Settings > Updates and press the button that reads the third-party notices. That starts a dynamic import of the large notices file, and `notices.latest` is read before it has ever resolved, which suspends like notices() does. The nearest Suspense is the shell's, without a fallback, so the whole page is removed until the file has loaded. When it returns, the focus is no longer on the button, and the emptied scroll area can be back at its top, away from the notices just opened.

Checked: The resource starts only when open() turns true. In Solid `.latest` falls back to the suspending read until the first resolve, so mounting the pre suspends the shell's fallback-less Suspense. The page's DOM is removed and put back, which drops the button's focus. The blank moment is short in the desktop app and happens once per visit. At the usual window size the page hardly scrolls before opening.

Fix: Give the resource { initialValue: '' }, or wrap the <pre> in its own <Suspense> with a loading line.

## 141. Local servers: no Stop for a server started by a task that works in its own copy

later · U38A · packages/app/src/signature/settings/pages/browser-servers.tsx:49

A task runs in its own worktree. Start `dev` from its Browser pane: the started server is remembered under the worktree's path (use-dev-servers.ts:44, sdk().directory). Open Settings > Browser from that task. The page takes the repository from bridge.repository(), which maps a worktree to its source folder (layout-new.tsx, taskRepository), so it looks under another key. The row says Running, because the port answers, but has no Stop. u37.md promises Stop for the servers Vector started from the browser pane.

Checked: use-dev-servers.ts:44 keys the started server by sdk().directory, the worktree. browser-servers.tsx keys by useSettingsRepository(), and taskRepository() maps a worktree to its project or source path. The keys differ, so startedServer() is undefined and the row says Running without Stop. The Browser pane of that task still offers Stop, so a way remains. u37.md does not name the limit.

Fix: Also look up the started server under bridge.sessionDirectory(), and send the removal to the directory the server was started in. The simplest way is to store that directory with the terminal id in control-store.ts.

## 142. Vector everywhere: each save removes the page for a moment and drops the focus

later · U38A · packages/app/src/components/settings-v2/everywhere.tsx:138

A computer whose settings already take jobs, or later any computer once it is offered. Use the switch with the keyboard, or press Save. save() awaits preferences.refetch(), and view(), snapshot() and legacy() read that resource inside the shell's Suspense, so the page is removed and put back. The focus is lost and the page may be at its top again. The settings navigation reads its own copy (useEverywhereTab, refetched by onChange, line 64) under the layout's outer Suspense, so the navigation disappears with it. Opening Settings on desktop also waits for the first read.

Checked: snapshot(), legacy() and failed() call result(), which suspends on every refetch, and save() awaits refetch(). The navigation holds a second copy through useEverywhereTab, under the Suspense in settings.place.tsx, so all of Settings is removed, focus and scroll included. The feature is switched off and only computers already set to take jobs see the page, so it is rare.

Fix: As proposed, and also read localOn() and shell() only once settled, and trusts.latest with an initialValue. They suspend the same page on first open, and localOn again at each local.updated event.

## 143. Usage states two things that are not true

later · U38A · packages/app/src/signature/settings/pages/usage.tsx:532

(1) The map's spoken label says 'Model activity for the last 40 weeks: N days with a chat', but N is summary.activeDays, the count over all recorded time (also shown as such on line 711). Someone with 350 active days hears 350 days in 280. (2) The section says 'Counted on this computer.' (i18n/settings-usage.ts:31), but the numbers come from the active server (use-local-usage.ts). With a server on another machine selected, they are that machine's counts. Today's page makes neither claim.

Checked: summary.activeDays is active.size over all recorded days in the engine, while the map draws 40 weeks, so the spoken label is wrong for anyone with a longer history. u42a.md names 'Counted on this computer' as chosen, because the counts come from this computer's own sessions. useLocalUsage reads the active server, so that reason fails when a server on another machine is selected.

Fix: Count the days with chats inside the 40 drawn weeks for the label. Say 'Counted on this server' when the active server is not the app's own engine.

## 144. On Windows the session header's right-hand buttons lie under the window's own minimise, maximise and close buttons

must-fix · U60B · packages/app/src/signature/frame/frame.css:97

Windows desktop, switch on, any session. The main window draws the native buttons over the page's top right (packages/desktop/src/main/windows.ts:237-241; 40 px high, native-window-chrome-layout.ts reserves 138 px). With the switch on the 40 px strip above the page is 0 px high, so header row 1 (44 px) starts at the top. It keeps only 12 px on the right, so Terminal and Panels sit under the native buttons: clicking Panels closes the window. New session's Terminal button and the code editor's "Back to chat" (editor.css:74) have the same fault. Settings, Automations and Artifacts are fine: their route-header.css:43 reserves the room. No audit or status file names this.

Checked: titleBarOverlay is 40 px high; the signature chrome variant sets the strip to 0, so row 1 starts at the top. frame.css:97 keeps 12 px and nothing in header.css, panel-host.css or editor.css adds more. [data-windows] exists only on VxsRouteHeader. The buttons stand at y 8 to 36 in the last 138 px, wholly covered. It happens in every session, and a click there can close the window. No status file names it.

Fix: Give [data-vxs-header] (session, new, editor) a Windows desktop flag and the padding-right rule of route-header.css:43-45. Add a test with platform.os "windows".

## 145. The ⌘K palette opens underneath the desktop's Browser page

should-fix · U43A · packages/app/src/signature/screens/browser/controller.ts:397

Desktop app, Browser pane open with a page, press ⌘K. The page is a native view painted above everything the app draws. It is hidden only when dialog.active is set (layout-new.tsx:968, controller.ts:400) or when a [data-popper-positioner] lies over it (browser-pane.tsx:171). The palette (palette.tsx:173) is an overlay with neither, so the page covers its right part. In the full view the whole palette is invisible while it holds the focus and suspends every shortcut. Before U23, ⌘K opened today's dialog, which hid the page. The cloud screen does check overlays (cloud-computer/pane.tsx:139).

Checked: The page is hidden only by covers or dialog.active. The palette is a plain Kobalte Dialog without dialog.show or a popper positioner, so neither sees it. The sidebar's Search row does the same in the full view: palette unseen, focus taken, shortcuts off. Lowered: beside the chat only part of the palette is covered, and Escape or leaving the full view gets out.

Fix: In look() (browser-pane.tsx:171) also match an open [data-vxs="dialog-frame"]. The body observer already fires for it, and that covers the palette and the sidebar's own VxsDialogs in one place. openSignatureOverlays() alone would miss those dialogs.

## 146. ⌘K in the code editor opens the search palette, so "Edit with Vector" can no longer be opened

must-fix · U43A · packages/app/src/signature/frame/frame-root.tsx:49

Open the code editor, click in the code, press ⌘K. Monaco binds it to onInlineEdit (monaco-code-editor.tsx:800), the only way to that form: nothing else calls view.inline.show. U23 made file.open (mod+k) an override, and overrides run in a capture listener on window with stopImmediatePropagation, so Monaco never sees the key. session-tools.spec.ts:272 expects the form and should now fail. With the switch off Monaco takes the key first and stops it. The same listener takes ⌘[ and ⌘] (outdent and indent) for Back and Forward, which leaves the editor.

Checked: palette.command.ts binds mod+k with override, and the capture listener on window calls stopImmediatePropagation; keydownCommand lets modified keys through in fields. Monaco's addCommand (monaco-code-editor.tsx:800) is the only caller of inline.show, and it adds no menu entry. So a feature of today's app is lost on every system, and session-tools.spec.ts:272 contradicts the code. ⌘[ and ⌘] are swallowed the same way.

Fix: In onKeyDown of useSignatureCommands, return early when the target is inside .monaco-editor and the key is one Monaco uses there (mod+k, mod+[, mod+]), so it reaches the editor. Keep the test at session-tools.spec.ts:272.

## 147. On Windows and Linux the shell's Ctrl keys typed in a terminal run Vector commands

should-fix · U43A · packages/app/src/signature/frame/frame-root.tsx:49

Windows or Linux, switch on, focus in the terminal panel. Ctrl+P (previous command) and Ctrl+K (cut line) open the palette, new since U23. Ctrl+N leaves the session for a new one, Ctrl+B (the tmux prefix) toggles the sidebar, and Ctrl+[ (Escape in vim) goes Back to another page. The capture listener on window takes every override key before the terminal, and keydownCommand lets modified keys through in text fields. With the switch off the terminal handles these keys and stops them (ghostty-web input-handler.ts:545), so the shell receives them. macOS is not affected: its shortcuts use ⌘.

Checked: ghostty-web listens on its container and stops propagation, so with the switch off the shell gets Ctrl+P, K, N, B and [. The override listener on window in the capture phase runs first, with no terminal exception. Windows and Linux have no menu accelerators that would take these keys anyway.

Fix: In the same handler, let Ctrl keys without Shift, Alt or Meta pass when the target is inside [data-component="terminal"]. terminal.toggle already has its own way out. Add a test with a non-Mac platform.

## 148. ⌘K in the floating chat card opens a palette nobody can see

should-fix · U43A · packages/app/src/signature/screens/palette/palette.css:4

Desktop, browser in full view, sidebar expanded at 383 px. Type in the chat card and press ⌘K. The card is a second copy of the app, 380 px wide, that keeps the saved sidebar width. The palette's frame has a left padding of --vxs-toast-left + 16 = 399 px, wider than the card, so the palette has no width. The card dims, further typing goes into the invisible field, and only Escape ends it. Audit finding 109 is the same variable for toasts. The palette is new, and here it takes the keyboard.

Checked: The card is a full copy that mounts SignatureFrame, so ⌘K works there. --vxs-toast-left is set without asking surface(), and the sidebar width is a shared store. The frame is fixed, border-box, with 399 px of left padding on a 380 px page: the palette is 2 px wide and outside it. 383 px is the default width, so this is the normal case. Finding 109 names only toasts.

Fix: Set --vxs-toast-left to 0 while surface() is set (frame-root.tsx:61). Better, in the chat card and the browser's own window, hand ⌘K to the main window instead of opening a palette there.

## 149. With the sidebar hidden, the chat card and the browser's own window show stray Show sidebar, Back and Forward buttons

should-fix · U20 · packages/app/src/signature/screens/browser/run.css:596

Desktop. Press ⌘B to hide the sidebar, then put the browser in full view or in its own window. Both second copies of the app read the shared sidebar state, so HiddenSidebarChrome draws its three buttons at left 78, top 8, z-index 50. In the chat card they cover the card's header. In the browser window they lie over the browser's bar as a second Back and Forward that step through app pages. Show sidebar there opens the main window's sidebar. run.css hides the sidebar and header, but not [data-vxs-part="hidden-chrome"]. U37's new session-tabs strip is missing from the list too, so with that setting on a tab strip appears in both.

Checked: shell.sidebar is not among the stores a copy keeps to itself, so mode "hidden" arrives there. HiddenSidebarChrome is fixed at 78,8 with z-index 50, over the card's header; run.css:596 does not list it, nor the tab strip. One correction: a copy stays on its one route, so Back and Forward there are normally greyed out and do not step through pages. Show sidebar does open the main window's.

Fix: Do not render HiddenSidebarChrome and SessionTabs in frame-root.tsx while surface() is set, or add both selectors to the list at run.css:596. Test with a surface and a hidden sidebar.

## 150. The composer's Codium ring keeps the old account's share after signing out and in

later · U38A · packages/app/src/signature/composer/ring-chip.tsx:43

useRing reads the plan once and again only on onCodiumChange and onCodiumTurnEnd. Neither fires on sign-in or sign-out, and it never listens to vectorAccount.onChange. A: with a session on a Codium model, sign out from the account popover and sign in as someone else. The ring still shows the first account's percentage and renewal date, while the account row beside it shows the new one. B: start signed out, sign in to a plan and pick a Codium model: no ring. Both last until a reply ends or the composer is built again. data/codium-ring.ts:28 (useCodiumRing) does listen to the account, but nothing uses it.

Checked: Nothing calls codiumChanged() on sign-in or sign-out, and useRing does not hear vectorAccount.onChange, unlike account.ts:97. useCodiumRing is unused. Lowered: it needs a change of account on one computer, or a paying subscriber signing in with that composer already open. The first reply, or sending from New session, which builds a new composer, corrects it. An account without a plan has no ring anyway.

Fix: Build useRing on useCodiumRing from data/codium-ring.ts, as u11.md already asks, or add onCleanup(platform.vectorAccount?.onChange(refetch)) and drop an older answer that arrives late.

## 151. On Windows the last session tabs lie under the window's own buttons

should-fix · U60B · packages/app/src/signature/frame/session-tabs.css:9

Windows desktop, Appearance > "Show open sessions as tabs" on, and enough open sessions to fill the row (about five at 1280 px beside the sidebar). The strip is the first 36 px line of the stage with 8 px of padding on the right, so the last tab and its × sit under the native minimise, maximise and close buttons (138 px). Scrolling does not help, because the row ends there. Clicking the tab's × can close the window. The strip keeps clear only of the hidden sidebar's buttons on the left (session-tabs.css, data-clear-chrome).

Checked: The strip is the stage's first 36 px with 8 px of padding on the right, and the native buttons cover 138 x 40 px there. At 1280 px beside the 383 px sidebar the free room ends at about 759 px of 897, so the fourth 200 px tab already goes under. Scrolling cannot free the last tab. u37.md does not name it. The setting is off by default, but whoever turns it on meets it.

Fix: Reserve the native buttons' room on the right on Windows with the same expression as route-header.css:44. While the strip is shown, the header under it needs no such room.

## 152. Copy keys that nothing uses any more

later · U39B · packages/app/src/signature/i18n/research.ts:25

A search of the app and its end-to-end tests finds these keys only where they are defined: vxs.research.plan.waiting, vxs.research.report.open.artifacts and .aria (lines 64-65), vxs.research.row.done (96), vxs.frame.place.missing (frame.ts:23), and vxs.settings.playbooks.ask.on and .off (settings-playbooks.ts:42-43). Nothing visible goes wrong. They still have to be translated and suggest screens that do not exist, such as a question before workflows are turned on or off.

Checked: git grep over packages finds the seven keys only where they are defined, and no template string builds them. Nothing visible goes wrong. One reservation: u33.md:112 hands "Research plan waiting" to U07B for Live, so that key was reserved for a row not yet drawn, not left over. Decide that one with its owner before deleting it.

Fix: Delete the keys, or use them where they were meant. A small test listing vxs keys that no source file names would keep the list clean.

## 153. Windows: one file has two names in the editor

should-fix · U34B · signature/screens/session-tools/view.ts:99, tree-rows.ts:24, editor.tsx:231; packages/core/src/filesystem.ts:101

The server lists folders with the system's separator, so the Explorer opens src\a.ts while Changes and Search open src/a.ts. Tabs show the whole path, the A/M/D letters and change marks are missing, and one file can have two tabs and two save queues.

Fix: Turn backslashes into / once, where the file context takes paths in; check today's editor with the switch off.

## 154. After Toggle sidebar gets another key, Cmd+B takes the person to Home

should-fix · U38A · packages/app/src/components/titlebar.tsx:344

The frame no longer claims the key, so the hidden home.toggle (mod+b) runs and navigates away. No row on the Shortcuts page shows or frees it.

Fix: Give home.toggle no default key while the new design is on.

## 155. The sidebar's own questions open underneath the desktop's Browser page

should-fix · U43A · signature/screens/browser/controller.ts:393-407, browser-pane.tsx:166-180

"Restart to update?" and Edit repository use neither dialog.show nor a popper, so the page is not hidden. In the full view the question is invisible while it holds the focus.

Fix: Together with 145: match [data-vxs="dialog-frame"] there.

## 156. Escape on "Restart to update?" does something else and leaves the question open

should-fix · U43A · signature/screens/browser/escape.ts:13, session-side-panel.tsx:4779, artifacts-pane.tsx:42

The question has role alertdialog; the three lists name only dialog. While Vector drives the browser Escape stops the run, otherwise it closes the side panel.

Fix: Add [role="alertdialog"] to the three lists, best as one shared list.

## 157. The automation form offers sessions that can never run again

later · U31A · packages/server/src/handlers/session.ts:94-105

A session once used under zero data retention stays refused after the setting is off. The form offers it under Continue and every run fails.

Fix: Leave such sessions out of the menu, or say it beside the choice.

## 158. On a Mac the sidebar is solid; the board's lets the wallpaper through

must-fix · the lead · packages/desktop/src/main/windows.ts

specs/1-concept.md 8.1 to 8.3 (vibrancy on macOS, Mica on Windows 11, solid everywhere else, traffic lights at 16,16) was never built; status/u04f.md says so under Left. The token --vxs-sidebar-tint-vibrancy is used nowhere.

Fix: Built separately, with the switch off unchanged.
