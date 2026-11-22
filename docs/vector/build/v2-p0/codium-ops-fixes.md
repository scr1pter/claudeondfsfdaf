# codium-ops-fixes: switch settle, Codium doc annotations, relay R46 patterns, resolver visibility

Branch `codium-ops-fixes`, cut from origin/main `edbc4a8c3`. It covers four Codium operations items of the Vector v2
leftover list: P1-2 EV-07/EV-08 (switch settle), the Codium doc annotations follow-up, and the two R46 P2 items (the
relay's three R46 patterns, and resolver visibility in the ops Worker and `GET /api/ops/monitors`). Every flag stays
off. The relay and ops Worker changes reach production only when the owner dispatches `vector-hosted-deploy.yml`.

Files: `api/_lib/codium-owner-dashboard.ts`, `api/_lib/codium-perks.ts`, `packages/schema/src/codium-owner.ts`,
`packages/web/src/components/marketing/owner/CodiumOwner.tsx` and its test, `packages/web/test/codium-public.test.ts`,
`test/codium-owner.test.ts`, the docs and relay and ops files named in each section below, and this file.

**Evidence status.** This branch was drafted without the Bun turn: no test, typecheck or format run was made while
drafting. Each section names the red-before run (the source files to revert) and the mutation to make. The holder of
the Bun turn runs them one file at a time (`bun test --timeout 30000 <file>` from the package folder) and records the
results and the sha256 after each restore under "Runs" below.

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

**Red-before (to run).** Revert `api/_lib/codium-owner-dashboard.ts`, `api/_lib/codium-perks.ts` and
`packages/web/src/components/marketing/owner/CodiumOwner.tsx` to `edbc4a8c3`: the owner case gets `switches: []`, the
corrupt-`remote` sub-case and the `off`/`garbage` everywhere sub-cases get an empty set, and the owner-page case finds
no `everywhere` row.

**Mutation (to run).** Revert the dashboard's inner `Promise.allSettled` to `Promise.all` (and the two lines after it to
`values[2].value`): the new owner case goes red.

## 2026-11-21, codium-doc-annotations: the guards table names `everywhere`; the A39 notes say job-offer forwards

**The gap.** `docs/vector/owner-actions/codium-owner-guards.md` had no `everywhere` row in its runtime switches table,
although `SWITCH_NAMES` lists `everywhere` with `on`, `no-new` and `stop`. `codium-a39-remote-relay-notes.md` still
said `job-offer` answers 501 (EV-06 built the forwarding) and described `presence` without EV-05's `reason`. Both were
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
- A39 notes: dated one-line annotations (2026-11-21) at the Internal API row (:11: job-offer forwards since EV-06, and
  presence's optional `reason` since EV-05), the `internal.test.ts` row (:49), the `relay.test.ts` row (:54: the
  reserved `job.offer` is a client's, the server's signed `job-offer` forwards) and the "CI only" smoke paragraph
  (:67). Each points to `vector-everywhere-deviations.md`; nothing was rewritten. The two tables were re-padded to
  their new column widths (whitespace only).

**Test.** New `packages/web/test/codium-owner-guards-doc.test.ts` (no other wave-B branch or open PR names it):

- "the guards table has a row naming every Codium runtime switch": every `SWITCH_NAMES` entry is a backticked name in
  the first cell of a row of the "Runtime switches" table.
- "a switch that takes no-new and stop says what each one does in its row": for each switch whose `SWITCH_VALUES`
  include `no-new` (`hosted`, `everywhere`), its row's "Off means" cell names `no-new` and `stop`.

**Red-before (to run).** Revert `docs/vector/owner-actions/codium-owner-guards.md` to `edbc4a8c3`: both cases fail
(`everywhere` is missing; the second finds no row for it).

**Mutation (to run).** Delete the `everywhere` row: the first case goes red with `["everywhere"]`.

## 2026-11-21, relay-r46-patterns: the relay takes the ops Worker's three R46b fixes

**The gap** (the three patterns R46b fixed in the ops Worker, `codium-deviations.md` R46b; listed for the lead in
`codium-p7-repairs.md` "For the lead"):

- Body (R46-16): `internal()` in `packages/relay/src/index.ts` trusted `content-length` and otherwise called
  `request.arrayBuffer()`, so a body sent with no length (chunked) was read whole before the 16 KiB check. The route is
  reachable unsigned on `workers.dev`.
