# remote-run-hold: remote-detached-asks and remote-phone-spec

Branch `remote-run-hold`, cut from origin/main `f3db26e12`. It covers two Vector v2 leftover P2 items on the phone's
connect review path on the desktop. No flag changes: Remote and connected tools stay off (`VECTOR_EXPERIMENTAL_CONNECT`
stays off), and nothing here is reachable until the owner turns them on.

The branch was drafted without the Bun turn: the drafter ran no test, typecheck or mutation. Each section lists the
red-before runs and mutations the verifier runs and records here, with the sha256 of each file after its restore.

Files: `packages/desktop/src/main/remote-routes.ts`, `remote-routes.test.ts`, `packages/app/e2e/fixtures/remote-phone.jsx`,
`packages/app/e2e/regression/remote-phone.spec.ts` and this file. `remote-link.ts`, `remote-link.test.ts`, the e2e
tsconfig and `remote-phone.html` are unchanged.

## 2026-11-23, remote-detached-asks: a phone-started review holds its conversation until its run ends (ruling R5, desktop half)

**What was wrong.** A phone's review start marked its conversation in `RemoteTurns` (remote-routes.ts:376 at
`f3db26e12`), and `observe` (:180) dropped that mark at the conversation's next `session.idle` or idle
`session.status`. The engine runs a start as the conversation's turn and sets it idle as a background start returns
(engine connect/owner.ts `own`), so that idle came right after the start. The review then ran on in the background
and kept asking `connect` and `connect_model` questions in the requester's session, and those reached the app's
auto-accept (permission-auto-respond.ts `phoneTurnAllows` asks `isPhoneTurn`, which is `RemoteTurns.has`).
connected-workspace-deviations.md recorded this as the Known limit "Asks after detach are not held (for CN-18)".

**Lead rulings.**

- R5 option A, the desktop half (v2-rulings.md): the desktop keeps the phone's hold until the run ends. No hub.ts
  change. The engine half (the early answer and the hub repin) stays with `remote-review-detach`.
- A start whose engine answer names no run id keeps today's behaviour, the release on idle, and logs nothing new. The
  same holds for a non-2xx answer, a run id outside the computer's run rule (`isRun`), an answer with no status, and a
  run that is already done: none of them can be released later by a run update, so holding them would risk a hold
  that never ends.
- Which statuses end a run: `Connect.RunStatus` is `queued | running | done` (schema connect.ts:461). Completed,
  partial, refused, failed and cancelled are result states of a `done` run (:378), so `done` is the only ended
  status. A run update releases its hold only when its status is `done`. A status this build does not know keeps the
  hold (questions go to a person). A test pins the schema's set, so a status the schema adds fails CI until it is
  sorted.
- Two additions beyond the copied spec, both fail-safe:
  - A start still waiting on the engine holds its conversation (`starting`). The engine sets the conversation idle
    before its HTTP answer reaches the desktop, and that idle drops the mark. Without this hold there would be a gap
    between that idle and `holdRun`, in which a question from the detached run could reach auto-accept.
  - `RemoteTurns` remembers the last 256 runs it saw end. A run whose `done` arrives before its start's answer then
    holds nothing, instead of holding until the conversation is deleted.
- `startReview` now asks `isMarked(sessionID)` where it asked `has([sessionID])`. On main the two were the same: for
  one session, `has` was the mark. A run an earlier review holds is not a mark: if it stood in for one, the new start
  would hold nothing of its own once that run ended, and a refused start would lose the hold it keeps until the next
  idle today.

**The fix** (remote-routes.ts at this branch).

- `RUN_ENDED` (:89) is the set `{"done"}`, and `ENDED_KEPT` (:91) is 256.
- `createRemoteTurns` (:158) keeps three new things beside `marked`: `runs` (run id to conversation), `ended` (runs seen
  ending, oldest first) and `starts` (conversations with a start in flight, counted). `mark`, its restore function and
  the inherited-helper rules are unchanged.
  - `holdRun(sessionID, runID)` holds the conversation until that run ends, unless the run is already in `ended`.
  - `starting(sessionID)` holds the conversation and returns the function that ends that hold. The function works once.
  - `isMarked(sessionID)` is the mark alone.
  - `has()` is true while a session is marked, has a start in flight, or holds a run. The app passes a request's whole
    lineage, so a helper below the conversation is held too.
  - `observe` handles `connect.run.updated` first. It uses the payload remote-link.ts hands on, `{sessionID?, run}`.
    It drops the run's hold only when `run.status` is in `RUN_ENDED`, then records the run in `ended`, trimmed to
    `ENDED_KEPT`. An idle still drops only the mark. `session.deleted` drops the mark and every run of that
    conversation.
  - `size` counts the distinct sessions held by a mark, a start or a run. remote-link.ts reads the engine's events
    while it is above 0 (remote-link.ts:377 and :401), so the stream stays open until the run's end is seen.
