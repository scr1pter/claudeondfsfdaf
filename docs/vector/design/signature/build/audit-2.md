# Audit 2: the parts joined as 18 to 20, read at 0a24f9b95

Read on 23 December by three agents that built none of it, each checked by a second one. By reading, apart from finding 57, which was run. Numbers go on from audit-1.md. Every finding is confirmed; the severity is the checker's.

64 is the same as 55, and 65 the same as 54.

## 53. New design, Windows: the Hands card in Tasks offers no "Check mouse and keyboard"; a paused run shows only Stop

should-fix · U60A · packages/app/src/signature/screens/tasks/hands-card.tsx:310 (Controls; card rule in packages/app/src/features/background-tasks/computer-card-model.ts:103)

Turn shell.signature on, on Windows. Start a computer-use run, lock and unlock the computer. Main sets problem "input_check". Open the Tasks pane. U60A changed the shared cardModel so that `resume` is false and `checkInput` is true, and added the button only to the classic computer-card.tsx. The new design draws hands-card.tsx, whose Controls knows only takeOver, resume and stop. Result: Resume disappears and nothing takes its place, so the card has Stop alone. With the switch off, the card shows "Check mouse and keyboard". The banner and the tray still have the button.

Fix: In Controls, add a VxsButton shown when `props.card.checkInput` and `useComputerState()?.checkInput` exist, label "computer.action.checkInput", calling checkInput(), as computer-card.tsx:249 does. Add the same test as for the classic card.

## 54. New design: sending "/computeragent <words>" ignores U60A's one-step fixes and opens the whole setup

should-fix · U33 · packages/app/src/components/prompt-input.tsx:1395

Turn shell.signature on, on Windows, with computer use set up and on. Lock and unlock, type "/computeragent open Notepad" and press Enter. insertHands reads readiness with permissions, which returns blocked "computer.inputSetup.required" and `only: "input"`. needsSetup() is true for that key, so it calls `setupComputer?.()` without a target. Result: the full setup opens at the consent step again ("Turn on", then the check, then Finish) instead of the small "move your mouse, tap Shift" check. The same message sent with a pill already in the box opens only the small check (submit.ts refuseComputer). The same happens on a Mac or Windows when another app holds the Stop shortcut (`only: "shortcut"`): the full setup opens instead of the way to change the shortcut, and in the new design that setup is a dead end (next finding).

Fix: Pass the target: `if (ComputerSendGate.needsSetup(readiness)) return setupComputer?.(readiness.only ?? "setup")`. Picking the @ or / row reads readiness without permissions, so `only` is never set there and it still opens the full setup after a lock; one permission read before opening setup would fix that too.

## 55. New design: the setup dialog says "Choose another" Stop shortcut but has no button for it, and Continue stays off

should-fix · U60A · packages/app/src/signature/screens/commands/hands-setup.tsx:330 (PermissionRow), 270 (Check again)

Turn shell.signature on and let another app hold the Stop shortcut. Open the computer-use setup and press Turn on. In the permissions step rowsFor() now returns the row "stop-shortcut" with `settings: true`. The classic dialog draws a "Change shortcut" button for it (onboarding.tsx:148). showComputerOnboarding returns showHandsSetup in the new design, and its PermissionRow ignores `row.settings`, so the row is only an alert: "Another app may be using the Stop shortcut. Choose another." ready() is false while the shortcut is taken, so Continue is disabled. The person must close the dialog and find the setting alone. Related: U60A's `retryable()` was not carried over either. With "Vector could not check whether it is running as administrator... Check again to use it" at the consent step, the new dialog has no Check again button (the 2-second poll does repeat the check by itself). This is separate from the known point that the check and Change shortcut open today's dialogs.

Fix: In PermissionRow draw a "computer.action.changeShortcut" button for `row.settings` that calls openComputerShortcut(dialog), and show Check again at the consent step for the same two blocked keys as onboarding.tsx:45.

## 56. Settings opened by "Change shortcut" from the toast or notification replaces the whole app with the error page when another tab is chosen

