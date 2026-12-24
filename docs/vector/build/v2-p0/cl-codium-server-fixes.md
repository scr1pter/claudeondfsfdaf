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

**Evidence status.** This branch was drafted and assembled without the Bun turn. The verifier's runs on 3 Dec 2026
(red-before, green, one or more mutations per item, typechecks and the neighbouring test files) are recorded under
"Runs" at the end; the "(to run)" and "(owed)" wording in the dated sections below is the drafter's and is answered
there. On 3 Dec 2026 the verifier also merged origin/main and landed the A39 notes annotations that open PR #160 had
held (section "2026-12-03: verified" below).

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
- `docs/vector/build/codium-a39-remote-relay-notes.md`: **done 3 Dec 2026** on this branch (#160 merged on 26 Nov
  2026 and no open PR touches the file now). Written as dated annotations after each block, not as the in-place
  replacements first proposed here, because EV-06's review set the form "a dated one-line annotation at each anchor
  ... nothing is rewritten".
- `docs/vector/build/vector-everywhere-deviations.md`, under the EV-05 and EV-06 "Request to Codium (or the lead)"
  bullets: "The owner guards row for `everywhere` landed on 2026-11-25 and the A39 notes annotations on 2026-12-03,
  both in branch cl-codium-server-fixes." The other anchors EV-06 lists (MODEL-PLANS.md :127, codium-deviations.md
  :882-883, codium-build-spec.md :539 and :801) and EV-09's codium-a40-remote-api-notes.md are outside this item
  (the drafted item covered the guards table and the A39 notes only).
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
  planning list). The guards row, its paragraph and the docs test landed. **Landed 2026-12-03** after #160 merged
  (section "2026-12-03: verified").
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
- A known bound (verifier, 3 Dec 2026): the nightly retry reads the first 200 dates still ahead, earliest first,
  including accounts already noticed. Only with more than 200 accounts ending inside 14 days could a failed send wait
  past one night for an earlier date to fall out of the range. No hosted plan is live, so it is left as built.

**Owner items.**