- Flags order (R46-22): `AccountRelay.flags()` applied `kill` in arrival order; the signed time never reached the
  object, so a delayed retry could undo a newer switch change.
- Observability (R46-19): `packages/relay/wrangler.jsonc` had no `observability` key.

**The fix (mirrors the ops Worker).**

- `packages/relay/src/bytes.ts` gains `readPrefix`, a copy of `packages/ops-worker/src/bytes.ts`'s (the relay imports
  nothing outside its folder; `test/source.test.ts` checks that). `internal()` keeps the `content-length` early
  refusal, then reads `readPrefix(request.body, RELAY_LIMITS.internalBodyBytes + 1)`: a failed read answers 400
  `INTERNAL_BAD_REQUEST`, an overflow 413 `INTERNAL_TOO_LARGE` (the stream is cancelled after limit + 1 bytes), and a
  body of exactly the limit is still taken.
- Signed time: `internal()` forwards when the API signed the call to the object in the new header
  `x-vector-relay-signed-at` (`SIGNED_AT_HEADER` in `account-relay.ts`), in ms. It is the timestamp header the
  signature has just covered (whole seconds, already checked by `verifyInternalSignature`). `verifyInternalSignature`'s
  return shape is unchanged (`{ ok: true, nonce }`), unlike the ops Worker's `signedAt`: the root
  `test/remote-relay-contract.test.ts` pins that exact shape and is outside this branch's files.
- `AccountRelay.internal()` refuses a `flags` call whose signed-at header is missing or not a whole number with 401
  `INTERNAL_SIGNATURE_INVALID`, before its nonce is recorded. Other actions do not read the header, so the tests'
  direct object calls (`Harness.internal`) are unchanged.
- `AccountRelay.flags(body, signedAt)` is the ops Worker's `flags()` line for line: it stores meta `flags` =
  `{ kill, signedAt }` before the KV write (the order is claimed first), and a call signed before the newest applied one
  answers `{ kill: <newest applied>, applied: false }` with KV unchanged. Calls signed in the same second apply in the
  order they arrive (the comparison is strict).
- `wrangler.jsonc`: `"observability": { "enabled": false }` with the ops Worker's comment. Ruling recorded: explicit
  `false` equals today's default, so no production behaviour changes; turning Worker logs on is the owner's call.
- `api/_lib/remote-relay.ts` is not changed (it is not in this branch): `relayKillFlag` reads only `answer.kill` and
  throws when it differs from the value asked for, so an ignored older call that asked for the other value is reported
  as `failed`, as the ops side does, and one that asked for the newest value reads as `updated`. Checked.

**Tests.**

- `packages/relay/test/internal.test.ts`, "R46: a body sent with no length is read only to the limit and one more byte,
  and the rest is cancelled": a 1 MiB body in 1 KiB chunks with no `content-length` answers 413 after 17 pulls (the
  first chunk past limit + 1 bytes) and one cancel, and reaches no object; a signed body of exactly 16 KiB sent the
  same way answers 200 and is not cancelled.
- Same file, "R46: a delayed call to the kill flag cannot undo a newer one, either way": a clear signed now applies; a
  raise signed 100 s earlier answers `{ kill: false, applied: false }` and KV keeps no `kill`; then a newer raise
  applies, a clear signed 30 s before it answers `{ kill: true, applied: false }` and KV keeps `1`; a same-second clear
  applies.
- Same file, "R46: the object refuses a kill-flag call that does not say when it was signed": a direct object call
  with no, empty, non-numeric, fractional or negative signed-at answers 401 and KV is untouched.
- `packages/relay/test/source.test.ts`, "R46: Workers Logs and traces stay off until the owner turns them on here":
  `observability` is `{ enabled: false }`.
- The worker helper's `call` in `internal.test.ts` takes an optional `now` to sign at another time (test-only).

**Red-before (to run).** Revert `packages/relay/src/index.ts`, `packages/relay/src/account-relay.ts`,
`packages/relay/src/bytes.ts` and `packages/relay/wrangler.jsonc` to `edbc4a8c3`: the body case reads all 1,025 pulls
with no cancel, the flags case gets `{ kill: true }` where `applied: false` was expected, the direct-call case gets
200, and the source case finds `observability` undefined.