should-fix · U60A · packages/app/src/app.tsx:638 and 883 (ComputerSetupRequests), packages/app/src/features/computer/open-setup.ts:29

Either design. Another app takes the Stop shortcut and a run starts. It ends with the lasting toast "Another app may be using the Stop shortcut". Click Change shortcut (or click the notification). Settings opens at the computer page. Now click Keyboard shortcuts, General, Usage, Providers or Models. ComputerSetupRequests is mounted beside ConnectionGate, outside the Router, SharedProviders (CommandProvider), ServerSDKProvider and ServerSyncProvider, and useDialog() renders the dialog under the owner that called it. Those panels call useCommand(), useServerSync() and useServerSDK(), which throw "context must be used within a context provider". The nearest ErrorBoundary is the one in AppBaseProviders around everything, so the whole window becomes the error page. Found by reading the provider tree; I did not run it. The computer page itself needs none of these, so the dialog opens fine at first.

Fix: Mount ComputerSetupRequests where the normal Settings opens from (inside the server-scoped shell, below CommandProvider, ServerSDKProvider and ServerSyncProvider), or have the request open Settings through the layout's own settings action instead of a dialog owned by the app root.

## 57. After the helper crashes once during a task, computer use stays off until Vector is restarted

should-fix · U60A · packages/desktop/src/main/computer-helper.ts:557 and 495 (needsResume), packages/desktop/src/main/computer-session.ts helperEvent "exit"

Older than this merge, but U60A's own to-do list tells a person to try it ("End the helper in Task Manager during a task, then press Resume"). Steps: a run is working and the helper process ends. The helper latches needsResume, and the session ends the run, so there is no Resume to press. From then on every "hello" is refused with "Resume is required to start the computer helper", status() says unavailable / helper_missing, the message box refuses the message, and the engine withholds the tool once its 30-second answer expires, so the acquire that would clear the latch never comes. I ran this with the repository's Windows fake through startComputer. After the crash, recheck, a new and passed mouse and keyboard check, and Resume, status() was still {available:false, reason:"helper_missing"} and apps() failed with the same sentence. "Couldn't start its helper" now has a button, but Check again there can never succeed. controller.recover() does not help, because state.broken is false and no problem is set.

Fix: When the session retires a run because the helper exited, keep the latch only for that run. With no holder, let a person's own action (Check again/recheck, starting the check, or a marked send) call recoverHelper() when state.needsResume is set, for example by also testing `state.needsResume && !state.run` in recover() and calling it from service.recheck. Correct the line in u60a.md too.

## 58. New design, Windows: during the mouse and keyboard check the banner says "Resume when you're done" but has no Resume button

minor · U60A · packages/app/src/features/computer/overlay-page.ts:168

Turn shell.signature on, on Windows, with a paused run after lock and unlock. Click "Check mouse and keyboard" on the banner. The check starts with inputSetup("start"), which calls controller.pause("button"), so the state is pause "button" with problem "input_check". U43B's hint is added for every pause "button" or "input", while U60A replaced Resume with the check button. Result: the banner reads "Paused - you have control. Resume when you're done" with only [Check mouse and keyboard] [Stop]. It stays that way if the person closes the check. main-copy.ts says this hint is shown "only while the banner offers Resume".

Fix: Add `state.problem !== "input_check"` to the condition for `hint`.

## 59. A chat link opened in Vector while Vector is using the browser puts the agent on the user's page

should-fix · U20 · packages/app/src/signature/feeds/open-links.feed.ts:32 (with packages/desktop/src/main/browser-agent.ts:168)

New design on. 1) Vector is working in the browser on page A and the run is still going. 2) The user clicks a link in the chat, with 'Open external links in: Vector' or with Cmd/Ctrl-click. 3) The feed sends openTab straight away. c56bed8aa added openTab to USER_COMMANDS, so it does not wait behind the agent's command, and openTab makes the new tab the context's active tab. Every agent command acts on the active tab. 4) Vector's next open_url loads its address over the page the user just opened. Its next screenshot, observe, read or press acts on the user's page, not page A. U20's pane prevents this: address bar, tab pick, back and reload first go through mine() (controller.ts:265), which takes the page over. Its comment says a tab picked while Vector drives 'would pull it along'. The feed skips that rule.

