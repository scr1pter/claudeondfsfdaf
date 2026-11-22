# connect-app: Connect app leftovers (CN-10 savedAt, CN-15 wording, B4 repair option, CN-12 empty state, task copy)

Branch `connect-app`, cut from origin/main `edbc4a8c3`. It covers five Vector v2 leftover items in the Connect app
area: P1-9 CN-10-savedAt, 28 CN-15-wording (unpinned surfaces), 29 B4-repair-option, CN-12-tasks-pane and
tasks-pane-continue-copy. Everything Connect stays behind `VECTOR_EXPERIMENTAL_CONNECT`, which stays off. The only
change a person can see with Connect off is the finished-task copy in the Background tasks pane.

`connected-workspace-deviations.md` belongs to another branch this wave, so the pointers it should get are listed under
"Lane pointers to fold back" at the end, for the fold-back after merge.

**Test runs.** This branch was drafted without the Bun turn: no test, typecheck or Playwright run was made while
drafting, and none of the red runs or mutation checks below has been run yet. Each section names the test that must
fail without its fix, the source files to revert to see it fail, and the mutation to try. The agent that holds the Bun
turn runs them, one test file at a time (`bun test --timeout 30000 <file>` from the package folder), and records the
red run, the mutation result and the sha256 after the restore here.

## 2026-11-21: CN-10-savedAt, a saved review request carries its age (P1-9)

Files: `packages/app/src/features/connect/directory-review-reservation.ts`, `directory-review-controller.ts`,
`directory-review.tsx`, and their two tests. Behind `VECTOR_EXPERIMENTAL_CONNECT` (the card shows only when the
engine reports `connections`).

**Problem.** The admission marker in session storage was the exact three keys `{requestKey, target, background}`, with
no age. The engine prunes a settled request key once its replay window has passed (`REPLAY_MS`, 24 h, while the
directory or the ledger is full; `RETENTION_MS`, 30 days, otherwise; engine `connect/directory-request.ts:27-29`).
After that, a retry with the same key is a new request and can start a second, possibly billed review, and a saved
`connect_model` approval can skip the consent ask. #66 fixed only the bound-but-unreplayable `consumed` case.

**Lead ruling (recorded).** An app-local `REPLAY_WINDOW_MS` of 24 h, the earliest the engine can prune. A marker that
is that old, or of unknown age, needs an explicit confirmation before a retry sends anything.

**Change.**

- Reservation. A new marker is written as `{requestKey, target, background, savedAt}`, `savedAt` from the clock
  (`now`, an optional input that defaults to `Date.now`). `read()` accepts the legacy three-key shape (unknown age)
  and the four-key shape whose `savedAt` is a safe non-negative integer at most 5 minutes ahead of the clock. Anything
  else still throws "does not match this workspace". The stored raw includes `savedAt`, so `hold(true)`'s raw-equality
  check is unchanged and a retry keeps the same raw and the same key. `request()` still returns only
  `{requestKey, target, background}`, so the POST body is unchanged. New: `REPLAY_WINDOW_MS`, `age(now)` (undefined
  for no captured request or an unknown age) and `stale(now)` (true when a captured request is of unknown age or at
  least `REPLAY_WINDOW_MS` old; false when nothing is captured, so a retry then fails its own `hold(true)` check as
  before).
- Controller. `start(true)` checks the admission's optional `stale` before anything else changes. When it is stale,
  nothing is held or sent: the state gets `confirmRetry: { savedAt? }` and the call returns. `confirmRetry()` clears
  it and runs the same retry, which re-verifies the marker with `hold(true)` and sends the same key once.
  `cancelRetry()` clears the prompt and leaves the marker held. The admission's `age` and `stale` are optional, so the
  existing mock admissions in the controller tests keep their behaviour; the real reservation always supplies them.
  `start` and the new confirm share one body (`begin(retry, confirmed)`), so the start body moved out of the returned
  object and is re-indented by two spaces; `git diff -w` shows only the new lines.
- View. While `confirmRetry` is set, the card shows `staleRetryWarning(...)` with Retry anyway and Cancel in place of
  Retry review start. The copy is the ruling's sentence ("This request is over a day old. Vector may no longer
  remember it, so retrying can start a new review that counts against your plan. Retry anyway?"). For a legacy marker
  of unknown age the first sentence reads "Vector cannot tell how old this request is." instead, because "over a day
  old" would not be known to be true. Hard-coded English, as the rest of these files; no public copy (the card is
  behind the flag).

**Tests (must fail without the fix).**

