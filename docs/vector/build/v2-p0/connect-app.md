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
