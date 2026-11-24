# connect-workspaces-fixes: Connect and Workspaces P2 leftovers

Branch `connect-workspaces-fixes`, brought up to origin/main `ab4b352d4` (#85) by a fast-forward from `edbc4a8c3`. It covers the Vector v2 leftover P2 items for engine Connect and cloud workspaces. Every flag stays off: `VECTOR_EXPERIMENTAL_CONNECT` and `VECTOR_WORKSPACES_ENABLED` are unchanged, and nothing here turns either on. The website (`packages/web/src/components/workspaces/CloudWorkspaces.tsx`) is not changed.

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

## Lane pointers to fold back

For the fold-back after merge (item wave-b-lane-pointers). Each pointer goes into `docs/vector/build/connected-workspace-deviations.md`.

- CN-05 entry, Known limit 6 ("Core refusal reasons still surface as ConnectGit's generic 'unavailable' message"): closed for base reads on 2026-11-23 by connect-workspaces-fixes (CN-05-generic-refusal); other reads keep the generic text by design.
- CN-06 entry, Observed (1) and (4): still open. Add that the reachable refusal comes from `TaskIsolation.review`'s `inspectReview`, not `connect/git.ts`, and that the fix waits for #73 (see "C2-task-linked: not built" above).
