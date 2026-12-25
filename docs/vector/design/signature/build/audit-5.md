# Audit 5: the browser: private pages, the keyboard and tabs

Read on 23 December at 008ca71d9 (redesign-batch-four) by two agents that built none of it; a third tried to disprove each point. Several were run against the tests' stand-in for Electron, one in the real Electron on Linux with an empty profile; nothing on macOS or Windows. Numbers go on from audit-4.md.

All 17 are for U20, who owns these files.

## 159. After Take over (or Stop) Vector's running command goes on typing into the page and then overwrites what the user wrote

must-fix · U20 · also in the published app · packages/desktop/src/main/browser-agent.ts:1946 (`gone` is read only before a command starts), 1064 ensureTab, 1266-1310 type, 1317-1345 typeRef

Not disproved. The abort signal is read once in the queue and never reaches the running command. tabTaken() only notices a changed tab, and typingMoved() only notices that focus left the field, so a user who edits the same field is not seen. I ran it against the test stand-in for Electron: 10 key events had been sent at the abort and 90 at the end. The final check then saw other text, replaceText ran once, and the command reported success. In the app takenOver is set before the abort, so the panel says the user has control all this time. On main the same command also runs on after Stop, and an existing test there says so ("the one running finishes"). Take over, which promises control, is new here, so it should be fixed on this branch.

Fix: Keep the call's abort signal in the turn held by contextStorage, together with one that ends at the deadline (queueTurn's timeout). Let ensureTab() throw when it is aborted. Typing, takeKeyboard, clicks and replaceText all go through ensureTab, so they stop. Add a test: abort in the middle of typeRef, then no further key event and no replaceText.

## 160. While the user signs in on a page they took over or were handed, another task's Vector still takes the keyboard

must-fix · U20 · packages/desktop/src/main/browser-agent.ts:1056 privateShown, 1107 takeKeyboard; packages/app/src/signature/screens/browser/controller.ts:303-312 stopFirst (setTakenOver stays in the app)

Merged from both reports. takeKeyboard asks only for tab.private, which only the setShared command sets. Take over (control-store takenOver) and the handoff question are never sent to the desktop, so nothing else stops it. It needs task B's browser in its own window or a second main window: a parked page's window is hidden and should not come forward. In that case contents.focus() brings B's window forward, and the rest of the password goes into a form that B's Vector can read. This is the harm fdae49314 fixed for pages set to Private, and a handoff is the way the tool itself prescribes for passwords.

Fix: Add a command only the panel may send (it needs `event`, like setShared) that says the user has the page: on for Take over and for an open handoff, off for Give back or a new turn. Keep it per context and drop it on detach, close and window close. Let takeKeyboard refuse while any shown page is private or held by the user. Reading by its own agent can stay as it is.

## 161. Private pressed on a page Vector has just opened marks the old tab private; the page on screen stays readable

must-fix · U20 · packages/app/src/signature/screens/browser/browser-state.ts:56 applyPage; packages/app/src/signature/screens/browser/controller.ts:494-499 and 621-624; packages/desktop/src/main/browser-agent.ts:566 emitPageEvent

Confirmed. The page event carries no tab id. While the new page loads, applyPage writes its address onto the entry of tab_1. listTabs waits behind Vector's running openTab, and the report of setBounds waits for the page's script, which Electron holds back until the load stops. So front().id is still tab_1. In the stand-in, setShared with tab_1 gave tab_1 private and tab_2, on screen, not private. One thing softens it: the answer to setShared lists the tabs, so the button then shows Shared again for the page on screen. But the user pressed Private and Vector can still read the page. Real sign-in pages often go on loading for seconds after the form shows.

Fix: Send the tab's id (and best the tab count) with every page event and let applyPage use it, adding the tab when it is unknown. Until the panel knows the front tab for certain, send the front page's switch without tabId: the desktop then takes its own active tab. Test: a page event for a new tab, then share(false), marks the new tab.

## 162. When a tab opens, the panel asks for the tab list thousands of times and Vector's queue fills up

must-fix · U20 · packages/app/src/signature/screens/browser/controller.ts:512; packages/desktop/src/main/browser-agent.ts:1937-1946 (listTabs is announced and queued)

