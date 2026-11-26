# cl-connect-rulings: Connect and cloud-workspace rulings and small fixes for v2

Branch `cl-connect-rulings`, cut from origin/main `c89a69bd1`. It covers seven Vector v2 leftover items:
CW-22-github-handoff (OWNER-14), Q6-start-routes (OWNER-11, the `connected-tools.md` part), hosted-computer-handoff
(OWNER-15, the `connected-tools.md` part), registry-ops-rows (OWNER-18), B8c-flag-readers, cw-doc-line33 and
cw-limit-wording. It folds in the drafted entries `connect-permission-rulings.md` and `connect-workspaces-fixes.md`
(never on main), keeping only these seven items' sections.

The lead rulings below were made on 21 Nov 2026 (CW-22, registry-ops-rows) and 23 Nov 2026 (the others) by the
session that holds the lead role for v2, and recorded on this branch on 25 Nov 2026. None is money, public copy or
production configuration.

**Runs.** The drafter of this branch did not hold the Bun turn, so no test, typecheck or mutation was run while
drafting. Each section names its proving test, the source file to restore for the red run, and the mutation. The
Bun-turn holder records the red and green runs and each mutation's result here, one test file at a time
(`bun test --timeout 30000 <file>` from the package folder), and records the sha256 of the source file after each
restore.

## 2026-11-25: CW-22, `connect` is withheld on GitHub Actions; `task` is not built in v2

**Evidence (main `c89a69bd1`).** Core `github-agents.ts` `WITHHELD` (:78) holds `browser`, `vector_cloud`,
`vectorcloud`, `research_browser` and `researchbrowser`, not `connect`. Engine `tool/registry.ts` `actionsWithheld(id)`
(:140) reads `GithubAgents.withheldOnActions` per call, and the registry filters every listed tool by it (:478). The
registry offers `connect` whenever `experimentalConnect` is on (:463). So a run on GitHub Actions whose environment set
`VECTOR_EXPERIMENTAL_CONNECT` was offered `connect`, which hands code to the other connected members.
`registry-actions.test.ts`'s Connect case checked only the bridged and computer ids on Actions.

**Rulings (lead, 2026-11-21).** (1) `connect` is withheld on GitHub Actions. (2) CW-22's `task` action (posting a
`/vector` request) is not built in v2; the @vector on GitHub row stays list-only. A later yes to `task` stays the
owner's, after v2.

**Change.**

- `packages/core/src/github-agents.ts`: `"connect"` joins `WITHHELD`, and the comment says why. The match stays the
  exact id, so `connected`, `reconnect` and the `connect_fix` agent's name (core `connect/policy.ts` `FIX_AGENT`) are
  not withheld. The hosted API also loads this file (`api/_lib/cloud-agents-*.ts`), but none of it calls
  `withheldOnActions`, and the change only narrows. No import was added.
- `packages/engine/src/connect/adapters/github-agent.ts`: the header comment records both rulings. No code changed.
- `packages/engine/src/tool/registry.ts` and `registry.test.ts` are not edited: the registry reads the set.

**Tests (red before).**

- `packages/core/test/github-agents.test.ts` › "bridged, computer and Connect tools are withheld, close names are not"
  (renamed from "bridged and computer tools are withheld, close names are not"): `connect` is in the withheld list, and
  `connected`, `reconnect` and `connect_fix` are in the offered list.
- `packages/engine/test/tool/registry-actions.test.ts` › "explicit Connect opt-in offers it to build without changing
  private GitHub tool fences": after the Actions block, `actions.ids` and `actions.build` do not contain `connect`. The
  local half is unchanged. The registry is built outside Actions, so this also proves the withholding is read per call.

**Runs (owed to the Bun-turn holder).** Red-before: restore `packages/core/src/github-agents.ts` from origin/main, run
`bun test --timeout 30000 test/github-agents.test.ts` from `packages/core`, expect "bridged, computer and Connect tools
are withheld, close names are not" red (`connect` left in the withheld filter); then, still restored, run
`bun test --timeout 30000 test/tool/registry-actions.test.ts` from `packages/engine`, expect "explicit Connect opt-in
offers it to build without changing private GitHub tool fences" red (`actions.ids` contains `connect`). Green: the same
two runs on the branch. Mutation: remove `"connect"` from `WITHHELD`, expect both cases red. sha256 of
`packages/core/src/github-agents.ts` after restore: owed.

