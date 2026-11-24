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
