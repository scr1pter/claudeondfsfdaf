# cl-core-cleanups: three P2 library cleanups

Branch `cl-core-cleanups`, cut from origin/main `c89a69bd1` on 2026-11-25 and assembled from the earlier draft branch
`core-cleanups` (cut from `edbc4a8c3`, never pushed). It covers three Vector v2 leftover items, one commit each:
pr5-vault-followups, bun-worker-terminate-while-loading and effect-sqlite-node-busy-order. The draft's other two items
are not here: playbooks-shared-constants was dropped (Codex #100 works on those rules) and
managed-policy-acl-followups was stopped (open #160 touches `packages/core/src/config/managed.ts`). See the
2026-11-25 section at the end. Each change reaches people only in a release. No switch changes, and no deadline,
timeout, skip or assertion is loosened.

This one note replaces the per-item notes the triage named (vault-tally.md, playbooks-constants.md,
worker-terminate-settled.md, sqlite-node-busy-default.md and policy-acl-stdin.md), and the draft branch's own
`v2-p0/core-cleanups.md`, which was renamed to this file.

**The draft's overlap check (2026-11-22, before its first edit).** Open PRs: #83 review-followups, #82 install-ps1-cmdlets, #81
codium-run-headroom, #79 workspace-clone-depth, #75 vector-mention-fixes, #73 scope-finish and #68
review-pipeline-live. None of them touches a file this branch edits, and none of this branch's files is in
`REVIEW_PIPELINE_FILES` (core test/review/model-evidence.test.ts). #73 touches core `brain/brain.ts` and
`brain/knowledge.ts`; this branch leaves both alone.

**How it was built.** The drafter did not hold the Bun turn, so nothing was run while drafting: no typecheck, no test
run. Each section names the proving test and the source files to put back for the red run, and the mutation to try.
The Bun-turn holder records the red run, the green run and the mutation (with the sha256 of the restored file) under
each section's "Runs" line.

## 2026-11-22: pr5-vault-followups, one restore tally (R45a)

**Still open on `edbc4a8c3`.** The restore tally existed three times: engine `cli/cmd/vault.ts` (`restoreTotals`,
`restoredLine`), desktop `main/vault-backup.ts` (an inline `totals` loop) and app
`components/settings-v2/memory-backup-model.ts` (`restoreLine`'s first four parts). No test sent a section the CLI
does not know through its restore dispatch. The GitHub vault's README credited `vector vault backup --github` alone,
though the desktop app writes the same vault.

**Change.**

- New `packages/schema/src/vault-restore.ts` (`@vectordevai/schema/vault-restore`, beside `Vault.SECTIONS`). It holds
  `Done`, `RestoreTotals`, `emptyTotals()`, `addRestored(total, section, done)`, `restoreTotals(results)` and
  `restoredParts(total)`. The rule: a file this version of Vector cannot read counts once; `skills` and `insights` add
  to their own counts; only memory adds to in use, pinned and waiting. Browser-safe, no Node imports.
- Engine `cli/cmd/vault.ts`: `restoreTotals` and `restoredLine` keep their exported names and call the shared module.
  The dispatch moved into an exported `restoreFiles(files, restore)`, and the "Left out" line into `leftOut(total)`.
  The handler prints the same lines in the same order.
- Desktop `main/vault-backup.ts`: the inline counting is `VaultRestore.addRestored`, called for each part of a memory
  file. A refused part still counts the file as unreadable once and stops that file. The document count still comes
  once from `restoreParts`, never from each part's answer, so each part is counted with `documents: 0`.
- App `memory-backup-model.ts`: `restoreLine` builds its first four parts from `VaultRestore.restoredParts` and keeps
  its own `known` and `refused` parts and its notes. The words are unchanged.
- Core `vault/github.ts` README: "Encrypted backups of a Vector Brain, made by Vector's Brain Vault (the desktop app or
  `vector vault backup --github`)." No test in `packages/core/test/vault/` pins the old string. A vault that already
  exists keeps its README until its vault record is written again. The README is written only alongside a new vault's
  `vault.json`.

**Correction to the triage.** The triage expected an unknown section to make the full CLI print "1 file this version
of Vector cannot read". On main, `VaultBackup.read` (core `vault/vault.ts`) moves a section this reader does not know
to `skipped` before the CLI sees it, so the CLI prints "Parts of this backup need a newer Vector" instead.
`packages/core/test/vault/vault.test.ts` ("a section this reader does not know is skipped when minReader allows it")
and the desktop's `vault-sections.test.ts` already cover that. The CLI's own dispatch is a second guard, so the new
test drives that dispatch (`restoreFiles`) directly with a `future` file and a fake restore.

**Tests (fail without).**

- `packages/schema/test/vault-restore.test.ts`: the table test "tallies and words a restore: …" (memory only, learned
  only, mixed, unreadable, known and refused), "a memory file restored in parts adds each part, and a refused part
  counts the file once", and the source test "the module is browser-safe, and the CLI, the desktop and the Backup tab
  all count through it". The source test checks that each caller imports `@vectordevai/schema/vault-restore`, does no
  `.active/.pinned/.waiting +=` counting of its own, and keeps no "waiting for your review as before" template of its
  own. Red without: the module does not exist. With the module but the three callers put back, the source test is red.
- `packages/engine/test/cli/vault.test.ts`: "restore leaves a section it does not know unread": `restoreFiles` with a
  `memory` file and a `future` file calls the restore once, for `memory`; the tally has one unreadable file; and
  `leftOut` says "Left out: 1 file this version of Vector cannot read.". Red without: `restoreFiles` and `leftOut` are
  not exported on main.
- `packages/engine/test/cli/vault.test.ts`: "the vault's README names the desktop app and the CLI as what makes its
  backups (R45a)" reads `README.md` from the bare remote after a backup. Red with `core/src/vault/github.ts` put back.
- Unchanged and expected to stay green: desktop `vault-backup.test.ts` and `vault-sections.test.ts`, app
  `memory-backup-model.test.ts`, and the engine's existing "vector vault restore's lines (B10)" cases.

**Red-before.** Put back `packages/engine/src/cli/cmd/vault.ts`, `packages/desktop/src/main/vault-backup.ts`,
`packages/app/src/components/settings-v2/memory-backup-model.ts` and `packages/core/src/vault/github.ts` (keep the new
schema module): the schema source test, the engine dispatch test and the README test go red.

**Mutation.** In `restoreFiles`, send every section to `restore` (replace the section condition with `true`): "restore
leaves a section it does not know unread" goes red, because the fake restore is called with `future`.

**Runs.** Pending the Bun turn: `bun test --timeout 30000 test/vault-restore.test.ts` from `packages/schema`, and
`bun test --timeout 30000 test/cli/vault.test.ts` from `packages/engine`.

**Owner part (not built).** The `vector vault` docs section waits on OWNER "vault-visibility" (open-items OWNER #28).

## 2026-11-22: playbooks-shared-constants

**Dropped 2026-11-25: Codex #100.** The draft built a database-free `brain/skill-commands.ts` and one `CODIUM_ROLE`
constant (draft commit `40ef5db38`). This branch does not pick it. Codex's open #100 (playbook-allowlist) works on the
same validation rules, and Codex's open #160 touches `packages/core/src/brain/skill.ts`,
`packages/core/src/playbooks/check.ts`, `packages/core/src/playbooks/commands.ts`,
`packages/core/test/playbooks/commands.test.ts` and `packages/engine/src/orchestration/runs.ts`. It is also not in
this plan's item list.

## 2026-11-22: bun-worker-terminate-while-loading, terminate a worker only once it has settled

**Still open on `edbc4a8c3`.** In core `brain/worker/host.ts`, the start timer called `void worker.terminate()` when a
worker had not sent `ready` within `ready` ms, possibly while its entry module was still loading. That is the Bun
1.3.14 freed-VM crash class that `patches/@opentui%2Fcore@0.3.4.patch` works around, flagged in
`ci-harness-repairs.md` (the Worker.terminate entry). In engine `cli/cmd/tui.ts`, `stop()` called
`worker.terminate()` after a shutdown RPC that can time out after 5 s. If `stop()` runs before the worker is open, after
an early signal, it terminates a loading worker. host.ts's own `stop()` terminates only `state.worker`, which is set
after `ready`, so that worker has always settled, and it stays as it is.

**Change.**

- New `packages/core/src/util/worker-settled.ts` (`WorkerSettled`). `thread(worker)` handles a `node:worker_threads`
  Worker, which settles on `online`, `error` or `exit`. `web(worker)` handles Bun's web Worker, which settles on
  `open`, `error` or `close`. Each listens from right after `new Worker(...)` and answers a `terminate` function that
  terminates the worker once it has settled, and only once however often it is called. There is no timeout, as in
  the opentui patch.
- host.ts `start()`: `const terminate = WorkerSettled.thread(worker)` right after the worker is made. The start timer
  still rejects at the same `ready` deadline. Only the terminate waits (`void terminate()`). A worker that never
  settles is never terminated. host.ts already calls `worker.unref()`, so it never keeps the process alive. The
  comment says so.
- tui.ts: `const terminate = WorkerSettled.web(worker)` right after `new Worker(file)`. `stop()` calls
  `void terminate()` in place of `worker.terminate()`, not awaited, because a worker that never opens must not hold
  `stop()`, and the command calls `process.exit(0)` after it. For a worker that is open, terminate runs in a microtask
  before `stop()`'s caller goes on, as before.
- No deadline changed: the 5 s shutdown RPC wait and the `ready` start deadline are the same.

**Tests (fail without).** `packages/core/test/util/worker-settled.test.ts` uses a fake EventEmitter worker and a fake
EventTarget worker, with no thread and no timer:

- 'a node:worker_threads worker is terminated only after "online"' (and after `"error"` and `"exit"`), "and once";
- 'a web worker is terminated only after "open"' (and after `"error"` and `"close"`), "and once";
- "a node:worker_threads worker that is already online is terminated at once when asked";
- "a worker that never settles is never terminated";
- "the brain reader's start timeout and the TUI's stop terminate through it, never directly": a source pin. host.ts's
  `start()` calls `WorkerSettled.thread(worker)` and holds no `.terminate()`. tui.ts calls `WorkerSettled.web(worker)`
  and its `stop()` holds no `worker.terminate()`. The pin is there because host.ts has no worker-factory seam to
  inject a fake into. Adding one would change the module's constructor for a test only.

Red without: the module does not exist. With the module kept but `packages/core/src/brain/worker/host.ts` and
`packages/engine/src/cli/cmd/tui.ts` put back, the source pin is red. The existing `engine/test/cli/tui/thread.test.ts`
source checks (lazy imports) are untouched.

**Mutation.** In `terminateWhenSettled`, call `worker.terminate()` at once instead of after `settled`: every "is
terminated only after" case goes red.

**Runs.** Pending the Bun turn: `bun test --timeout 30000 test/util/worker-settled.test.ts` from `packages/core`, then
`test/brain/worker.test.ts`, and engine `test/cli/tui/thread.test.ts`.

**Owner item.** The upstream Bun report stays OWNER #44 (upstream-bun-reports).

## 2026-11-22: effect-sqlite-node-busy-order, a busy timeout before the WAL switch

**Still open on `edbc4a8c3`.** `packages/effect-sqlite-node/src/index.ts` opened `new DatabaseSync(filename, { timeout:
options.timeout, … })` and then ran `PRAGMA journal_mode = WAL`. No caller sets `timeout`, so the WAL switch failed at
once on another process's WAL recovery, which is the gap #59 closed in core's `database/sqlite.node.ts`. Nothing
imports the package: `git grep effect-sqlite-node` finds its own files, the core `package.json` dependency and two
engine build fixtures that name it.

**Lead ruling (recorded).** Default the timeout to 5000. Do not remove the package, because removal needs a `bun.lock`
regeneration and touches `packages/core/package.json`.

**Change.** `timeout: options.timeout ?? 5000`, with the same one-line reason as `sqlite.node.ts`. A caller's own
timeout still wins. No wait gets longer for a caller that set one.

**Test (fail without).** `packages/core/test/effect-sqlite-node.test.ts`, a source pin:

- "opens with a 5 s busy timeout, before the WAL switch": the `DatabaseSync` options in `make` read
  `timeout: options.timeout ?? 5000`, and the options come before `PRAGMA journal_mode = WAL`;
- "defaults the timeout as core's own Node adapter does": the package and `core/src/database/sqlite.node.ts` both
  fall back to 5000.

Why a source pin and not the triage's behavioral case (open a temp file through `make`, read `PRAGMA busy_timeout`):
core's tests run under Bun, #59 added no behavioral test of the Node adapter either, and the drafter could not check,
without the Bun turn, whether `node:sqlite` loads under Bun 1.3.14. If the Bun-turn holder finds that it does, the
behavioral case can be added beside the pin. It would read 0 on main and 5000 here.

**Red-before.** Put back `packages/effect-sqlite-node/src/index.ts`: both cases go red.

**Mutation.** Remove `?? 5000`: both cases go red.

**Runs.** Pending the Bun turn: `bun test --timeout 30000 test/effect-sqlite-node.test.ts` from `packages/core`, and a
typecheck of `packages/effect-sqlite-node`.

## 2026-11-23: managed-policy-acl-followups

**Stopped 2026-11-25: open PR #160 touches `packages/core/src/config/managed.ts`.** The live overlap check before the
first edit (`gh pr diff 160 --name-only`) lists `packages/core/src/config/managed.ts`,
`packages/core/test/config/managed.test.ts` and `packages/engine/test/config/managed-trust.test.ts` under Codex's
draft #160 (estimate-cache-fence, "harden estimates and execution validation"). The overlap looks like an artifact:
#160's recorded base is `0a81d682e` (#101), older than #152, and #160 took in #152's windows-acl-completion commits, so
GitHub's PR diff lists #152's files. Against current main (`gh api .../compare/main...estimate-cache-fence`), #160
changes 17 files and not `managed.ts`, and its `managed.ts` is the same blob as main's (`81d4a120a`). The binding rule
names `gh pr diff <n> --name-only` as the check and says never to edit a file an open PR touches, so this branch still
leaves the item out, with no code, no test and no docs pointer, and the lead decides.

**Still open on `c89a69bd1`.** `powershellAcl` still starts `powershell.exe` with
`["-NoProfile", "-NonInteractive", "-EncodedCommand", …]` and the default piped stdin. Main has no `-InputFormat None`
and no `stdio`. #152 changed only how the output is read (`parseAcl`, the `C <index>` line).

**Recipe for whoever builds it once `gh pr diff 160` no longer lists the file, or the lead rules the overlap an
artifact.** Use draft commit `4c612a2e5` as the starting
point. Expect a conflict in `managed.ts` against #152. Keep #152's incomplete-ACL handling exactly and re-apply only
`"-InputFormat", "None"` before `-EncodedCommand` and `stdio: ["ignore", "pipe", "pipe"]`, through the drafted
`aclCommand(paths)` helper. The program, the minimal environment, the 20 s timeout and the synchronous read stay as
they are. The new test is `packages/core/test/config/managed-acl-args.test.ts` (args hold `-InputFormat None` before
`-EncodedCommand`, and stdin is ignored). Mutation: drop `-InputFormat`. Check first that #152's
`packages/core/test/config/managed.test.ts` pins nothing the change moves.

**Lead ruling (2026-11-23, recorded for that build): keep the ACL read synchronous.** A complete ACL read is cached
until a path's stat changes (`cachedAcl`). The desktop policy reader refreshes at most once per five minutes
(`desktop/src/main/computer-policy.ts`). The likely stall cause, an inherited stdin pipe, is what the recipe removes.
Every caller of `ConfigManaged.check` is synchronous, so an async reader would change all of them. Revisit only if a
Windows run shows a stall with stdin ignored.

## Lane pointers to fold back

These stay here for the fold-back after merge: `codium-deviations.md` is edited by the branch cl-v2-records, and the
other two lane docs are outside this branch's file list.

- `docs/vector/build/codium-deviations.md`, R45a "For the lead", item 2 (PR5): built on branch `cl-core-cleanups` as
  `@vectordevai/schema/vault-restore`. See `v2-p0/cl-core-cleanups.md`, 2026-11-22 pr5-vault-followups.
- `docs/vector/build/codium-a45-desktop-vault-notes.md`, the README note ("from the desktop that wording is slightly
  off"): the README now names the desktop app and the CLI (`cl-core-cleanups`).
- `docs/vector/build/ci-harness-repairs.md`, the Worker.terminate-while-loading note: host.ts's start timeout and
  tui.ts's `stop()` now terminate through core `util/worker-settled.ts` (`cl-core-cleanups`).
- Not yet: the `ci-harness-repairs.md` `-InputFormat None` follow-up stays open with managed-policy-acl-followups.

## 2026-11-25: assembled on cl-core-cleanups

**Base and overlap.** Cut from origin/main `c89a69bd1` (#152 the newest merge in the local refs). Main on GitHub has
since gained #169 and #117 (`dbeb06661`); neither touches a file this branch edits. Live overlap check before the first
edit (`gh pr list --state open`, then `gh pr diff <n> --name-only` for all 42 open PRs, #68 and Codex's #98-#171): no
open PR touches a file this branch edits. Only `packages/core/src/config/managed.ts` (#160) hit, which stopped
managed-policy-acl-followups (above). No file here is in `REVIEW_PIPELINE_FILES`, and no Codex PR, open or merged,
covers the restore tally, the settled worker terminate or the effect-sqlite-node busy default. Each of the three is
still open on `c89a69bd1`: no `packages/schema/src/vault-restore.ts`, host.ts's start timer still called
`void worker.terminate()`, and `effect-sqlite-node/src/index.ts` still passed `timeout: options.timeout`. None of the
files the draft edited for these three changed on main between the draft's base and `c89a69bd1`.

**Commits (picked whole from the draft branch `core-cleanups`, in order).**

| Item | Draft commit | Here | Notes |
|---|---|---|---|
| pr5-vault-followups | `70a758016` | `661a06f42` | clean pick |
| bun-worker-terminate-while-loading | `19aa88ffc` | `0b2d125e4` | docs conflict only: the draft's entry held the playbooks section above this one; the worker section and its lane pointer were kept, the playbooks text was not carried |
| effect-sqlite-node-busy-order | `220ad7a61` | `5dcc2ca57` | clean pick |
| playbooks-shared-constants | `40ef5db38` | not picked | dropped: Codex #100 (and #160 touches those files) |
| managed-policy-acl-followups | `4c612a2e5` | not picked | stopped: #160 lists `managed.ts` |
| the draft's merge record | `33170395a` | not picked | its overlap re-check named PRs that are long merged or closed; this section replaces it |

The entry was renamed from `v2-p0/core-cleanups.md` to `v2-p0/cl-core-cleanups.md` in this docs commit.

**Lead rulings (2026-11-25, as the plan wrote them).**

- One browser-safe restore tally module in schema (`@vectordevai/schema/vault-restore`), used by the CLI, the desktop
  and the Backup tab.
- Terminate a worker only once it has settled (online/open, error, or exit/close), with no timeout and no deadline
  change.
- effect-sqlite-node's busy timeout defaults to 5000 ms; the package stays (removing it needs a `bun.lock`
  regeneration).
- Keep the Windows ACL read synchronous (recorded for when managed-policy-acl-followups is built).

**Checked by reading, without the Bun turn.** Every import and type the three picks use was read in its source on this
base: `Vault.File` (`size` and `chunks` are plain number and string types), `VaultBackup.read` (files carry a `Buffer`),
`VaultMemory.Restored` and `BrainExport.Restored` (the engine test's fake restore answers exactly those fields), the
desktop's `RestoreCounts` and the app's `VaultRestoreResult` (both carry every field `restoredParts` reads), schema's
`"./*"` export and core's `"./*"` export (for `@vectordevai/schema/vault-restore` and
`@vectordevai/core/util/worker-settled`), and the source-pin markers (`const start = () =>`, `// The running worker`,
`const stop = async () => {`, `const prompt = await input(`, `new DatabaseSync(options.filename, {`). No caller keeps
its own `.active/.pinned/.waiting +=` counting. Two things only a run can show:

- host.ts now terminates a worker that missed its `ready` deadline only after `online`, `error` or `exit`. Under Bun
  this relies on Bun's `node:worker_threads` Worker emitting `online` once the worker runs. The existing
  `packages/core/test/brain/worker.test.ts` case "a worker that never says it is ready counts as one that cannot start"
  (a silent worker, `ready: 200`, expects `threads` back to 0) proves it; if it goes red, the item needs another look.
- tui.ts now adds a once `error` listener to the TUI's web Worker, as the opentui patch does. Bun's web Worker emits
  `open` and `close` (the same events the patch listens for).

**Runs (owed to the Bun-turn holder).** One file at a time, `bun test --timeout 30000 <file>` from the package folder.

- Vault, red-before: restore `packages/engine/src/cli/cmd/vault.ts`, `packages/desktop/src/main/vault-backup.ts`,
  `packages/app/src/components/settings-v2/memory-backup-model.ts` and `packages/core/src/vault/github.ts` from
  origin/main (keep the schema module); run `test/vault-restore.test.ts` from `packages/schema`, expect "the module is
  browser-safe, and the CLI, the desktop and the Backup tab all count through it" red; run `test/cli/vault.test.ts`
  from `packages/engine`, expect "restore leaves a section it does not know unread" and "the vault's README names the
  desktop app and the CLI as what makes its backups (R45a)" red. Green: the same on the branch, plus desktop
  `src/main/vault-backup.test.ts` and `src/main/vault-sections.test.ts`, and app
  `src/components/settings-v2/memory-backup-model.test.ts`. Mutation: in `restoreFiles`, send every section to
  `restore`; expect "restore leaves a section it does not know unread" red. sha256 of `vault.ts` after restore: owed.
- Worker, red-before: restore `packages/core/src/brain/worker/host.ts` and `packages/engine/src/cli/cmd/tui.ts` from
  origin/main (keep the helper); run `test/util/worker-settled.test.ts` from `packages/core`, expect "the brain
  reader's start timeout and the TUI's stop terminate through it, never directly" red. Green: the same on the branch,
  then `test/brain/worker.test.ts` from `packages/core` and `test/cli/tui/thread.test.ts` from `packages/engine`.
  Mutation: in `terminateWhenSettled`, call `worker.terminate()` at once; expect every "is terminated only after" case
  red. sha256 of `worker-settled.ts` after restore: owed.
- sqlite, red-before: restore `packages/effect-sqlite-node/src/index.ts` from origin/main; run
  `test/effect-sqlite-node.test.ts` from `packages/core`, expect both cases red. Green: the same on the branch.
  Mutation: remove `?? 5000`; expect both cases red. sha256 of `index.ts` after restore: owed.
- Typechecks of schema, core, engine, desktop, app and effect-sqlite-node, and `test/no-personal-paths.test.ts` from the
  repository root.

**Owner items.** The `vector vault` docs section (OWNER #28, vault-visibility). The upstream Bun report for the
terminate-while-loading crash (OWNER #44, upstream-bun-reports).

**Owed.** The runs above, CI (the Windows lane for the worker change too), push, and a non-draft PR. Nothing here is
pushed.
