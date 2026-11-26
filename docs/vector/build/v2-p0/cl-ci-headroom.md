# cl-ci-headroom: Windows CI headroom and the SDK and UI publish audit

Branch `cl-ci-headroom`, cut from origin/main `c89a69bd1` (#152) on 2026-11-25. This entry was drafted as
`ci-windows-headroom.md` on an earlier local branch, `ci-windows-headroom` (cut from `f3db26e1`, #88, and never
pushed), and renamed here; the dated sections below keep that draft's reasoning, and the section "2026-11-25:
assembled on cl-ci-headroom" at the end says what this branch carries. No feature flag changes. Nothing is published,
and no CI deadline, test budget or helper build cap is raised.

Items (all P2): windows-engine-test-headroom, AUDIT-SDK-UI and windows-helper-compile-headroom; each item's sections
say what this branch carries. This entry replaces the spec's three separate notes (helper-build-window.md,
import-owner-only-split.md and publish-artifact-audit.md).

## 2026-11-23, windows-helper-compile-headroom: held for #86

**Not built on that draft branch.** Codex's PR #86 (hands-stop-measure, an open draft) edits both
`.github/workflows/computer-helper.yml` and `packages/desktop/scripts/computer-workflow.test.ts`: it adds a Stop
repeat diagnostic, a new input and new tests, and leaves the build-window report step alone.

**Lead ruling.** Hold this item until #86 merges or is closed, and never stack on Codex's branch. These two files are
not edited here while #86 is open, so this branch opens with the other two items only.

