# cl-codium-server-fixes: switch settle, owner guards row, monitor URL trailing dot, hosted 14-day notice

Branch `cl-codium-server-fixes`, cut from origin/main `c89a69bd1`. It helps finish Vector v2 with four Codium server
items that no Codex PR (open or merged) covers: P1-2 EV-07/EV-08 (switch settle), the Codium doc annotations follow-up
(the owner guards part), the remainder of the R46-2 resolver-visibility item (R46-13 trailing dot, plus the
environment-casing and R46-17 rulings) and P1-10 (the hosted 14-day email notice). Every flag stays off
(`MODEL_PLANS_ENABLED` included), so nothing here reaches a customer on the next website deploy.

The sections dated 2026-11-21 were drafted on the unpushed local branches `codium-ops-fixes` and
`codium-server-review` (entries `v2-p0/codium-ops-fixes.md` and `v2-p0/codium-server-review.md`, never pushed); this
entry replaces both under this branch's name. The section "2026-11-25: assembled on cl-codium-server-fixes" at the end
records what was picked, what was dropped and why, the lead rulings, the owner items and what is owed.

Files: `api/_lib/codium-owner-dashboard.ts`, `api/_lib/codium-perks.ts`, `packages/schema/src/codium-owner.ts`,
`packages/web/src/components/marketing/owner/CodiumOwner.tsx` and its test, `packages/web/test/codium-public.test.ts`,
`test/codium-owner.test.ts`, the docs, ops and hosted files named in each section below, and this file.

**Evidence status.** This branch was drafted and assembled without the Bun turn: no test, typecheck or format run was
made. Each section names the red-before run (the source files to restore from origin/main) and the mutation to make.
The holder of the Bun turn runs them one file at a time (`bun test --timeout 30000 <file>` from the package folder)
and records the results and the sha256 after each restore under "Runs" below.

## 2026-11-21, P1-2 EV-07/EV-08: one unreadable switch no longer empties the owner's controls or the listing

**The gap.**

- `readOwnerCodiumDashboard` read every `SWITCH_NAMES` entry inside one `Promise.all` nested in the outer
  `Promise.allSettled`. One record that could not be decoded rejected that slot, so `switches` became `[]` and the
  owner page's "Runtime controls" showed nothing, the kill switches included.
- `listedPerks` read every needed switch in one `Promise.all` inside a `try` that answers `new Set()` on any error. One
  corrupt record (for example `everywhere`) hid every listed perk.

**Lead ruling (recorded).** A switch that fails to read counts as not `on` only for the perks mapped to it. A failed
`perks-off` or `codium` read still lists nothing (fail closed: one is a kill list, the other gates everything). The
per-perk service readiness keeps today's semantics: a throwing service check still empties the set (the case in
`codium-public.test.ts` with a throwing `remote` service is unchanged).

**The fix.**

- `codium-owner-dashboard.ts`: the switches are read with a per-name `Promise.allSettled`. `switches` holds the
  fulfilled reads in `SWITCH_NAMES` order, and the new `unreadableSwitches` names the rejected ones, also in that order.
  The `sales` lookup is unchanged: an unreadable `sales` gives `sales === undefined`, so `enabled` is false with the
  existing "off or unavailable" reason.
- `packages/schema/src/codium-owner.ts`: `Dashboard.unreadableSwitches` is an additive optional array of the same nine
  switch names `RuntimeSwitch.name` takes (the literal list is now one private `SwitchName` schema both use). Optional,
  so an older answer still decodes. This schema is not in `packages/sdk/openapi.json` or any other generated file, so
  no generator runs.
- `CodiumOwner.tsx` (the private owner page, not public copy): for each name in `unreadableSwitches` the Runtime
  controls section renders a `SwitchRow` with the switch's existing label and setter, and the status text
  "Unreadable: the stored record could not be read. Setting a value rewrites it." Apply is enabled for every value, On
  included, because the stored record is unknown. The WRITE script in `codium-switches.ts` treats a record it cannot
  decode as a bare previous value and overwrites it, so setting a value repairs the record.
- `codium-perks.ts` `listedPerks`: `perks-off` and the `codium` switch are read as before, and either one failing still
  answers `new Set()`. Every other needed switch is read with its own `.catch(() => undefined)`, so a switch that fails
  to read is simply not `on` for its own perks. The existing transitive `CodiumCopy.requires` loop then hides their
  dependents (a corrupt `remote` also hides `everywhere`). `priority` has no entry in the `switches` map (checked), so it
  serves as the switchless perk in the tests.

