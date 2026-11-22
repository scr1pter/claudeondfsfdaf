# codium-app-fixes: helper phone alerts, push renewal and the cloud computer's delete

Branch `codium-app-fixes`, cut from origin/main `edbc4a8c3`. Four P2 items of the Vector v2 leftover list, all in the
desktop app, the phone app and their shared cloud computer modules: b09-helper-ask-double-alert, b09a-1-settle-signal,
phone-pushsubscriptionchange and hosted-erase-rebuild-ui. This entry replaces the planned `codium-alerts.md`,
`phone-push-renewal.md` and `hosted-erase-ui.md`. No switch changes: every flag named in the v2 rules stays off, and
no website copy says anything new is available.

Draft PR: the phone app is built into the website (`vercel.json`, `build:phone`) and deploys on every push to main, so
the new `pushsubscriptionchange` handler in the phone's service worker reaches every paired phone at merge. The lead
takes a final look.

**Evidence status.** The drafter did not hold the Bun turn, so no test, typecheck or mutation was run while drafting.
Each section names its proving tests, the source files to revert for red-before, and its mutation. The Bun-turn holder
records the red-before run, the green run, the mutation and the sha256 after each restore in the "Runs" lines below
before the PR leaves draft.

## 2026-11-22, b09-helper-ask-double-alert

**The gap.** `ask-notification-controller.ts` called `phoneAlert(session)` for every observed `permission.asked` and
`question.asked` that auto-accept does not answer, whatever the session. For a helper (subagent) the engine's attention
watcher also marks `metadata.subagent.waiting`, and `createHelperPhoneAlerts` (wired in `notification.tsx`) sends "A
helper needs you: <conversation>". One ask gave two phone alerts, and the first ("Needs you: <helper title>") named the
helper's own title, which the B09 privacy reading keeps off the phone.

**Foreground-helper reading (recorded for the lead).** `task/attention.ts` (`asked`, around line 194) marks `waiting`
only for a child that has a `parentID`, is not internal, whose lifecycle `status` is `running` and whose background job
is `running`. Every task-tool run, foreground or background, a workflow agent's included, starts that job with the
child's id (`tool/task.ts`, `background.start({ id: nextSession.id, … })` around line 1974; a foreground run then waits
on `background.wait` for it). So a running helper always has a running job record, and the attention watcher marks
`waiting` for each ask it makes, foreground helpers included. The controller therefore narrows its skip to what the app
can see: `parentID` is a string, `metadata.subagent` is a plain object, and `metadata.subagent.status === "running"`.

**Lead ruling applied.** Skip the controller's phone alert only for helpers the helper path covers, and never leave a
helper's ask with no phone alert:

- The helper path stays quiet while the helper's conversation is the one open on the active server
  (`viewedInCurrentSession`), and every root ask's phone alert goes whoever is looking (WP A41). So when the
  conversation is open (`viewed(conversation)`), the controller sends the one phone alert itself, titled with the
  conversation (the root session it resolved), never with the helper's title.
- A helper whose conversation cannot be read, has a `parentID` itself, or is internal keeps the controller's alert as
  before (the helper path's `allowed` check would drop it).
- Unchanged: the OS notification, the sound and the toast; the five-second cooldown; auto-answered and internal asks.
- A second ask while the helper's first still waits gets no new helper-path alert (the engine keeps the first `since`);
  the standing "A helper needs you" covers it. A helper whose `waiting` moves on to its next request alerts again.

**The change.** `packages/app/src/pages/layout/ask-notification-controller.ts`: the local `Session` type gains
`metadata?: unknown` (`sync.session.resolve` already returns the SDK `Session`, which carries it, so the wiring in
`ask-notifications.ts` is unchanged); new exported `helperConversation(session)`; the phone alert goes through a local
`phone(session, directory)` that applies the ruling above and is fenced by `close()` while it reads the conversation.

**Tests** (`packages/app/src/pages/layout/ask-notification-controller.test.ts`; the fixture's `resolve` now reads other
sessions by id from `state.others`):

- "a helper's ask reaches the phones once, from the helper path, while the desktop still alerts": a running helper's
  permission sends no phone alert while the sound, OS notification and toast still happen; a root conversation's ask
  then pushes one.
- "a helper's ask in the conversation open on this computer reaches the phones from here, titled with the
  conversation": the one phone alert carries the root session.
- "a helper the helper path does not cover keeps its phone alert": not running, no lifecycle record, conversation
  unreadable, conversation internal.
- "closing a server while a helper's conversation is read sends no phone alert".

Red-before: revert `ask-notification-controller.ts`; the first two cases fail (the phones get the helper's id).
Mutation: delete the guard (make `phone()` send `input.phoneAlert?.(session)` for every session, as before); the first
case fails.

Runs: pending the Bun turn (`bun test --timeout 30000 src/pages/layout/ask-notification-controller.test.ts` from
packages/app).