- `directory-review-controller.test.ts`: "a day-old saved request sends nothing until the retry is confirmed, then its
  original key once" and "an unknown-age saved request ..." (same loop). Without the fix the retry sends at once (the
  unknown-age case), or the four-key marker is refused when the reservation is built (the day-old case). Also "a saved
  request inside the replay window retries at once, as before" (red without the fix only because a four-key marker is
  refused) and "the stale retry warning says Vector may not remember the request and asks before retrying".
- `directory-review-reservation.test.ts`: "a new hold saves the time it was written, and a retry keeps the same raw
  marker and key", "a marker saved before CN-10 still reads, and its unknown age is stale", "a marker is fresh inside
  the engine's 24-hour replay window and stale from its end" (23 h fresh, 24 h and 25 h stale), and "a savedAt that is
  not a whole, non-negative time at most five minutes ahead is refused".
- Red before: revert `directory-review-reservation.ts`, `directory-review-controller.ts` and `directory-review.tsx`.
- Mutation: make `stale` in `directory-review-reservation.ts` always return false. The two controller loop cases go
  red (the retry sends before any confirmation).
- One existing assertion follows the new marker shape: the "an uncertain actual controller refuses retry when its
  saved request is removed/replaced" fake transport compared the stored marker with `request()`; it now expects
  `{ ...request, savedAt: expect.any(Number) }`, which also checks that the saved time is a number. No other test
  changed. `e2e/regression/directory-review.spec.ts` is unchanged: its markers are written by the app and retried
  within seconds, its POST bodies still equal each other, and its replaced marker spreads the saved one, `savedAt`
  included.

**Held.** The engine still decides replay on its own clock; the app's window is a client-side guard and counts from
`savedAt`, which is never later than the engine's settlement. A marker restored into another tab's session storage
keeps its `savedAt`, as it keeps its key.

## 2026-11-21: CN-15 wording on the unpinned surfaces (28)

Files: `packages/core/src/connect/frame.ts`, `packages/engine/src/tool/connect.ts`,
`packages/app/src/features/connect/connect-model.ts`, and the tests `packages/core/test/connect/frame.test.ts`,
`packages/engine/test/connect/place.test.ts` and `packages/app/src/features/connect/connect-model.test.ts`.
`packages/engine/src/tool/connect.txt` is unchanged: the cloud sentence is appended in code, so the file stays
byte-identical. Behind `VECTOR_EXPERIMENTAL_CONNECT` (the tool is offered only while it is on), and the cloud words
show only on an engine whose supervisor set `VECTOR_CLOUD_WORKSPACE_WORKER=1` (`RuntimeFlags.cloudWorkspace`).
`VECTOR_WORKSPACES_ENABLED` stays off.

**Problem.** On a Vector cloud workspace's engine the hub already moves a member of this engine from `local` to
`vector-cloud` (engine `connect/members.ts:157-160`), but what the model and the app read about a review still said
"this computer (local)" and "no charge (local model)" (core `frame.ts` `describeSendsTo` and `describeCost`, printed by
`tool/connect.ts` for review, status and findings), and the app said "This computer" and "Your model server".

**Lead ruling (recorded).** "Vector cloud workspace" wording only when the engine runs in a cloud workspace; byte for
byte today's words otherwise.

**Change.**

- Core `frame.ts`: a new `Where = { cloudWorkspace?: boolean }`. `describeSendsTo(sendsTo, where?)` says "your Vector
  cloud workspace" for `this-computer` when set (never "local"). `describeCost(cost, sendsTo?, where?)` says "no charge
  (model in your Vector cloud workspace)" for a local cost sent to `this-computer` when set. `frame(result, options)`
  takes `cloudWorkspace` and passes it to both. Unset or false, every string is today's.
- A local cost sent to a listed model server keeps "no charge (local model)" and "your model server X (local)" in a
  cloud workspace. The ruling covers "this computer" only, and a model server the user lists is not the workspace.
- Engine `tool/connect.ts`: reads `RuntimeFlags.cloudWorkspace` once at tool init and passes it to the review frame,
  the findings line and the status lines (`describe`). The description is `placeDescription(DESCRIPTION,
  cloudWorkspace)`: connect.txt exactly when unset, and in a cloud workspace connect.txt plus one paragraph,
  `CLOUD_WORKSPACE_NOTE` ("This engine runs in the user's Vector cloud workspace, so "this computer" above means that
  workspace."). No snapshot under `packages/engine/test/tool/__snapshots__` holds the connect description (checked:
  none of the four snapshot files mentions connect or VectorScope), so none changes.