- `startReview` (:416-480): it marks the conversation only when it has no mark, then holds it with `starting` until the
  answer is in (`try`/`finally`). On a 2xx whose body is a run with an admitted id and a status other than `done`, it
  calls `holdRun` before the `finally` ends the start's hold, so there is no gap.
- remote-link.ts needed no change: it lists `connect.run.updated` in `STREAMED` (:89) and passes every event to
  `turns.observe` (:399), streamed or not.

**Tests** (remote-routes.test.ts). `setup()`'s fake engine can now answer a review start with `starts.answer`, and
`starts.answered` runs just before that answer goes back. Unset, a start answers a plain 200 that names no run, as
before, so every existing case is unchanged. There is a new describe at :1183, "a review that runs on after its
conversation is idle (ruling R5)", with six tests:

1. "its conversation stays held after it is idle, until that run reports it is done": the conversation is still held
   after both kinds of idle (a later `connect` ask there, and a helper's below it, wait for a person) and `size` is 1.
   Another run's `done` (same conversation or another), the run's own `queued` or `running`, and an update with no
   status release nothing. Its own `done` releases.
2. "the idle the engine sets as a start returns, seen before the answer, leaves no gap before the run is held": the
   idle is observed from `starts.answered`, and the conversation is still held at that moment. It is held after the
   answer until the run is done. A start that names no run is released with its answer.
3. "a deleted conversation holds none of its runs; another conversation's run keeps its own hold".
4. "a start the engine did not take, or whose answer names no run in flight, keeps the release on idle": 400 and 503
   answers with run bodies, a 200 with no run, a null body, an array, an id outside the run rule, a numeric id, no
   status, and a run already done are all released at the next idle. A run whose `done` was seen before the answer
   holds nothing.
5. "a second review start keeps a mark of its own, though the first review's run ends while it waits": the first run
   ends while the second start waits, and the conversation stays held. The second start is refused, and its mark
   still holds until the next idle.
6. "a run update releases its hold only once Connect.RunStatus says the run ended": it pins the schema's statuses to
   `done`, `queued` and `running`, and for each one checks that only `done` releases.

**Evidence (for the verifier).**

- Red-before: restore remote-routes.ts from origin/main and keep the new test file. Tests 1, 2, 3, 5 and 6 should fail:
  the idle releases the hold on main, and on main a start's mark is gone by the time of `starts.answered`'s check.
  Test 4 passes on main. It guards the new code.
- Mutations, each restored and checked by sha256:
  - M1, release on idle regardless of held runs (the idle branches of `observe` also drop that conversation's runs):
    tests 1 and 6 red.
  - M2, release on any `connect.run.updated` (drop the `RUN_ENDED` check): test 1 red.
  - M3, `has()` without `starts`: test 2 red.
  - M4, `holdRun` without the `ended` check: test 4 red (`cr_fast`).
  - M5, `startReview` back on `has([sessionID])`: test 5 red.
  - M6, `startReview` without the 2xx check: test 4 red.
- Green to record, each file run alone with `bun test --timeout 30000` from packages/desktop: remote-routes.test.ts,
  remote-routes-combined.test.ts, remote-link.test.ts and remote-phone-app.test.ts, then `bun typecheck` in
  packages/desktop. remote-phone-app.test.ts's fake start answers `{id: "cr_02", status: "running"}`, so those cases
  now hold the run as well. None of them expects a release after the start.

**Risks.**

1. A run whose `done` the desktop never sees keeps its conversation held until the conversation is deleted or the
   desktop restarts. That happens if the engine restarts mid-run, or if the event stream drops just as the run ends:
   remote-link.ts reopens a dropped stream while `size` is above 0, but events in the gap are lost. This is fail-safe:
   the conversation's questions go to a person.
2. The hold is per conversation. While a phone's review runs, the person's own turns in that conversation also leave
   their questions to a person. This is fail-safe and ends with the run.
3. A start the engine never answers is held by `starting` only until the computer stops waiting (`REVIEW_START_MS`).
   Its mark then keeps the hold until the next idle, as before.

## Lane pointers to fold back

- connected-workspace-deviations.md, for remote detached asks. The Known limit "Asks after detach are not held (for
  CN-18)" (:1738 at `f3db26e12`) is closed on the desktop by this branch. The Decision at :1705 ("Asks a detached run
  sends to the requester's session afterwards (hub.ts:803) are not held"), the review note at :1799 and the open item
  at :1855 ("The hold for a detached run's later questions ... stays open") should point here.
- v2-handoff.md has no R5 line at `f3db26e12`. Under CW-23b, `v2-records-foldback` should record: R5, desktop half
  landed in `remote-run-hold`; the engine half (the early answer and the hub repin) waits on `remote-review-detach`.