Fix: Give the link to the pane's controller, so it goes through mine() before openTab. Or, while the session's run is using the browser, open the link in the default browser, or open the tab without making it the context's active one.

## 60. In a narrow window, a chat link set to open in Vector opens nowhere the user can see

should-fix · U20 · packages/app/src/signature/feeds/open-links.feed.ts:30

New design on, 'Open external links in: Vector'. 1) Make the Vector window narrower than 768 CSS px, or zoom in until it is. The main window sets no minimum width. 2) Click a link in the chat. The side panel and its panels.open.preview command exist only at 768 px and up (session-side-panel.tsx:4708 and 4731), so ctx.openPanel('preview') returns false. 3) The feed ignores that answer and still sends openTab. The page loads in the hidden park window and the report is ok, so the default-browser fallback does not run either. The user clicks and no page appears. Before this commit the link opened in the default browser. The cloud computer bar handles the same case by checking frame.has(...) and using a window.

Fix: If ctx.openPanel('preview') returns false, call platform.openLink(link.href) and return.

## 61. With a blank New tab in front in the Browser pane, a clicked chat link opens behind it

minor · U20 · packages/app/src/signature/feeds/open-links.feed.ts:32 (with packages/app/src/signature/screens/browser/controller.ts:124 and 415)

New design on, 'Open external links in: Vector'. 1) Open the Browser pane with a page in it. 2) Press '+', which shows the blank New tab; the pane sets state.blank and detaches the native view. 3) Click a link in the chat. openPanel changes nothing because the pane is already open, and openTab creates the page in the desktop's park window. The pane hears only the activity event, which re-reads the tab list and never clears state.blank. The blank page stays in front with the link's page as an unselected tab, so the user must find and click it. The pane's own address bar does clear state.blank for the same command.

Fix: Send the click through the controller, as its go() does, so blank is cleared and the view is attached again. Or clear state.blank when an openTab the user asked for arrives for this context.

## 62. Switch off: an open Help menu or "Restart to update?" card in today's sidebar kills Ctrl/Cmd+F in the chat, even when the sidebar is hidden

should-fix · U33 · packages/app/src/utils/find-shortcut.ts:4 (called from pages/layout-new.tsx:3767); elements at packages/app/src/components/workspace-navigation.tsx:663-666 and :787-790

shell.signature off, a chat open, no file open. 1. Click "?" at the bottom of the sidebar. The menu is a div with role="dialog" that is not modal. Nothing closes it on an outside click or on Escape: helpOpen is only reset by its own rows, the ? button and Update. 2. Click into the message box and keep working; the menu stays open. 3. Press Ctrl+F. findCovered() is true, so handleGlobalKeyDown returns. The focus is in an editable field, so pierre/file-find.ts returns too, and nothing happens at all. Before 56e646d40 the chat's search opened. 4. Hide the sidebar: the nav only gets display:none (workspace-navigation.tsx, style on the nav), so the menu stays mounted but invisible. Ctrl+F now stays dead with nothing on screen to explain it, until the sidebar is shown and ? is pressed again. The same happens with the "Restart to update to Vector X?" card (line 790), which stays until Later or Restart now. With an open text file, the file's own Find is blocked the same way (file-tabs.tsx:349). This is a change with the switch off that the commit does not name.

Fix: Count only what really covers the page: [aria-modal="true"], role=alertdialog, and dialogs inside [data-dialog-layer] or [data-vxs="dialog-frame"]. Leave out non-modal role=dialog elements ([data-vector-help-menu], [data-vector-update-confirm], Kobalte pop-overs), and ignore matches with no client rects (hidden but mounted). Kobalte dialogs do not set aria-modal, so keep a hook for them.

## 63. A Find still opens behind a dialog: the third Ctrl+F listener (pierre/file-find.ts) does not ask the guard and is now reached

minor · U33 · packages/session-ui/src/pierre/file-find.ts:44-82, reached through packages/app/src/pages/layout-new.tsx:3767 and packages/app/src/pages/session/file-tabs.tsx:349