- App `connect-model.ts`: `destinationLabel(destination, place?)` says "Your Vector cloud workspace" for
  `this-computer` when `place.cloudWorkspace` is set, and `memberRows` sets it from the member (`place ===
  "vector-cloud"`; only a member the hub moved pairs `vector-cloud` with `this-computer`, and the native Vector Cloud
  member has no `sendsTo`). `costLabel(result, place?)` says "Model in your Vector cloud workspace" for a local cost
  sent to `this-computer` when set. Unset, both are today's.
- Not touched: core `connect/policy.ts`, engine `connect/hub.ts` and `connect/adapters/vectorscope.ts` (pinned; see
  28-pinned below).

**Tests (must fail without the fix).**

- `packages/core/test/connect/frame.test.ts`: "a cloud workspace engine names this computer as the workspace, never
  local; unset, nothing changes". It pins today's strings literally ("this computer (local)", "no charge (local
  model)") for unset, `{}` and `false`, and that a frame with `cloudWorkspace: false` equals one without it.
- `packages/engine/test/connect/place.test.ts`, inside "the hub in a cloud workspace": "in a cloud workspace, the
  connect tool's review, status and findings say where the diff went" and its pair "without the marker, ...". The
  cloud case runs the real connect tool (the graph of `test/tool/connect.test.ts`, with the fake review member and a
  local-model cost) and checks that review, status and findings say "your Vector cloud workspace", never "this
  computer", that review and status say "Cost: no charge (model in your Vector cloud workspace).", and that the
  description ends with the note. The unset case checks today's words and that the description is connect.txt.
- `packages/app/src/features/connect/connect-model.test.ts`: "a member the hub moved to a cloud workspace sends code to
  that workspace; unset, labels are today's".
- Red before: revert `packages/core/src/connect/frame.ts`, `packages/engine/src/tool/connect.ts` and
  `packages/app/src/features/connect/connect-model.ts`. (`CLOUD_WORKSPACE_NOTE` is imported by the place test, so
  with `connect.ts` reverted the place file does not load; revert only `frame.ts` to see the cloud cases fail on their
  assertions.)
- Mutation: make `describeSendsTo` ignore `where` (always "this computer (local)" for `this-computer`). The frame case
  and the cloud place case go red.