**Docs.** `owner-actions/connected-tools.md` §3 (a dated line replaces the "@vector's owner's decision" bullet) and
`vector-at-mention-spec.md` INV-S13 (dated note). The pointers for `connected-workspace-deviations.md` and
`connected-workspace-release.md` §1.4 are under "Lane pointers to fold back".

## 2026-11-25: Q6-start-routes, option (a) for v2 (lead ruling of 2026-11-23)

**Evidence (main `c89a69bd1`).** Connect has its two review start routes, `POST /experimental/session/:sessionID/connect`
and `POST /experimental/connect/review` (engine `server/routes/instance/httpapi/groups/connect.ts`), and its own
request-key file ledger (`packages/engine/src/connect/directory-request.ts`). VectorScope has its own owner-only
`POST /experimental/session/:sessionID/review` (`groups/review.ts`) and `ReviewRequestTable` (core
`review/request.sql.ts`, read by `review/request-store.ts`). Connect's reviews already run through VectorScope's review
service (CW-20). `owner-actions/connected-tools.md` §2 lists (a) keep, (b) thin aliases over VectorScope's route with
the ledger moved onto `ReviewRequestTable`, and (c) delete.

**Ruling (lead, safest).** Option (a): connect's routes and ledger stay as they are for v2, behind
`VECTOR_EXPERIMENTAL_CONNECT`. Options (b) and (c) change the public API and the regenerated SDK (a Bun generator), and
move the desktop's Remote allowlist, the workspace supervisor's allowlist (`cloud-workspaces/src/protocol.ts`, which
open PRs hold), and the app's, the phone's and the CLI's clients with them. Consolidation is revisited after the
redesign, together with VectorScope's own route and ledger. No code, route, generated file or VectorScope doc changes.
This closes the `connected-tools.md` part of OWNER-11; the owner's Q1 (turning Connect on) is untouched.

**Docs.** `owner-actions/connected-tools.md` §2 (dated line). The pointers for `connected-workspace-deviations.md` and
`connected-workspace-spec.md` are under "Lane pointers to fold back".

**Runs.** Docs only; no red-before test applies. Owed: `bun test --timeout 30000 no-personal-paths.test.ts` from
the `test/` folder (the root bunfig refuses tests run from the root).

## 2026-11-25: hosted-computer-handoff, not in v2 (lead ruling of 2026-11-23)

**Evidence (main `c89a69bd1`).** The `cloud` effect (`schema/src/connect.ts` `Connect.Effect`) and the always-asked
`connect_cloud` consent exist (CN-14, core `connect/policy.ts`); no member declares a `cloud` action, and the
hosted-computer adapter (`connect/adapters/hosted-computer.ts`, spec §6) is not on main: `connect/adapters/index.ts`
lists VectorScope, Hands and the GitHub agent. So nothing can send code or a screen to the hosted computer today
(`owner-actions/connected-tools.md` §5).

