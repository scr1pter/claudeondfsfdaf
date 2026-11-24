# everywhere-repository-port: EV-19, EV-30, EV-27, EV-23 and EV-20

Branch `everywhere-repository-port`, cut from origin/main `edbc4a8c3`; on 2026-11-23 origin/main `ab4b352d4` (#75,
#77 to #85) was merged into it (a merge commit, no rebase; none of this branch's files changed on main, so it merged
clean). It covers five Vector v2 leftover P1 items of
the Vector everywhere lane: P1-11 (EV-19, the production repository port), P1-6 (EV-30, the live workflow mode and the
body route's live visibility read), P1-17 (EV-27, a lost start event), P1-12 (EV-23 (c), the private result surface)
and P1-19 (EV-20 (p), Jira's lost compare-and-set). One commit per item, in that order.

`VECTOR_EVERYWHERE_ENABLED` stays off. With the flag off `productionPorts` is still exactly `safePorts` plus
`accountAuthority`, with no new read. The only change that is live on deploy is the additive `visibility` field on the
@vector App's `attachmentRepository`, which its existing callers (`api/_lib/cloud-agents-desktop.ts` and the
everywhere adapter) ignore. `LAPTOP_ROUTE_WIRED` stays false, `OFFER_KEYS` stays empty and `ENABLED_SOURCES` is
unchanged.

The lane deviations, handoff and spec files are owned by branch v2-docs-foldback this wave, so every gate closure the
item specs ask for there is listed under "Lane pointers to fold back" at the end of this file.

**Evidence.** This branch was drafted without the Bun turn: no test, typecheck or Bun command ran while it was
written, for any of the five items (EV-20 included, drafted 2026-11-23). The red-before runs, the green runs, the
mutation checks (with the sha256 of each restored file) and the typecheck are recorded by the runner that holds the
Bun turn, under each item below. Each item names the source files to revert for its red-before run. After the
2026-11-23 merge the runner also runs test/api-module-loading.test.ts (runtime.ts changed) and, as a guard, #75's
packages/web/test/cloud-agents-thread.test.ts and cloud-agents-mint-api.test.ts, which share the cloud-agents ledger
that EV-27's `liveRun` fallback reads.

## 2026-11-21, P1-11 EV-19 the production repository port

**The gap.** `ports.ts` declared `repository?: (fullName) => Promise<Repository | undefined>`, `safePorts` left it
unset and `createCloudPorts` (the flag-on ports) did not add it. So `intake.ts` resolved no mapped repository in
production, every Slack, Linear and Jira trigger went to `repositoryPrompt`, and Slack's `repo owner/name` always
answered "That repository cannot be verified". A second defect sat under it: `attachmentRepository` answered only
`publicRepository`, so `liveVisibility` read every non-public repository as `internal`, and a port built on it would
have called every repository shared, which makes the desktop runner hold every job (`job.repository.shared`).

**Lead rulings (recorded).**

- Resolution goes through the connector's own @vector bindings plus the App's live read. There is no free App lookup
  by name. A binding proves the binder had write access at bind time, and `attachmentRepository` checks the
  installation and the binder's access again (`verifyBinder`) on every read.
- `visibility` is set only when GitHub's `repository.visibility` is exactly `public`, `private` or `internal`, and is
  left out otherwise. It is not inferred from `repository.private` (the P1-6 fallback is not built). An omitted value
  reads as not private, which holds jobs and summaries (fail closed).
- `internal` stays not private: an Enterprise-internal repository is visible beyond the binder.

**The fix.**

- `api/_lib/github-app.ts` `attachmentRepository` also answers `visibility` through a new `githubVisibility` helper
  (one of the three words or nothing). Strictly additive.
- `api/_lib/everywhere/ports.ts`: `repository?: (fullName, scope: { connector }) => Promise<Repository | undefined>`,
  still optional and still absent from `safePorts`. Comments updated.
- `api/_lib/everywhere/adapters/cloud-agents.ts` `createCloudPorts` adds `repository`, always present in what it
  returns (it is unrelated to `prepareCloud`). It refuses a name that is not `owner/name` or a connector that is not an
  account id before any read, loads `bindingsForAccount` lazily (`connectorBindings`, like `readBinding`), matches the
  binding's `repository` case-insensitively, answers none for no match, a suspended binding or one with no
  installation, never rejects (a store failure or a module that fails to load answers none), takes `liveVisibility`
  and answers none when it is unreachable, else `{ id, fullName: binding.repository, shared: visibility !== "private" }`
  with the binding's own spelling. The return type and the module header name the port.
- `api/_lib/everywhere/intake.ts` passes `{ connector: installation.connector }` from the installation snapshot it
  already holds. The id and name cross-checks stay.
- `api/_lib/everywhere/slack/adapter.ts` `control` takes the installation snapshot the intake passes (no second read)
  and passes its connector. **Found while building:** the `repo` command passed the whole resolved `Repository` to
  `setMappingByWord`, whose `checkRepositories` refuses any field other than `fullName` and `id`, so even a working
  port would have answered "could not be changed". It now passes `{ fullName, id }` only. The mapping write still goes
  through `setMappingByWord` and its connector and perk checks.
- `api/_lib/everywhere/runtime.ts`: header comment only. No logic change: `productionPorts` already spreads
  `createCloudPorts()` while the flag is on, and with it off it stays `safePorts` plus `accountAuthority`.

**Tests.**

- `packages/web/test/github-app.test.ts`, "attachment metadata answers GitHub's visibility word only when it is public,
  private or internal": through the fixture's injected `request`, `private`, `public` and `internal` come back as
  `visibility`, and `Private`, `secret` and a number are left out (with `publicRepository` unchanged).
- `packages/web/test/everywhere-cloud-adapter.test.ts`, new block "the repository port (EV-19)":
  RP1 (private resolves `shared: false`; public, internal and `private: true` with no visibility field resolve
  `shared: true`; bindingsForAccount's two reads), RP2 (another case resolves to the binding's spelling, the
  connector's case does not matter), RP3 (an unknown name, another account's binding, a stale set member naming another
  account, a suspended binding, no installation and a store that is down answer none with no App read), RP4 (a
  rejected App read answers none), RP5 (a bad name or connector reads nothing) and RP6 (through the real
  `attachmentRepository` behind the GitHub App fixture: `private` resolves `shared: false`, `internal` `shared: true`).
  S1 now also pins that the flag-off production ports have no `repository`, and S2 that the flag-on ones have it.
- Same file, **tripwire flip** B3: it pinned that a private repository read "internal" through the real helper (EV-29
  (c)). It now pins "private" (and only that case reaches prepareCloudRun), "internal" for internal, and "internal"
  for an odd visibility word.
- `packages/web/test/everywhere-intake.test.ts`, "a mapped repository bound by %s, resolved by production's repository
  port": with `createCloudPorts` over fakes, the connector's private binding creates the job with
  `{ id: 101, fullName: "acme/app", shared: false }`; a repository only another account bound still prompts.
- `packages/web/test/everywhere-slack-events.test.ts`, "repo owner/name maps a private repository the connector bound,
  and an unbound one cannot be verified".
- `packages/web/test/everywhere-journey-laptop.test.ts` and `everywhere-journey-laptop-tracker.test.ts` now build their
  ports as production does with the flag on, `{ ...fixture ports, ...createCloudPorts({ store, app }) }` over
  `accountBindingsStore` and `privateApp`, so production resolution is what admits each job (EV-19 deviation (i),
  closed). `LAPTOP_ROUTE_WIRED` stays false.
- `packages/web/test/lib/everywhere-cloud-agents.ts`: new `accountBindingsStore`, a fake of @vector's store for
  bindingsForAccount's SMEMBERS script and READ (and bindingFor's one-key READ), so the real decoder and its account
  check run.