Confirmed. listTabs is neither a panel nor a user command, so its own start is announced at once with the new tab count, while its answer waits for the running command. The panel still knows the old count and asks again. Nothing breaks the loop until the first report with tabs arrives, which is when the page has stopped loading. In the stand-in, one tab with a 500 ms load caused 2,882 list commands (timers instead of real IPC). Each one later runs drainInjectedIssues and inspectDom on the page, and Vector's next command waits behind all of them. They also take the page's dialogs away from Vector's next report. The same happens when the user opens a tab, until its page has loaded. It is no privacy fault, but in the new design with the panel open every new tab stalls Vector's browser.

Fix: Answer the panel's own listTabs at once from tabList(context), without the queue, without touching the page and without announcing it. In the panel, allow only one list request at a time. Test: one new tab gives one listTabs, and the next agent command does not wait.

## 163. The step label and the chat card take the keyboard from the page or the chat whenever they load

must-fix · U20 · packages/desktop/src/main/browser-window.ts:178-182 (addPill), 129-137 (addCard, reload); packages/desktop/src/main/app-surface.ts:9 SURFACE_PREFERENCES

Merged from both reports. Neither view sets focusOnNavigation, whose default is true in Electron 42.11.4 (electron.d.ts:19239). This branch set it to false for the browser's own tabs for exactly this reason. The label is not rare. run-view.tsx drops it when Vector leaves the browser for another tool or 4 seconds after a paused label, and makes a new view when Vector comes back. So in the full view every return to the browser takes the keyboard from a private page, and also from the composer in the chat card. The label takes no keys, so they are lost. The card's reload after a crash is rarer but worse: a letter typed there goes to the composer (session.tsx:1286), so a password can land in the chat. I did not run real Electron; one reporter did and saw the focus move for the label.

Fix: Set focusOnNavigation: false for the label's view and for the chat card's view. The browser's own window may keep the default. Test both preferences, as browser-agent-tabs.test.ts does for the tabs.

## 164. A refused or already ended command of Vector's cancels the user's own click, so their sign-in redirect is blocked without a word

must-fix · U20 · packages/desktop/src/main/browser-agent.ts:1927-1930 (runBrowserAgent), 1638 settle, 1946-1951

Merged from both reports. (1) automation.begin() and the clearing of every tab's gestureAt run before the private check in runBrowserAgentInContext. In the stand-in the user's redirect went through without Vector's call and was blocked after a refused openTab. The engine reaches this with open_url and open_tab, which it sends without checking the page first; click, type and press are already stopped by its own inspectDom. A click within 800 ms after the refusal does not count either. (2) After Take over or Private, the old command goes on settling for up to about 20 seconds with driving above 0. recordPageInput ignores the user's clicks all that time, so links and sign-ins to new sites are dead. On a private tab the block is only logged, so nothing tells the user. On main the hold after Stop is the same; private pages and Take over are new.

Fix: Refuse the agent's command on a private front page before automation.begin() and before any gesture is cleared, and never clear gestureAt on a private tab. When the call is aborted or the tab turns private, end that command's hold at once, without the 800 ms, and stop its settling. Tests: a refused openTab does not block a redirect; a click after the abort counts at once.

## 165. The first address typed into an empty browser leaves the keyboard outside the page; the next keys go into the chat box

must-fix · U20 · packages/desktop/src/main/browser-agent.ts:1137 (openUrl) and 781 (place); packages/app/src/signature/screens/browser/controller.ts:271-272; packages/app/src/pages/session/preview-panel.tsx:112-113

Confirmed by the order of the messages. The panel attaches without bounds, and syncBounds sends none while the panel is blank, so lastBounds is empty and the view waits in the hidden park window. openUrl with focus is sent at once and setBounds one frame later. In the stand-in focus() ran while the view was not in the panel's window, and nothing focused it after the move. The address field has blurred, so letters go to the composer (session.tsx:1286) and Enter sends them. This hits the first address of every new session, in both designs. On main pages took the focus when they loaded, so it is a step back caused by this branch. That a focus given in a hidden window does not survive the move was not run in real Electron.