**What stays to build** (from newest main once #86 is settled; find the step by its name, "Report the
per-architecture native build window", because #86 moves its lines):

- The report step only, still `if: always()`, `continue-on-error: true`, `timeout-minutes: 1` and read-only:
  `configureStart` from the `CreationTimeUtc` of `<tree>/CMakeCache.txt` (main takes the earliest `CreationTimeUtc`
  of any file in the tree, and one file carries a fixed 2001-01-01 time, so PR #62 job 137062668630 printed
  `configureSeconds` 817008372.8); `generated` as the newest `.sln`/`.vcxproj` write not later than `firstObject`
  (falling back to the `.sln` write; on main it lands after the first `.obj`, so `firstObjectSeconds` printed -3.0
  for x64 and -1.7 for arm64); `buildSeconds = lastOutput - min(generated, firstObject)`; `"valid": false` when any
  computed seconds value is negative or above 3600; and `capSeconds: 300`.
- Extend the existing test "the per-architecture native build window report runs after the build, reads only and
  cannot fail the job" in `computer-workflow.test.ts` (at :1751 on `ab4b352d`) to require the `CMakeCache.txt` start,
  the `firstObject` bound and the `valid` guard, instead of a new test that could collide with #86's. Mutation:
  restore the old `$start` line, which must turn it red.
- Collect at least three windows-build samples (the branch's PR run plus two later runs) and record per-architecture
  configure and build seconds here.
- Ruling to record with it: warn when a helper build uses over 80% of the 300 s cap (240 s); never raise the cap; a
  precompiled header stays owner-gated (a helperVersion bump and a Mac re-measure).
  `packages/desktop/scripts/build-computer-helper.ts:467` (`timeoutMs: 300_000`) is a measured helper build input
  and is never edited.

## 2026-11-23, windows-engine-test-headroom: the owner-only import test, split

**The problem.** `packages/engine/test/cli/import.test.ts` "an owner-only conversation keeps its marker on local export
and refuses the portable format" ran four cold CLI processes (the import, a local export, `export --public` and
`export --sanitize`) in one test on one 30 s budget. On a normal Windows VM it took 19.6 s, 65% of that budget (test.yml
run 44848275007, job 136673698585, recorded in ci-harness-repairs.md), so a VM that is slow on first touch could still
push it past 30 s. The record there asks for "a further structural cut, never a longer timeout".

**The change** (test structure only, no source file):

- A `describe("an owner-only conversation")` block whose own `beforeAll` (30 s) imports the owner-only copy of
  `source.archive` into `source.db` once, one cold CLI process, exactly as the test did. Its home stays until the
  block's `afterAll`, as it did through the old test's exports, since the imported session's directory is that home.
- Three tests after it, each one CLI process on its own 30 s: "a local export keeps the owner-only marker", "the
  portable format refuses an owner-only session" and "a sanitized export keeps owner-only or refuses (native)".
- Every assertion of the old test is kept word for word: the two in the hook and the rest split over the three tests.
- One assertion is added to the marker test: the local export has the source archive's engine
  (`"engine" in` both), because a full local archive keeps its engine on import (`SessionArchive.import` in
  `core/src/share/archive.ts`). The sanitized test then reads `native` from `source.archive` instead of starting a
  second export. That is the only line whose input moved; the marker test's new assertion checks the two agree.
- The file's header comment (:11-17) now describes the hook and the split tests. No budget changed: the hook and each
  test have 30 s, `PROCESSES` (120 s) is untouched, and so is the file-level source hook.

**Expected effect.** About one cold process per test (2 to 3.5 s on a normal Windows VM, so roughly 10-25% of each
30 s budget) and one in the hook.

**Proof still to run** (this drafter did not hold the Bun turn, so nothing here was run):

- Green: `bun test --timeout 30000 test/cli/import.test.ts` from `packages/engine`, all tests passing.
- Mutation I1 (local only): disable the `--public` refusal in `packages/engine/src/cli/cmd/export.ts` (the
  `if (portable && local.privacy === "owner-only")` branch); "the portable format refuses an owner-only session" must go
  red (exit code 0). Restore and compare sha256. *Corrected 2026-11-25:* since #73, `publicArchive` in
  `core/src/share/archive.ts` also refuses an owner-only archive ("Private conversations cannot be published or
  publicly exported."), so under I1 the exit code stays non-zero and the test goes red on its message assertion
  (`toContain("cannot be exported in the portable format")`) instead.
- Mutation I2 (local only, never committed: `core/src/share/archive.ts` is a pinned review-pipeline file): disable the
  owner-only `audience.fenceIsolation` call in the import (archive.ts:671; :676 on `c89a69bd1`); "a local export keeps
  the owner-only marker" must go red (privacy undefined). Restore and compare sha256.
- Windows: the PR run's `engine (windows, shard N/18)` job that holds `test/cli/import.test.ts` (find it by file name,
  not by number; #77 made 18 shards). Record the hook's and each test's time here.

## 2026-11-23, windows-engine-test-headroom: the running subtask test in prompt.test.ts

**The failure.** `packages/engine/test/session/prompt.test.ts` "running subtask preserves metadata after tool-call
transition" (budget `5_000`, which stays) timed out on main `e2b72686` (#63): test.yml run 44923097614, `engine
(windows, shard 7/12)` job 136910992282, `(fail) ... [5084.81ms]`.

**Root cause, from that job's per-test times** (the log read with `gh run view --job`):

- Not first use. The test is the 61st in the file and ran after 60 others in the same process; the file's first
  test, which pays the cold cost, took 4548.82 ms. A file-level warm-up, as #53 did elsewhere, would not move it.
- Polling. The same job ran "cancel propagates from slash command subtask to child session", the same flow (the
  server config, a hanging model, a subtask part, the loop forked, a wait for the running child, then a cancel and a
  wait for the fiber), in 3489.89 ms. That test waits with `llm.wait(1)`. The failing test instead read and decoded
  the whole history (`MessageV2.filterCompactedEffect`, several synchronous SQLite reads) every 20 ms while the loop
  was starting the child on the same thread. That polling is the only work it does that its 3.5 s sibling does not.
- So the cause is in the test, not in `engine/src/session/prompt.ts` (held by #73 then; a pinned review-pipeline file
  since #73 merged); nothing there is touched.

**The change.** One line before the poll: `yield* llm.wait(1)`, which waits on the test model server until the child's
first request arrives. The task tool stores the running part's metadata before its child prompts
(`packages/engine/src/tool/task.ts`, the `ctx.metadata` call after the child session is made), so the poll that follows
finds it on its first read; the sibling test asserts the same state right after the same wait. The poll, its message and
every assertion are unchanged, as is the `5_000` budget. If the first hit were ever something other than the child's
request, the poll would still wait as before.

**Proof still to run:**

- Green: `bun test --timeout 30000 test/session/prompt.test.ts -t "running subtask preserves metadata"` from
  `packages/engine`, then the whole file once.
- Mutation P1 (local only, never committed: `packages/engine/src/tool/task.ts` is in #73's file list): drop
  `sessionId: nextSession.id` from the task tool's `metadata`; the test must go red (no running part with a session
  ID, so the 5 s budget runs out). Restore and compare sha256.
- Windows: record this test's time from the PR run's shard that holds `test/session/prompt.test.ts`, against
  5084.81 ms before.

**Not changed.** The sibling "running task tool preserves metadata after tool-call transition" polls the same way. It
took 5542.86 ms of its 10 s in job 136910992282 (55%), so it is left as it is and noted here only.

## 2026-11-23, AUDIT-SDK-UI: the SDK and UI publishers run the artifact audit

**The gap.** The CLI publisher (`packages/engine/script/publish-vector.ts`) and the plugin publisher
(`packages/plugin/script/publish.ts`) run `assertCleanArtifacts` (`script/artifact-audit.ts`) before npm sees a byte.
The SDK and UI publishers did not: `packages/sdk/js/script/publish.ts` went from `verifySdk(output)` straight to
`npm pack` or `npm publish`, and `packages/ui/script/publish.ts` went from `pack()` straight to `npm publish`. So a
compiled SDK or UI file carrying the former product name, a retired upstream host or a borrowed credential would
have been published.

**The fix.**

- SDK: `await assertCleanArtifacts([output])` right after `verifySdk(output)`, before the dry-run `npm pack` and the
  `npm publish` path alike.
- UI: `const packed = await pack()` then `await assertCleanArtifacts([packed])` before `npm publish`, inside the same
  `try`, so the `finally` still removes the tarball when the audit refuses it. `pack()` returns
  `path.resolve(<name>-<version>.tgz)` against the folder `publish.ts` has changed into, which is the same file
  `npm publish ${tarball}` reads; the audit decompresses `.tgz` files.

**Tests** (new file `packages/engine/test/compliance/sdk-ui-publish-audit.test.ts`, beside cli-packaging.test.ts; no
open PR or other branch names it):

- "the SDK publisher audits its staged package and refuses the former product name before npm runs": a temp tree with
  the real `publish.ts` and `stage.ts` and the real audit at the same relative path, a staged `dist-publish` that
  `verifySdk` accepts but whose `dist/index.js` carries the former name (taken from the real notice, as
  cli-packaging.test.ts derives `formerName`; the name is never written), a fake `npm` first on PATH that records any
  run, and `NPM_CONFIG_REGISTRY` pointing at a local fake registry that records any request. It runs
  `script/publish.ts --skip-build --publish` with the publisher's own approval variable set, and expects a non-zero
  exit, "Refusing to publish: 1 artifact audit violation(s)" (one: the compiled file; the notice lines are the
  allowed license text), no npm run and no registry request.
- "the UI publisher audits the tarball pack() made before npm publish runs": a source pin. It requires the audit
  import, then `const packed = await pack()`, `await assertCleanArtifacts([packed])` and `npm publish` in that
  order, inside the `try` and before the `finally`, and that `pack()` resolves the tarball path.

**Lead ruling (UI, the spec's fallback).** The UI publisher is pinned in source, not run from a copy. It imports
`@vectordevai/script`, which reads the git branch or the public npm registry when it loads, and `pack()` runs the
real UI build and `bun pm pack`, several more cold processes on Windows. A run would need either a network host or a
heavy fixture; the pin covers the order, which is the whole fix.

**Red before (to run).** Both tests are new, so on main's sources: the SDK test fails at "artifact audit violation"
(the fake npm ran `npm view` and `npm publish`, and the publisher stopped at "SDK publication failed"); the UI test
fails at the import pin. Check with `git show origin/main:packages/sdk/js/script/publish.ts` and
`git show origin/main:packages/ui/script/publish.ts` written over the two publishers, then restore them and compare
sha256.

**Mutations (to run).** A1: remove only the SDK `await assertCleanArtifacts([output])` line; the SDK test must go red.
A2: remove only the UI `await assertCleanArtifacts([packed])` line; the UI test must go red. Restore each and compare
sha256.

**Notes.**

- `packages/ui/tsconfig.json` has no `include`, so the UI typecheck now also reads `script/artifact-audit.ts` through
  the import. That file already typechecks in the engine (artifact-audit.test.ts imports it) and in desktop
  (`scripts/verify-notices.ts`), and it declares its own `Bun` type for that reason. `bun typecheck` in packages/ui
  must be run to confirm. The SDK and plugin tsconfigs include only `src`.
- A new engine test file shifts Bun's round-robin shard for every file sorted after it by one (windows-shard-split.md
  explains the dealing). The 18-shard replay left the largest shard at 20.9 min of the 45-minute limit; check the PR
  run's Windows shard times.
- No publishing was run, and `VECTOR_SDK_PUBLISH_APPROVED` is set only inside the fixture's child process.

## Verification still to run (the agent holding the Bun turn)

One test file at a time, from `packages/engine`, with `bun test --timeout 30000 <file>`:

1. `test/cli/import.test.ts`, then mutations I1 and I2.
2. `test/session/prompt.test.ts` (the one test with `-t`, then the file), then mutation P1.
3. `test/compliance/sdk-ui-publish-audit.test.ts`: red before on main's two publishers, green, mutations A1 and A2.
4. `test/compliance/cli-packaging.test.ts` and `test/compliance/artifact-audit.test.ts` stay green.
5. `bun typecheck` in packages/engine and packages/ui.
6. Windows: the PR run's shards holding import.test.ts and prompt.test.ts; record the times in the sections above.

## Lane pointers to fold back

For the later wave-b-lane-pointers pass (no lane doc is in this branch's file list):

- `docs/vector/build/ci-harness-repairs.md`, the "Measured on Windows CI" table's "import owner-only" row (19.6 s, 65%):
  the structural cut it asks for is this entry's owner-only split.
- `docs/vector/build/ci-harness-repairs.md`, the intermittent `prompt.test.ts` note: the running subtask test's
  recurrence on #63 (job 136910992282) and its fix are in this entry.
- `docs/vector/build/ci-harness-repairs.md`, the #52 helper build entry: the build-window report fix and the
  per-phase budget, once windows-helper-compile-headroom lands after #86.