- `packages/web/test/everywhere-docs.test.ts`, **tripwire flip**: the TRACKERS loop expected `port: true` (every guide
  names "production repository port"); it now expects `port: false`. With `port` false the page note
  'Rewrite step 3 of "Set it up" when the production repository port and the Linear and Jira mapping route land.'
  must be gone, and it is.

**Red-before** (for the runner): revert `api/_lib/github-app.ts`, `api/_lib/everywhere/adapters/cloud-agents.ts`,
`api/_lib/everywhere/intake.ts` and `api/_lib/everywhere/slack/adapter.ts`. Every RP case fails (`repository` is
undefined), the github-app case has no `visibility` field, B3's private case reads "internal", and the intake, Slack
and journey cases prompt instead of admitting.
**Mutation:** make `shared` the constant `true` in the port: RP1's private case, RP6's private case, the intake case
and both journeys' push (`expectSettled`'s `pushes`) go red.

**Docs.** The "There is no production repository port" bullet is gone from the Slack, Linear and Jira guides. The
draft page's step 3 now says what holds: a Slack channel's `repo <owner/name>` must name a repository that the person
who connected the workspace has connected to Vector with the Vector GitHub App. Its Linear and Jira sentence is
unchanged, and the page's header comment says that half still waits on EV-22 (the guides' "cannot be mapped" bullet).
No availability wording was added, and the page stays an unrouted draft.

