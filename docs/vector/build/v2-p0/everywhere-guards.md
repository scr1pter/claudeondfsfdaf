# everywhere-guards: eight small Vector everywhere guards

Branch `everywhere-guards`, cut from origin/main `edbc4a8c3`. It covers wave B's branch 5 of 19: P1-7
final-review-ledger-erase, P1-8 EV-31-handoff-hardening, P1-20 EV-09-relay-unreachable, EV-17-pending-remote-switch,
EV-11-refresh-retry, EV-28-prepareCloudRun, EV-25-restrict-jobId and FU-CONTINUE_NOTE, one commit each, plus a
test-only commit before EV-28 (the start route's Valkey-backed cases, for a CI red-before) and a comment rewrap.

Everything stays dormant: `VECTOR_EVERYWHERE_ENABLED` stays off, `OFFER_KEYS` stays empty, `LAPTOP_ROUTE_WIRED` stays
false and `ENABLED_SOURCES` is unchanged. The two changes on the live @vector run start (EV-28 and EV-25) only refuse
combinations nothing sends today.

**Evidence status.** The drafter of this branch did not hold the Bun turn, so no test, typecheck or mutation was run
while drafting. Each section names the red-before (the source file to put back to main's version), the green run and
the mutation to record; the verifier fills the "Recorded" lines with the run results and the sha256 after each restore.
Run each file alone from its package folder with `bun test --timeout 30000 <file>`.

## 2026-11-21, P1-7 final-review-ledger-erase

**The gap.** `everywhere-wiring.ts` built the runner's ledger over `userData/everywhere/runner.json` and never bound it
to an account. `verify` read the token's `sub` per offer, but `useOnce` then read and wrote the same replay record for
whoever was signed in, and lease recovery at the first "on" settled whatever `pending` and `jobs` held, with the
current sign-in. So after a sign-out, or a sign-in to another account, the previous account's unacknowledged Settle
results (free-text summaries included, up to 32) stayed on disk and were sent at the next recovery with the new
account's token.

**The fix.**

- `everywhere-ledger.ts`: `RunnerLedger` gains an optional `account`, checked against `ACCOUNT_ID_PATTERN` on every
  load (anything else fails closed as an invalid ledger). A new serialised `bind(account | undefined)`:
  - signed out (undefined): the file is erased through `ledgerFile().erase()` (`rm(file, { force: true })`), a damaged
    file too; a ledger built without `erase` writes an empty, unbound state instead;
  - another account, or a file from before binding that still holds jobs, offers or receipts: a fresh state
    `{ day, count: 0, jobs: [], offers: {}, pending: [], account }`;
  - the same account: nothing changes; an unbound file with nothing in it is adopted (its day and count kept);
  - nothing stored yet: nothing is written; the bound account is kept in memory and recorded with the first write.
- `everywhere-wiring.ts`: a `signedIn()` helper reads the token's validated `sub` (undefined when the token is missing,
  unreadable or carries no account id).
  - `verify`: signed out, `ledger.bind(undefined)` then refuse. Signed in, the verifier's `useOnce` is wrapped so
    `ledger.bind(account)` runs right before the replay record is read.
  - Lease recovery at the first "on" runs `ledger.bind(await signedIn())` before `runner.recover()`.

**Rulings recorded (lead, from the branch spec).**

- Dropping the previous account's `pending` settles is the privacy-safe choice: those jobs end on the server by
  timeout, not with a settle.
- In-flight jobs of the old account are not resumed under the new one.

**Deviations from the copied spec, and why.**

- The spec put the bind "before `createOfferVerifier`". It runs inside the verifier's `useOnce` instead: after the
  offer's signature, account and expiry checks, before the replay record is read. That still binds before `useOnce`
  (the spec's ordering rule), and an offer refused for its signature writes nothing, which the existing wiring cases
  "guard: OFFER_KEYS ships empty ..." and "with no offer key pinned every offer is refused before anything is sent or
  remembered" pin (`writes` stays 0).
- The spec's "`reserve` refuses when the stored account is unset" is not built. The runner's own fixtures
  (`everywhere-runner.test.ts`) and the web journey (`packages/web/test/lib/everywhere-journey.ts`) build a ledger with
  no sign-in and reserve on it; both files are outside this branch (the second belongs to everywhere-repository-port).
  The wiring binds before every verification and before recovery, which are the only ways the app reaches `reserve`.
- Binding an empty ledger writes nothing (the bound account rides on the first write), for the same "writes stays 0"
  cases above. A sign-out is seen when the next offer is verified or at the next recovery; the link's `signed-out`
  status does not erase by itself.

**Fixture flips (not loosenings).** Two wiring cases seed a lease a crash left behind and expect it settled
`interrupted` at the first "on": "with the setting off, locked, malformed or unreadable, ..." and "an offer that
arrives while the last run's leases are recovered ...". Their seeded state now carries `account: ACCOUNT`, the account
the fixture signs in as. A lease with no account is now dropped by design, which the new legacy case covers.

**Tests.**

- `packages/desktop/src/main/everywhere-ledger.test.ts`:
  - "a file from before binding that holds a receipt, a lease or an offer is cleared for the first account bound";
  - "binding another account starts a fresh state, and binding the same account again keeps everything" (A then A
    keeps, A then B clears, an empty ledger is bound without a write);
  - "an unbound file with nothing in it is adopted, keeping today's count";
  - "a stored account that is not an account id fails closed, and binding one refuses";
  - "signing out erases the ledger file, a damaged one too, and a fresh sign-in starts from an empty ledger" (real
    file in a temporary folder).
- `packages/desktop/src/main/everywhere-wiring.test.ts`:
  - "a lease and a receipt another account left are dropped at recovery, never settled with this sign-in";
  - "a switched account's first verified offer finds the last account's receipt gone, and nothing of it is settled"
    (the offer is held at the replay record; the ledger then holds only account B's empty state, and the only settle
    is B's job with B's token);
  - "signing out erases runner.json at the next offer, which is refused with nothing sent" (a real ledger file, the
    token rejecting).
- Red-before: put back main's `packages/desktop/src/main/everywhere-ledger.ts` and
  `packages/desktop/src/main/everywhere-wiring.ts`; every new case fails (no `bind`, A's settle sent with B's token,
  the file kept).
- Mutation: in `everywhere-wiring.ts` `verify`, pass `useOnce: ledger.useOnce` (skip the bind). The switched-account
  case goes red (A's receipt still in the ledger at the replay record).
- Recorded: (verifier)

## 2026-11-21, P1-8 EV-31-handoff-hardening

**The gap.** In `api/_lib/everywhere/github/adapter.ts` `createGithubHandoff`, a request that passed the 501 and 404
checks went straight to the RS256 verifier with no rate limit. After it, @vector's binding was read and the run's
dedupe key written before anything read Codium's `everywhere` switch (only `routeFacts`, later, read it), so a stopped
switch still cost a binding read and a dedupe key.

**The fix.**

- A new dep `limit?: (request, response) => Promise<void>`. Its default `handoffLimit` is
  `enforceRateLimit(request, response, { scope: "everywhere-github-handoff-ip", limit: 120, windowSeconds: 300,
  requirePersistent: true })` from `api/_lib/abuse.ts`: the mint's `ipLimit` numbers under a scope of its own, so
  `api/_lib/cloud-agents-api.ts` (in #75) is not edited and the handoff never spends the mint's budget. It runs after
  the 501 and 404 answers and before the verifier; its 429 (or 503 with no counter) goes through the existing catch.
- `ports` is computed before the binding. Right after the identity, run attempt and event checks, the handler reads
  `ports.switch("everywhere")`; a value `admits(state, "new")` refuses (`stop`, `no-new`), or a read that throws (read
  as `stop`, as switch.ts does), hands back `200 { handled: false }` with no binding read and no dedupe key.
  `routeFacts` still reads the switch again later.
- `api/everywhere/github/handoff.ts` and `api/_lib/everywhere/runtime.ts` are unchanged: production passes no
  `limit`, so it gets the default.

**Ruling recorded (lead, from the branch spec).** Own limiter scope `everywhere-github-handoff-ip`, 120 per 300 s,
persistent; an unreadable switch reads `stop`.

**Fixture change (not a loosening).** The handoff fixtures in `everywhere-github.test.ts` (`fixture()`) and
`everywhere-github-live.test.ts` (`world()`) now pass `limit: async () => undefined`: the default limiter needs a
persistent Redis counter, which those files never configure, so without the stand-in every existing handoff case would
answer 503. The limiter itself is run by the new cases below.

**Tests** (`packages/web/test/everywhere-github.test.ts`):

- "the 121st handoff from one address in five minutes gets 429 before the verifier, and another address still reaches
  it": the route with its default limiter over a loopback Redis REST fake that runs only `ABUSE_RATE_LIMIT_SCRIPT`
  (pointed at by `KV_REST_API_URL` for the case, restored after). 120 calls reach a counting verifier (401 each), the
  121st gets 429 `RATE_LIMITED` with no verifier call, another address still reaches it, and every counter key is
  under the handoff's scope with a 300 s window.
- "the limiter runs after the 501 and flag-off 404 answers and before the verifier".
- "a stopped, no-new or unreadable everywhere switch hands back before the binding is read or the run's dedupe key
  kept": zero binding calls, no `handoff` dedupe key, no job and no offer for each; with the switch on, one binding
  read, the dedupe key and the offer, as before.
- Red-before: put back main's `api/_lib/everywhere/github/adapter.ts`. All three new cases fail (121 verifier calls and
  a 401 on the 121st; no limiter call; one binding read under `stop`).
- Mutation: move the switch read after `deps.binding`. The switch case goes red (one binding call).
- Recorded: (verifier)

## 2026-11-21, P1-20 EV-09-relay-unreachable

**The gap.** `api/_lib/everywhere/router.ts` `routeFacts` set `configured: presence.reason !== "not-configured" &&
presence.reason !== "unreachable"`. The relay adapter answers `unreachable` for any relay error or timeout, and
routeFacts maps a thrown presence read to it too, so during a relay outage `queueBlock`
(`packages/schema/src/everywhere-policy.ts`) answered `no-remote` and a job that could have waited for the sponsor's
computer was refused with the "not set up" text.

**The fix.** `configured: presence.reason !== "not-configured"`, with the comment above `routeFacts` updated. `online`
stays false, so the laptop route is skipped; with the perk, the Remote switch on, a recently seen computer and
wait-for-computer on, the job queues until its platform deadline. No new mechanism: `pending` (jobs-api.ts) re-offers
waiting jobs when the computer asks.

**Ruling recorded (lead, from the branch spec).** `unreachable` keeps the laptop configured; `pending` re-offers
waiting jobs.

**Tests** (`packages/web/test/everywhere-router.test.ts`):

- "an unreachable relay or a presence read that throws queues for a recently seen computer instead of refusing": for
  both outages the facts read configured and offline, `decideRoute` answers `queue`, `routeJob` moves the job to
  `waiting`, and nothing is offered.
- "a relay that is not set up still refuses no-remote, and a switched-off Remote still refuses remote-off".
- The optional journey step (a queued job picked up through `pending` after the relay comes back) is not added: the
  journey helpers are in `packages/web/test/lib/`, which everywhere-repository-port owns this wave, and `pending`'s
  re-offer is already covered by everywhere-jobs-api.test.ts.
- Red-before: put back main's `api/_lib/everywhere/router.ts`; the queue case fails (`configured: false`).
- Mutation: restore the `&& presence.reason !== "unreachable"` clause; the queue case goes red.
- Recorded: (verifier)

## 2026-11-21, EV-17-pending-remote-switch

**The gap.** `api/_lib/everywhere/jobs-api.ts` `pending` read only the `everywhere` switch (through `session()`).
Codium's `remote` switch (`switch.ts` `readRemoteSwitch`) was never read there, so with Remote switched off a computer
still got waiting jobs re-offered over HTTPS, while the router treats `remote-off` as no place (deviations :50).

**The fix.** In `pending`, after `recordSeen`, the `stopped` check and the readiness check, the route reads
`readRemoteSwitch(deps.switches ?? codiumSwitches(deps.fetcher ?? fetch))`; unless it admits `"running"` the answer is
`{ offers: [], waiting: 0 }` and `offerWaiting` is not called. The computer is still recorded as seen, running jobs are
not ended, and an unreadable switch reads `stop` (switch.ts).

**Ruling recorded (lead, from the branch spec).** The remote switch pauses offers only; running jobs are not ended.

**Fixture change (not a loosening).** `everywhere-jobs-api.test.ts`'s Codium switches fake answered `undefined` for
`remote`, which `readRemoteSwitch` reads as "Codium does not list it", so `stop`. It now answers a `remote` variable that
starts at `on` in `beforeEach`, as Codium answers for a missing record. Nothing read the remote switch on these routes
before, so no existing case changes meaning.

**Tests** (`packages/web/test/everywhere-jobs-api.test.ts`, describe "pending"):

- "with Codium's remote switch off, a waiting job is not offered and keeps waiting; switched on, it is (EV-17)".
- Red-before: put back main's `api/_lib/everywhere/jobs-api.ts`; the switched-off ask is answered with the offer.
- Mutation: remove the `readRemoteSwitch` read; the case goes red.
- Recorded: (verifier)

## 2026-11-21, EV-11-refresh-retry

**The gap.** `packages/desktop/src/main/remote-link.ts` `refresh()` sent nothing when the ticket mint failed, with no
retry. A connection kept only for jobs refreshes every 12 hours, so two failures in a row let the relay close the
computer `TICKET_EXPIRED` (deviations EV-11 (g)).

**The fix.** `refresh(retry = false)`: when the connection is jobs-only (`jobsOnly()`), the socket is still the one the
refresh started on, and the mint answers `{ refused: "unavailable", retryMs }` or throws, one retry is scheduled after
`Math.min(retryMs || 60_000, 30 * 60_000)` in a new `state.refreshRetry` timer. The retry runs `refresh(true)`, which
never schedules another, so a second failure waits for the next 12-hour refresh. `signed-out`, `not-in-plan` and
`local-off` are not retried. A successful refresh clears a pending retry; `teardown()` (every close, `want(false)` that
closes the connection, and `stop()`) clears it, and so does the jobs cadence ending while a phone's cadence takes over.

**Ruling recorded (lead, from the branch spec).** One bounded retry for jobs-only links on `unavailable` or a throw;
none for signed-out, not-in-plan or local-off.

**Tests** (`packages/desktop/src/main/remote-link.test.ts`, describe "jobs (R-C2)", Bun's fake timers, the app's own
timing):

- "a jobs-only refresh whose mint fails is tried once more after its delay, never a third time, and stop() clears it":
  the 12-hour mint answers 503 and its retry, 10 minutes later and not a millisecond before, sends the refresh; the
  24-hour mint cannot reach vectordev.ai and its retry a minute later fails, after which nothing is minted until 36
  hours; with that refresh's retry pending, `stop()` leaves `jest.getTimerCount()` at 0 (as J10 checks).
- "a jobs-only refresh refused for the plan, the sign-in or Vector Local is not retried before the next one" (a guard;
  it passes on main too).
- Red-before: put back main's `packages/desktop/src/main/remote-link.ts`; the first case fails (no third mint 10
  minutes after the failed one).
- Mutation: drop the retry timer (return after the failed mint); the first case goes red.
- Recorded: (verifier)

## 2026-11-21, EV-28-prepareCloudRun

**The gap.**

- `api/_lib/cloud-agents-start.ts` `prepareCloudRun` checked a `jobId`'s pattern but never related it to the prompt.
  An exact `Vector everywhere job vej_...` prompt with no `jobId` was accepted, and refused only after the run's seven
  body reads (deviations EV-28 (b)).
- `packages/engine/src/cli/cmd/github.cloud.ts` `everywhereJobBody` ended at once on any answer but the route's 404
  NOT_FOUND, so the body route's 503 `EVERYWHERE_BUSY` (`api/everywhere/jobs/[jid]/body.ts`) ended the run.

**The fix.**

- (a) and (b), right after the existing `jobId` pattern check: `if (jobOfActionsPrompt(trigger.prompt) !==
  trigger.jobId) throw invalidRequest()`. With a `jobId` the prompt must be exactly `${ACTIONS_JOB_PROMPT}${jobId}`;
  without one, a prompt that is a job's line is refused. Both answer 400 `INVALID_REQUEST` before any store read or
  entitlement call. The everywhere cloud adapter (`api/_lib/everywhere/adapters/cloud-agents.ts`) already sends
  exactly the line with its `jobId`; every other start (no `jobId`, an ordinary prompt) is unchanged.
- (c) `everywhereJobBody` reads a 503 whose body is exactly `{ error: { code: "EVERYWHERE_BUSY" } }` again, in the same
  `EVERYWHERE_BODY_ATTEMPTS` budget and at the same `EVERYWHERE_BODY_RETRY_MS` pause as the 404 NOT_FOUND. That is safe
  because `readRunBody` (`api/_lib/everywhere/jobs.ts`) throws `Busy` only after every attempt met a changed record
  version (`code === -1`), so the once-only read was not spent. Any other 503 still ends the read at once.

**Rulings recorded (lead, from the branch spec).** EV-28 (a), (b) and (c) as above.

**Commit order (CI red-before).** The start route's cases run only against the disposable loopback Valkey
(`VECTOR_TEST_REDIS_URL`, set in vector-at-mention.yml), so they come first in a test-only commit ("test(cloud-agents):
pin the job prompt line and GitHub sources ...") whose CI run records the red, then this fix, then EV-25's.

**Test changes that the ruling requires (not loosenings).**

- `packages/web/test/cloud-agents-start.test.ts`: the existing `jobId` cases (R-A1, R-A2 and the RESERVE cases, through
  a new `jobTrigger` helper used by `jobTicket`) now start with exactly the job's line, as the adapter does. R-A1's "it
  never reaches GitHub" assertion now removes the exact line before checking: the job id reaches GitHub only inside
  the prompt line (by EV-28 (a), and as R-A4 designed), never as a workflow input of its own or in any request.
- `packages/engine/test/everywhere/github-agent-body.test.ts`: the "503 EVERYWHERE_BUSY" row leaves the two "any other
  answer ends at once" lists (the client case, now titled "reads again only after the route's own 404 or busy answer,
  ...", and the agent phase's "any other answer ends the run ..."), because (c) reads that answer again; the new case
  below pins the new behaviour.

**Tests.**

- `packages/web/test/cloud-agents-start.test.ts`, "EV-28: the job prompt line without its job id, and a job id with any
  other prompt, are refused before anything is read": the line with no `jobId`; a `jobId` with the fixture's prompt,
  another job's line, its own line with a newline after it, a space before it or words after it. No store command, no
  entitlement call, no ticket and no dispatch; an ordinary prompt with no `jobId` still prepares.
- `packages/engine/test/everywhere/github-agent-body.test.ts`, "reads again after the route's own 503 EVERYWHERE_BUSY
  within the same seven reads, and after no other 503 (EV-28 (c))": busy then 200 gives the body after one pause;
  seven busy answers, or busy and not-linked answers mixed, give `unavailable` after seven reads a second apart;
  another 503 code, busy at 429 and a 503 that is not the route's still end after one read.
- Red-before: the start case fails in CI on the test-only commit (each refused start prepares on main). For the engine
  case, put back main's `packages/engine/src/cli/cmd/github.cloud.ts`; busy then 200 is `unavailable` after one read.
- Mutations: drop the `jobOfActionsPrompt` check (or narrow it to `trigger.jobId !== undefined`, removing (b)) and the
  no-`jobId` row of the start case goes red; restrict `unspent` to the 404 again and the engine busy case goes red.
- Recorded: (verifier)

## 2026-11-21, EV-25-restrict-jobId (the github-* half)

**The gap.** `prepareCloudRun` accepted a `jobId` for any run source. The handoff (:343) asks to restrict `jobId` to
slack, linear and jira when R-C8/R-A8 lands. Doing all of it now would refuse every `jobId`, because those three are not
in `ENABLED_SOURCES` (`packages/schema/src/codium-run-trigger.ts`).

**The fix (the github-* half now).** Right after EV-28's check: a `jobId` with a `trigger.source` that starts with
`github-` (`github-comment`, `github-dispatch`, `github-schedule`) answers `invalidRequest()`. GitHub jobs never take
the Actions route (the router hands them back, and `Ports.prepareCloud` excludes `github`), so nothing sends that
combination today; this only narrows.

**Ruling recorded (lead, from the branch spec).** The github-* half now; the slack/linear/jira narrowing waits for the
owner's R-C8.

**Owner item (R-C8).** When slack, linear and jira become enabled run sources, narrow `jobId` to those three and move
the start route's `jobId` cases (which use `ops` today) to an enabled platform source.

**Tests** (`packages/web/test/cloud-agents-start.test.ts`, in the test-only commit before EV-28's fix): "EV-25: a job id
on a GitHub source is refused, even with the job's own line", for each of the three sources, with no store command, no
entitlement call and no dispatch.

- Red-before: the case fails in CI on the test-only commit, and still on EV-28's fix commit (each source prepares).
- Mutation: drop the `github-` check; the case goes red.
- Recorded: (verifier)

## 2026-11-21, FU-CONTINUE_NOTE (code part)

**The gap.** `packages/app/src/components/settings-v2/everywhere-model.ts` `CONTINUE_NOTE`, and its doc comment, still
said a new session in the job's folder "still reads its AGENTS.md and other instruction files from its first message".
Since #70 (`v2-p0/job-instruction-hold.md`), the engine holds every instruction, rules and memory file in an untrusted
job checkout unless its bytes equal the job's base blob at that path, and holds all of them when `.git` is broken or
redirected.

**The fix.** The note's middle sentence now reads: "Vector keeps the folder untrusted, so its settings, formatters and
language servers stay off, and a new session there reads only the instruction and rules files the repository already
had, not ones the job added or changed, unless you trust it." "only once it has finished", "Vector keeps the folder
untrusted" and "Read what changed before you continue or run anything there." are kept, and the doc comment is
rewritten to describe the hold. The copy stays free of `$`, "token" and "project" (the copy test checks it).
`PAGE_DESCRIPTION`'s "This page shows those settings and changes none of them." is untouched (everywhere-docs.test.ts
reads it as the EV-21 write-path gate). Nothing else renders this text (`everywhere.tsx` uses the constant). This is
in-app copy behind `VECTOR_EVERYWHERE_ENABLED` (off, the tab hidden for everyone), not website copy. The spec's §10
line is the v2-docs-foldback branch's (FU 8.1).

**Test** (`packages/app/src/components/settings-v2/everywhere-model.test.ts`, "what the page says"): the old
`toContain("still reads its AGENTS.md and other instruction files")` becomes `not.toContain("still reads its
AGENTS.md")`, `toContain("reads only the instruction and rules files the repository already had, not ones the job
added or changed")` and `toContain("Read what changed before you continue or run anything there.")`, with the comment
above them updated.

- Red-before: put back main's `packages/app/src/components/settings-v2/everywhere-model.ts`; the case fails on the old
  sentence.
- Mutation: restore the old middle sentence; the case goes red.
- Recorded: (verifier)

## Lane pointers to fold back

- vector-everywhere-handoff.md:93 ("erasing the runner ledger on sign-out or account switch, before the offer key is
  pinned"): built here (P1-7). The ledger is bound to the token's account; a sign-out erases runner.json at the next
  verification or recovery; another account's receipts and leases are dropped, not settled.
- vector-everywhere-handoff.md:423 (EV-31 loose ends, "an IP rate limit before R-A6"): built here (P1-8), with its own
  scope `everywhere-github-handoff-ip`, 120 per 300 s, persistent, after the 404 and before the verifier.
- vector-everywhere-handoff.md:426 ("Switch order"): built here (P1-8). The handoff reads Codium's `everywhere` switch
  before @vector's binding and the run's dedupe key, and hands back on `stop`, `no-new` or an unreadable switch. Both
  land before R-A6/Q13.
- vector-everywhere-deviations.md:776 and :800 (EV-09, "The router" and "routeFacts counts `unreachable` as not
  configured") and vector-everywhere-handoff.md:91 and :272 ("A relay outage refuses jobs that could wait (EV-09,
  open)"): closed here (P1-20). routeFacts now counts only `not-configured` as unconfigured, so an outage queues.
- vector-everywhere-deviations.md, EV-17 (the router counts `remote-off` as no place, :50): `pending` now follows the
  same switch (EV-17 here). Codium's `remote` switch off pauses re-offers over HTTPS too; running jobs go on.
- vector-everywhere-deviations.md:962 (EV-11 (g), "Refresh failures", recorded with no code): built here (EV-11). A
  jobs-only refresh whose mint is unavailable or throws gets one retry after the mint's delay, at most 30 minutes.
- vector-everywhere-deviations.md, EV-28 (b) (:3776, the exact job line with no `jobId` is accepted) and EV-28's
  busy read: closed here (EV-28 (a), (b), (c)).
- vector-everywhere-handoff.md:343 ("Restrict `jobId` to slack, linear and jira when R-C8/R-A8 lands"): the github-*
  half is built here (EV-25); the slack/linear/jira narrowing stays the owner's R-C8 step, with the start route's
  `jobId` cases moved to an enabled platform source then.
- v2-p0/job-instruction-hold.md:57 (Follow-ups, "narrow `CONTINUE_NOTE`"): the code part is built here
  (FU-CONTINUE_NOTE); the spec's §10 "Codium listing" line for instruction files is the v2-docs-foldback branch's (FU
  8.1).

## Owner items

- R-C8: when slack, linear and jira become enabled run sources, narrow a run start's `jobId` to those three (EV-25's
  other half) and move the start route's `jobId` cases to an enabled platform source.
- Nothing here changes a flag, production configuration or website copy.
