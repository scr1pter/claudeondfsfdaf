# codium-server-review: P1-10, hosted-r12, the A15/A16 phase review and the hosted spend route

Branch `codium-server-review`, cut from origin/main `edbc4a8c3` (wave B, 7 of 19). Four Codium server items, one
commit each: P1-10 hosted-14-day-email-notice, hosted-r12-disk-check, a15-a16-phase-review and
hosted-spend-route-drift. `computer` stays unlisted and every flag stays off (`MODEL_PLANS_ENABLED`, the hosted
provider), so no customer reaches any of it.

Everything is a fake: the Codium store, Stripe, OpenRouter, the ledger, the provider, the media bucket, Resend and
Supabase's admin API. Every address in the tests is an example.com one.

**How this branch was built.** The drafter did not hold the Bun turn: no test, typecheck or mutation was run while it
was written. Each section names the proving test, the source file to revert for the red run and the mutation to try;
the red runs, green runs, mutations and sha256 checks are recorded by whoever next holds the Bun turn, one test file at
a time with `bun test --timeout 30000 <file>` from the repository root, before the draft PR leaves draft.

## 2026-11-21, P1-10: the kept disks' 14-day notice is emailed once

**The gap.** §4.4 (`codium-build-spec.md:354`, `packages/schema/src/hosted.ts:54`) keeps an ended plan's disks "14
days for download (with a notice)". `applyHostedTransition` set the deletion date (`hosted:disk-due`, `ZADD ... NX`)
and nothing told the subscriber: the only hosted email went to the owner (`notifyOwner`). The desktop and phone offer
("Your cloud computer's files", H1c R11) shows only to someone who opens the app.

**The fix** (`api/_lib/hosted-crons.ts`; the key helper in `api/_lib/hosted-sessions.ts`):
- `sendHostedDiskNotice(account, until, options)`, modelled on `sendVaultNotice` (`api/_lib/vault-store.ts`): Resend
  needs `RESEND_API_KEY` and `VECTOR_PURCHASE_EMAIL_FROM`; the address is the account's Supabase identity
  (`/auth/v1/admin/users/<account>`, the service role, `redirect: "error"`, 10-second timeouts); the idempotency key is
  `hosted-disk-notice-<account>-<until>`. It answers `sent`, `gone` (the identity is 404: no one to tell) or `unsent`
  (not configured, or a call failed) and never throws. Supabase's settings are read by a private `noticeSupabase()`
  with the same checks as vault-store.ts and hosted-ledger.ts, whose readers are private to files outside this branch.