Fix: Simplest: in go() and applyUrl() send setBounds before openUrl instead of one frame later. Safer as well: remember on the tab that focus was asked for, and focus once in place() when its view moves into the host window. The existing test passes bounds with attach, which the panel never does: attach without bounds instead, and check the focus after setBounds.

## 166. A page load Vector started before the switch replaces the page the user has just made private

should-fix · U20 · packages/desktop/src/main/browser-agent.ts:1079 setShared

Confirmed by reading: setShared only sets the mark, and nothing stops a load that is under way. contents.loadURL, or a click on a slow link, then commits in the private tab. The form the user is filling in is gone, and their next keys go to the page Vector chose. Vector itself still reads nothing, because the tab stays private. It needs a slow load at the moment of the switch, so it is should and not must. After Take over the same load also goes on.

Fix: In setShared(false), call contents.stop() when a command of the agent's is loading that tab. Do the same when the running command's call is aborted by Take over. Do not stop a load the user started.

## 167. A toast that comes by itself hides the page and the chat card while the user types in them, and the keyboard does not come back

should-fix · U20 · packages/app/src/signature/screens/browser/browser-pane.tsx:181; packages/desktop/src/main/browser-window.ts:218 coverViews; packages/desktop/src/main/browser-agent.ts:322 setWindowVisible; packages/app/src/pages/layout/ask-notifications.ts:78

Merged from both reports. Giving way to a toast is the documented answer to audit 85, so hiding as such is intended. The fault is what follows. Another session's permission toast is persistent and comes unasked, so the page, the card and the label are gone until it is dismissed. setWindowVisible and coverViews only call setVisible(true) afterwards and never focus. The user loses the rest of what they type and must dismiss the toast and click again. I rate it should: keys are lost, but one reporter's run on Linux showed nothing had the focus afterwards, so no leak is shown.

Fix: For a toast, shorten the page's bounds above it instead of hiding it, and leave the chat card alone. Where views are hidden (menus, dialogs), remember which one had the focus and focus it again when it shows. Test that a toast does not hide the card.

## 168. When Vector closes its own tab, the user's private tab comes in front, and Vector and every other task are locked out

should-fix · U20 · packages/desktop/src/main/browser-agent.ts:941-952 removeTab, 1025-1031 closeBrowser, 1060 refuseOverPrivate

Merged from both reports and confirmed in the stand-in: tab 1 shared, tab 2 private, tab 3 Vector's. After Vector's closeTab the active tab was tab 2 and its switchTab to tab 1 was refused as private. By the same check every other task's typing is refused with KEYBOARD_BUSY until the user steps in. Vector's closeBrowser with a private tab left ends the same way. No other guard helps, because refuseOverPrivate does not care who put the private page in front.

Fix: When the user did not close the tab and it was not private, show the nearest tab that is not private. If only private tabs are left, put none in front and let the panel show its blank page with the private tab beside it until the user picks it.

## 169. A private page that crashed, or stands in a minimized window, keeps every other task's Vector from typing

should-fix · U20 · packages/desktop/src/main/browser-agent.ts:1056-1058 privateShown, 683 render-process-gone

Merged from both reports. A crash does not destroy the web contents, so tab.private and hostWindow stay and privateShown stays true. In the stand-in another task's press was still refused after render-process-gone. The handler only adds a line to the page's errors, and the panel is told nothing. The check does not ask whether the window is visible or minimized either (by reading). This is the 'refused for ever after the page crashed or is hidden' the rules name; the user can end it by sharing, reloading or closing the tab, or by bringing the window back.

Fix: In takeKeyboard use a narrower check than privateShown: the host window is visible and not minimized, and the page is not crashed (webContents.isCrashed()). Keep privateShown as it is for what may cover the page. Tell the panel when a page has crashed. Test both cases.

## 170. A dev server that answers later opens its page by itself and takes the keyboard from the chat box

should-fix · U20 · packages/app/src/signature/screens/browser/controller.ts:568 and 272; packages/app/src/signature/screens/browser/use-dev-servers.ts:56