**Behaviour change (the EV-08 intent).** While a non-`codium` switch record is corrupt, the public listing can now show
perks it hid before: only perks whose own switch reads `on`, and their services, kills and dependencies as before. The
consumers that gate on `listedPerks(...).has(<perk>)` (hosted computer and overnight, vault, playbooks, ops listing,
founding, the everywhere Remote adapter) keep failing closed for the perk whose own switch is unreadable.

**Tests.**

- `test/codium-owner.test.ts`, "EV-07/EV-08: one unreadable switch record leaves every other control listed and names
  itself": with `switchKey("everywhere")` set to `garbage{` the dashboard decodes with `CodiumOwner.Dashboard`,
  `switches` lists the other eight names in order, `unreadableSwitches` is `["everywhere"]`, and `sales` stays enabled
  with its usual reason. A second part sets `sales` to `garbage{`: `unreadableSwitches` is `["sales"]`, the other eight
  are listed, and sales is closed with "The runtime sales switch is off or unavailable."
- `packages/web/test/codium-public.test.ts`, "unreadable or corrupt runtime data hides the perks it gates, without
  leaking partial successes" (renamed from "... lists nothing ..."): with `CODIUM_LISTED_PERKS=remote,priority`, a
  corrupt `remote` lists `{"priority"}` (it listed nothing before). The full-store 503 still lists nothing; new
  sub-cases: a corrupt `codium` record and a `perks-off` set holding an invalid id each list nothing. A dated comment
  records that the earlier "nothing" reading is superseded by EV-07/EV-08 per lead ruling.
- Same file, "EV-08: everywhere lists only when ready, ...": the `everywhere` values `off` and `garbage` (which cannot
  be read as an everywhere value) now list `["remote"]` instead of nothing, with a dated comment. This is the EV-08
  sub-case "a corrupt `everywhere` record still lists `remote`". It is a lead-ruled behaviour change, not a loosening:
  the everywhere perk itself is still hidden.
- `packages/web/src/components/marketing/owner/CodiumOwner.test.ts`, "EV-07/EV-08: an unreadable switch keeps its row,
  its label and its setter, marked Unreadable": `unreadableSwitches: ["everywhere"]` renders a row with the
  "Everywhere" label, the Unreadable status, the On / No new / Stop choices and an enabled Apply button; the readable
  `remote` row carries no Unreadable text.

**Red-before (to run).** Restore `api/_lib/codium-owner-dashboard.ts`, `api/_lib/codium-perks.ts` and
`packages/web/src/components/marketing/owner/CodiumOwner.tsx` from origin/main (`c89a69bd1`; the drafted base
`edbc4a8c3` has the same three files): the owner case gets `switches: []`, the corrupt-`remote` sub-case and the
`off`/`garbage` everywhere sub-cases get an empty set, and the owner-page case finds no `everywhere` row. The schema
file stays on the branch, since the tests name `unreadableSwitches`.

**Mutation (to run).** Revert the dashboard's inner `Promise.allSettled` to `Promise.all` (and the two lines after it to
`values[2].value`): the new owner case goes red.

## 2026-11-21, codium-doc-annotations: the guards table names `everywhere` (A39 part held, see below)

**The gap.** `docs/vector/owner-actions/codium-owner-guards.md` had no `everywhere` row in its runtime switches table,
although `SWITCH_NAMES` lists `everywhere` with `on`, `no-new` and `stop`. `codium-a39-remote-relay-notes.md` still
says `job-offer` answers 501 (EV-06 built the forwarding) and describes `presence` without EV-05's `reason`. Both were
requests to Codium in `vector-everywhere-deviations.md` (EV-05 and EV-06, "Request to Codium").

**The change.**