**Remaining (not this item's files).**

- 28-pinned stays blocked until #73 merges and a VectorScope repin is signed off: core `connect/policy.ts:306` (the
  per-run permission prompt, "It leaves this computer, so connect asks every time"), `:370` and `:966-968` (`place()`),
  and engine `connect/adapters/vectorscope.ts:850` (VectorScope's "sent the diff to ..." line). The policy.ts:306 line
  is an in-app permission prompt; if the owner reads "never edit consent text" as covering it, the cloud variant needs
  the owner's OK.
- Other model-facing frames still print the unset words in a cloud workspace: engine `connect/hub.ts:691` (the
  background result written into the tool part; pinned), `connect/note.ts:79` (the background note) and
  `connect/owner.ts:262`. note.ts and owner.ts are not pinned, but they are not in this branch's files; each needs only
  `cloudWorkspace` passed to `ConnectFrame.frame`. A follow-up item.
- App callers that show a run's result do not know the engine's place, so they keep today's labels:
  `findings-card.tsx:190`, `task-rows.ts:116-117` and `:152`, and `phone/remote/model.ts:640`. `task-rows.ts` has the
  member and could pass `{ cloudWorkspace: member.place === "vector-cloud" }`. Not in this branch's files; a follow-up
  item. `directory-review.tsx` reviews a desktop native workspace, which is always this computer, so it passes nothing.

## 2026-11-21: B4, the Connected tools card no longer offers a repair that does not exist (29)

Files: `packages/app/src/features/connect/connect-model.ts`, `connected-tools.tsx`, `connect-model.test.ts` and
`packages/app/e2e/regression/connected-tools.spec.ts`. Core `connect/policy.ts` is not edited (pinned). Behind
`VECTOR_EXPERIMENTAL_CONNECT` (the card shows only when the engine reports `connections`).

**Problem.** The After-run select offered "Review and ask the agent to repair blocking findings", and
`readReviewSettings` passed a saved `repair` through, so the page showed a choice that does nothing. Core
`ConnectPolicy.REPAIR_AVAILABLE` is false (`policy.ts:536-537`, "A13 remains an owner decision"), and the engine gates
every repair path on it, so it already runs a saved `repair` as `report` (`connect/owner.ts:713,727`,
`connect/hub.ts:1691`, `task/notify.ts:892`).

**Lead ruling (recorded).** The repair option stays visible but disabled, and a saved repair reads as report.

**Change.**

- `connect-model.ts`: a local `REPAIR_AVAILABLE = false`, with a comment naming core's. The app does not import core's
  connect policy (it would pull core's review config and its dependencies into the app), so a test pins the two equal
  by reading core's source line. `readReviewSettings` maps a saved `repair` to `report` while it is false, and
  `parseReviewSettings` refuses `repair` with "Repair is not available yet; choose Review and report.". The
  `ReviewSettings` type and the config schema still accept `repair`, so a config written earlier stays valid and the
  engine keeps reading it as report.
- `connected-tools.tsx`: the repair option is `disabled` while `REPAIR_AVAILABLE` is false and reads "Review and ask
  the agent to repair blocking findings (not available yet; reports only)". "Applying a fix still asks for your
  approval." is unchanged.

**Tests (must fail without the fix).**

- `connect-model.test.ts`: "while repair is unavailable a saved repair reads as report and a repair draft is refused"
  and "the app's repair switch matches core's ConnectPolicy.REPAIR_AVAILABLE".
- `e2e/regression/connected-tools.spec.ts`: "the After-run select keeps repair visible but disabled, and a saved repair
  reads as report" (a saved `after_run: "repair"` shows as Review and report; the repair option is disabled and says
  "not available yet"). It runs in the lanes that already run this spec (`connect-app-validation.yml` and
  `test.yml`). `packages/app/e2e/tsconfig.json` (#73's) already lists `./regression/connected-tools.spec.ts`, so it is
  not edited.
- Red before: revert `connect-model.ts` and `connected-tools.tsx`.
- Mutation: drop the `repair` to `report` mapping in `readReviewSettings`. The model case goes red (and the e2e
  case's `toHaveValue("report")`).

**Held.** A13 stays the owner's. When the owner turns repair on, core's `REPAIR_AVAILABLE` and this constant change
together; the pin test fails until both do.

## 2026-11-21: CN-12, the Background tasks pane's empty state steps aside for connected runs

Files: `packages/app/src/features/connect/task-rows-section.tsx`,
`packages/app/src/features/background-tasks/background-tasks-pane.tsx` and
`packages/app/e2e/regression/connected-tools.spec.ts`. Behind `VECTOR_EXPERIMENTAL_CONNECT`: with Connect off,
`connections` is false, the section never reads or renders, it reports 0 rows, and the pane is as before.

**Problem.** The pane's fallback "No background tasks" showed whenever there were no subagents, commands or
interrupted tasks, even while `ConnectTaskRows` listed connect runs below it (CN-12 Held, first bullet).

**Lead ruling (recorded).** Fix the empty state; the launcher badge and the child-session listing are accepted
omissions.

**Change.**

- `ConnectTaskRows` takes an optional `onRows(count)`, called with the number of rows shown whenever it changes, so 0
  while hidden, refused, off or not yet read, and 0 again when the section unmounts.
- The pane holds `connectRows` (a signal set from `onRows`), and the empty-state fallback renders only when
  `!computerCard() && connectRows() === 0`. The subagent list, the Hands card and the section itself are unchanged.

**Tests (must fail without the fix).**

- `e2e/regression/connected-tools.spec.ts`: "the Tasks pane hides its empty state while a connected run is listed, and
  shows it again when none is". With one connect run and no subagents the pane lists the run and does not say "No
  background tasks"; after an event whose owner read returns no runs, the section is gone and the empty state shows.
  It runs in `connect-app-validation.yml` and test.yml's app e2e job, as the other cases in this spec do. The app has
  no rendering test for the pane, so a unit test would not reach the fallback.
- Red before: revert `background-tasks-pane.tsx` (and `task-rows-section.tsx`, which then only drops an unused prop).
- Mutation: remove `&& connectRows() === 0`. The first half of the case goes red.
- `e2e/regression/background-commands.spec.ts` ("No background tasks" with no connections) and `hands-run.spec.ts`
  (not shown beside the Hands card) are unchanged and still hold: the first has no connected runs, and the second
  keeps the `!computerCard()` condition.

**Accepted omissions (recorded).**

- Launcher badge. `background-tasks-button.tsx:17` counts `tasks.runningCount()` only. Connect rows come from an
  owner-only, throttled `/runs` read that runs only while the pane is mounted; counting them on the closed pane would
  need an always-on read per event, and Connect is off by default (Q1). Revisit with Q1.
- Child sessions. `features/connect/task-rows.ts:36` keeps only runs whose requester is the root conversation. A
  subagent cannot hand work to VectorScope: the connect tool refuses a subagent (`tool/connect.ts` `SUBAGENT`, :101
  and :385) and the hub refuses one again ("A subagent cannot hand work to another member.", `connect/hub.ts:955`), so
  a child-session hand-off run cannot exist, and the filter fails closed.

## 2026-11-21: tasks-pane-continue-copy, a finished task no longer sends people to a session that refuses prompts

Files: `packages/app/src/features/background-tasks/background-tasks-pane.tsx` and two new files beside it,
`task-continue-copy.ts` and `task-continue-copy.test.ts` (no other wave-B branch or open PR names them). Not behind a
flag: this is the one change on this branch a person sees with Connect off.

**Problem.** Under a finished task that cannot be continued from the pane, the message box said "This task has
finished. Open its session to continue; your draft is kept." The child session page refuses prompts
(`i18n/en.ts:261` "Subagent sessions cannot be prompted.", and `:263` "This is a subagent. Talk to it from Background
tasks."), so the advice looped back to the pane.

**Change.** The note comes from a new pure module, `task-continue-copy.ts`: `taskMessageNote(editable)` returns
`TASK_DELIVERED_COPY` ("Delivered at the next safe step. Your conversation stays open.", byte for byte the old running
branch) or `TASK_FINISHED_COPY` ("This task has finished and takes no more messages. Ask in your conversation to
continue its work; your draft is kept."). The pane renders `taskMessageNote(editable())` in place of the inline
strings. Hard-coded English, as the pane's other task copy; no i18n key is added, and no other locale has the old
string. `background-tasks.ts` (codium-multiagent-tests' this wave) is not touched; the "Delivered at the next safe
step" branch and the resumable and ask-to-continue branches are unchanged.

**Tests (must fail without the fix).**

- `task-continue-copy.test.ts`: "a finished task that takes no more messages points to the conversation, never to its
  session", "a running task's note is unchanged", and "the pane shows this note and no longer sends people to the
  task's session" (reads `background-tasks-pane.tsx` and checks it renders `taskMessageNote(editable())` and no longer
  contains "Open its session"; the app has no rendering test for the pane).
- Red before: revert `background-tasks-pane.tsx` (the third case fails) and remove `task-continue-copy.ts` (the first
  two fail to load).
- Mutation: put the old sentence back in `TASK_FINISHED_COPY`. The first case goes red.

**Held.** The fallback also shows for a task that is still live but whose engine says it takes no messages
(`controls.message` false, not continuable because it is live). Both the old and the new copy then say "finished".
That predates this item and is left for the pane's owner.

## Lane pointers to fold back

For the fold-back after merge (later item wave-b-lane-pointers). `connected-workspace-deviations.md` belongs to
connect-permission-rulings this wave, so nothing below is written there yet.

- `connected-workspace-deviations.md`, CN-10 entry, Held, first bullet ("*CN-09's replay-window request is not
  built.*", about :1243 at `edbc4a8c3`): built by `connect-app` on 2026-11-21. The marker carries `savedAt`, and a
  retry of a marker at least 24 h old or of unknown age waits for an explicit confirmation. See "CN-10-savedAt" in
  `v2-p0/connect-app.md`.
- `connected-workspace-deviations.md`, CN-15 entry (2026-11-15, CW-24a), Held, "*Wording inside a cloud workspace*"
  (about :1610): the unpinned surfaces are done by `connect-app` (core `frame.ts`, engine `tool/connect.ts`, app
  `connect-model.ts`). Still open: 28-pinned (core `policy.ts`, engine `hub.ts:691` and `adapters/vectorscope.ts:850`),
  engine `connect/note.ts:79` and `connect/owner.ts:262`, and the app's run-result labels. See "CN-15 wording" in
  `v2-p0/connect-app.md`.
- `connected-workspace-deviations.md`, the A13 holds (:231 and :275): the Connected tools card now shows the repair
  option disabled ("not available yet; reports only") and reads a saved repair as report; A13 stays the owner's. See
  "B4" in `v2-p0/connect-app.md`.
- `connected-workspace-deviations.md`, CN-12 entry, Held, first bullet ("The empty-state copy ... can show above
  connect rows, and the launcher badge does not count connect runs", about :1397): the empty state is fixed by
  `connect-app`; the badge and the child-session runs (third bullet) are accepted omissions by lead ruling, with the
  reasons in "CN-12" in `v2-p0/connect-app.md`.
- Codium polish (triage item 21, which planned `v2-p0/codium-polish.md` beside item 22): tasks-pane-continue-copy was
  built here instead. See "tasks-pane-continue-copy" in `v2-p0/connect-app.md`.