- The text: the date (formatted as the vault notice's `NOTICE_DATE`, en-GB, UTC), how to download with the app's own
  labels ("Download your files" under "Your cloud computer's files", `hosted-model.ts:33-37`; "Vector starts the
  computer once to pack its files for download" is `DOWNLOAD_CONFIRM`), and that the disks are deleted after that date.
  No amount, no price, no plan detail.
- Sent once: `applyHostedTransition` keeps the `ZADD NX` result and sends only when it is 1 (this call set the date)
  and the plan offers a download. Success, or an identity that is gone, records
  `SET hosted:disk-notice:<account> <until> PX <until - now + 1 day>` (`hostedDiskNoticeKey`, next to
  `hostedDiskDueKey`). A failed send records nothing and never fails the transition.
- Retried by the nightly job (`runHostedNightly`, a new last pass after the budget figures, so it never takes time from
  the deletions or charges): every `hosted:disk-due` entry dated after the run's start, up to 200 a night, whose
  marker does not hold that date, while the snapshot offers a download. `NightlyResult` gains `noticed`.
- A returning plan: the `liveHosted(to)` branch, which already lifts the date (`ZREM`), now also `DEL`s the marker, so
  a later end sends for the new date.
- Closing: `eraseAccountHosted` returns before any of this (no send) and its P5 `DEL` list now names the marker.

**Builder's check (from the spec).** The hosted `account` is the Supabase user id the vault notice uses: both the
`vault` and `hosted` provisioners are handed the same `t.account` (`codium-provisioners.ts:278-280` and `:331`), and
`sendVaultNotice` looks it up at `/auth/v1/admin/users/<user>` and requires `record.id === user`. No Codium mapping is
needed; the notice makes the same check.

**Lead rulings (recorded).**
- Send once, on a fresh `ZADD NX`; retry from the nightly sweep; no send on a return, on closing, or after a lost
  dispute (that case offers no download); no amounts or prices in the text.
- Drafter's reading of the lost-dispute ruling: the notice goes where the plan offers a download
  (`hostedDownloadAccess` is `final` or `current`), which is the ruling's reason ("the notice's purpose is download").
  So besides the named lost dispute, an end after a refund, a fraud warning or by Vector (all `refused`) sends none,
  and a plan paused on a smaller plan waits for the nightly pass once it is active again. A refund that arrives after
  the notice was sent cannot unsend it; the download start then answers with the server's own refusal.

**Tests** (`test/hosted-lifecycle.test.ts`, describe "the kept disks' notice (P1-10)"; the helper `transition` gained
an optional `options` argument, default `w.options`):
- "(a) an ended plan with a computer emails the date once; a replay of the transition sends none": one Resend POST,
  from the sender to the identity's address, naming the date in the subject and text, the labels and the deletion; one
  identity lookup; the idempotency key; the marker and its lifetime; a replay of the same change and the sweep's
  catch-up send nothing; the nightly job sends nothing.
- "(b) a plan that comes back sends nothing and forgets the notice; a later end emails the new date".
- "(c) account deletion (closing) sends nothing and erases the notice's record (P5)".
- "(d) a lost dispute and a refund offer no download, so neither the end nor the night sends a notice".
- "(e) the notice names no amount, price or currency": no `$`, no digits before `USD`, no `cents`, no price words, in
  the subject, text and raw body (a move to a plan without a cloud computer, the `current` case).
- "(f) a send that fails at the transition records nothing; the next nightly job sends it once" (the fake Resend's
  `fail`, a 503).
- "(g) with Resend or its sender not configured nothing is sent, and the transition still sets the date".

**Red-before (to record).** Revert `api/_lib/hosted-crons.ts` and `api/_lib/hosted-sessions.ts` to origin/main
(`edbc4a8c3`): the test file then fails to load (`hostedDiskNoticeKey` is not exported). For a red run per case,
revert only `hosted-crons.ts` (the P1-10 commit `f65a4206c` adds only the key helper to `hosted-sessions.ts`): (a), (b), (e) and (f) see no email, (c) keeps no marker to erase and fails at its first marker
check; (d) and (g) pass on main, as negatives do.

**Mutations (to record).**
- Drop `added === 1 &&` in `applyHostedTransition`: (a)'s replay and catch-up each send again (3 emails, expected 1).
  The fake Resend does not dedupe by idempotency key, so nothing hides it.
- Drop the `DEL hostedDiskNoticeKey` in the `liveHosted(to)` branch: (b) fails at the marker check after the return.
- Drop `hostedDiskNoticeKey(account)` from the P5 `DEL` list: (c) fails at its last marker check.
- Drop the marker comparison in the nightly pass: (a) fails at its nightly `noticed` (1, expected 0).

**Not changed.** The existing lifecycle and H1a tests run with `RESEND_API_KEY` unset (`hostedSessionEnvironment`), so
the notice makes no call there; the only new store calls in them are the return branch's `DEL` and the nightly pass's
reads. No other root test sets both the hosted ledger's settings and Resend's around an ended transition with a
computer (`account-delete.test.ts` ends by `closing`; `hosted-provider.test.ts` drives the reconciler only).

**Owner item.** The notice goes live only when hosted plans are live: `MODEL_PLANS_ENABLED`, the hosted provider and
its listing are the owner's. Resend and `VECTOR_PURCHASE_EMAIL_FROM` are already set for the vault notice and purchase
confirmations. At that switch-on the nightly pass also emails any account whose disks were already dated with no
notice recorded (none today, since no hosted plan is live).

## 2026-11-21, hosted-r12: a download start asks the provider for the computer before anything is held

**The gap.** H1a R12 (`codium-deviations.md`, "**R12, not checked.**", line 5142; H1b's R7, line 5387, declined it to
a later server package): `startHostedDownload` checked the disk's date, the margin and `knownComputers`, then claimed
the computer and held a block, without asking the provider whether the computer still exists. A start whose computer
the provider no longer has made one afresh from the base snapshot and paid a block for an empty computer.

**The fix** (`api/_lib/hosted-sessions.ts` only): after the `knownComputers` check and before `claimComputer`,
`requireListedComputer` reads `provider.list(accountComputerPrefix(account))` through the same `options.provider`
injection the file's other provider calls use (default `hostedProvider()`), and:
- refuses a computer the listing does not name with `diskGone()`: 409 `HOSTED_DOWNLOAD_UNAVAILABLE`, "This computer's
  disk is no longer kept.", the answer a start already gets once the date passed;
- refuses with 503 `HOSTED_UNAVAILABLE` when the provider is not configured or its listing throws (lead ruling: fail
  closed).
Either way nothing is held: no lease, no block, no session record, no ledger line, no provider start.

**Drafter's deviation for the lead: 409, not the spec's 410.** The branch spec says 410. The schema's error table
(`packages/schema/src/hosted.ts:77-79`) gives `HOSTED_DOWNLOAD_UNAVAILABLE` 409 "for a start or a request that cannot
be served" and 410 only "once a session's packed files are gone", `test/hosted-copy.test.ts` pins a refused start to
the table's status, and the same start already answers 409 with the same message when the date has passed. A 410 here
would give one refusal two statuses; no client reads the difference (`hostedErrorText` shows the server's words). To
take 410 instead, swap `diskGone()` for a 410 `ApiError` in `requireListedComputer` and change the first
`expectNothingHeld` call's status.

**What the listing cannot see (finding, for the lead and the owner).** `ComputerStatus` carries no disk state, and
Vercel keeps listing a stopped sandbox whose saved disk expired (`start` meets `snapshot_not_found` and remakes it,
`hosted-provider-vercel.ts:201-211`). The provider keeps a disk the plan's `diskDays` after its last stop, set at each
start and never moved afterwards (`codium-deviations.md` line 1924: "the SDK cannot change an existing snapshot's
expiry"; "Disks after a plan ends (14 days, dispute holds) stay A53's provisioner's job"). Max's `diskDays` is 7
(`codium-entitlements.ts:197`), so an ended Max plan's disk can expire at the provider days before its 14-day window
ends, and a frozen account's disks, "kept with no date", expire the same way. Such a start still resumes an empty
computer; its retention is charged only if that empty computer's upload is confirmed (PR3). The list check is the
spec's and closes the computer-gone case; the expired-disk case needs a provider capability or a provisioner step at
the end (for example, resuming and stopping each computer once with the window's retention), which is outside this
branch's files (`api/_lib/hosted-provider.ts`, `api/_lib/hosted-provider-vercel.ts`). Not fixed here; reported.

**Tests** (`test/hosted-sessions-api.test.ts`, describe "download-only starts for an ended plan's kept disk (H1a)"):
- new, "a download start whose disk the provider no longer has is refused and holds nothing; an unreadable provider is
  503 (H1a R12)": computer 1 removed from the fake provider gives 409 with the message above, one `list` call and
  nothing else, no lease, no new session, no running block, no pool hold, no ledger line; the provider's `fail.list`
  gives 503 `HOSTED_UNAVAILABLE` with the same nothing-held checks, and the next start, once the provider answers,
  gets 201.
- changed on purpose, each to name the one new read: the first case's provider calls are now
  `[list <prefix>, start, boot]`; "a final period that cannot hold the block" and "a provider that no longer answers for
  the final key" expected no provider call and now expect exactly the listing (`[list <prefix>]`, and one per start).
  The refusal is still made before any start, lease or hold, and those assertions are unchanged. Not a loosening:
  each still pins the exact call list.

**Red-before (to record).** Put back `api/_lib/hosted-sessions.ts` as the P1-10 commit `f65a4206c` left it (the
r12 commit `1721da3d9` changes only this source file): the new case gets 201 where 409 is expected, and the three
changed assertions fail on the missing `list` call.

**Mutation (to record).** Remove the `requireListedComputer` call: the new case's first start answers 201 (the fake
provider makes the computer again).

**Risk.** One provider list call (the account's prefix, one page) before `claimComputer` on every download start.

## 2026-11-21, a15-a16-phase-review: the review A15 and A16 never had

**The gap.** `codium-deviations.md` ("Phase reviews still to run", line 2256, and "Deferred: ... review coverage for
A15 and A16", line 2277): no recorded phase-review range includes A15 (`73cd78a4`) or A16 (`071dfe37`).

**The review.** Written as "A15/A16 phase review (2026-11-21)" in `docs/vector/build/codium-p2-repairs.md`: what was
read, the checklist (marked and unmarked callers, revocation on sign-out, deletion and plan end, `expect` on every
consumer, one-time codes, rate limits, catalog staging), and the result.

**Result: no confirmed finding in the four files** (`model-plan-caller.ts`, `desktop-account.ts`,
`account/cli-exchange.ts`, `model-plan-models.ts`). Nothing is fixed, so no test or mutation applies; the task allows a
zero-finding close when what was read is recorded. Three observations go to the lead, none a defect against the
contract and none in this branch's files to change: sign-out does not revoke a `cli` grant at the server (A16's
deliberate choice), `/models` and status have no per-account rate limit (the contract asks for none), and S3's list of
run-token routes omits estimate, which accepts run tokens by design (`model-plan-estimate.ts` is web-api-polish's).
Nothing was found in `cloud-agents-api.ts` (#75), the desktop or engine `vector-account.ts`, so nothing is held for
another branch.

## 2026-11-21, hosted-spend-route-drift: §4.19 no longer lists a route that was never built

**The drift.** `codium-build-spec.md` §4.19 ("Services") lists `/api/hosted/{..., spend, ...}`. The route was never
built: A53 recorded the drop (`codium-a53-hosted-sessions-notes.md`, "Not done"; `codium-deviations.md` line 2017),
and `api/hosted/` holds no `spend` route. The hosted Vercel team's spend webhook is A13's
`POST /api/owner/spend-vercel`, whose `team.kind === "hosted"` branch escalates the hosted switch to `no-new` at 75%
and `stop` at 100% (`api/owner/spend-vercel.ts`).

**The change.** One dated note under §4.19's "Services" line saying so. The list itself is left as written, so the
note reads against it.

**Lead ruling (recorded).** No alias route: a new public route is more surface for no gain.

**Record.** This entry is the item's record (not `codium-records.md`, per the branch spec). Docs only: no test, no
mutation. `codium-build-spec.md` is not a tokenomics, benchmark, dataset or budget file and no open PR touches it
(checked against every open head and the queued branches on 2026-11-21).

## Lane pointers to fold back

For the fold-back after merge (wave-b-lane-pointers). `codium-deviations.md` is in the queued `codium-run-headroom`
branch, so it is not edited here.

- `docs/vector/build/codium-deviations.md`, H1c's "**R11, the notice.**" (line 5660 on `edbc4a8c3`; the triage named
  it as 5613-5614) and "The email notice of the 14 days (R11)" (line 5773; triage 5716): add "Built 2026-11-21:
  `sendHostedDiskNotice` emails the date once, from the transition that set it or the nightly job
  (v2-p0/codium-server-review.md, P1-10)."
- `docs/vector/build/codium-deviations.md`, H1a "**R12, not checked.**" (line 5142) and H1b "**R7, H1a's R12**"
  (line 5387): add "Built 2026-11-21: a download start lists the account's computers at the provider before the lease
  and the hold; a computer it no longer lists is refused (409, the date's answer), an unreadable provider 503
  (v2-p0/codium-server-review.md, hosted-r12). Open: a listed computer whose disk expired at the provider."
- `docs/vector/build/codium-deviations.md`, "Phase reviews still to run" (line 2256) and the 8 Nov "Deferred: ...
  review coverage for A15 and A16" (line 2277): add "Closed 2026-11-21: A15/A16 phase review, no confirmed finding
  (codium-p2-repairs.md, 'A15/A16 phase review (2026-11-21)'; v2-p0/codium-server-review.md)."
