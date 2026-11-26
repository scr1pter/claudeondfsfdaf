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

## Lane pointers to fold back

- `docs/vector/build/vector-everywhere-deviations.md`, under the EV-08 "Request to Codium" bullet (about :702):
  "Answered on 2026-11-25 by branch cl-codium-server-fixes (P1-2 EV-07/EV-08): `listedPerks` settles each perk switch
  on its own, so a corrupt `everywhere` record hides only the everywhere perk; `perks-off` and `codium` still fail
  closed. The owner dashboard lists unreadable switches in `unreadableSwitches`. See
  `v2-p0/cl-codium-server-fixes.md`." (Not written here: branch `cl-v2-records` edits that file this wave.)
- `docs/vector/build/codium-a39-remote-relay-notes.md` (held by Codex's open draft PR #160): the codium-doc-annotations
  A39 annotations, to write once #160 merges or no longer touches the file. At the Internal API row: "2026-11-25:
  `job-offer` forwards a signed offer to the laptop since EV-06, and `presence` reflects kills and suspensions with
  an optional `reason` since EV-05 (see `vector-everywhere-deviations.md`, "2026-11-15, EV-06" and EV-05)."; at the `internal.test.ts` row: "job-offer forwarding (EV-06)" in
  place of "job-offer 501"; at the `relay.test.ts` row: the reserved `job.offer` is a client's frame, the server's
  signed `job-offer` forwards; at the "CI only" paragraph: the same dated note in place of "`job-offer` answers 501".
- `docs/vector/build/vector-everywhere-deviations.md`, under the EV-05 and EV-06 "Request to Codium (or the lead)"
  bullets: "The owner guards row for `everywhere` landed on 2026-11-25 in branch cl-codium-server-fixes; the A39 notes
  annotations wait on open PR #160." The other anchors EV-06 lists (MODEL-PLANS.md :127, codium-deviations.md
  :882-883, codium-build-spec.md :539 and :801) are outside this branch's files.