Both designs. 1. Open a text file in a side-panel tab, or have any mounted diff in the chat. 2. Open a dialog whose focus is not on a field or button. With the switch off: open Settings and click an empty part of it, so the focus lands on the dialog's own div (tabindex -1). With the switch on: the "Let Vector use your apps" setup dialog puts the focus on itself when it opens (hands-setup.tsx, onOpenAutoFocus). 3. Press Ctrl+F. layout-new and file-tabs both return because of findCovered(), without preventDefault. The window listener in file-find.ts then runs: the event is not defaultPrevented, the target is a div so isEditable is false, and it picks `target ?? hosts[0]` and calls host.open(). The file's or diff's Find bar opens behind the dialog and is there when the dialog closes. Before the commit layout-new called preventDefault first, so this listener never ran here. The new tests only cover dialogs whose focus is in an input (palette, Edit repository), where isEditable stops it.

Fix: When covered, call event.preventDefault() before returning in handleGlobalKeyDown and in file-tabs, on Ctrl/Cmd+F only. Or give file-find.ts the same check before it picks a host. Add a test with the focus on the dialog element itself.

## 66. New design: a message sent from the code editor's agent box while a permission ask waits is cleared and goes nowhere

should-fix · U33 · packages/app/src/components/prompt-input.tsx:1939-1943; box at packages/app/src/pages/session/session-side-panel.tsx:3348

Switch on, open the Codespace pane of a session with its agent column showing. That PromptInput gets only controls and class, so it has no onQueue. While the agent waits on a permission ask, type a message there and press Enter. queueWhileBlocked() is true through asking(), so submit.ts:1448 takes the queue path. The joined onQueue wrapper calls props.onQueue?.(draft), which is undefined and therefore not `false`, and returns undefined. submit.ts then clears the box as if the message was queued. Nothing is queued, nothing is sent and no message says so. The same happens while a research plan waits if the message has a file attached, a mention, or over 2,000 characters, because replyText is undefined. It also happens when the person may not answer the plan. Both parents of the merge had this for the permission ask, so the join did not cause it, but it is in the joined lines. The words can only be got back with Arrow Up.

Fix: In the wrapper, return false when props.onQueue is missing (`if (!props.onQueue || props.onQueue(draft) === false) return false`, and the same in the plan.send fallback) and show why. Or give the editor's PromptInput the session page's queue handlers.

## 67. The Artifacts pane kept the old Ctrl+Alt+4 when U43A moved the pane keys to panelKey

should-fix · U45 · packages/app/src/signature/panels/artifacts.panel.tsx:9

Switch on, Windows or Linux. Open the Panels menu: Browser shows Ctrl+Shift+2 and Hide side panel shows Ctrl+Shift+0, but Artifacts shows Ctrl+Alt+4. Pressing Ctrl+Shift+4 does nothing. On a layout where AltGr+4 types a character (French, for example), the browser reports Ctrl+Alt+4 as AltGr and altGraphHeld() in context/command.tsx blocks every shortcut, so the pane has no working key there. On a Mac nothing is wrong. shared.md asks for the same digit through panelKey; U45 was joined before U43A brought panelKey and was not updated.

Fix: import { panelKey } from "../registry/panel-key" and set shortcut: panelKey(4).

## 68. The plan card's "too long" sentence sends people to the message box, which does not deliver the reply to the plan

minor · U33 · packages/app/src/signature/i18n/research.ts:20 (shown by packages/app/src/features/research/signature-plan-card.tsx:217)

Switch on, a research plan waits. Type 2,001 characters in the card's reply. The card says "Shorten it, or send it from the message box below." Paste the text into the message box and press Enter. replyText() refuses anything over 2,000 characters, so the message joins the queue and the plan stays open, unchanged. If the person now presses Start research, the unchanged plan runs and the message is only delivered once the session is idle again. If they press Stop, the queue is paused. So the changes they asked for never reach the plan, although the card told them this was the way.

Fix: Say what happens, for example: "This reply is over 2,000 characters. Shorten it to change the plan." Or add that from the message box it waits until the plan is answered.
