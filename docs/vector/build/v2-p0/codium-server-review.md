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

**Red-before (to record).** Revert `api/_lib/hosted-crons.ts` and `api/_lib/hosted-sessions.ts` to origin/main: the
test file then fails to load (`hostedDiskNoticeKey` is not exported). For a red run per case, revert only
`hosted-crons.ts`: (a), (b), (e) and (f) see no email, (c) keeps no marker to erase and fails at its first marker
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

## Lane pointers to fold back

For the fold-back after merge (wave-b-lane-pointers). `codium-deviations.md` is in the queued `codium-run-headroom`
branch, so it is not edited here.

- `docs/vector/build/codium-deviations.md`, H1c's "**R11, the notice.**" (line 5660 on `edbc4a8c3`; the triage named
  it as 5613-5614) and "The email notice of the 14 days (R11)" (line 5773; triage 5716): add "Built 2026-11-21:
  `sendHostedDiskNotice` emails the date once, from the transition that set it or the nightly job
  (v2-p0/codium-server-review.md, P1-10)."