**Mutations (to run).** Restore `new Uint8Array(await request.arrayBuffer())` with its byte-length check in place of
`readPrefix`: the body case goes red. Drop the `signedAt < newest.signedAt` comparison in `flags()`: the flags case goes
red.

## 2026-11-21, r46-2-resolver-visibility: a monitor stuck on the resolver can be told from one blip

**The gap.**

- A monitor whose checks stay `inconclusive` with `resolver` (the Worker's DoH lookup failed, `check.ts`
  `resolutionResult`) only incremented `hour.inconclusive` in `applyMonitor`; no run was kept, so "stays inconclusive"
  could not be told from one blip, and such a monitor is never probed or reported.
- The API never read the Worker's state for monitors: `GET /api/ops/monitors` answered verified and checked only.
- R46-13: `monitorUrl` (`api/_lib/ops-settings.ts`) checked the host without a trailing dot but returned `url.href`
  with it, so the API stored and sent a dotted URL that the Worker verifies dotless and probes dotted.

**Lead rulings (recorded).**

- R46-13: fixed. `monitorUrl` sets `url.hostname` to the dotless host it checked before returning, so verify and probe
  use the same name. URLs saved before keep their dot until the account changes them (`decodeMonitor` and
  `decodeRepo` only test that `monitorUrl` accepts them, so they still read).
- Environment casing: GitHub's spelling stays on the wire (`github-webhook-handlers/ops.ts`); after R46-23 the Worker
  folds it, so it is display only. No change.
- R46-17: the concurrent-watch bound keeps answering `daily-limit` (the API records it as skipped and the contract
  test guards the cap); no new protocol reason. No change.
- No On-call screen line: the redesign's On-call screen will show the new field. Nothing in `packages/app` changed.

**The fix.**

- Worker (`packages/ops-worker/src/ops-account.ts`): `MonitorRun` gains an optional `resolverStreak` (so a run state
  saved before reads as v1 unchanged). `applyMonitor` adds one for each `inconclusive` result with reason `resolver`
  and deletes it for any other result (ok, failed, or inconclusive for another reason). `state()` answers
  `resolverStreak` per monitor while it is above zero. A monitor whose URL changes starts over (`freshMonitor`).
- API (`api/_lib/ops-worker.ts`): `OPS_RESOLVER_STUCK_CHECKS = 6` and `opsResolverStuck(account)`, which reads the
  Worker's `state` through the existing `opsCall` and answers the ids of monitors whose `resolverStreak` is at least 6.
  It reads softly: an empty set while the ops services are not configured, or when the Worker cannot be reached or
  answers something unreadable. `state` is not a holding action, so it adds no `ops:worker` record.
- `GET /api/ops/monitors` (`api/ops/monitors.ts`) adds `stuck: "resolver"` to each such monitor. It asks the Worker
  only when the account has monitors. Six checks are 6 minutes on Ultra and 30 minutes on Max. The answer is additive;
  `decodeMonitors` in the screens ignores the field (`test/ops-screens.test.ts` unchanged).
- `monitorUrl` as ruled above.

**Tests.**

- `packages/ops-worker/test/on-call.test.ts`, "R46-2: lookups that keep failing are counted per monitor in state; any
  other answer ends the count": with the fake DoH answering 502 for the host (`FakeNet.dns` `fail`), three wakes leave
  the monitor unprobed and unreported, and `state` answers `reason: "resolver"`, `resolverStreak: 3`; a working lookup
  with a 403 (reason `auth`) removes it; on a second object two resolver checks give 2 and an ok check removes it.
- `test/on-call.test.ts`, "R46-2: a monitor the Worker cannot look up for six checks is marked stuck; a Worker that is
  down leaves it out": a Max monitor through the API and the in-memory Worker. After 10 minutes of failing lookups the
  streak is between 1 and 5 and the list has no `stuck`; after 30 more minutes it is at least 6 and the monitor answers
  exactly its view plus `stuck: "resolver"`; with the Worker down the list answers 200 without the field; after the
  lookup works again the field is gone.
- `test/on-call.test.ts`, "R46-13: a monitor URL keeps the host it checked, without a trailing dot":
  `monitorUrl("https://example.com./x")` is `https://example.com/x`, a mixed-case dotted URL with port 443 and a
  fragment normalises to `https://shop.example.com/health`, and the host matches the Worker's `probeTarget` host.