- Guards table: a new `everywhere` row ("`no-new` refuses new Vector everywhere jobs; `stop` also ends running and
  waiting ones. Jobs run only while `VECTOR_EVERYWHERE_ENABLED` is set. Either value hides the `everywhere` perk.", use
  it for "A Vector everywhere incident", pointing to the platform guides' "Turning it off"). The wording follows the
  owner page's own detail line and `vector-everywhere-deviations.md` :69. The triage's draft said only `stop` hides the
  perk; `listedPerks` lists a perk only while its switch reads `on`, so both `no-new` and `stop` hide it, and the row
  says so.
- The `perk-off:<id>` row notes that the `everywhere` perk also leaves under `no-new` or `stop`.
- A short paragraph under the table describes P1-2's owner-visible behaviour: an unreadable switch shows as Unreadable
  with its setter, setting a value rewrites it, the pages treat it as off for its own perks only, and an unreadable
  `codium` switch or perk-off list still takes every perk off.
- A39 notes: **held, 2026-11-25.** The draft added dated one-line annotations to
  `docs/vector/build/codium-a39-remote-relay-notes.md` (the Internal API row: job-offer forwards since EV-06 and
  presence's optional `reason` since EV-05; the `internal.test.ts` and `relay.test.ts` rows; the "CI only" smoke
  paragraph). Codex's open draft PR #160 (estimate-cache-fence) touches that file, and the binding rules forbid
  editing a file an open PR touches, so the annotations are left out of this branch and listed under "Lane pointers
  to fold back". Re-read on origin/main `c89a69bd1`: #97's relay-body-limit section did not rewrite the stale lines,
  which still say "`job-offer` answers 501" in the Internal API row, the `internal.test.ts` row ("job-offer 501") and
  the "CI only" paragraph.

**Test.** New `packages/web/test/codium-owner-guards-doc.test.ts` (no open PR and no other cl- branch names it):

- "the guards table has a row naming every Codium runtime switch": every `SWITCH_NAMES` entry is a backticked name in
  the first cell of a row of the "Runtime switches" table.
- "a switch that takes no-new and stop says what each one does in its row": for each switch whose `SWITCH_VALUES`
  include `no-new` (`hosted`, `everywhere`), its row's "Off means" cell names `no-new` and `stop`.

**Red-before (to run).** Restore `docs/vector/owner-actions/codium-owner-guards.md` from origin/main: both cases fail
(`everywhere` is missing; the second finds no row for it).

**Mutation (to run).** Delete the `everywhere` row: the first case goes red with `["everywhere"]`.

## 2026-11-21, r46-2-resolver-visibility (remainder): R46-13 trailing dot, and the casing and R46-17 rulings

**Scope on this branch (2026-11-25).** The draft (unpushed `418ec6d9b`) also built R46-2's visibility: a Worker
`resolverStreak` per monitor, `OPS_RESOLVER_STUCK_CHECKS` and `stuck: "resolver"` in `GET /api/ops/monitors`.
**Dropped 2026-11-25: covered by #103** (Codex's merged ops-resolver-status: `resolverFailedAt` in the monitor list and
the desktop and phone screens). Left out with it: `api/_lib/ops-worker.ts`, `api/ops/monitors.ts`,
`packages/ops-worker/src/ops-account.ts`, `packages/ops-worker/test/on-call.test.ts`, the R46-2 streak case and the
`OPS_RESOLVER_STUCK_CHECKS` import in `test/on-call.test.ts`, and the R46-2 "Fixed ... resolverStreak" paragraph in
`codium-p7-repairs.md`. What stays is R46-13 and the two rulings the item names.

**The gap.** R46-13: `monitorUrl` (`api/_lib/ops-settings.ts`) checked the host without a trailing dot but returned
`url.href` with it, so the API stored and sent a dotted URL that the Worker verifies dotless and probes dotted; a
server that answers 301 to the dotless host reads as a cross-origin redirect.

**Lead rulings (recorded 2026-11-25; they close the item's open decisions).**

- R46-13: fixed. `monitorUrl` sets `url.hostname` to the dotless host it checked before returning, so verify and probe
  use the same name. Monitor URLs saved before keep their dot until the account removes and re-adds them
  (`decodeMonitor` and `decodeRepo` only test that `monitorUrl` accepts them, so they still read). Release Guard URLs
  are derived per release from the production URL through `monitorUrl` (`releaseUrls`), so they go out dotless from
  now on, which is the verified name.
- Environment casing (`api/_lib/github-webhook-handlers/ops.ts`, the release environment it forwards): keep GitHub's
  spelling on the wire. After R46-23 the Worker folds it, so it is display only. No code change.
- R46-17: a release past the Worker's concurrent-watch cap keeps answering `daily-limit` (`release-guard.ts` records a
  Worker refusal as skipped with its reason, and writes `daily-limit` itself at `:368` and `:386`; the contract test
  guards the cap). No new protocol reason, no code change.
- No On-call screen line: the redesign's On-call screen owns it. Nothing in `packages/app` changed.