- The P1-10 notice reaches subscribers only once hosted plans are live (`MODEL_PLANS_ENABLED` and the hosted provider
  are the owner's). Resend and `VECTOR_PURCHASE_EMAIL_FROM` are already used by the vault notice.
- Nothing here deploys, registers, buys or changes production configuration, and no flag changes.

## 2026-12-03: verified

**Merge.** `git merge origin/main` (`2fb72ad6a`, #188) at `13e0ba8ee`, no conflicts. Between `c89a69bd1` and
`2fb72ad6a` main changed none of this branch's files. It did change `api/_lib/hosted-sessions.ts` (#160's
`COMPARE_AND_SET_WITH_EXPIRY` for its SAVE script), which `hosted-crons.ts` imports from; the hosted tests below run on
the merged tree. `bun install --ignore-scripts` once after the merge.

**Re-check against main and Codex's PRs.** On main, no `disk-notice`, `unreadableSwitches` or R46-13 change exists, so
no item is covered. Open PRs at the check: #180 (`packages/engine/script/verify-windows-holder-bundle.ts` only) and
the held draft #68 (website copy files); neither touches a file of this branch. #160 (estimate-cache-fence) merged on
26 Nov 2026, so `docs/vector/build/codium-a39-remote-relay-notes.md` and `api/_lib/hosted-sessions.ts` are free. No
other local `cl-` branch touches this branch's files.

**A39 notes annotations landed** (commit `377ea75bf`, the held part of codium-doc-annotations). Three dated
annotations, each placed right after the block it corrects, nothing above them rewritten: after the "What changed"
table (`job-offer` forwards signed offers to computers since EV-06; `presence` answers `online: false` with an optional
`reason` since EV-05), after the tests table (the `internal.test.ts` and `relay.test.ts` rows), and after the "CI
only" paragraph (the smoke's offer and kill-flag checks since EV-06). Facts re-read on the merged tree:
`packages/relay/src/account-relay.ts` `presence()` and `jobOffer()`, `packages/relay/test/internal.test.ts`,
`packages/relay/test/relay.test.ts`, `packages/relay/e2e/relay-smoke.ts` and `vector-everywhere-deviations.md`
(EV-05, EV-06). New case in `packages/web/test/codium-owner-guards-doc.test.ts`: "the A39 relay notes follow each
block that says job-offer answers 501 with a dated EV-06 annotation".

**Lead ruling (3 Dec 2026).** The annotation form follows EV-06's review ("a dated one-line annotation at each anchor
... nothing is rewritten") rather than the in-place replacements the 2026-11-25 pointer proposed: the notes stay a
record of A39 as built. The key-location ruling for `hostedDiskNoticeKey` stands although `hosted-sessions.ts` is free
now: `hosted-crons.ts` is the key's only writer, and moving it would change a working file for no gain.

**Review.** Every source change re-read on the merged tree. One bound is recorded under "Risks" (the nightly retry's
200 dates). Nothing else found to change.

## Runs

Verifier, 3 Dec 2026, on the merged tree, one Bun process at a time, `GITHUB_ACTIONS=false bun --no-env-file test
--timeout 30000 <file>`. Root tests run from `test/` (the root `bunfig.toml` refuses tests from the repository root;
CI's "Run hosted API tests" uses the same folder), web tests from `packages/web`. Each red-before restored only the
named source files from origin/main (`git checkout origin/main -- <files>`), each mutation edited one line, and each
was undone with `git checkout HEAD -- <file>` and a clean `git status`. The sha256 is the file after that restore.

| Item                   | Test file                                               | Green                         | Red-before                                                                                                                                                                                                                                                                                                                      | Mutation                                                                                                                                                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1-2, owner            | `test/codium-owner.test.ts`                             | 37 pass, 1 skip, 0 fail       | `codium-owner-dashboard.ts` from main: the EV-07/EV-08 case red (`switches` came back `[]`), 36 pass                                                                                                                                                                                                                            | the inner `Promise.allSettled` back to `Promise.all` with `switches` the raw reads: the same case red                                                                                                                                                                                          |
| P1-2, listing          | `packages/web/test/codium-public.test.ts`               | 14 pass                       | `codium-perks.ts` from main: "unreadable or corrupt runtime data hides the perks it gates ..." and "EV-08: everywhere lists only when ready ..." red, 12 pass                                                                                                                                                                    | the per-switch `.catch(() => undefined)` dropped: the same two red. Fail closed: a `.catch` added to the `perks-off` read turns "unreadable or corrupt runtime data ..." red                                                                                                                    |
| P1-2, owner page       | `src/components/marketing/owner/CodiumOwner.test.ts`    | 22 pass, 1 fail (environment) | `CodiumOwner.tsx` from main: "EV-07/EV-08: an unreadable switch keeps its row ..." red (no `>Everywhere</label>`)                                                                                                                                                                                                                | the `unreadableSwitches` rows mapped over an empty list: the same case red                                                                                                                                                                                                                     |
| Doc annotations        | `packages/web/test/codium-owner-guards-doc.test.ts`     | 3 pass                        | `codium-owner-guards.md` from main: both guards cases red. `codium-a39-remote-relay-notes.md` from main: the A39 case red, naming the "What changed" table, the tests table and the "CI only" paragraph                                                                                                                          | the `everywhere` row deleted: both guards cases red, naming `everywhere`. The "CI only" annotation deleted: the A39 case red, naming that paragraph                                                                                                                                             |
| R46-13                 | `test/on-call.test.ts`                                  | 32 pass, 1 skip, 0 fail       | `ops-settings.ts` from main: both R46-13 cases red (the unit case got `https://example.com./x`), 30 pass                                                                                                                                                                                                                         | `url.hostname = host` removed: both R46-13 cases red                                                                                                                                                                                                                                           |
| P1-10                  | `test/hosted-lifecycle.test.ts`                         | 30 pass                       | `hosted-crons.ts` from main plus only the `hostedDiskNoticeKey` export line: (a) to (g) red, 23 pass. (a), (b), (e), (f) at their email or key counts; (c) at its first marker check (expected the date, got none); (d) and (g) at their nightly `noticed` check (main has no `noticed`)                                          | `added === 1 &&` dropped: (a) red. The return branch's `DEL` dropped: (b) red. The key dropped from the P5 `DEL` list: (c) red. The nightly marker comparison dropped: (a) and (f) red                                                                                                           |

sha256 after restore: `api/_lib/codium-owner-dashboard.ts` `89f3392d14fe6bd494864fb0c54b9a15aa0df95577b7e4e3e22b0f298506ddec`;
`api/_lib/codium-perks.ts` `a8fb024ea853da4222c083fb6fe5d8738e60eddac3b82c5c259a14e9df3c213f`;
`packages/web/src/components/marketing/owner/CodiumOwner.tsx`
`814adb8505d01ea3ecf0d64c0e444ee1f498f50d3324ee32d05747c6f81e8a32`; `docs/vector/owner-actions/codium-owner-guards.md`
`d34884536ba0b3fb52d73a4c16a0a37671dc5dd41ec9cc6cf8292def214a8926`;
`docs/vector/build/codium-a39-remote-relay-notes.md` `1bb84effa30587f9b76cd9aa82f54b319120cc0dd7cbf78c6ab7e76e621a4437`;
`api/_lib/ops-settings.ts` `07712fe2970b035ae87491c08a970da785ac1a347cc1cc64d139d381a6765135`; `api/_lib/hosted-crons.ts`
`d10615cb10838b11a5932e4277af1f895212ebdb129e10e172f688a450561c97`.

**Environment-only failures (CI runs them).** `CodiumOwner.test.ts` "the private owner shell survives production
pruning and is removed from the sitemap" spawns `node`, which this Mac's PATH lacks ("Executable not found in $PATH:
node"); it fails the same way with main's `CodiumOwner.tsx`. `test/api-module-loading.test.ts` fails its three
fresh-Node-process cases for the same reason. CI has Node: the Vector Codium lane's test picker
(`packages/cloud/src/codium-ci-tests.ts`) and test.yml's "Run hosted API tests".

**Skips.** Every skip above is a `describe.skipIf(!valkeyURL)` block or the Redis-gated cloud ticket case; the Vector
Codium lane runs them with real Valkey.

**Neighbours, green.** From `test/`: `hosted-copy` 7 pass; `account-delete` 47 pass, 1 skip; `hosted-provider` 39;
`hosted-ledger` 35, 1 skip; `hosted-reaper` 27; `hosted-sessions-api` 65, 1 skip; `codium-outbox` 18, 2 skip;
`hosted-jobs` 32, 1 skip; `release-guard` 36, 1 skip; `ops-worker-contract` 9; `ops-domain-health` 9;
`ops-payment-pipeline` 10; `ops-screens` 9; `ship-desk` 27, 2 skip; `github-webhook` 31; `codium-founding` 24, 1 skip;
`brain-vault-api` 23; `playbooks-api` 17; `remote-phone-api` 8; `roadmap-api` 16, 1 skip; `support-reports-api` 18,
1 skip; `phone-app` 10, 1 skip; `no-personal-paths` 1 (run again after this entry). From `packages/web`:
`everywhere-remote-adapter` 21; `everywhere-lane` 14; `cloud-agents-start` 1 skip (needs `VECTOR_TEST_REDIS_URL`).

**Typecheck.** The API through the root `tsconfig.json` (`bun typecheck --project ../../tsconfig.json` from
`packages/engine`, as the Vector Codium lane runs it): exit 0. `packages/schema` `bun typecheck`: exit 0.
`packages/web` `bun typecheck` (`astro check`): 0 errors, 0 warnings, 470 hints from before.

**Lint and format.** oxlint's type-aware pass needs Node (tsgolint) and did not run. Without it (the repo's config
with `typeAware` off, through Bun), oxlint on the twelve changed code and test files found 0 warnings and 0 errors. No
workflow runs oxlint. Prettier is not enforced in CI, and the touched files were already not in Prettier's form on
main, so nothing was reformatted.

**Still owed.** CI on the pushed branch. Push with `git push origin cl-codium-server-fixes` and open a **draft** PR:
both P1s need the lead's look before it leaves draft. If the PR body mentions #87, it says only that Codex closed it.