**Ruling (lead, safest; spends nothing).** Not in v2: no member gets a `cloud` action, and `connect_cloud` stays
unused. Whether any hand-off may ever send code to the hosted computer, which spends money there, stays the owner's
question for after v2. CN-14's four preconditions for the first member that declares `cloud` all stay open on main.
The drafted line said precondition (3), the old-client gap, was closed by CW-07-oldclient; that draft was not picked
(Codex's open #128 carries the confirm design for Connect write and cloud replies), so the line no longer claims it.
This closes the `connected-tools.md` part of OWNER-15.

**Docs.** `owner-actions/connected-tools.md` §5 (dated line). The pointer for `connected-workspace-deviations.md` is
under "Lane pointers to fold back".

**Owner items.** Any later yes to sending code or a screen to the hosted computer (it spends money).

**Runs.** Docs only; no red-before test applies. Owed: `bun test --timeout 30000 no-personal-paths.test.ts` from
the `test/` folder (the root bunfig refuses tests run from the root).

## 2026-11-25: registry-ops-rows, no status-only rows in v2 (lead ruling of 2026-11-21)

**Evidence (main `c89a69bd1`).** The Connected tools list is built from the members `connect/adapters/index.ts`
registers (VectorScope, Hands and the GitHub agent) and the tool-reached members (`schema/src/connect.ts` `Reach`); it
has no Codium ops (On Call, Release Guard, Ship Desk), Remote or cloud-workspace rows. `connected-workspace-spec.md` §5
lists Codium ops as "status only" once a design for Vector everywhere exists.

**Ruling (lead, safest; the redesign owns the surfaces).** No status-only rows in v2: the list shows only members
connect can describe from this computer. Rows for Codium ops, Remote and cloud workspaces are revisited in the
redesign, which owns the Connected tools surfaces. No code, adapter or UI changes. This closes OWNER-18 for v2.

**Docs.** `owner-actions/connected-tools.md` §1, beside its description of the Connected tools card (dated line, as the
branch spec words it). The draft (`338f6eedd`) wrote only a `connected-workspace-deviations.md` pointer, which open PRs
hold, so it was not picked; this section and the dated line replace it, and the pointer is under "Lane pointers to fold
back".

**Runs.** Docs only; no red-before test applies. Owed: `bun test --timeout 30000 no-personal-paths.test.ts` from
the `test/` folder (the root bunfig refuses tests run from the root).

## 2026-11-25: B8c-flag-readers, the engine reads VECTOR_EXPERIMENTAL_CONNECT as core does

**The gap (main `c89a69bd1`).** Core's `Flag.VECTOR_EXPERIMENTAL_CONNECT` uses `truthy`
(`packages/core/src/flag/flag.ts:6-9`, `:64-65`): lowercased, it is on only for `true` or `1`. The engine's
`RuntimeFlags.experimentalConnect` used `Config.boolean` (`packages/engine/src/effect/runtime-flags.ts:47`,
`bool(...)`). In effect 4.0.0-beta.83 that decodes exactly `true`, `yes`, `on`, `1` and `y` as true (`Config.ts:939`,
`:966`, case-sensitive), and any other value is a decode error. So `yes`, `on` or `y` turned Connect on in the engine
and off in core, and `TRUE` turned it on in core while the engine's layer failed to decode it (`RuntimeFlags.node` is
`Layer.orDie`).

**The fix.** `experimentalConnect` is now `Config.string("VECTOR_EXPERIMENTAL_CONNECT")`, mapped to
`["true", "1"].includes(value.toLowerCase())`, with `Config.withDefault(false)`: the same pattern as `cloudWorkspace`
in the same file, and exactly core's rule. The comment that the umbrella `VECTOR_EXPERIMENTAL` does not turn it on
stays. Every other flag still uses `bool(...)`. `ConfigProvider.fromUnknown` hands a boolean leaf to `Config.string` as
`"true"` (`ConfigProvider.ts` `describeUnknown`), so test providers that pass `VECTOR_EXPERIMENTAL_CONNECT: true`
(`test/server/httpapi-connect.test.ts:41`) still turn it on.

**Lead ruling (2026-11-23).** The engine accepts exactly core's truthy values (`true` and `1`, in any case). Narrower
is the safe side. The default stays off; no flag is turned on.

**Risk.** `yes`, `on` and `y` no longer turn Connect on in the engine. No workflow, script or test sets those values
(repository grep on `c89a69bd1`; the CLI help snapshot uses `"0"` and `"1"`).

**Tests.** The same table is pinned in both files: unset, `""`, `true`, `TRUE`, `1`, `false`, `0`, `yes`, `on`, `y`
and `maybe`, on only for `true`, `TRUE` and `1`.

- `packages/engine/test/effect/runtime-flags.test.ts` › "experimentalConnect accepts exactly the values core's
  Flag.VECTOR_EXPERIMENTAL_CONNECT accepts" (new). It reads through `ConfigProvider.fromEnv`, the provider the server
  uses (`server/server.ts:87`), as the existing Connect case does, and checks that the umbrella flag still does not turn
  it on.
- `packages/core/test/connect/flag.test.ts` › "is on only for true or 1, in any case" (new). It passes before and after,
  because core already behaves this way: it pins core's side of the table.