Confirmed. check() opens through the same input.open as the row's own button, which runs go(url, false, true), and `told` is also used as `focus`. With one page open and a blank tab in front, leaving the blank tab attaches first, so the view is already in the window and the focus really moves. The rest of the user's message is typed into the page. u21.md says the opposite: a dev server that opens by itself leaves the keyboard where it was. Only the detect() way keeps to that. No private page is involved and only a few words are lost, so should. A typed address has a small form of the same: navigate() can wait for the run to stop and focus late.

Fix: Give go() its own focus argument instead of using `told`. Pass true only for a submitted address and for the user's click on Open, not for the opening in check(). Skip it when a field of the app has the focus by the time the command is sent. Test that the automatic opening sends no focus.

## 171. Another session's question is shown twice: in the main window and again in the chat card or the browser's own window

should-fix · U20 · packages/app/src/pages/layout/ask-notifications.ts:75-86, called without `enabled` from packages/app/src/pages/layout-new.tsx:1275; packages/app/src/context/notification.tsx handleSessionError

Confirmed. Sound, system notice and phone alert are held back when platform.surface is set; the toast is not. Each copy raises its own persistent toast, and Dismiss works only in the copy where it is pressed. An answer to the question removes both. Since 8b0a98502 the copies draw their toasts inside their own page, so the second one is now visible. In the browser's own window it also hides that window's page until it is dismissed there. The error toast of the open session is doubled the same way.

Fix: Do not raise these event toasts (asks, session errors, tui.toast.show) when platform.surface is set, as is done for the sounds. Keep toasts that answer something the user did in that copy. Test with a surface platform.

## 172. While the engine does not answer Take over, every address, tab, Back and Reload of the user's waits for ever without a word

later · U20 · packages/app/src/signature/screens/browser/controller.ts:315-321 (pending.stop, mine), used at 561, 568, 605 and 614

Confirmed by reading. The abort request has no timeout, and mine() returns the same pending promise each time. Only follow() races it against LINK_WAITS. The address field has already blurred and dropped the typed text. Before 508546819 a second try went through, because the phase was already control. It needs an engine that hangs: one that is down fails at once and shows the error. The chat is dead then too, so it is rare: later. If the answer does come late, the waiting steps run one after the other.

Fix: Let mine() race the stop against LINK_WAITS for navigate, pick, history and the dev server rows as well. On timeout show the existing 'could not stop' message, keep the typed address, and clear pending.stop so the next try asks again.

## 173. Text typed by selector is written into a page that opens right after the last key

later · U20 · also in the published app · packages/desktop/src/main/browser-agent.ts:1292-1310 (type)

The gap is there: samePage() is asked before the 80 ms wait and not after it, and the selector is then looked up again on whatever tab is in front. It needs a page that opens another one within those 80 ms, on an allowed address, with an element that matches the same selector. typeRef is not affected in practice: the new page does not know the ref, so it fails without writing. A private page is still refused by ensureTab. Main has the same gap.

Fix: Call samePage(contents) again after the wait in type() and before the write, and in typeRef() too so it reports PAGE_CHANGED.

## 174. Another task's typing that has already begun goes on after a private page is shown

later · U20 · packages/desktop/src/main/browser-agent.ts:1107 takeKeyboard (asked once), 1117 samePage (looks only at its own context)

Merged from both reports and confirmed in the stand-in: with the switch pressed after the first of six letters, all 18 key events were sent and the command succeeded. The keys go only to the other task's own page and the focus is not taken again, so nothing of the private page leaks and the user loses no key. It only breaks the letter of the rule.

Fix: Move the question 'does any panel show a page the user has' into a helper and ask it in samePage for the agent as well, so typing stops with KEYBOARD_BUSY at the next key.

## 175. Review in the full view does not hand the keyboard to the chat card

later · U20 · packages/app/src/signature/screens/browser/browser-pane.tsx:681-688 (review); packages/desktop/src/main/browser-window.ts:92 placeChatCard (`focus` is never sent)

Confirmed by reading. Review asks the card's copy to run focusAsk(), which focuses the button inside the card's page only. The main window's page keeps the keyboard. The desktop's `focus` option for the card exists, but no code in the app sends it. Enter or Space then presses Review again and the question is not answered. One click in the card gets past it, so it is small.

