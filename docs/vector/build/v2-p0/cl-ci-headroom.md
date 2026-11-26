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

**Superseded 2026-11-25:** built on this branch; see "2026-11-25, windows-helper-compile-headroom: the build-window
report" below, which also says where it departs from this recipe (the configure start, and a new test file). The text
below is the 2026-11-23 draft, kept for its reasoning.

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
  ID, so the 5 s budget runs out). Restore and compare sha256. *Corrected 2026-11-25:* #73 has merged, so task.ts is
  an ordinary file now (the line is task.ts:1393 on `c89a69bd1`); P1 stays a local mutation that is never committed.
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

## 2026-11-25, windows-helper-compile-headroom: the build-window report

**The problem, on today's main.** `.github/workflows/computer-helper.yml`, job `windows-build`, step "Report the
per-architecture native build window" (#62) still takes the earliest `CreationTimeUtc` of any file in each
per-architecture tree as the configure start, and one file there carries 2001-01-01, so every `configureSeconds` reads
about 817 million. Its `generated` (the newest `.sln`/`.vcxproj` write) lands 1.7 to 4.5 s after the first `.obj`, so
`firstObjectSeconds` is negative and `buildSeconds` starts a few seconds late. Five windows-build jobs of main's
test.yml read with `gh run view --job <id> --log` (main's report; the true build phase is at least the printed
`buildSeconds` plus the first-object gap):