**Runs (owed to the Bun-turn holder).** Red-before: restore `packages/engine/src/effect/runtime-flags.ts` from
origin/main, run `bun test --timeout 30000 test/effect/runtime-flags.test.ts` from `packages/engine`, expect
"experimentalConnect accepts exactly the values core's Flag.VECTOR_EXPERIMENTAL_CONNECT accepts" red (`TRUE` and
`maybe` die decoding through `Layer.orDie`, and `""` may too; `yes`, `on` and `y` read true). Green: that file passes on the branch, and
`bun test --timeout 30000 test/connect/flag.test.ts` passes from `packages/core`. Mutation M1: revert the line to
`bool("VECTOR_EXPERIMENTAL_CONNECT")`, expect the new engine case red (the `yes` row). Mutation M2: drop
`.toLowerCase()`, expect the `TRUE` row red. sha256 of `packages/engine/src/effect/runtime-flags.ts` after restore:
owed.

## 2026-11-25: cw-doc-line33, the workspaces doc names the connected-tools routes

**The gap (main `c89a69bd1`).** `docs/vector/build/cloud-workspaces.md:33` said the engine routes the browser can reach
are "a finite session, message, status, model and approval API". It left out the five connected-tools routes that
`packages/cloud-workspaces/src/protocol.ts` `validateEngineCommand` allows since CW-24b (:218-266).