**The fix.** `api/_lib/ops-settings.ts` `monitorUrl`: `url.hostname = host` before `url.hash = ""` and the length check.
`codium-p7-repairs.md`: the R46-13 reading is marked fixed on the API side (dated 25 Nov 2026), the R46-2 follow-up
gains the dated line "R46-2's visibility landed in #103 ...; R46-13 is fixed in cl-codium-server-fixes", and the two
rulings are dated beside the casing follow-up and the R46-17 bound.

**Tests.** `test/on-call.test.ts`, in `describe("monitors")`:

- "R46-13: a monitor URL keeps the host it checked, without a trailing dot": `monitorUrl("https://example.com./x")` is
  `https://example.com/x`, a mixed-case dotted URL with port 443 and a fragment normalises to
  `https://shop.example.com/health`, and the host matches the Worker's `probeTarget` host. `monitorUrl` and
  `probeTarget` were already imported there.
- "R46-13: a monitor added with a trailing dot is saved and sent to the Worker without it" (new on this branch): a Max
  account with `shop.example.com` verified adds `https://shop.example.com./health` through the route; the answer's
  monitor and the Worker's last config carry `https://shop.example.com/health`, and adding the dotless spelling again
  leaves one monitor.
- The existing parity case ("host names and URLs the API accepts are exactly the ones the Worker probes") lists no
  dotted URL, so it is unchanged.

**Red-before (to run).** Restore `api/_lib/ops-settings.ts` from origin/main: both R46-13 cases go red (the unit case
gets `https://example.com./x`; the route case finds `https://shop.example.com./health` in the answer and the config).

**Mutation (to run).** Remove `url.hostname = host`: both R46-13 cases go red. `test/ops-screens.test.ts` stays green
either way (to run, as a regression).

## 2026-11-21, P1-10 hosted-14-day-email-notice: the kept disks' 14-day notice is emailed once

Drafted on the unpushed branch `codium-server-review` (`f65a4206c`, entry `v2-p0/codium-server-review.md`); only its
P1-10 section is kept here. Its other items wait elsewhere: hosted-r12 needs `api/_lib/hosted-sessions.ts`, which
Codex's open draft PR #160 touches; the A15/A16 phase review and the hosted spend route records belong to branch
`cl-v2-records`.

**The gap.** §4.4 (`codium-build-spec.md:354`, `packages/schema/src/hosted.ts:54`) keeps an ended plan's disks "14
days for download (with a notice)". `applyHostedTransition` set the deletion date (`hosted:disk-due`, `ZADD ... NX`)
and nothing told the subscriber: the only hosted email went to the owner (`notifyOwner`). The desktop and phone offer
("Your cloud computer's files", H1c R11) shows only to someone who opens the app.

**The fix** (`api/_lib/hosted-crons.ts` only):

- `sendHostedDiskNotice(account, until, options)`, modelled on `sendVaultNotice` (`api/_lib/vault-store.ts`): Resend
  needs `RESEND_API_KEY` and `VECTOR_PURCHASE_EMAIL_FROM`; the address is the account's Supabase identity
  (`/auth/v1/admin/users/<account>`, the service role, `redirect: "error"`, 10-second timeouts); the idempotency key is
  `hosted-disk-notice-<account>-<until>`. It answers `sent`, `gone` (the identity is 404: no one to tell) or `unsent`
  (not configured, or a call failed) and never throws. Supabase's settings are read by a private `noticeSupabase()`
  with the same checks as vault-store.ts and hosted-ledger.ts, whose readers are private to their files.
