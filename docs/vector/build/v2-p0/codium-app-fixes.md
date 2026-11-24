# codium-app-fixes: the helper settle signal, push renewal and the cloud computer's delete

Branch `codium-app-fixes`, cut from origin/main `edbc4a8c3` and refreshed by merge from origin/main `ab4b352d4` on
2026-11-23. Three P2 items of the Vector v2 leftover list, all in the desktop app, the phone app and their shared cloud
computer modules: b09a-1-settle-signal, phone-pushsubscriptionchange and hosted-erase-rebuild-ui. A fourth item,
b09-helper-ask-double-alert, was drafted here and moved out on 2026-11-23 (see the next section). This entry replaces
the planned `codium-alerts.md`, `phone-push-renewal.md` and `hosted-erase-ui.md`. No switch changes: every flag named
in the v2 rules stays off, and no website copy says anything new is available.

Draft PR: the phone app is built into the website (`vercel.json`, `build:phone`) and deploys on every push to main, so
the new `pushsubscriptionchange` handler in the phone's service worker reaches every paired phone at merge. The lead
takes a final look.

**Evidence status.** The drafter did not hold the Bun turn, so no test, typecheck or mutation was run while drafting.
Each section names its proving tests, the source files to revert for red-before, and its mutation. The Bun-turn holder
records the red-before run, the green run, the mutation and the sha256 after each restore in the "Runs" lines below
before the PR leaves draft.

## 2026-11-23, b09 moved out (owner decision)

b09-helper-ask-double-alert ("Hands' second, helper-titled phone alert for a helper's ask") is not fixed by this
branch. Codex's held draft PR #87 (`v2-followups`, commit `b777e20c`, doc `v2-p0/helper-alert-validation.md`) adds a
guard for the same double alert to the same two files (`packages/app/src/pages/layout/ask-notification-controller.ts`
and its test), and #87 holds that commit as an owner decision, out of the merge queue. A branch may not edit files an
open PR touches, so this branch's b09 commit (`c49fd91f2`, drafted 2026-11-22) is reverted here by a revert commit (no
history rewritten). `git diff --name-only origin/main...HEAD` no longer lists the controller or its test.

**Owner decision: which B09 version ships.** The two versions differ:

- #87's `b777e20c` skips the controller's phone alert for every child session with an object `metadata.subagent`,
  whatever its status. `createHelperPhoneAlerts` on main sends nothing while the helper's conversation is the one
  being viewed (`input.viewed(directory, notice.parent)`), so with #87 a helper's ask in a conversation open on the
  computer reaches no phone at all, while a root's ask in an open conversation still does (WP A41). That breaks the
  spec's lead ruling "never leave a helper ask with no phone alert".
- `c49fd91f2` skips only a helper whose lifecycle `status` is `running` (the attention watcher in `task/attention.ts`
  marks `waiting` only for those; every task-tool run, foreground or background, starts the background job the watcher
  needs), sends the one alert itself, titled with the conversation, while that conversation is open on the computer,
  and keeps the old alert for a helper whose conversation cannot be read, has a parent itself or is internal.

If the owner keeps #87's version, nothing here changes. If #87's B09 commit is dropped or #87 closes, `c49fd91f2` (it
stays in this branch's history) can come back in a small follow-up branch. b09a-1 below never touched the controller
and does not depend on b09.

## 2026-11-22, b09a-1-settle-signal

**The gap.** `createHelperPhoneAlerts` waits `SETTLE_MS` (3 s) and then checks the helper is still waiting. A permission
that auto-accept answers, but whose answer takes longer than 3 s to reach the engine and clear `waiting`, still sent "A
helper needs you" to the phones.