**The fix.** Line 33 now names the five routes and their limits: `GET /experimental/connect?sessionID=` (one
conversation's members), `GET /experimental/connect/runs?sessionID=` (its runs), `GET /experimental/connect/runs/:runID`
(one run), `POST /experimental/connect/runs/:runID/cancel` (its cancel, with an empty body) and
`POST /experimental/session/:sessionID/connect` (one VectorScope review of uncommitted, staged or branch changes,
always in the background). It also says that fixes, findings, dismissals, the sessionless folder review and every other
`/experimental` route stay refused. This is a build document, not website copy, so it makes no public claim.
`protocol.ts` itself is held by open PRs (#128 and its stack) and is not edited; their change there is to the
permission-reply route, not these five.

**Test.** New `packages/cloud-workspaces/test/docs-routes.test.ts` › "the workspaces doc names each connected-tools
route the engine gateway allows (CW-24b)". For each route it checks that a sample command passes
`validateEngineCommand` and that the doc contains the route's backticked name, so a route removed from the gateway, or
a name dropped from the doc, fails it. It reads only repository files. No open PR and no other cl- branch names this
file.

**Known limit.** `.github/workflows/vector-workspaces.yml` runs the package's tests on changes under
`packages/cloud-workspaces/**`, but its `paths:` list does not include `docs/vector/build/cloud-workspaces.md`, so a
docs-only edit does not start the job. Codex's open #133 holds that workflow, so this branch leaves it alone; adding the
doc to its triggers is a one-line follow-up after #133 merges.

**Runs (owed to the Bun-turn holder).** Red-before: restore `docs/vector/build/cloud-workspaces.md` from origin/main,
run `bun test --timeout 30000 test/docs-routes.test.ts` from `packages/cloud-workspaces`, expect the case red on the
first route's name. Green: the same on the branch. Mutation: drop the `POST /experimental/connect/runs/:runID/cancel`
name from line 33, expect the case red on that route. sha256 of `docs/vector/build/cloud-workspaces.md` after restore:
owed. Also owed: `bun test --timeout 30000 no-personal-paths.test.ts` from the `test/` folder (the root bunfig refuses tests run from the root), and the
cloud-workspaces typecheck (`bun run typecheck` in `packages/cloud-workspaces`), which includes `test/**/*.ts`.

## 2026-11-25: cw-limit-wording, one name for the pilot model limit

**The gap (main `c89a69bd1`).** When a workspace used up its model calls, the relay refused with `MODEL_LIMIT_REACHED`
"This workspace reached its cloud preview model limit." (`packages/cloud-workspaces/src/service.ts:566`). The console
names the same limit "This workspace has used 100% of its pilot model allowance, so it can’t start new model replies."
(`packages/web/src/components/workspaces/CloudWorkspaces.tsx:614`). `docs/vector/build/cloud-workspaces.md:493`
recorded the mismatch, which WS-04b could not fix because it was not allowed to change `service.ts`.

**The fix.** The relay's message is now "This workspace has used 100% of its pilot model allowance."
(`service.ts:567`): the console's name, percentages only, with no call count. The error code and the 422 status are
unchanged. `CloudWorkspaces.tsx` is not changed, so the website is untouched. `cloud-workspaces.md:493` now records
that the two match. The pilot stays off (`VECTOR_WORKSPACES_ENABLED` is not touched).

**Lead ruling (2026-11-23).** "pilot model allowance", percentages only, one name across the relay and the console, the
console untouched.

**Test.** `packages/cloud-workspaces/test/service.test.ts` › "a workspace at its model limit is refused with the
console's name for it, in percentages only" (new). With a limit of one call, the second call gets exactly
`{ error: { code: "MODEL_LIMIT_REACHED", message: "This workspace has used 100% of its pilot model allowance." } }`.
The message has no "preview" and no digit besides "100%", and the upstream was called once. No other test, page or
script reads the old text (repository grep on `c89a69bd1`; only `cloud-workspaces.md` quotes it, as history).

**Runs (owed to the Bun-turn holder).** Red-before: restore `packages/cloud-workspaces/src/service.ts` from
origin/main, run `bun test --timeout 30000 test/service.test.ts` from `packages/cloud-workspaces`, expect "a workspace
at its model limit is refused with the console's name for it, in percentages only" red on the message. Green: the
whole file passes on the branch. Mutation: put the old text back in the throw, expect the same case red. sha256 of
`packages/cloud-workspaces/src/service.ts` after restore: owed. Also owed: the cloud-workspaces typecheck.

## 2026-11-25: assembled on cl-connect-rulings

**Commits** (on origin/main `c89a69bd1`, one item each, then this assembly commit):

| Item | Commit | From draft |
| --- | --- | --- |
| CW-22-github-handoff (OWNER-14) | `9c719513e` | `66fc11c10`, partial |
| Q6-start-routes (OWNER-11, `connected-tools.md` part) | `c761bf54b` | `9ffa05053`, partial |
| hosted-computer-handoff (OWNER-15, `connected-tools.md` part) | `c527f0e1e` | `bfe60bbe7`, partial and reworded |
| registry-ops-rows (OWNER-18) | `fa0e29d93` | `338f6eedd`, rewritten (its only kept content was the ruling) |
| B8c-flag-readers | `d522cdfc7` | `d8d9d9120`, whole |
| cw-doc-line33 | `d96363a3a` | `f833bae36`, whole |
| cw-limit-wording | `7f11de1f8` | `f9f7901a8`, whole |

The assembly commit adds a dated B8c line to `connected-tools.md` §1 (the two flag readers now agree), notes in that
file's header that dated lines record v2 lead rulings, and adds this section.

**Dropped hunks and why.**

- Every `docs/vector/build/connected-workspace-deviations.md` and `docs/vector/build/connected-workspace-release.md`
  hunk of `66fc11c10`, `9ffa05053`, `bfe60bbe7` and `338f6eedd`: Codex's open #162, #163, #167 and #170 hold both
  files. Their pointers are below.
- `bfe60bbe7`'s claim that CW-07 closed CN-14's old-client precondition (3): CW-07 is not on this branch (below).
- The drafts' entry names `v2-p0/connect-permission-rulings.md` and `v2-p0/connect-workspaces-fixes.md`: folded into
  this entry, keeping only these seven items' sections; the drafts' "Restore hashes" table is replaced by the owed
  sha256 in each section, since every file was re-committed on a newer main.

**Dropped items of the drafted entries** (Dropped 2026-11-25, not in this branch):

- CW-07-oldclient (`fea749bc5`): covered by Codex's open #128 (confirm design for Connect write and cloud replies).
- CW-07-oldclient-wider (`58edd87b4`): its permission files are held by the #128 stack, and it must be redesigned on
  #128's confirm field.
- CN-05-generic-refusal (`d2cd05b0c`): `connect/git.ts` is held by an open PR.
- C6-orphan-keys (`59e2039a3`): `connect/directory-request.ts` and `connect/owner.ts` are held by open PRs.
- C2-task-linked: never built (its fix belongs in `task/isolation.ts` `review()`); not an item of this branch.
- cw-test-typecheck: covered by Codex's #91 (merged).
- The drafts' bookkeeping commits `a01c4374a`, `2a225d629`, `da10feec6` and `c92a1c703`: old entry bookkeeping.

**Lead rulings recorded.**

- CW-22 (2026-11-21): `connect` is withheld on GitHub Actions; CW-22's `task` action is not built in v2.
- Q6 (2026-11-23): option (a) for v2, consolidation after the redesign.
- hosted-computer-handoff (2026-11-23): not in v2; no member gets a `cloud` action; `connect_cloud` stays unused.
- registry-ops-rows (2026-11-21): no status-only rows in v2; revisit in the redesign.
- B8c (2026-11-23): the engine reads exactly core's rule.
- cw-limit-wording (2026-11-23): percentages only, one name ("pilot model allowance"), the console untouched.

**Lane pointers to fold back** (for whoever next holds these files, after the open PRs that hold them merge):

- `connected-workspace-deviations.md`: a dated CW-22 entry superseding the CN-13 entry's "Held, owner-gated" bullet
  on the Actions withholding (about :1491) and the CN-01 hold list's "`GithubAgents.withheldOnActions` is @vector's
  decision" (about :274); the `task` action is not built in v2.
- `connected-workspace-deviations.md`: "Q6 is open" (about :358, and the "Held" lines that repeat it) becomes "Q6
  answered (a) for v2 by lead ruling of 23 Nov 2026 (cl-connect-rulings)".
- `connected-workspace-deviations.md`: a dated hosted-computer-handoff line (not in v2; `connect_cloud` stays unused;
  CN-14's four preconditions stay open) beside the "CW-23a" entry.
- `connected-workspace-deviations.md`: a dated registry-ops-rows line (no status-only rows in v2; the spec §5 Codium
  ops row stays a later design).
- `connected-workspace-deviations.md`: the Q1 hold line (about :272) and any B8 mention: B8c is closed (the engine
  and core read `VECTOR_EXPERIMENTAL_CONNECT` the same way), so Q1 no longer needs to carry it.
- `connected-workspace-release.md` §1.4 (about :84): the Actions withholding is done (`connect` is in core
  `github-agents.ts` `WITHHELD`); the `task` action stays held and is not built in v2. Its §1.1 B8: the two flag
  readers' disagreement is closed.
- `connected-workspace-spec.md` status line (line 3, not held, but outside this branch's files): CW-22's "Actions
  withholding for @vector" is done, and "Q6 is open again" is answered (a) for v2.
- `.github/workflows/vector-workspaces.yml` (held by Codex's open #133): add `docs/vector/build/cloud-workspaces.md`
  to both `paths:` lists, so a docs-only edit runs `test/docs-routes.test.ts`.

**Overlap.** Checked live before the first edit and again before this commit: `gh pr list --state open` (42 PRs, #68
and Codex's #98 to #171) and `gh pr diff --name-only` for each. None touches a file of this branch. No other cl- branch
names one. No file here is in `REVIEW_PIPELINE_FILES`. origin/main moved to `dbeb06661` (#169, #117) while this branch
was drafted; neither merge touches a file of this branch, so it stays on `c89a69bd1`.

**Owner items.** None new. A later yes to CW-22's `task` action, to a hand-off to the hosted computer (it spends
money), and Q1 itself stay the owner's, after v2.

**Owed.**

- Runs, one file at a time, as each section's "Runs" says: core `test/github-agents.test.ts`, engine
  `test/tool/registry-actions.test.ts`, core `test/connect/flag.test.ts`, engine `test/effect/runtime-flags.test.ts`,
  cloud-workspaces `test/docs-routes.test.ts` and `test/service.test.ts`, each red-before, green and its mutation, with
  the sha256 after each restore.
- Typechecks: core, engine and cloud-workspaces (`bun run typecheck` in each package).
- `bun test --timeout 30000 no-personal-paths.test.ts` from the `test/` folder (the root bunfig refuses tests run from the root).
- CI, push and a non-draft PR (nothing user-visible turns on: Connect and workspaces stay behind their switches).