**Red-before (to run).** Revert `packages/ops-worker/src/ops-account.ts`, `api/ops/monitors.ts` and
`api/_lib/ops-settings.ts` to `edbc4a8c3`, keeping `api/_lib/ops-worker.ts` (the root test imports its new
`OPS_RESOLVER_STUCK_CHECKS`; without it the file fails to load rather than failing its cases): the Worker case finds
no `resolverStreak`, the API case finds no streak (and, with only `api/ops/monitors.ts` reverted, no `stuck`), and the
R46-13 case gets `https://example.com./x`.

**Mutations (to run).** Never increment the streak (drop the `+ 1` branch so it is always deleted): the Worker case
goes red. Keep the trailing dot (remove `url.hostname = host`): the R46-13 case goes red. `test/ops-screens.test.ts`
stays green either way (to run).

## Lane pointers to fold back

- `docs/vector/build/vector-everywhere-deviations.md`, under the EV-08 "Request to Codium" bullet: "Answered on
  2026-11-21 by branch codium-ops-fixes (P1-2 EV-07/EV-08): `listedPerks` settles each perk switch on its own, so a
  corrupt `everywhere` record hides only the everywhere perk; `perks-off` and `codium` still fail closed. The owner
  dashboard lists unreadable switches in `unreadableSwitches`. See `v2-p0/codium-ops-fixes.md`." (Not written here:
  branch v2-docs-foldback owns that file this wave.)
- `docs/vector/build/vector-everywhere-deviations.md`, under the EV-05 and EV-06 "Request to Codium (or the lead)"
  bullets: "Done for codium-a39-remote-relay-notes.md on 2026-11-21 by branch codium-ops-fixes (codium-doc-annotations)."
  The other anchors EV-06 lists (MODEL-PLANS.md :127, codium-deviations.md :882-883, codium-build-spec.md :539 and
  :801) are outside this branch's files; codium-build-spec.md belongs to branch codium-server-review this wave.
- `docs/vector/owner-actions/remote.md` :66 ("Normally"): add, as `owner-actions/hosted-ops.md` says for the ops
  Worker, that applying the switch again normally applies, and that an older call reaching the relay late is ignored
  (`applied: false`), so after a second `failed` the owner sets the flag directly. Not in this branch's files.
- `docs/vector/build/codium-deviations.md`, R46b: a dated line that the relay carries the same three fixes since
  2026-11-21 (branch codium-ops-fixes), and that R46-2 (resolver streak, `stuck: "resolver"`) and R46-13 (`monitorUrl`
  drops the trailing dot) are settled with the rulings above. Not in this branch's files.
- `docs/vector/build/codium-a46-ops-worker-notes.md`: the `state` answer's new optional `resolverStreak`. Branch
  v2-docs-foldback owns that file this wave.
- `packages/ops-worker/src/protocol.ts` header (the `state` line): name `resolverStreak` among what `state` answers.
  A source comment only; not in this branch's files.

## Owner items

- The relay and ops Worker changes (R46 patterns, resolver streak) take effect only after the owner dispatches
  `vector-hosted-deploy.yml`. Nothing in this branch deploys or changes production configuration.
- Turning Worker logs on for the relay stays the owner's call (`wrangler.jsonc` `observability`).

## Runs

To be filled by the holder of the Bun turn (one file at a time, `bun test --timeout 30000 <file>` from its package
folder): `test/codium-owner.test.ts`, `packages/web/test/codium-public.test.ts`,
`packages/web/src/components/marketing/owner/CodiumOwner.test.ts`, `packages/web/test/codium-owner-guards-doc.test.ts`,
`packages/relay/test/internal.test.ts`, `packages/relay/test/source.test.ts`, `packages/ops-worker/test/on-call.test.ts`,
`test/on-call.test.ts`, `test/ops-screens.test.ts`, and as regressions `test/remote-relay-contract.test.ts`,
`test/remote-ticket-api.test.ts`, `packages/web/test/everywhere-remote-adapter.test.ts`,
`packages/relay/test/relay.test.ts`, `test/no-personal-paths.test.ts`; typecheck the api (root tsconfig), packages/web,
packages/relay and packages/ops-worker.