**Lead ruling applied.** A module-level answering registry, marked by `autoRespond`; the 3 s settle stays as the
fallback for requests the registry never saw (another computer's auto-accept, an older engine).

**The change.**

- New `packages/app/src/context/permission-answering.ts` (a new pure module beside the listed files; no other wave-B
  branch or open PR names it): `createAnsweringRegistry({ limit, ttlMs, now })`, at most 1,000 ids for an hour each, as
  the permission context's own answered list, and the app's singleton `markAnswering`, `isAnswering` and
  `clearAnswering`. Module-level because `NotificationProvider` sits outside `PermissionProvider` in `app.tsx`, so
  `usePermission()` cannot be reached from `notification.tsx`.
- `packages/app/src/context/permission.tsx`: `autoRespond` calls `markAnswering(permission.id)` before `respondOnce`,
  only when `willAutoRespond` answered true, so a held (phone-turn) request is never marked. When `respond` fails, the
  request is cleared again (`clearAnswering`), since it then waits for a person.
- The registry is not cleared on `permission.replied`: the reply can arrive before the engine's `session.updated`
  clears the wait, and clearing then would let the late wait through. The hour's expiry and the 1,000 bound keep it
  small.
- `packages/app/src/context/helper-phone-alert.ts`: `helperPhoneAlert` includes `requestID` for a wait when
  `waiting.requestID` is a string (the engine's `Waiting` schema always has it, `tool/subagent-lifecycle.ts`).
  `createHelperPhoneAlerts` takes an optional `answering(requestID)` and skips a wait whose request is answering, both
  before the settle and after it (the mark may land while the wait settles).
- `packages/app/src/context/notification.tsx` wires `answering: isAnswering`.

**Tests.**

- `packages/app/src/context/helper-phone-alert.test.ts`: "a wait that auto-accept is answering sends nothing even when
  the answer lands after the settle" (`settleMs: 10`, `answering: (id) => id === "per_1"`, no clearing update for 30 ms;
  the helper's next request `per_2` still alerts once); "a wait whose answer auto-accept starts during the settle sends
  nothing"; "a wait names its request; an interruption names none".
- `packages/app/src/context/permission-answering.test.ts` (new): mark and clear; the 1,000 bound dropping the oldest
  (and a mark moving its id to the newest end); the hour's expiry and pruning.

Red-before: revert `helper-phone-alert.ts`; the first two helper cases fail (the wait for `per_1` sends after the
settle) and the third fails (no `requestID`). The registry test fails to import without `permission-answering.ts`.
Mutation: make `answering` ignored (`answered` always false); the first case fails.

Runs: pending the Bun turn (`bun test --timeout 30000 src/context/helper-phone-alert.test.ts` and
`bun test --timeout 30000 src/context/permission-answering.test.ts` from packages/app).

## 2026-11-23, phone-pushsubscriptionchange

**The gap.** The phone's service worker (`packages/app/src/phone/sw.ts`) listened to install, activate, push and
notificationclick only. When the browser rotates or drops the phone's push subscription it fires
`pushsubscriptionchange`; nothing heard it, so the server kept the dead endpoint (deleted only on the push service's
next 410) and the phone stopped alerting without a word, while the Alerts page just showed "off".

**Lead ruling applied.** Re-subscribe in the worker with the old VAPID key, register on the next open, and show a stale
notice if that fails. Further rulings, recorded here:

- The record lives in an IndexedDB database of its own, `vector-phone-push` (store `renewal`, key `current`), not in
  the alert keys' database `vector-phone`: a new store there would bump the version of the database the worker reads on
  every push. A42 made the same call for `vector-phone-remote` (`codium-deviations.md`, A42).
- The record is cleared on sign-out (`app.tsx` `leave`, beside `forgetAlertKeys`), so a later sign-in never registers a
  renewal made under the earlier one, and when the person turns alerts on or off on the Alerts page (the stale note has
  then done its job).
- A registration the server refuses (any status but 0, 401, 408, 429 or 5xx: a lapsed plan's 402, an invalid
  subscription's 400, a refused origin's 403) turns the record `stale`, so the Alerts page offers to turn alerts on
  again, and turning them on says why in plain words (`alertsErrorText`). A retryable failure keeps it pending for the
  next start.
- The old endpoint is deleted (`DELETE /api/notify/subscribe {endpoint}`) only after the new subscription is
  registered, and only when it differs. A failed delete still clears the record: the push service's 410 removes the old
  endpoint on the next send.
- With no `newSubscription` in the event and no server key on the old subscription, the worker takes the browser's
  current subscription when there is one; otherwise the record is stale.
- While the record is stale the page shows the switch as off even if the browser still holds a subscription (one the
  server refused); "Turn on alerts" then reuses a same-key subscription and registers it again (`turnOnAlerts`).

**The change.**

- New `packages/app/src/phone/push-renewal.ts` (a new pure module beside the listed files; no other wave-B branch or
  open PR names it): `renewSubscription` (the worker's side), `registerPending` (the app's side), `browserRenewalStore`,
  `decodeRenewal`, `renewalNotice` and `STALE_NOTICE`. It imports only types, since the worker is bundled on its own
  without path aliases (`src/phone/build.ts`). Neither function throws, and every storage call goes through a wrapper,
  so a store that rejects or throws never fails the worker's or the app's call.
- `packages/app/src/phone/sw.ts`: declares the event and `registration.pushManager` locally, as the file does for the
  others, and adds the `pushsubscriptionchange` listener: `event.waitUntil(renewSubscription(…).catch(() => undefined))`
  inside try/catch, so a fault never blocks push or notificationclick handling. Still no fetch handler.
- `packages/app/src/phone/app.tsx`: `Signed` calls `registerPending` on mount with the same refreshed-session
  `phoneApi` wrapper Remote uses; `leave` clears the record.
- `packages/app/src/phone/routes/notifications.tsx`: reads the record; while it is stale, shows "Alerts stopped on this
  phone. Turn them on again." above the switch; turning alerts on or off clears it.

**Tests.** New `packages/app/src/phone/push-renewal.test.ts` (beside `push.test.ts`, which is unchanged; no other
wave-B branch or open PR names the new file). Fakes only: the browser's push manager, the record's storage, and the
site's API behind the real `phoneApi` (the wiring `app.tsx` uses), so the wire bodies and the bearer header are checked.
No push service and no network.

- "renewal without a new subscription subscribes again with the old key and keeps it pending"
- "a new subscription the event already carries is kept pending without subscribing again"
- "a subscribe failure keeps a stale record, and the Alerts page says alerts stopped" (also: no key and no current
  subscription)
- "storage that throws never makes the renewal throw" (a store that rejects, one that throws, and no push manager)
- "a pending subscription is posted once, the old endpoint deleted and the record cleared"
- "a failed delete of the old endpoint still clears the record; no old endpoint means no delete"
- "a registration Vector cannot take now stays pending for the next start, and nothing is deleted" (offline, 401, 429,
  503)
- "a registration the server refuses turns stale, so the Alerts page offers to turn alerts on again" (402)
- "storage that throws never makes the registration throw, and a stale record is not registered"
- "a stored record is read leniently: anything malformed reads as no record"
- Sources: "the service worker handles pushsubscriptionchange inside waitUntil, with a catch"; "the app registers a
  pending renewal at start; sign-out and the Alerts switch clear the record".

Red-before: delete `push-renewal.ts` and revert `sw.ts`, `app.tsx` and `routes/notifications.tsx` to origin/main; the
file fails to import, and with the module alone restored the two source cases fail (no listener, no `registerPending`,
no clears). Mutations: (1) skip the DELETE (drop the `if (record.oldEndpoint …)` statement in `registerPending`): "a
pending subscription is posted once, the old endpoint deleted and the record cleared" fails; (2) skip storing (drop
`await quietly(() => input.store.write(record))` in `renewSubscription`): "renewal without a new subscription subscribes
again with the old key and keeps it pending" and "a subscribe failure keeps a stale record…" fail.

Not covered here: a real browser's `pushsubscriptionchange` (no push service in tests). `src/phone/phone.test.ts` walks
the worker's imports (`script/browser-imports.ts`) and must still find no Node or Bun module.

Runs: pending the Bun turn (`bun test --timeout 30000 src/phone/push-renewal.test.ts`, then
`bun test --timeout 30000 src/phone/phone.test.ts` and `bun test --timeout 30000 src/phone/push.test.ts` from
packages/app).

## 2026-11-23, hosted-erase-rebuild-ui

**The gap.** The API deletes a computer and its disk (`POST /api/hosted/computers {computer, action: "erase"}` in
`api/_lib/hosted-api.ts`, `eraseHostedComputer` in `api/_lib/hosted-sessions.ts`), and the computers list answers
`rebuild: true` for an included computer below the image floor (`hostedComputers`, H2a). No client sent erase
(`hosted-requests.ts` had the `computers` GET only, and no screen read it), so nothing showed `rebuild`, and a person
whose computers were all below the floor could only read the start's refusal ("This cloud computer needs to be
rebuilt."), with no way to rebuild. No browser spec covered the kept files' "Download your files" offer either.

**Lead rulings applied.** Erase and `rebuild` are built in today's screens: the Signature app map redraws the desktop
cloud bar but says to build its one-line states from the code, and the phone is not in the canvas, so the redesign
copies this code. Further rulings, recorded here:

- "Delete this computer" is offered only on a computer that answers `rebuild: true`, the one case the server's own
  comment names for it ("An ended plan's kept disk, or a computer the plan no longer includes, can only be downloaded,
  so nothing asks to erase it"). Deleting a healthy computer stays off the screens.
- The confirmation is the screens' own two-step pattern, as Stop and "Download your files" already are: the first tap
  shows "Delete this computer? Its disk and files are deleted. This cannot be undone." with "Delete it" and "Cancel";
  nothing is sent before "Delete it". Not a modal dialog.
- The button waits (disabled, with "A session is running on it. Stop the session first.") while the computers list says
  the computer runs a session or a live session in the status is on it. vectordev.ai still decides: its 409
  `HOSTED_SESSION_RUNNING` shows in its own words.
- The computers list is read when the cloud computer first shows (desktop) or the page opens (phone), after each
  action, and on the desktop when a start is refused with `HOSTED_REBUILD_REQUIRED`; never at the status's cadence,
  since the list and the status share the 600-an-hour `hosted-read` limit. Only while the plan includes the cloud
  computer (an ended plan's page never asks).
- After a deletion the desktop shows a toast ("Computer deleted", then the copy below), since its line leaves the bar
  once the list is read again; the phone shows the same words at the top of the page.

**The change.**

- `packages/app/src/features/cloud/hosted/hosted-requests.ts`: request kind `erase` → `POST /api/hosted/computers`
  with exactly `{computer, action: "erase"}`, the computer a whole number 1..3 (`LIMITS.computers`, the server's
  `MAX_COMPUTERS`). The desktop's main process sends every screen request through `hostedRoute`
  (`packages/desktop/src/main/hosted-client.ts`), so it needs no change.
- `packages/app/src/features/cloud/hosted/hosted-model.ts`: `decodeComputers` (lenient; no generation is kept),
  `rebuildView` (one item per `rebuild: true` computer, naming the computer when the account has several), `decodeErase`,
  and the copy: `REBUILD_LINE` "This computer needs to be rebuilt before it can run a job. Delete it to rebuild it; its
  files are deleted.", `ERASE_ACTION` "Delete this computer", `ERASE_CONFIRM`, `ERASE_WAIT` and `ERASE_DONE` "The
  computer and its files were deleted. Vector makes it again for your next job." No amount, no promise.
- `packages/app/src/features/cloud/hosted/hosted-composer.tsx`: the window-shared computers list beside the shared
  status (`readComputers`), `rebuild` on `useHostedComputer`, one quiet row per computer to rebuild in the bar
  (`data-component="hosted-rebuild"`), and the start dialog reading the list again on `HOSTED_REBUILD_REQUIRED`.
- `packages/app/src/phone/routes/computer.tsx`: the same rows (`data-component="phone-rebuild"`) through the phone's API
  helper.

**Tests.**

- `packages/app/src/features/cloud/hosted/hosted-requests.test.ts`: "deleting a computer (H2a's rebuild) names one
  computer and the erase action, nothing else" (the body for 1..3, extra fields dropped, 0, 4, 1.5, "1", missing,
  null, -1 and NaN refused).
- `packages/app/src/features/cloud/hosted/hosted-model.test.ts`, describe "rebuilds (H2a)": "the computers list is read
  leniently, and keeps no generation"; "the rebuild line and the delete show only for a computer that answers rebuild:
  true"; "a computer with a session on it waits: from the list, or from a live session in the status"; "a deletion's
  answer names the computer; a refusal shows vectordev.ai's own words". The file's copy guard ("no amount, price or
  token count; no GitHub or Actions; no promise") reads the new copy and the phone page.
- `test/hosted-clients.test.ts`, describe "deleting a computer to rebuild it, from the screens (H2a)": "the list says
  which computer to rebuild; the erase waits while a session runs, then deletes it" (the real route with the floor set:
  `rebuild: true` while a session runs, the erase refused 409 in the server's words, then deleted, and the list no
  longer asks); "the phone's website session is accepted for both, and a bad computer number never leaves the screens".
  `send` now routes `/api/hosted/computers` to `handleHostedComputers`.
- New `packages/app/e2e/regression/hosted-kept-files.spec.ts` with the new fixture
  `packages/app/e2e/fixtures/hosted-kept-files.html` and `.jsx` (new test files beside the listed spec; no other wave-B
  branch or open PR names them): the phone's real Cloud computer page against `/api/hosted/*` answered by the spec. "an
  ended plan's kept files: Download your files asks first, starts once, then Open the download"; "a computer to rebuild:
  the line, Delete this computer confirmed first, the server's words, then the erase"; "a computer to rebuild with a
  session on it: Delete this computer waits". The spec is not added to `packages/app/e2e/tsconfig.json`, which PR #73
  touches; Playwright runs it from `testDir` (Vector Codium's browser picker takes specs a branch adds), but
  `typecheck:e2e` does not cover it until that list is folded in after #73.

Red-before: revert `hosted-requests.ts` and `hosted-model.ts` (and the two screens) to origin/main; the requests case
fails (`erase` maps to nothing), the model file fails to import the new names, the hosted-clients cases fail ("the
screens may not send"), and the e2e rebuild cases find no row. The kept-files e2e case covers existing behaviour (H1c)
and passes before and after; it is the browser spec the item asked for. Mutation: drop the rebuild branch (remove
`.filter((item) => item.rebuild)` in `rebuildView`); "the rebuild line and the delete show only for a computer that
answers rebuild: true" fails.

Runs: pending the Bun turn (`bun test --timeout 30000 src/features/cloud/hosted/hosted-requests.test.ts` and
`bun test --timeout 30000 src/features/cloud/hosted/hosted-model.test.ts` from packages/app;
`bun test --timeout 30000 test/hosted-clients.test.ts` from the repo root; then `src/phone/phone.test.ts`, whose copy
rules read `routes/computer.tsx`). The e2e spec runs in CI (Vector Codium, `browser_specs` naming
`hosted-kept-files.spec.ts`); not run locally.

## Lane pointers to fold back

For the fold-back after merge (wave-b-lane-pointers); this branch writes only into the lane docs it lists.

- `docs/vector/build/codium-deviations.md`, A38 ("A38 phone app shell"): the phone's service worker now handles
  `pushsubscriptionchange` (re-subscribes with the old key, the app registers it at its next start, a stale note on the
  Alerts page when that fails); `v2-p0/codium-app-fixes.md`, "phone-pushsubscriptionchange".
- `docs/vector/build/codium-a38-phone-app-notes.md:78` ("`pushsubscriptionchange` is not handled: the worker has no
  session to re-register with. Opening Alerts again re-registers."): now handled; the same pointer.
- `docs/vector/build/codium-a42-remote-phone-notes.md:102` ("`pushsubscriptionchange` is still not handled (A38's
  note)"): now handled; the same pointer.
