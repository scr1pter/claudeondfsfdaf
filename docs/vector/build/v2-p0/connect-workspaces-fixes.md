# connect-workspaces-fixes: Connect and Workspaces P2 leftovers

Branch `connect-workspaces-fixes`, brought up to origin/main `ab4b352d4` (#85) by a fast-forward from `edbc4a8c3`, then merged with origin/main `f3db26e12` (#88), which touches none of this branch's files. It covers the Vector v2 leftover P2 items for engine Connect and cloud workspaces. Every flag stays off: `VECTOR_EXPERIMENTAL_CONNECT` and `VECTOR_WORKSPACES_ENABLED` are unchanged, and nothing here turns either on. The website (`packages/web/src/components/workspaces/CloudWorkspaces.tsx`) is not changed.

This entry replaces the four entries the triage named (connect-git-reasons, connect-ledger-orphans, connect-flag-reader and workspaces-closeout).

**Drafted without the Bun turn.** The drafter could not run Bun, tsgo or any test while another agent held the Bun turn. Every test below is written but not yet run. Each section ends with "For the builder", which lists the red-before, the green run and the mutations for whoever holds the Bun turn, one test file at a time (`bun test --timeout 30000 <file>` from the package folder). Imports, types and signatures were checked by reading their sources.

| Item | State |
| --- | --- |
| C2-task-linked | Not built: blocked (below) |
| CN-05-generic-refusal | Built |
| C6-orphan-keys | Built |
| B8c-flag-readers | Built |
| cw-doc-line33 | Built |
| cw-limit-wording | Built |
| cw-test-typecheck | Dropped: covered by Codex's open PR #91 |

**Overlap.** Re-checked on 2026-11-23 with `gh pr view --json files` for open PRs #68, #73 and #86 to #93 (#93, holder-cold-proof, is new since the refresh): none touches this branch's files. No file of this branch is in `REVIEW_PIPELINE_FILES` (core `test/review/model-evidence.test.ts`), and `vector-workspaces.yml` is left to #87 and #91.

## 2026-11-23, C2-task-linked: not built, blocked by #73's file

**What the item asked.** Give a `task`-target review under a linked data folder a specific reason (`TASK_LINKED`) in `connect/git.ts` `use()`, instead of the generic "This review's Git reads cannot be inspected safely, so Vector stopped it.", with a git case and a hub-level vectorscope case.

**What the code does (read from code, not run).** A `task`-target review never reaches `ConnectGit.use` when the task worktree lies under a linked data folder:

- The hub sends the review through `isolation.review(...)` (`connect/hub.ts:1461-1462`), whose callback is the only place `ConnectGit.withTask` and `use()` run.
- `TaskIsolation.review` first calls `inspectReview(checked)` (`task/isolation.ts:819`), which calls `ReadOnlyGit.inspect` with the record's directory as written (`task/isolation.ts:278`, `path.join(Global.Path.data, "task-worktree", ...)`).
- Core `open()` refuses a directory that is not its own real path ("linked metadata ancestry is unsupported", core `read-only-git.ts:1393-1400`). `inspectReview` maps that to `IsolationError` "This task's Git metadata cannot be inspected safely. The review did not start." (`task/isolation.ts:800`), and the hub answers it as an `input` refusal (`connect/hub.ts:1470`).

So the generic text a user sees comes from `task/isolation.ts`, not from `connect/git.ts`. A `TASK_LINKED` check in `use()` would be reached only if the data folder turned into a link between `inspectReview` and `use()`, and the vectorscope case the item asks for could not pass. Connected-workspace-deviations' CN-06 Observed (1) ("The hub sends `placed.directory`") was read from code and missed the isolation check that runs first.

**Why it stops here.** The fix belongs in `TaskIsolation.review`: before `inspectReview`, `if (!(await ConnectGit.canonical(record.directory)))` (or its own realpath check, to keep task code off connect) fails with a specific `IsolationError`. `packages/engine/src/task/isolation.ts` is in open PR #73's file list (scope-finish adds VS-12a fix placements there), so this branch must not edit it. `connect/hub.ts` and `adapters/vectorscope.ts` are pinned review-pipeline sources. Building only the `use()` half would add a check the reachable path never meets and would not change what the user sees, so nothing was built.

**Lead ruling.** C2-task-linked stays open. Build it after #73 merges (or stacked on scope-finish), in `task/isolation.ts` `review()`. The text the triage proposed still fits: "This task's worktree is inside Vector's data folder, which is reached through a link. Set XDG_DATA_HOME to its real folder path to use connected reviews of task worktrees." (the data folder is `$XDG_DATA_HOME/vector`, core `global.ts:11`). Tests: a `worktree-target.test.ts` case with the data root reached through a link, and a `task/isolation` case.

## 2026-11-23, cw-test-typecheck: dropped, covered by #91

Codex's open PR #91 (gateway-test-types, split from #87) adds `packages/cloud-workspaces/tsconfig.gateway-tests.json` over the same four gateway and deletion tests plus `test/site-publication.test.ts`, a "Typecheck workspace gateway tests" step in `.github/workflows/vector-workspaces.yml`, and `docs/vector/build/v2-p0/workspace-test-types.md`. `vector-workspaces.yml` is also touched by open PRs #87 and #91, so this branch does not edit it and adds no second gateway-test tsconfig. No work was done.

## 2026-11-23, CN-05-generic-refusal: core's reason for a branch review's base

**The gap.** `connect/git.ts` had one refusal text. `selected().read` mapped every error from `repository.read` to it (`catch: () => block()`), so core's specific `ReadOnlyGit.Unavailable.reason` (core `read-only-git.ts:225`) was lost. A user who passed `deadbee` (no such object in the snapshot), `HEAD~1` or `abcd12` as a base saw "This review's Git reads cannot be inspected safely, so Vector stopped it." Deviations CN-05 Known limit 6 records this as unscheduled.

**The fix** (`packages/engine/src/connect/git.ts`).

- `refusal(reason?)` (:18). Given a reason, the message is "This review's base could not be read: <core's reason>." Without one it is today's text.
- `baseRead(operation)` (:35) is true for `reference`, `merge-base`, `default-branch`, and `resolve` of anything but `HEAD`.
- `block(reason?)` (:176). The first block still decides the refusal (`??=`), so a later block never replaces it.
- `read`'s catch (:200-201) passes `error.reason` only when `baseRead(operation)` and the error is a `ReadOnlyGit.Unavailable`. Every other read keeps the generic text, as do the shapes connect refuses itself (`query()`, the 64-name pin cap, `fail()`) and `check()`.
- Fail closed is unchanged. `blocked` still poisons the view, `use()` still fails with the refusal, and no read runs that did not run before. Core `read-only-git.ts` is not edited (pinned, and in #73). Core's reasons are fixed strings with no interpolated value (no `Unavailable(` with a template literal in core), so nothing new reaches the message.

**Lead rulings.**

1. Core's reason for base reads only, as the spec rules.
2. A `resolve` of `HEAD` is not a base read. It is the review's own head (`changes()`, `drifted()`), and a timeout there would otherwise read "base could not be read". This is narrower than the spec's list, on the safe side.
3. `default-branch` is a base read, so a malformed origin/HEAD now says "origin/HEAD does not name an origin branch".

**Tests.**

- `packages/engine/test/connect/git.test.ts`, new: "a hex-shaped base with no ref is refused with core's reason, and a read that is not a base read keeps the generic refusal". `abcd12` gets "This review's base could not be read: the name may be an object id; fetch or pass a commit.". `cat-file blob HEAD:../outside.ts`, an object read that core refuses with "repository-relative path is unsupported", keeps the generic text. The spec's "unrelated collector-read failure" cannot reach core: collector reads have no `Query` variant, so `query()` refuses them generically before the gate. The object read is the one that exercises the gate.
- `git.test.ts`, "branch review bases that core refuses poison connect's view, with core's reason for the base" (renamed from "... poison connect's view"). Tripwire flip: its rows pinned the generic text this item replaces. Rows that reach core now expect core's reason: `main~1`, `HEAD~1`, `@`, `FETCH_HEAD` and `refs/stash` get "the reference name is unsupported"; `origin` gets "the reference name resolves outside branches and tags"; `abcd` and `v1.0-1-gabcdef0` get "the name may be an object id; fetch or pass a commit"; the uppercase short id that a branch also spells gets "the short object id is also a reference name; pass the full commit". `-main`, the empty name and the collector's non-quiet verify never reach core and keep the generic text. The malformed origin/HEAD at the end expects "origin/HEAD does not name an origin branch".
- `packages/engine/test/connect/vectorscope.test.ts`, "a missing short id or revision syntax as the base is refused as unavailable before any review, with core's reason". Tripwire flip from `toContain("Git reads cannot be inspected safely")`: `deadbee` now expects "no object in the private snapshot has that short id; fetch or pass a full commit", and `HEAD~1` expects "the reference name is unsupported".
- Each expected reason was read from core (`read-only-git.ts:1919` reference, `:1726` resolve, `:1973` default-branch, `:1817` object) and matches core's own cases (`packages/core/test/read-only-git.test.ts:1073`, `:1091`, `:1227`, `:1468`, `:1488`).

**For the builder.** Linux only (the cases use `local` and the `it.instance` Linux guard), from `packages/engine`.

- Red-before: put origin/main's `src/connect/git.ts` back (tests unchanged) and run `test/connect/git.test.ts`, then `test/connect/vectorscope.test.ts`. The new git case, the flipped git case and the flipped vectorscope case should fail on the message (the generic text received).
- Green: both files pass with the fix.
- M1, drop the gate (`block(error instanceof ReadOnlyGit.Unavailable ? error.reason : undefined)`): the new case's second row should fail (it receives "This review's base could not be read: repository-relative path is unsupported."). M2, drop the reason (`block()`): every base row should fail. Restore and compare the sha256.

## 2026-11-23, C6-orphan-keys: never-prepared keys and open bindings can be pruned

**The gap.** In `packages/engine/src/connect/directory-request.ts`, `prune`'s `evaluate` answered "never prunable" for two kinds of key. (1) A key reserved and never prepared, then abandoned: only a retry of the same key tombstoned it. (2) A binding whose receipt never reached done, which every directory review running at a quit or restart leaves. Each counted against its directory's 4,096 keys (and the ledger's 65,536) for good. Connected-workspace-deviations' CN-09 entry records both under Known limits.

**The fix.**

- `evaluate` (:678-685). A key with no tombstone, binding or prepared record that no live claim can hold is prunable at its reservation's age, under the same floors as a settled key (the replay window under pressure, the retention otherwise). "No live claim" is the existing `claimed(...)` (:377): not this process's token, and dropped by this process or older than `graceMs`. No owner is needed: nobody holds the key and it never ran.
- `Ended` (:179-180) is an optional fourth `reserve` argument (:197), threaded into `prune` (:888). When `ConnectDirectory.settled` reads the receipt as `open` (:693), the prune asks the owner. Only `ended` makes the binding prunable, at its reservation's age. `open`, `unknown`, no owner, or a receipt the ledger cannot read keeps it.
- Bounds (`ask`, :633-651). The calls run under the global lock, inside the scans' existing bounds. There are at most `pruneLimit` calls per admission, all inside one `inspectMs` budget (default `INSPECT_MS`, 10 s) that starts with the first call. A call that runs the budget out ends the asking for that admission (`asked.out`), so a stuck owner costs one budget per admission. The calls are `Effect.interruptible` under `Effect.timeoutOrElse`, as `inspect` is.
- `packages/engine/src/connect/owner.ts`. `bindingRun(rows, binding)` (:80, exported for its test) reads the binding's rows from `BackgroundJobStore.forParent(anchorID)`, passed as `reserve`'s fourth argument (:452). It needs exactly one row with the binding's run id, of type `connect`, whose parent is the anchor and whose metadata (`directoryReview`, `runID`, `requestKey`, `inputDigest`, `scopeDigest`) is the binding's. A settled row (`completed`, `error`, `cancelled`, `interrupted`) or a running row whose `BackgroundJobStore.liveness` is `dead` gives `ended`. `alive` gives `open`. Anything else gives `unknown`. The `BackgroundJobStore` import, service (:132) and node dependency (:856) are added in owner.ts only; `connect/hub.ts` is not touched (pinned). `BackgroundJobStore.node` was already in every owner graph through `ConnectHub.DEPS`, so no graph gains a service.
- #66's consumed and refused answers are unchanged.

**Lead rulings.**

1. Never-prepared stale keys are prunable (the spec's ruling).
2. An open binding goes only when the owner says its run ended, under one `INSPECT_MS` budget (the spec's ruling). A call that runs the budget out stops the asking for the rest of that admission, which is how "treat the rest as unknown" is built.
3. The owner is asked only about a receipt the ledger reads as `open`. A receipt it reads as `unknown` (unreadable, foreign, or no receipt folder at all) keeps the binding without asking. The spec's "neither done nor gone" also covers `unknown`; the narrower rule is the safe side, because a job row never settles a receipt the ledger cannot trust.
4. A running row whose owner liveness is `unknown` (another machine or boot) gives `unknown`, not `open`. Either keeps the binding.
5. The spec's "no row gives ended only if the receipt is also absent": the owner is asked only when the receipt is present, so no row gives `unknown`.

**Remaining known limit.** A prepared but unbound key is still never pruned. It reconciles only when the same key is retried, through `inspect` (CN-08).

**Tests.**

- `packages/engine/test/connect/directory-request.test.ts`, new: "a never-prepared key no live claim holds is pruned past the replay window, as a settled key is". A full directory (`small`: 3 keys) holds a released never-prepared key, a tombstone and a live key. One hour in, the admission is refused and the stale key keeps every file. At 24 hours the admission prunes the stale key and is admitted.
- New: "a binding whose receipt still shows its run open is pruned past the replay window only when the owner says the run ended". Three bindings with running receipts fill the directory. With no owner, or an owner answering `open` or `unknown`, every admission is refused, every binding stays, and every binding the owner was asked about is one of the three. With `ended`, the binding asked about last is pruned, the other two stay, and the new key is admitted.
- New: "an owner that never answers keeps every open binding, and one budget bounds all its calls in an admission". This is a live-clock case on a ledger with no replay window or retention (`instant`, `maxKeys: 2`), with `inspectMs: 50`. The admission is refused, the stuck owner is called once (the first call runs the budget out, so the second binding is never asked about), both bindings stay, and the next admission answers at once.
- Fixture flips, required by ruling 1 (not loosenings):
  - "pending, prepared, live and young keys are never pruned, even when the directory and the ledger are full" is now "prepared, live and young keys are never pruned, …". Its released never-prepared `reservation` row pinned the rule this item changes, so that row is now a second prepared key, which keeps the directory and the ledger full. The new case above pins the new rule.
  - In "keys that can never be pruned do not starve an older settled key behind them", the four stale released reservations are now prepared keys. Those still can never be pruned, so the case still tests the scan cursor.
  - `boundWith` also returns `anchorID` and `runID`.
- `packages/engine/test/connect/owner.test.ts`, new: "an open binding's run is ended for a settled row or a gone owner, open for a live one, and unknown otherwise". It covers a live lease, a closed lease, the four settled statuses, an owner on another machine, no row, two rows, another run's row, and a row with the wrong type, parent or any metadata field.
- The other ledger cases were traced by hand against the new rule. The `it.live` cases run at real time with the default 30-day retention and never age a key past 24 hours. The TestClock cases ("a settled key replays …", "a full directory prunes …", the journal cases, "one admission prunes at most the prune limit") hold no never-prepared key old enough to be chosen before their assertions. In "the global index prunes settled keys of another directory …", the last admission may now also prune the first admission's released key, which no assertion reads.

**For the builder.** From `packages/engine`.

- Red-before: put origin/main's `src/connect/directory-request.ts` and `src/connect/owner.ts` back (tests unchanged). In `test/connect/directory-request.test.ts`, the three new cases should fail: the first two because the ledger did not admit the new key, the third on `calls.count` (0). `test/connect/owner.test.ts`'s new case should fail because `ConnectOwner.bindingRun` is not a function.
- Green: both files pass. Also run `test/connect/directory.test.ts` and `test/server/httpapi-connect.test.ts`, which build the owner and the ledger.
- M1, drop the never-prepared branch (`if (!found.bound) return undefined`): the first new case should fail. M2, ignore the answer (`yield* ask(found.bound)` then `return undefined`): the second should fail at the `ended` admission. M3, a fresh budget per call (no `asked.out`, `until` per call): the third should fail with 2 calls. Restore and compare the sha256.

## 2026-11-23, B8c-flag-readers: the engine reads VECTOR_EXPERIMENTAL_CONNECT as core does

**The gap.** Core's `Flag.VECTOR_EXPERIMENTAL_CONNECT` uses `truthy` (`packages/core/src/flag/flag.ts:6-9`, `:64-65`): lowercased, it is on only for `true` or `1`. The engine's `RuntimeFlags.experimentalConnect` used `Config.boolean` (`packages/engine/src/effect/runtime-flags.ts`, `bool(...)`). In effect 4.0.0-beta.83 that decodes exactly `true`, `yes`, `on`, `1` and `y` as true (`Config.ts:939`, `:966`, case-sensitive), and any other value is a decode error. So `yes`, `on` or `y` turned Connect on in the engine and off in core. `TRUE` turned it on in core, while the engine's layer failed to decode it (`RuntimeFlags.node` is `Layer.orDie`).

**The fix.** `experimentalConnect` is now `Config.string("VECTOR_EXPERIMENTAL_CONNECT")`, mapped to `["true", "1"].includes(value.toLowerCase())`, with `Config.withDefault(false)`. That is the same pattern as `cloudWorkspace` in the same file, and exactly core's rule. The comment that the umbrella `VECTOR_EXPERIMENTAL` does not turn it on stays. Every other flag still uses `bool(...)`. `ConfigProvider.fromUnknown` hands a boolean leaf to `Config.string` as `"true"` (`ConfigProvider.ts:958-962`), so test providers that pass `VECTOR_EXPERIMENTAL_CONNECT: true` (for example `test/server/httpapi-connect.test.ts:41`) still turn it on.

**Lead ruling.** The engine accepts exactly core's truthy values (`true` and `1`, in any case), as the spec rules. Narrower is the safe side.

**Risk.** `yes`, `on` and `y` no longer turn Connect on in the engine. No workflow, script or test sets those values (repository grep); `packages/engine/script/smoke-node-bundle.ts:275` sets `"true"`. The default stays off and no flag is turned on.

**Tests.** The same table is pinned in both files: unset, `""`, `true`, `TRUE`, `1`, `false`, `0`, `yes`, `on`, `y` and `maybe`, on only for `true`, `TRUE` and `1`.

- `packages/engine/test/effect/runtime-flags.test.ts`, new: "experimentalConnect accepts exactly the values core's Flag.VECTOR_EXPERIMENTAL_CONNECT accepts". It reads through `ConfigProvider.fromEnv`, the provider the server uses, as the existing case at :131 does, and checks that the umbrella flag still does not turn it on.
- `packages/core/test/connect/flag.test.ts`, new: "is on only for true or 1, in any case". It passes before and after, because core already behaves this way: it pins core's side of the table.

**For the builder.** Red-before: put origin/main's `packages/engine/src/effect/runtime-flags.ts` back and run `test/effect/runtime-flags.test.ts` from `packages/engine`. The new case should fail: `TRUE` and `maybe` should fail to decode (a defect through `Layer.orDie`), and `yes`, `on` and `y` should read true. Green: that file passes, and `test/connect/flag.test.ts` passes from `packages/core`. M1, revert to `bool("VECTOR_EXPERIMENTAL_CONNECT")`, which is the red-before itself. M2, accept only lowercase (drop `.toLowerCase()`): the `TRUE` row should fail.

## 2026-11-23, cw-doc-line33: the workspaces doc names the connected-tools routes

**The gap.** `docs/vector/build/cloud-workspaces.md:33` said the engine routes the browser can reach are "a finite session, message, status, model and approval API". It left out the five connected-tools routes that `packages/cloud-workspaces/src/protocol.ts` `validateEngineCommand` allows since CW-24b (:218-266).

**The fix.** Line 33 now names the five routes and their limits: `GET /experimental/connect?sessionID=` (one conversation's members), `GET /experimental/connect/runs?sessionID=` (its runs), `GET /experimental/connect/runs/:runID` (one run), `POST /experimental/connect/runs/:runID/cancel` (its cancel, with an empty body) and `POST /experimental/session/:sessionID/connect` (one VectorScope review of uncommitted, staged or branch changes, always in the background). It also says that fixes, findings, dismissals, the sessionless folder review and every other `/experimental` route stay refused. This is a build document, not website copy, so it makes no public claim.

**Test.** New `packages/cloud-workspaces/test/docs-routes.test.ts`, "the workspaces doc names each connected-tools route the engine gateway allows (CW-24b)". For each route it checks that a sample command passes `validateEngineCommand` and that the doc contains the route's backticked name. So a route removed from the gateway, or a name dropped from the doc, fails it. It reads only repository files.

**Known limit.** `.github/workflows/vector-workspaces.yml` runs `bun test test` in `packages/cloud-workspaces` on changes under `packages/cloud-workspaces/**`, but its `paths:` list does not include `docs/vector/build/cloud-workspaces.md`. A docs-only edit therefore does not start the job. Open PRs #87 and #91 touch that workflow, so this branch leaves it alone. Adding the doc to its triggers is a one-line follow-up for after they merge.

**For the builder.** From `packages/cloud-workspaces`, run `test/docs-routes.test.ts`. Red-before: put origin/main's `docs/vector/build/cloud-workspaces.md` back; the case should fail on the first route's name. Green: it passes. M1, drop the `POST /experimental/connect/runs/:runID/cancel` name from line 33: the case should fail on that route.

## 2026-11-23, cw-limit-wording: one name for the pilot model limit

**The gap.** When a workspace used up its model calls, the relay refused with `MODEL_LIMIT_REACHED` "This workspace reached its cloud preview model limit." (`packages/cloud-workspaces/src/service.ts`). The console names the same limit "This workspace has used 100% of its pilot model allowance, so it can’t start new model replies." (`packages/web/src/components/workspaces/CloudWorkspaces.tsx:614`). `docs/vector/build/cloud-workspaces.md:493` recorded the mismatch, which WS-04b could not fix because it was not allowed to change `service.ts`.

**The fix.** The relay's message is now "This workspace has used 100% of its pilot model allowance." (`service.ts:567`): the console's name, percentages only, with no call count. The error code and the 422 status are unchanged. `CloudWorkspaces.tsx` is not changed, so the website is untouched. `cloud-workspaces.md:493` now records that the two match.

**Lead ruling.** "pilot model allowance", percentages only, as the spec rules.

**Test.** `packages/cloud-workspaces/test/service.test.ts`, new: "a workspace at its model limit is refused with the console's name for it, in percentages only". With a limit of one call, the second call gets exactly `{ error: { code: "MODEL_LIMIT_REACHED", message: "This workspace has used 100% of its pilot model allowance." } }`. The message has no "preview" and no digit besides "100%", and the upstream was called once. No other test, page or script reads the old text (repository grep).

**For the builder.** From `packages/cloud-workspaces`, run `test/service.test.ts`. Red-before: put origin/main's `src/service.ts` back; the new case should fail on the message. Green: the file passes. M1, the old text restored: the new case should fail.

## Lane pointers to fold back

For the fold-back after merge (item wave-b-lane-pointers). Each pointer goes into `docs/vector/build/connected-workspace-deviations.md`.

- CN-05 entry, Known limit 6 ("Core refusal reasons still surface as ConnectGit's generic 'unavailable' message"): closed for base reads on 2026-11-23 by connect-workspaces-fixes (CN-05-generic-refusal); other reads keep the generic text by design.
- CN-09 entry, Known limits: "Open bindings are never pruned" and its follow-up are closed on 2026-11-23 by connect-workspaces-fixes (C6-orphan-keys): the owner's `bindingRun` answers from the durable job row. "Pending and prepared keys are never pruned" is closed for pending (never-prepared) keys; prepared keys still reconcile only on a retry.
- B8c (the engine and core reading `VECTOR_EXPERIMENTAL_CONNECT` differently): closed on 2026-11-23 by connect-workspaces-fixes (B8c-flag-readers), so Q1 (turning Connect on) no longer needs to carry it.
- CN-06 entry, Observed (1) and (4): still open. Add that the reachable refusal comes from `TaskIsolation.review`'s `inspectReview`, not `connect/git.ts`, and that the fix waits for #73 (see "C2-task-linked: not built" above).