| Run (main commit) | Job | x64 build, s | arm64 build, s | arm64 share of the 300 s cap |
|---|---|---|---|---|
| 45732340721 (`dbeb06661`, #117) | 139618140618 | 224.1 (+2.3) | 284.8 (+1.8) | at least 95% |
| 45721545926 (`8bc9a0b7b`, #169) | 139600888180 | 136.1 (+2.4) | 170.4 (+1.7) | at least 57% |
| 45710854654 (`c89a69bd1`, #152) | 139545964825 | 133.6 (+2.7) | 168.4 (+2.4) | at least 57% |
| 45694883678 (`eaab918e1`, #174) | 139517583566 | 163.8 (+2.2) | 206.4 (+1.7) | at least 69% |
| 45662746160 (`327fbc11f`) | 139406693749 | 189.6 (+3.0) | 225.3 (+4.5) | at least 77% |

So the arm64 build call, capped at 300 s by `build-computer-helper.ts` (`timeoutMs: 300_000`, a measured helper build
input that is never edited), came within about 13 s of its limit on the newest run. That is an owner item (below); the
cap is not raised here.

**The change** (the report step only; it stays `if: always()`, `continue-on-error: true`, `timeout-minutes: 1`,
`shell: pwsh`, with the same environment, and it still only reads):

- Configure start: the per-architecture tree's own `CreationTimeUtc` (`Get-Item` on `native/build/win32-<arch>`), not
  any file's. See the lead ruling below for why this is not `CMakeCache.txt`.
- `generated`: the newest `.sln`/`.vcxproj` write not later than `firstObject`, falling back to the newest `.sln`
  write; `firstObject` is now read first, since `generated` depends on it.
- `buildSeconds = lastOutput - min(generated, firstObject)`; `configureSeconds` runs from the start to `generated`;
  `firstObjectSeconds` from `generated` to `firstObject`.
- `"valid": false` when any of the three seconds values is missing, negative or above 3600, so such a window never
  counts toward the per-phase budget; the line also prints `capSeconds: 300` and `warnSeconds: 240`, and
  `buildHeadroomSeconds` reads the same `$cap`.
- A valid window whose configure or build phase is over 240 s (80% of the 300 s cap; each phase is one CMake call
  under that cap) prints a `::warning` annotation to the job log. It writes no file, output or environment value.

**Tests.** New file `packages/desktop/scripts/computer-helper-build-window.test.ts`, beside computer-workflow.test.ts
(no open PR and no other cl- branch names it):

- "the build window starts when CMake makes the tree, not at the earliest file time in it": no
  `Sort-Object CreationTimeUtc` in the step, the `$present`/`$start` lines, and `configureSeconds` from `$start`.
- "the configure and build boundary is the last project write no later than the first object": the `$firstObject`,
  `$projects`, bounded `$generated` and `.sln` fallback lines in that order, then `$buildStart` (the minimum) and
  `$build` from it.
- "a window counts only when every phase lies within 0-3600 s, and a phase over 80% of the 300 s cap warns": the
  `$cap = 300` and `$warnAt = 240` lines, the validity loop after `$valid = $true`, the `capSeconds`, `warnSeconds`,
  `valid` and `buildHeadroomSeconds` fields, both warning lines after the printed window, and that
  `build-computer-helper.ts` still sets `timeoutMs: 300_000`, so the report's cap is the helper build's own.
- The existing case "the per-architecture native build window report runs after the build, reads only and cannot fail
  the job" in computer-workflow.test.ts is unchanged and still holds on the new step: the same name, position, `if`,
  `continue-on-error`, timeout, shell and environment, its three pinned lines, and none of its forbidden words (that
  pattern is case-sensitive, so "CMake" in a comment and in the warning text does not match its `cmake`).

**Runs (owed to the Bun-turn holder).** From `packages/desktop`, one file at a time, as test.yml runs desktop files:
`bun --no-env-file test --timeout 30000 --only-failures ./scripts/computer-helper-build-window.test.ts`.

- Red-before: restore `.github/workflows/computer-helper.yml` from origin/main; expect all three cases red (the first
  on `Sort-Object CreationTimeUtc`, the second on the `$projects` line, the third on `$cap = 300`).
- Green: the same on the branch, then `./scripts/computer-workflow.test.ts` once (its build-window case stays green).
- Mutation H1: in place of the new `$start` line, put back main's
  `$start = ($files | Sort-Object CreationTimeUtc | Select-Object -First 1).CreationTimeUtc`; the first case must go
  red. H2: replace
  `-not $firstObject -or $_.LastWriteTimeUtc -le $firstObject` with `$true`; the second must go red. H3: drop
  `-or $value -gt 3600`; the third must go red. Restore each and compare the sha256 of computer-helper.yml (owed).
- CI: the PR run's `computer-helper / windows-build` job prints the two `computer-helper-build-window` lines with the
  new fields; check `valid` is true and the phases look sane (configure a few seconds to tens of seconds per
  architecture, build as in the table above).

**Lead rulings (2026-11-25).**

- Build it now. The earlier "wait for #86" ruling is void (#86 merged; #164 and #173 since touched the same files).
  `computer-helper.yml` is in no open PR. Codex's open draft #160 (`estimate-cache-fence`) edits
  `computer-workflow.test.ts`, so the spec's "extend the existing case" would edit a held file: the new assertions go
  in a new test file beside it instead, which the branch's file rule allows, and the existing case is not touched.
- Configure start, a departure from the spec. The spec named the `CreationTimeUtc` of `<tree>/CMakeCache.txt`. CMake
  writes that file only once the project's configure has run (`cmake::ActualConfigure` saves the cache after
  `GlobalGenerator->Configure()`, and `cmake::Generate` saves it again to keep the Visual Studio target GUIDs), so it
  marks configure's end, and `configureSeconds` would have measured generation only. The tree's own creation is the
  start instead: the job's checkout has no `native/build` (`packages/desktop/.gitignore`; no cache or restore step
  writes it), and CMake creates the tree when that configure call starts (it makes `<tree>/CMakeFiles/pkgRedirects`,
  and with it the tree, early in `ActualConfigure`, before compiler identification). This is the safest option that
  closes the item: a start no copied file time can move. A tree older than its run would show as a long configure,
  and `valid` turns false once that passes 3600 s; a CI tree is never older than its run.
- `valid` is also false when a phase was not measured, not only when it is negative or above 3600 s: stricter than the
  spec, never looser.
- Warn when a phase uses over 80% of the 300 s cap (240 s); never raise the cap; a precompiled header stays
  owner-gated (a helperVersion bump and a Mac re-measure). `build-computer-helper.ts` and the build step's
  `CMAKE_BUILD_PARALLEL_LEVEL` are unchanged.

**Per-phase budget: owed.** It needs at least three windows-build samples from the fixed report (this branch's PR run
plus two later main or PR runs): record each architecture's `configureSeconds` and `buildSeconds` here, with `valid`
true, and the budget they support under the 240 s warning line. The five rows above are build-phase context only: main's
report could not measure configure.

**Owner item.** On main run 45732340721 (job 139618140618) the arm64 helper build call used at least 286.6 s of its
300 s limit; a slightly slower runner would time it out and fail the Windows helper build. The remedies are owner-gated
(a precompiled header or another measured helper build input change, each a helperVersion bump and a Mac re-measure);
raising the cap is ruled out. This branch only makes the report correct and warns above 240 s.

**Follow-up after #160 merges or closes:** add `./scripts/computer-helper-build-window.test.ts` to test.yml's "Run
desktop computer-use tests" file list (or fold its three cases into the existing computer-workflow.test.ts case), so
ordinary CI runs it on both systems. Until then it runs in the desktop package's own suite (`bun run test`, which
`scripts/test.ts` builds from every test file) and in the desktop release workflow's test job.

## Verification still to run (the agent holding the Bun turn)

One test file at a time, from `packages/engine`, with `bun test --timeout 30000 <file>`:

1. `test/cli/import.test.ts`, then mutations I1 and I2.
2. `test/session/prompt.test.ts` (the one test with `-t`, then the file), then mutation P1.
3. `test/compliance/sdk-ui-publish-audit.test.ts`: red before on main's two publishers, green, mutations A1 and A2.
4. `test/compliance/cli-packaging.test.ts` and `test/compliance/artifact-audit.test.ts` stay green.
5. `bun typecheck` in packages/engine and packages/ui.
6. Windows: the PR run's shards holding import.test.ts and prompt.test.ts; record the times in the sections above.

Added 2026-11-25, from `packages/desktop`, one file at a time with
`bun --no-env-file test --timeout 30000 --only-failures <file>`:

7. `./scripts/computer-helper-build-window.test.ts`: red before on main's computer-helper.yml, green, mutations H1, H2
   and H3.
8. `./scripts/computer-workflow.test.ts` stays green (its build-window case reads the edited step).
9. From the repository root: `bun test --timeout 30000 test/no-personal-paths.test.ts` (this entry).
10. CI: the PR run's `computer-helper / windows-build` lines (the new fields, `valid` true), then two later runs for
    the per-phase budget.

## 2026-11-25: assembled on cl-ci-headroom

Cut from origin/main `c89a69bd1` (#152). Main has since moved to `dbeb06661` (#169, #117) without touching any file
this branch edits (`git diff c89a69bd1 origin/main` over them is empty), so a merge of main before the PR, if wanted,
is clean; no rebase.

Commits, in order:

| Commit | Item | Source |
|---|---|---|
| `8ee3d8044` test(engine): split the owner-only import test into a hook and three one-process tests | windows-engine-test-headroom | draft `8c4eb7543`, whole |
| `65c17b74c` test(engine): wait on the model server before reading a running subtask's metadata | windows-engine-test-headroom | draft `510eefa7f`, whole |
| `78f63b56e` fix(release): run the artifact audit in the SDK and UI publishers before npm (AUDIT-SDK-UI) | AUDIT-SDK-UI | draft `5cfc0f499`, whole |
| `5c35ba9f9` docs(v2-p0): rename the ci-windows-headroom entry to cl-ci-headroom | entry | new |
| `efddfceb7` fix(ci): measure the Windows helper build window from the tree's creation and warn above 240 s | windows-helper-compile-headroom | new |
| this commit | entry | new |

- Dropped hunks: none. Each pick has the same patch ID as its draft. The drafts wrote `ci-windows-headroom.md`; it is
  renamed to this entry. The first pick's message still says the helper item is held for #86; that hold is superseded
  (see the helper sections).
- New files: `packages/engine/test/compliance/sdk-ui-publish-audit.test.ts` and
  `packages/desktop/scripts/computer-helper-build-window.test.ts`. No open PR and no other cl- branch names either.
- Overlap, checked live before the first edit and again before this commit: none of the 42 open PRs (#68 and Codex's
  drafts) touches a file this branch edits. Codex's #160 holds `packages/desktop/scripts/computer-workflow.test.ts`
  and `.github/workflows/test.yml`, which this branch does not edit. No Codex PR, open or merged, does any of the
  three items (#86, #164 and #173 edited the helper workflow and its test for the Stop repeat and the Windows holder,
  not the build-window report).
- No feature flag, deadline, timeout, test budget or helper build cap changes; nothing was published.

Lead rulings (2026-11-25), each in its item's section:

- Import test: the assertions are kept word for word; the hook and each test keep 30 s.
- prompt.test.ts: the 5 s budget is never raised; the cause is in the test, not in `session/prompt.ts`.
- AUDIT-SDK-UI: the UI publisher is pinned in source, not run from a copy.
- Helper report: built now, with its assertions in a new test file because #160 holds computer-workflow.test.ts; the
  configure start is the tree's own creation, not `CMakeCache.txt` (which CMake writes once configure has ended);
  `valid` is also false for a missing phase; warn above 240 s; never raise the 300 s cap; a precompiled header stays
  owner-gated.

Owner items:

- The arm64 helper build call used at least 286.6 s of its 300 s limit on main run 45732340721 (job 139618140618). The
  remedies (a precompiled header or another measured helper build input change, each with a helperVersion bump and a
  Mac re-measure) are the owner's; the cap is not raised.
- No public claims, releases, registrations or production configuration changes.

Owed:

- Every run in "Verification still to run" (items 1-10), one file at a time, by the agent holding the Bun turn, with
  the sha256 of each restored source after its mutation. Nothing on this branch has been run.
- `bun typecheck` in packages/engine and packages/ui (the desktop typecheck does not include `scripts/*.test.ts`).
- Push `cl-ci-headroom` and open a non-draft PR; then the Windows shard times for import.test.ts and prompt.test.ts,
  and the first windows-build sample of the fixed report, from that PR's run.
- Two more windows-build samples, then the per-phase budget in the helper section.
- After #160 merges or closes: add `./scripts/computer-helper-build-window.test.ts` to test.yml's desktop
  computer-use list, or fold its cases into computer-workflow.test.ts.

## Lane pointers to fold back

For the later wave-b-lane-pointers pass (no lane doc is in this branch's file list):

- `docs/vector/build/ci-harness-repairs.md`, the "Measured on Windows CI" table's "import owner-only" row (19.6 s, 65%):
  the structural cut it asks for is this entry's owner-only split.
- `docs/vector/build/ci-harness-repairs.md`, the intermittent `prompt.test.ts` note: the running subtask test's
  recurrence on #63 (job 136910992282) and its fix are in this entry.
- `docs/vector/build/ci-harness-repairs.md`, the #52 helper build entry: this entry's build-window report fix (the
  tree's creation as the configure start, the first-object bound, `valid` and the 240 s warning), the arm64 build at
  about 95% of its 300 s cap on job 139618140618, and the per-phase budget once three fixed-report samples exist.
  The cl-v2-records branch edits that file, so the pointer waits for the fold-back.