## 2026-11-21, P1-6 EV-30 the live workflow mode and the body route's live visibility read

**The gap.** `createCloudPorts` had no production live mode reader (`liveMode` was a dependency nothing supplied), so
there could be no `prepareCloud`; `liveVisibility` never read "private" (fixed by P1-11's `visibility` field); and the
body route (`api/everywhere/jobs/[jid]/body.ts`) checked the flag, the token and the switch, then read the body without
re-reading the repository's visibility, so a job dispatched private whose repository was made public since would still
hand over its body. `runtime.ts`, `ports.ts` and `cloud-agents.ts` still named EV-30's reader as missing.

**Lead rulings (recorded).**

- `EVERYWHERE_BODY_MIN_CLI` lives in `api/_lib/everywhere/adapters/cloud-agents.ts` (not packages/schema) and stays
  unset: the CLI that reads the job body (EV-28) needs a release, and releases are the owner's. While it is unset the
  reader answers no mode and the Actions route fails closed. A test-only override comes through `deps.minimumCli`.
- `internal` stays not private (an Enterprise-internal repository is visible beyond the binder).
- `visibility` comes only from GitHub's word (P1-11's ruling); the item's `repository.private` fallback is not built.

**The fix.**

- `api/_lib/github-app.ts` gains `workflowMode(binding)`: the same installation and repository checks as
  `attachmentRepository` (installation id, App, owner, not suspended; repository id, owner, not archived or disabled,
  default branch equal to the binding's `defaultRef`), one single-repository token with `{ contents: "read",
  metadata: "read" }`, one GET of `/repos/<repo>/contents/.github/workflows/vector.yml?ref=<defaultRef>` (404 is
  undefined), `workflowModeOf(file, slug)` unchanged, the token revoked in `finally`, and any failure answering
  undefined. It answers `{ mode, cli? }` (`WorkflowRead`): `cli` is the version the file pins, given only when the
  `# vector-workflow:` header's `version` is a plain `major.minor.patch` and every `npm install -g @vectordevai/cli@<v>`
  step names exactly it (`workflowPinOf`, which reads the generator's output without importing workflow.ts). It does not
  run `verifyBinder`: `prepareCloud` reads visibility, which does, just before the mode.
- `api/_lib/everywhere/adapters/cloud-agents.ts`: `EVERYWHERE_BODY_MIN_CLI` (unset), `createLiveMode(deps)` (none while
  the minimum is unset, with no read; none for a binding with no installation, an App with no `workflowMode`, a failed
  read, a Codium file with no single plain pin or one older than the minimum; "own-key" for own-key; "codium" for a
  Codium pin at least the minimum, compared by `cliAtLeast` on plain versions only), `defaultApp.workflowMode` (the App
  loaded on first use), and `createCloudPorts` installs `createLiveMode` as the default `liveMode` only when a minimum
  exists. With `ENABLED_SOURCES` empty (R-C8 is the owner's) `prepareCloud` still does not appear either way. The `app`
  dependency's `workflowMode` is optional, so the attachment-only stand-ins still fit.
- `api/everywhere/jobs/[jid]/body.ts`: after the switch check and before `readRunBody` (the store EVAL), the route
  reads `deps.visibility(claims.repo)`, default `createCloudPorts().visibility` (@vector's binding and the App's read).
  Anything but "private", a failed, rejected or synchronously throwing read included, is the same 404 `NOT_FOUND`, with
  no store command, so no marker and no write.
- Stale EV-30 comments fixed in `runtime.ts`, `ports.ts` (`prepareCloud`) and `cloud-agents.ts` (`liveMode`, the module
  header).
- Step 6 (fewer reads per dispatch): **not done.** `prepareCloud` still makes the binding read, the visibility read and
  now the mode read, each with its own token. Sharing one `attachmentRepository` answer for visibility and mode would
  change the live `attachmentRepository`'s permissions or add a second code path to it; P1-11's ruling keeps that change
  strictly additive. It stays open as EV-29 (h).
- The item's Done ("a codium binding stores `workflowMode`") already holds on main: the bind path records R-A9's mode
  (github-app.test.ts "R-A9: bind reads the workflow mode …") and the binding port maps it (cloud-adapter B1).

**Tests.**

- `packages/web/test/github-app.test.ts`, "EV-30: workflowMode reads the default branch's workflow and answers its mode
  and pinned CLI only": codium and own-key from the real generator with their pin, CRLF lines, a mismatched install step,
  a mismatched header version and no install step (mode only), another App's handle, no content, a header that is not
  JSON and base64 outside its alphabet (undefined); one read at `refs/heads/main` each time; every token contents and
  metadata read only and revoked; 404, 403 and 503 on the file, a moved default branch, an archived repository, a
  suspended installation, another owner, no installation and the App off all answer undefined.
- `packages/web/test/github-app-fixture.ts`: a `{ contents: "read", metadata: "read" }` token is the `mode` purpose,
  which may read only the repository and the workflow file.
- `packages/web/test/everywhere-cloud-adapter.test.ts`, "the live mode reader (EV-30)": LM1 pins
  `EVERYWHERE_BODY_MIN_CLI` unset, the reader answering none with no read, and no `prepareCloud` even with an enabled
  source; LM2 the version rule with a test-only minimum; LM3 a failed read, an App without the read and no installation;
  LM4 `createCloudPorts` with `minimumCli` installing the reader, so a Codium pin at least the minimum reaches
  prepareCloudRun and an older one does not; LM5 the same through the real App fixture, with the attachment token then
  the mode token, both revoked. `packages/web/test/lib/everywhere-cloud-agents.ts` gains `modeApp`.
- `packages/web/test/everywhere-body-api.test.ts`, "the live visibility read (EV-30)": V1 a job dispatched private whose
  repository is now public gets 404 with no store command at all and stays readable once it is private again; V2
  internal, unreadable, a rejecting read and a synchronously throwing read each get 404 with no store command; V3 a
  private read goes on, and the read comes after the token check and the stop switch. The file's `deps()` now passes a
  `visibility` stand-in (answering "private") to every existing case.

**Red-before** (for the runner): revert `api/_lib/github-app.ts` (its `workflowMode` and `workflowPinOf` hunks; keep
P1-11's `visibility`), `api/_lib/everywhere/adapters/cloud-agents.ts` (this commit's hunks) and
`api/everywhere/jobs/[jid]/body.ts`. The github-app case has no `workflowMode`, LM1 to LM5 have no `createLiveMode` or
`EVERYWHERE_BODY_MIN_CLI`, and V1 and V2 answer 200. **Mutation:** in body.ts make the read's `.catch` answer
"private": V2's rejecting and throwing cases go red (200).

**Docs.** The three guides' Actions fallback bullet now says the live workflow read is built and the route waits on
`EVERYWHERE_BODY_MIN_CLI` (unset until the release EV-28 needs) and on R-C8.

## 2026-11-21, P1-17 EV-27 a lost start event

**The gap.** The body route called `readRunBody` once. `readRunBody` refuses whenever `run:<rid>` is missing, and only
the start hook (`startDispatched`) writes that link, so a run whose start event was lost got 404 on every read and its
job failed `not-started` at 900 s although the run was live (pinned by cloud-adapter L7).

**The fix.**

- `api/_lib/everywhere/jobs.ts` `reconcileLostStart(ctx, { jid, account, rid, repository, ticketHash })`: refuses bad
  ids; reads the job and requires its sponsor to be the token's account, the Actions route and the token's repository;
  a job already `running` answers whether it runs as this rid (no move); otherwise only a `dispatched` job goes on, to
  `startDispatched(ctx, ticketHash, rid, jid)` with the path jid as `jobId`, which takes the job only through
  `ticket:<hash>`, refuses a ticket naming another job and writes `run:<rid>` and `run:<rid>:settle` under the job's
  guards. A lost race with a late start event is read back. The account and repository checks come before the move, so
  another account's run never moves a job (the item listed the reconcile as optional in jobs.ts; `cloud-agents-ledger.ts`
  stays read-only).
- `api/everywhere/jobs/[jid]/body.ts`: only when the first `readRunBody` answers 404, once, the route reads
  `deps.liveRun(claims.sub, claims.rid)` (default: `liveRun` from `cloud-agents-ledger.ts`, loaded on first use), and a
  record with a `ticketHash` goes to `reconcileLostStart`; when that leaves the job `running` as this run the route
  calls `readRunBody` again, which checks the link, the record (sponsor, rid, repository, not shared, platform on) and
  the read-once marker as before. A failed or empty live read leaves the 404. The stop switch, the token check and the
  P1-6 visibility read all come before. No new log line.

**Tests** (`packages/web/test/everywhere-body-api.test.ts`, "a lost start event (EV-27)"; `deps()` now passes a
`liveRun` stand-in over a map, empty by default, so every existing 404 case reads no live record):

- S1: a dispatched job whose start was lost serves its body once on the run's first read, the job is `running` with the
  rid and both links, a second read is 410 with no second live read, and the settle listener (`createRunHooks`) then
  settles it through the new `run:<rid>:settle`.
- S2: a live run whose ticket names another job: 404, neither job moves, no link.
- S3: no live run, a record with no ticket and a failing live read: 404, nothing moves.
- S4: another account's run naming this job's ticket: 404, nothing moves.
- S5: the stop switch answers 404 `EVERYWHERE_OFF` before any live read, reconcile or store command.
- S6: a job already running as another run is not taken.
- `packages/web/test/everywhere-cloud-adapter.test.ts` L7 is unchanged except its comment: a settle with no body read
  still ends `not-started`.

**Red-before** (for the runner): revert `api/everywhere/jobs/[jid]/body.ts` to its P1-6 state and drop
`reconcileLostStart` from `api/_lib/everywhere/jobs.ts`: S1 answers 404 and the job stays `dispatched`. **Mutation:**
call `startDispatched(ctx, input.ticketHash, input.rid)` without the jid (drop the `jobId` cross-check): S2 goes red,
the other job moves to `running`.

## 2026-11-22, P1-12 EV-23 (c) the private result surface

**The gap.** `configuredPlatforms` accepted a `privateResult`, but `productionPlatformDeps()` passed none, so Linear's
and Jira's `finish` threw 503 `LINEAR_/JIRA_PRIVATE_DELIVERY_UNAVAILABLE` on every result with private text and
events.ts re-queued the post every 60 s until the record expired. The history read (`summaryHeld`) refused any shared
job, the page model dropped a summary on any shared job, and the copy said the page never shows them.

**Lead ruling (recorded, 3.12/3.7).** vectordev-ai's job page is the private surface for a shared place's summary,
answered only to the account that asked (spec 3.12 already lists "the summary for jobs in shared places"). The summary
stays where it already lives, the job record's sealed `summaryEnc`, and is not copied anywhere: no new store key. The
existing erase paths keep covering it (installation erase clears it through `clearSummary` over the ended-jobs set
from #71, account erase deletes the record) and it lasts until the record's own expiry.

**Keep mechanism (one, explicit, recorded).** A `summaryOnPage: true` mark on the job's sealed reply, written only by
production's `privateResult` (`jobPagePrivateResult` in runtime.ts). events.ts `finish` now calls
`clearPostedSummary` (jobs.ts), which erases the summary after a confirmed post exactly as before unless that mark is
on the reply, read in the same fenced step. Slack (direct message, ephemeral and channel posts) never gets the mark, so
it still clears; `clearSummary`, the erase step, never keeps.

**The fix.**

- `api/_lib/everywhere/runtime.ts`: `jobPagePrivateResult(context)`, passed as `privateResult` by
  `productionPlatformDeps()`. It reads the job, refuses (409 `EVERYWHERE_PRIVATE_RESULT_HELD`, so the post stays queued
  and retries) unless the job exists and its sponsor and its requester are both the delivering account, resolves with
  no mark when the job holds no summary, and otherwise writes `summaryOnPage: true` through `updateJobReply` (503 on a
  lost write, so the post retries). It writes no text and no key; it is idempotent. The existing exports keep their
  shapes (`productionContext`, `productionHandoffDeps` and the rest), as everywhere-guards needs.
- `api/_lib/everywhere/jobs.ts`: `clearPostedSummary(ctx, jid)` beside `clearSummary`.
- `api/_lib/everywhere/events.ts`: `finish` calls `clearPostedSummary`; header comment names the mark.
- `api/_lib/everywhere/account-api.ts`: `summaryHeld` drops `!job.shared` and keeps the requester check and
  `summaryEnc !== undefined`; the installedAt guard in `privateSummary` stays. Header comments updated.
- `packages/web/src/components/marketing/everywhere/everywhere-model.ts`: `readJob` keeps `summary` on a shared job,
  and `sharedSummary` now reads "The summary of a job in a shared place is kept only for the account that asked."
  (an unrouted component, not a public claim).
- `api/everywhere/history.ts`: comment only. The Linear and Jira adapters are unchanged: they already persist
  `privateDelivered`.

**Not done here, for the lead (outside this branch's files).** EverywhereView.tsx still draws a summary only for a
private place's job (`!job.shared && job.summary !== undefined`) and shows the `sharedSummary` note on a shared one, as
the item spec says to keep. So the kept summary reaches the history answer and the page model, but the view does not
draw it yet; drawing it is a one-line change in `packages/web/src/components/marketing/everywhere/EverywhereView.tsx`,
which this branch may not edit. The new copy says only what holds with the view as it is.

**Tests.**

- `packages/web/test/everywhere-pages.test.ts`:
  - "history answers a summary to the account that asked, in a private or a shared place, and the view shows a shared
    job's note instead (EV-23 (c))" (was "the jobs view hides summaries for shared places", **tripwire flip**): the
    channel and tracker summaries are now answered to Alice, who asked; the summary Bob asked for in Alice's place is
    still never answered, and Bob's own history answers none of them. The model keeps the shared summaries; the view
    still draws only the private one, with the note twice.
  - "readJobs keeps a summary on a shared job, ..." (was "readJobs drops a summary on a shared job in a forged answer
    and keeps the job", **tripwire flip**).
  - New: "production's privateResult keeps a shared Linear job's summary in its own record for the requester's job
    page, holds another account's, and an erase still removes it (EV-23 (c))": the mark is written twice with no new
    store key; another account's job, the wrong account and a missing job are refused `EVERYWHERE_PRIVATE_RESULT_HELD`;
    `clearPostedSummary` keeps the marked summary and erases the other; history answers it to the requester and not to
    Bob; `clearSummary` (installation erase) removes it.
- `packages/web/test/everywhere-journey-laptop-tracker.test.ts`: new L3 (Linear) and A3 (Jira) run L1's and A1's whole
  journeys with production's `privateResult` behind the same recording: the post completes, the outbox drains (no 503
  loop), the record keeps the sealed summary with the mark, and the history route (the real account API over the
  journey's store, with the fake account service) answers it to the requester alone. L1, L2, A1 and A2 keep their
  recording stand-in. The 503 held-post runs stay in everywhere-linear-render.test.ts and everywhere-jira-render.test.ts
  (unchanged). `packages/web/test/lib/everywhere-journey.ts` `expectSettled` takes `summary: "kept"` for these two.
- `packages/web/test/everywhere-journey-laptop.test.ts` J2: a Slack direct message's summary is still erased after its
  post, with no keep mark on the reply (the guard against keeping too much).
- `packages/web/test/everywhere-docs.test.ts`, **tripwire flip**: the Linear and Jira guides' "Before you start" now
  expects no "`privateResult`" (`summary: false`). The draft page pattern ("In Linear and Jira ... summar") stays, with
  its comment updated: the page still claims no Linear or Jira summary.

**Red-before** (for the runner): revert `api/_lib/everywhere/account-api.ts` (the `summaryHeld` hunk): both pages
history cases answer no shared summary. Revert `packages/web/src/components/marketing/everywhere/everywhere-model.ts`:
the readJobs case drops it. Revert `api/_lib/everywhere/events.ts` to `clearSummary`: L3 and A3 fail at
`expectSettled` (the summary is erased) and at the history read. Reverting all five EV-23 source files
(`account-api.ts`, `events.ts`, `jobs.ts`, `runtime.ts`, `everywhere-model.ts`) also makes the tests that import
`jobPagePrivateResult` and `clearPostedSummary` fail to load. **Mutation:** in events.ts always clear
(`clearSummary(ctx, job.jid)` in place of `clearPostedSummary`): L3 and A3 go red.

**Docs.** The Linear and Jira guides' "Summaries are held ... (`privateResult`) is not built" bullet is replaced by
what holds: the summary stays off the shared place, sealed in the job record for the job page, answered only to the
account that asked, and the page's jobs list still shows a note instead. No availability wording; the draft page is
unchanged.

## 2026-11-23, P1-19 EV-20 (p) Jira's lost compare-and-set

**The gap.** Jira's `progress` (api/_lib/everywhere/jira/adapter.ts) is `persist`, a compare-and-set write of the task
through `writeJiraTask` with `expected`, and any answer but `written` threw `JiraFailure`, with no retry and no lock.
After a claim, the router's `progress("laptop")` reads the task and writes it about ten store round trips later; the
computer's `started` report (its progress writes WORKING) can land in between, and the router's write then loses. The
error reached a2a.ts `nativeWork`, whose catch wrote FAILED ("The request could not be verified or completed") on any
task that had not ended, while the job ran on the computer; `finish` then kept that terminal record (it has a job id),
so the result was never shown in Jira. Deviations EV-20 (p) found it with a scratch probe; `LAPTOP_ROUTE_WIRED` is
false, so it cannot happen in production now.

**Lead ruling (recorded; the spec's, both halves built).** A bounded retry (2) on a lost compare-and-set in
`progress`, and a task whose job is still live is never written FAILED by `nativeWork`'s catch. The native-resource
lock (the third option in deviations (p)) is not used: the two halves close the finding without a new lock key.

**The fix.**

- `api/_lib/everywhere/jira/adapter.ts`: `persist` throws `JiraTaskChanged` (a module-private subclass of
  `JiraFailure`, so every other caller sees the same 503 `JIRA_UNAVAILABLE` as before) only when `writeJiraTask`
  answers `changed`; every other answer still throws `JiraFailure`. `progress` retries a `JiraTaskChanged` at most
  `PROGRESS_RETRIES` (2) times, three writes in all, and reads the job again on every attempt. So a job that moved past
  this milestone has its own current state written, the same record its own progress writes, never the older one; a job
  that ended writes nothing (the existing terminal check, now per attempt); a task that ended is kept (the existing
  `JIRA_TERMINAL` check in the update). Any other error (authority, link, task moved to another job) is not retried.
- `api/_lib/everywhere/jira/a2a.ts`: `nativeWork`'s catch first reads the task again and its job through
  `jiraTaskJob` (the task's `jid`, or the admission pointer, cross-checked against the task, installation and requester);
  when that job is not terminal the catch writes nothing, since the job's progress and its result write the task. A
  failed read leaves the catch as it was (its own write then meets the same store). A task with no job, or whose job
  ended, is handled exactly as before (FAILED, REJECTED or INPUT_REQUIRED).

**Tests.** `packages/web/test/everywhere-jira-a2a.test.ts`, "EV-20 (p): a lost task write in the laptop progress is
read again and retried at most twice, and nativeWork never marks a live job's task FAILED", through the real A2A route
(a SendMessage, the intake and router, the offer claimed by the fixture computer), with a store wrapper on the route's
context that acts on every task write after the claim until nativeWork's catch writes FAILED:

- `once`: the computer's `started` report and its progress (WORKING) land between the router's `laptop` read and its
  write, the interleaving deviations (p) describes. One write is lost, the job is `running`, the task is WORKING with
  the job id.
- `always`: every progress write after the claim answers `changed`. Exactly three are lost (the first and two retries),
  the job is still `claimed` and the task SUBMITTED with the job id, not FAILED.
- Then, in both: the computer's `started` (for `always`), GetTask answers WORKING, the job settles with `changes`, and
  GetTask answers COMPLETED (the job's result is shown) with the job `settled` and the stored task COMPLETED.
- `packages/web/test/everywhere-jira-a2a.test.ts` imports `jobView` (events.ts) and `reportJob`, `settleJob`
  (jobs.ts) for it; no fixture changed.

**Red-before** (for the runner): revert `api/_lib/everywhere/jira/adapter.ts` and `api/_lib/everywhere/jira/a2a.ts`:
the `once` case reads FAILED (the spec's case). Revert only `jira/a2a.ts`: the `always` case reads FAILED after its
three losses. Revert only `jira/adapter.ts`: the `always` case loses one write, not three. **Mutation:** remove the
retry (rethrow every error in `progress`'s catch) and the live-job check in `nativeWork`: the `once` case goes red
(FAILED).

**Note.** Deviations EV-20's mutation T20 ("the `laptop` progress throws") is expected to stop turning the tracker
journey's A1 red at its "not terminal before `started`" check (not run here): a throwing `laptop` progress now leaves
a live job's task alone, which is the fix. **For the lead (not changed here):** the catch still writes FAILED on a task
whose job has already ended but whose result is not posted yet, and `finish` then keeps that FAILED record. The ruling
covers a live job only, so this is left as found.

## Lane pointers to fold back

For the fold-back after this branch merges (item wave-b-lane-pointers). v2-docs-foldback owns these files this wave
and cannot call these gates closed before this branch merges.

- `vector-everywhere-handoff.md` :169 and :281, "No production `repository` port": closed 2026-11-21 by P1-11 (EV-19)
  on branch everywhere-repository-port; resolution is the connector's own @vector bindings plus the App's live read.
- `vector-everywhere-deviations.md`, EV-19 deviation (i) (the journeys' router-fixture repository port): closed, the
  journeys use `createCloudPorts` over fakes. Record the three EV-19 rulings above (connector bindings, `visibility`
  only from GitHub's word, `internal` not private) and the Slack `repo` command fix.
- "Current gates" in the lane docs: drop the repository port gate.
- `vector-everywhere-handoff.md`, wherever EV-30 is listed open (the live mode reader in "Left open"): built 2026-11-21
  by P1-6; the route waits on `EVERYWHERE_BODY_MIN_CLI` (EV-28, the owner's release) and R-C8. EV-29 (h) (fewer reads
  per dispatch) stays open. The body route re-reads visibility live (E11) since P1-6.
- `vector-everywhere-deviations.md` EV-30 (k) and the handoff's EV-27 lost-start note: closed 2026-11-21 by P1-17, the
  body route's one fallback (`reconcileLostStart`). A run that never reads its body still ends `not-started` (L7).
- `vector-everywhere-handoff.md` :184, "Summaries on the job page", and the deviations' EV-23 (c): closed 2026-11-22
  by P1-12. Record the ruling above (the job page is the private surface; `summaryEnc` stays on the record, no new
  key) and the `summaryOnPage` keep mark. Open follow-up: EverywhereView.tsx still draws only a private place's summary.
- The tracker journey's header used to cite EV-20 deviation (c) ("`privateResult`, which production does not set"):
  production sets it since P1-12; L3 and A3 run it.
- `vector-everywhere-deviations.md` EV-20 (p), the handoff's "A lost compare-and-set on Jira's `laptop` write fails the
  task (EV-20, open ...)" and its list entry "the Jira compare-and-set" (EV-20), and the spec's 2026-11-20 EV-20 note
  on the VE-22 row ("a lost compare-and-set on the router's Jira `laptop` write marks the task FAILED"): closed
  2026-11-23 by P1-19, a bounded retry (2) of a lost compare-and-set in Jira's `progress`, with the job read again each
  time, and `nativeWork`'s catch leaving a live job's task alone. Note on deviations EV-20's T20: it is expected to stop
  turning A1 red (the fix). Open for the lead: a task whose job ended before its result posted can still be written FAILED by
  that catch.