Fix: In review(), also call chatCard with focus: true and the card's current bounds, or add a small call that only focuses the card. Test that it is sent.

## Looked at and in order

I read the six commits and the files as they stand now. I checked most cases with my own probe tests, kept outside the repository, against the same code. For the keyboard focus I ran one small script in the real Electron 42.11.4 on Linux with an empty profile. Nothing was changed or pushed. Vector's own full desktop app was not run.

These hold:

- **Reading a private page:** every command from Vector on a page switched to Private is refused before it starts and again at each step. A command already under way gives back nothing, including after a tab change, a timeout or an error. Console lines, requests, dialogs, history and the action list from the private time are dropped when the page is shared again. A request that was on its way at that moment is dropped too.
- **The Private switch:** Vector's own path to the desktop cannot use it. The input parser drops `focus`, and `setShared` is refused.
- **Covering a private page:** Vector cannot open or switch a tab over a shown private page, detach it or hide it. A page behind it loads its popup in its own place. A popup of a private page is private too. Vector's `closeBrowser` leaves private tabs open.
- **Links between pages:** every popup is denied and loaded as a separate page. A page Vector opened therefore has no handle on the private one.
- **Single keys:** while pressing or typing, each event is checked again. If another page comes in front or the page turns private, the rest of the key is not sent.
- **Clicks:** a click under way stops when the page turns private.
- **Gestures:** a gesture in one tab does not count for another tab, and a second link keeps its own.
- **Loading pages:** a tab with `focusOnNavigation: false` does not take the keyboard when it loads (confirmed in Electron). Research browsers never take it, by reading.
- **Moving a private page:** closing its window, detaching it, or moving it out of or back from its own window clears the "private page is shown" state.
- **Old design:** the old panel has no Private switch, so the private rules do not apply there. Only an address the user types takes the focus.

A private page that closes itself shows the tab before it, which Vector may then use. The status file says this was left on purpose, so I do not list it.

Read the six commits, the desktop files, the browser screens, preview-panel, notification, phone-alerts, ask-notifications, the engine's browser tool and the tests. I ran two small throwaway test files against the desktop code (deleted since). I changed nothing in the repo and did not run the real app.

These hold:

- **Vector and a private page:** its openTab, switchTab, detach and setVisible are refused while the panel shows one. A tab behind it cannot put a popup in front. Closing a tab behind it does not move the private view.
- **One key, one page:** press, type and typeRef ask before each event and stop when a popup or another tab came in front or the page went private. Enter and other keys that type nothing go out in one step, so a form that opens a new tab still gets the whole key. The synthetic fallback cannot land on another page.
- **Gestures per tab:** input in one tab lets no other tab go to a new site. Two links opened one after the other each follow their own redirect. A gesture is cleared once Vector really drives; the exception is the refused-command finding.
- **When the refusal ends:** closing the panel, switching session, a blank tab in front, closing the tab, closing the browser's own window or closing the main window all end it, because the host window is let go.
- **Browser's own window:** a late detach or setBounds from the old panel is ignored, and closing the window hands the tabs back with their private state.
- **Crashed card:** up to 3 reloads in 60 seconds, then the page goes back beside the chat. Crashes far apart do not add up.
- **Zoom:** only windows made with a title bar overlay get it changed.
- **Broadcasts:** the chat card hears the computer's state, and I found no second sound or notice from that.
- **Sounds and phone alerts:** only from the main window.
- **Esc under a toast** still stops the run.
- **Links with an engine that hangs** open once elsewhere, also the second one.
- **Timers and listeners** I followed in the pane, controller, run view, link queue and dev server rows are removed on cleanup.
- **Old design:** focus is asked for only by the address form. Pages opened by detection or from Sources leave the focus alone.

Tests: the new desktop tests for popups during a key, gestures per tab and the private page would fail without their fixes. Two gaps are named in the findings: the focus test attaches with bounds, which the real panel never does, and nothing tests the sound guards or that the app sends `focus`.

Not reported as new: when Vector types in a shared page it still takes the keyboard from the user's chat box, as on main.