- The text: the date (formatted as the vault notice's `NOTICE_DATE`, en-GB, UTC), how to download with the app's own
  labels ("Download your files" under "Your cloud computer's files", `hosted-model.ts` `DOWNLOAD_ACTION` and
  `KEPT_TITLE`; "Vector starts the computer once to pack its files for download" is its `DOWNLOAD_CONFIRM`), and that
  the disks are deleted after that date. No amount, no price, no plan detail.
- Sent once: `applyHostedTransition` keeps the `ZADD NX` result and sends only when it is 1 (this call set the date)
  and the plan offers a download. Success, or an identity that is gone, records
  `SET hosted:disk-notice:<account> <until> PX <until - now + 1 day>` (`hostedDiskNoticeKey`). A failed send records
  nothing and never fails the transition.
- Retried by the nightly job (`runHostedNightly`, a new last pass after the budget figures, so it never takes time from
  the deletions or charges): every `hosted:disk-due` entry dated after the run's start, up to 200 a night, whose
  marker does not hold that date, while the snapshot offers a download. `NightlyResult` gains `noticed` (the cron
  route answers it; the existing tests match the result with `toMatchObject`).
- A returning plan: the `liveHosted(to)` branch, which already lifts the date (`ZREM`), now also `DEL`s the marker, so
  a later end sends for the new date.
- Closing: `eraseAccountHosted` returns before any of this (no send) and its P5 `DEL` list now names the marker.

**Builder's check (from the spec).** The hosted `account` is the Supabase user id the vault notice uses: both the
`vault` and `hosted` provisioners are handed the same `t.account` (`codium-provisioners.ts:280` and `:331`, re-read on
origin/main `c89a69bd1`), and `sendVaultNotice` looks it up at `/auth/v1/admin/users/<user>` and requires
`record.id === user`. No Codium mapping is needed; the notice makes the same check. Re-read on `c89a69bd1` before
committing: `applyHostedTransition`, `eraseAccountHosted` and `runHostedNightly` have not changed since the draft's base
`edbc4a8c3` (#76 merged before it), so the draft applied as written.

**Lead rulings (recorded).**

- Send once, on a fresh `ZADD NX`; retry from the nightly pass; no send on a return, on closing, or where the plan
  offers no download (a lost dispute, a refund, a fraud warning, an end by Vector: `hostedDownloadAccess` is
  `refused`); no amounts or prices in the text. A plan paused on a smaller plan waits for the nightly pass once it is
  active again. A refund that arrives after the notice was sent cannot unsend it; the download start then answers with
  the server's own refusal.
- Key location (new, 2026-11-25): `hostedDiskNoticeKey` lives in `hosted-crons.ts`, beside the cron's own keys
  (`hostedRosterKey`, `hostedBudgetKey`), because it is the key's only writer and `hosted-sessions.ts` (where the draft
  put it, next to `hostedDiskDueKey`) is touched by Codex's open draft PR #160. This is the safest option: it closes
  the item without touching a held file, and the key name (`hosted:disk-notice:<account>`) is unchanged.

**Tests** (`test/hosted-lifecycle.test.ts`, describe "the kept disks' notice (P1-10)"; the helper `transition` gained
an optional `options` argument, default `w.options`; `hostedDiskNoticeKey` is imported from
`../api/_lib/hosted-crons`; Resend and Supabase's admin API are the fixture's fakes and every address is an example.com
one):

- "(a) an ended plan with a computer emails the date once; a replay of the transition sends none": one Resend POST,
  from the sender to the identity's address, naming the date in the subject and text, the labels and the deletion; one
  identity lookup; the idempotency key; the marker and its lifetime; a replay of the same change and the sweep's
  catch-up send nothing; the nightly job sends nothing.
- "(b) a plan that comes back sends nothing and forgets the notice; a later end emails the new date".
- "(c) account deletion (closing) sends nothing and erases the notice's record (P5)".
- "(d) a lost dispute and a refund offer no download, so neither the end nor the night sends one".
- "(e) the notice names no amount, price or currency": no `$`, no digits before `USD`, no `cents`, no price words, in
  the subject, text and raw body (a move to a plan without a cloud computer, the `current` case).
- "(f) a send that fails at the transition records nothing; the next nightly job sends it once" (the fake Resend's
  `fail`, a 503).
- "(g) without Resend or its sender nothing is sent, and the transition still sets the date".

**Red-before (to run).** The key now lives in the fixed file, so restoring `api/_lib/hosted-crons.ts` from origin/main
alone makes the test file fail to load (`hostedDiskNoticeKey` is not exported). For a red run per case, restore
`api/_lib/hosted-crons.ts` from origin/main and add back only the one export line
`export const hostedDiskNoticeKey = (account: string) => codiumKey("hosted", "disk-notice", account)` (after
`hostedBudgetKey`; `codiumKey` is already imported there): (a), (b), (e) and (f) see no email, (c) keeps no marker to
erase and fails at its first marker check. (d) and (g) go red only at their first nightly `noticed` check (main's
`NightlyResult` has no `noticed`, so it reads `undefined`); their no-email checks before it hold on main, as negatives
do.

**Mutations (to run).**

- Drop `added === 1 &&` in `applyHostedTransition`: (a)'s replay and catch-up each send again (3 emails, expected 1).
  The fake Resend does not dedupe by idempotency key, so nothing hides it.
- Drop the `DEL hostedDiskNoticeKey` in the `liveHosted(to)` branch: (b) fails at the marker check after the return.
- Drop `hostedDiskNoticeKey(account)` from the P5 `DEL` list: (c) fails at its last marker check.
- Drop the marker comparison in the nightly pass: (a) fails at its nightly `noticed` (1, expected 0).

**Not changed.** The existing lifecycle and H1a tests run with `RESEND_API_KEY` unset (`hostedSessionEnvironment`), so
the notice makes no call there; the only new store calls in them are the return branch's `DEL` and the nightly pass's
reads. No other root test sets both the hosted ledger's settings and Resend's around an ended transition with a
computer (`account-delete.test.ts` ends by `closing`; `codium-outbox.test.ts` sets a Resend key but has no computer, so
the transition returns before the date; `hosted-provider.test.ts` drives the reconciler only). Neighbours to run
(owed): `test/hosted-copy.test.ts`, `test/account-delete.test.ts`, `test/hosted-provider.test.ts`,
`test/hosted-ledger.test.ts`, `test/hosted-reaper.test.ts`, `test/hosted-sessions-api.test.ts`.

**Owner item.** The notice reaches subscribers only once hosted plans are live: `MODEL_PLANS_ENABLED`, the hosted
provider and its listing are the owner's. Resend and `VECTOR_PURCHASE_EMAIL_FROM` are already set for the vault notice
and purchase confirmations. At that switch-on the nightly pass also emails any account whose disks were already dated
with no notice recorded (none today, since no hosted plan is live).

## Lane pointers to fold back

- `docs/vector/build/vector-everywhere-deviations.md`, under the EV-08 "Request to Codium" bullet (about :702):
  "Answered on 2026-11-25 by branch cl-codium-server-fixes (P1-2 EV-07/EV-08): `listedPerks` settles each perk switch
  on its own, so a corrupt `everywhere` record hides only the everywhere perk; `perks-off` and `codium` still fail
  closed. The owner dashboard lists unreadable switches in `unreadableSwitches`. See
  `v2-p0/cl-codium-server-fixes.md`." (Not written here: branch `cl-v2-records` edits that file this wave.)
- `docs/vector/build/codium-a39-remote-relay-notes.md` (held by Codex's open draft PR #160): the codium-doc-annotations
  A39 annotations, to write once #160 merges or no longer touches the file. At the Internal API row: "2026-11-25:
  `job-offer` forwards a signed offer to the laptop since EV-06, and `presence` reflects kills and suspensions with
  an optional `reason` since EV-05 (see `vector-everywhere-deviations.md`, "2026-11-15, EV-06" and EV-05)."; at the
  `internal.test.ts` row: "job-offer forwarding (EV-06)" in place of "job-offer 501"; at the `relay.test.ts` row: the
  reserved `job.offer` is a client's frame, the server's signed `job-offer` forwards; at the "CI only" paragraph: the
  same dated note in place of "`job-offer` answers 501".
- `docs/vector/build/vector-everywhere-deviations.md`, under the EV-05 and EV-06 "Request to Codium (or the lead)"
  bullets: "The owner guards row for `everywhere` landed on 2026-11-25 in branch cl-codium-server-fixes; the A39 notes
  annotations wait on open PR #160." The other anchors EV-06 lists (MODEL-PLANS.md :127, codium-deviations.md
  :882-883, codium-build-spec.md :539 and :801) are outside this branch's files.
- `docs/vector/build/codium-deviations.md` (branch `cl-v2-records` edits it this wave), H1c's "**R11, the notice.**"
  (about :5660; the triage named it as :5613-5614) and "The email notice of the 14 days (R11)" (about :5773; triage
  :5716): add "Built 2026-11-25: `sendHostedDiskNotice` emails the date once, from the transition that set it or the
  nightly job (v2-p0/cl-codium-server-fixes.md, P1-10)."
- `docs/vector/build/codium-deviations.md` (branch `cl-v2-records`), R46b: a dated line that R46-13 (`monitorUrl`
  drops the trailing dot) is fixed on 2026-11-25 in cl-codium-server-fixes, with the lead rulings on the GitHub
  environment casing (keep GitHub's spelling) and R46-17 (keep reusing `daily-limit`), and that R46-2's visibility
  landed in #103.

## 2026-11-25: assembled on cl-codium-server-fixes

Cut from origin/main `c89a69bd1` with `--no-track`. While this branch was assembled, another agent's fetch moved the
local `origin/main` to `dbeb06661` (#169 order-relay-flags and #117 everywhere repository verification merged).
`git diff --name-only c89a69bd1 dbeb06661` names none of this branch's files, so nothing was re-based (no rebase is
allowed here; the merge is the pusher's).

**Commits (one item each, then this docs commit).**

| Commit      | Item                                    | From the draft                                                                 |
| ----------- | --------------------------------------- | ------------------------------------------------------------------------------ |
| `d28ec08f6` | P1-2 EV-07/EV-08 switch settle          | `e9ee1e91d`, whole; its entry renamed to this file                             |
| `03d2d806e` | codium-doc-annotations (guards part)    | `3555ef18d`, partial: the A39 notes file left out (held by open PR #160)       |
| `6fa7225b5` | r46-2 remainder: R46-13 and two rulings | `418ec6d9b`, partial: R46-2's streak left out (covered by merged #103)         |
| `363a2d508` | P1-10 hosted 14-day email notice        | `f65a4206c`, partial: the key moved out of `hosted-sessions.ts` (held by #160) |

**Dropped or held, and why.**

- relay-r46-patterns (draft `3dd887068`): **Dropped 2026-11-25: covered by #97 and #169** (Codex's relay-body-limit
  and order-relay-flags, both merged now; #169 also held the relay files at planning).
- The R46-2 resolver streak (from `418ec6d9b`: `api/_lib/ops-worker.ts`, `api/ops/monitors.ts`,
  `packages/ops-worker/src/ops-account.ts`, `packages/ops-worker/test/on-call.test.ts`, the streak case and the
  `OPS_RESOLVER_STUCK_CHECKS` import in `test/on-call.test.ts`, the streak paragraph in `codium-p7-repairs.md`):
  **Dropped 2026-11-25: covered by #103.**
- The A39 notes annotations (from `3555ef18d`): **held 2026-11-25**, because the live open-PR check before the first
  edit found `docs/vector/build/codium-a39-remote-relay-notes.md` in Codex's open draft PR #160 (it was not in the
  planning list). The text to write is under "Lane pointers to fold back". The guards row, its paragraph and the
  docs test landed.
- `api/_lib/hosted-sessions.ts` (from `f65a4206c`): restored, as #160 touches it; the key lives in `hosted-crons.ts`
  (key-location ruling above).
- hosted-r12 (draft `1721da3d9`): not picked; it needs `hosted-sessions.ts` (#160). The A15/A16 phase review and the
  hosted spend route records (drafts `bf0e86400`, `e116ea93a`) belong to `cl-v2-records`.

**New files (allowed beside listed files, named by no open PR and no other cl- branch).**
`packages/web/test/codium-owner-guards-doc.test.ts` and this entry.

**Lead rulings (dated 2026-11-25 unless older).**

- EV-07/EV-08 (2026-11-21): a switch that fails to read counts as not `on` only for the perks mapped to it; a failed
  `perks-off` or `codium` read still lists nothing (fail closed). Service readiness unchanged. The two pinned
  `codium-public.test.ts` readings this changes carry dated comments; that is a ruling, not a loosening.
- R46-13: fix the trailing dot in `monitorUrl`; URLs saved before keep theirs until changed. Environment casing: keep
  GitHub's spelling. R46-17: keep reusing `daily-limit`. No On-call screen line (the redesign's).
- P1-10: send once on a fresh `ZADD NX`; retry from the nightly pass; no notice on a return, on closing, or where the
  plan offers no download (lost dispute, refund, fraud warning, end by Vector); no amounts or prices.
- P1-10 key location: `hostedDiskNoticeKey` lives in `hosted-crons.ts`, its only writer, because `hosted-sessions.ts`
  is touched by open PR #160. The safest option: it closes the item without touching a held file, and the key name is
  unchanged.

**Risks (for the lead's look before the PR leaves draft).**

- While a non-codium switch record is corrupt, the public listing can now show perks it hid before (only perks whose
  own switch reads `on`): the EV-08 intent. P1-2 changes the live public Codium perk listing and the owner dashboard
  on the next website deploy only where a record is corrupt; with `MODEL_PLANS_ENABLED` off nothing is listed at all.
- The notice is subscriber-facing email (not website copy). It goes live only when hosted plans are live.
- One more provider-free store key per ended account (`hosted:disk-notice:<account>`, lapsing a day after the date);
  account deletion erases it.

**Owner items.**

- The P1-10 notice reaches subscribers only once hosted plans are live (`MODEL_PLANS_ENABLED` and the hosted provider
  are the owner's). Resend and `VECTOR_PURCHASE_EMAIL_FROM` are already used by the vault notice.
- Nothing here deploys, registers, buys or changes production configuration, and no flag changes.

## Runs

Owed to the holder of the Bun turn, one file at a time, with `bun test --timeout 30000 <file>`; nothing was run while
drafting or assembling.

- P1-2, owner case. Runs (owed to the Bun-turn holder): red-before: restore `api/_lib/codium-owner-dashboard.ts` from
  origin/main, run `bun test --timeout 30000 test/codium-owner.test.ts` from the repository root, expect "EV-07/EV-08:
  one unreadable switch record leaves every other control listed and names itself" red (`switches: []`); green: the
  same on the branch; mutation: the dashboard's inner `Promise.allSettled` back to `Promise.all` (and `switchReads`
  back to `values[2].value`), expect the same case red; sha256 of `api/_lib/codium-owner-dashboard.ts` after restore:
  owed.
- P1-2, listing. Runs (owed): red-before: restore `api/_lib/codium-perks.ts` from origin/main, run
  `bun test --timeout 30000 test/codium-public.test.ts` from `packages/web`, expect "unreadable or corrupt runtime
  data hides the perks it gates, without leaking partial successes" and "EV-08: everywhere lists only when ready, with
  Remote listed and the everywhere switch on" red; green: the same on the branch; mutation: drop the
  `.catch(() => undefined)` on the per-switch read, expect both cases red; sha256 of `api/_lib/codium-perks.ts` after
  restore: owed.
- P1-2, owner page. Runs (owed): red-before: restore
  `packages/web/src/components/marketing/owner/CodiumOwner.tsx` from origin/main, run
  `bun test --timeout 30000 src/components/marketing/owner/CodiumOwner.test.ts` from `packages/web`, expect
  "EV-07/EV-08: an unreadable switch keeps its row, its label and its setter, marked Unreadable" red; green: the same
  on the branch; mutation: drop the `unreadableSwitches` map in the Runtime controls, expect the same case red; sha256
  of `CodiumOwner.tsx` after restore: owed.
- codium-doc-annotations. Runs (owed): red-before: restore `docs/vector/owner-actions/codium-owner-guards.md` from
  origin/main, run `bun test --timeout 30000 test/codium-owner-guards-doc.test.ts` from `packages/web`, expect both
  cases red; green: the same on the branch; mutation: delete the `everywhere` row, expect "the guards table has a row
  naming every Codium runtime switch" red with `["everywhere"]`; sha256 of `codium-owner-guards.md` after restore:
  owed.
- R46-13. Runs (owed): red-before: restore `api/_lib/ops-settings.ts` from origin/main, run
  `bun test --timeout 30000 test/on-call.test.ts` from the repository root, expect "R46-13: a monitor URL keeps the
  host it checked, without a trailing dot" and "R46-13: a monitor added with a trailing dot is saved and sent to the
  Worker without it" red; green: the same on the branch (the file's other cases too); mutation: remove
  `url.hostname = host`, expect both R46-13 cases red; sha256 of `api/_lib/ops-settings.ts` after restore: owed.
  Regression: `test/ops-screens.test.ts`.
- P1-10. Runs (owed): red-before: restore `api/_lib/hosted-crons.ts` from origin/main and add back only the
  `hostedDiskNoticeKey` export line (see the P1-10 section), run `bun test --timeout 30000
  test/hosted-lifecycle.test.ts` from the repository root, expect (a) to (g) of "the kept disks' notice (P1-10)" red
  ((d) and (g) only at their nightly `noticed` check); green: the same on the branch (the file's other cases too);
  mutations: the four in the P1-10 section, each expecting the named case red; sha256 of `api/_lib/hosted-crons.ts`
  after restore: owed.
  Neighbours: `test/hosted-copy.test.ts`, `test/account-delete.test.ts`, `test/hosted-provider.test.ts`,
  `test/hosted-ledger.test.ts`, `test/hosted-reaper.test.ts`, `test/hosted-sessions-api.test.ts`,
  `test/codium-outbox.test.ts`.
- Docs: `test/no-personal-paths.test.ts` from the repository root.
- Typecheck: the API (root tsconfig), `packages/schema` and `packages/web`. Lint (`oxlint`) on the changed files.
- CI on the pushed branch, then a push with an explicit branch name (`git push origin cl-codium-server-fixes`) and a
  **draft** PR: both P1s need the lead's final look before it leaves draft. If the PR body mentions #87, it says only
  that Codex closed it.
