# core-cleanups: five P2 library cleanups

Branch `core-cleanups`, cut from origin/main `edbc4a8c3` and merged with origin/main `ab4b352d4` on 2026-11-23.
Wave B, 16 of 19. It covers five Vector v2 leftover items, one commit each: pr5-vault-followups,
playbooks-shared-constants, bun-worker-terminate-while-loading, effect-sqlite-node-busy-order and
managed-policy-acl-followups. Each change reaches people only in a release. No
switch changes, and no deadline, timeout, skip or assertion is loosened.

This one note replaces the per-item notes the triage named (vault-tally.md, playbooks-constants.md,
worker-terminate-settled.md, sqlite-node-busy-default.md and policy-acl-stdin.md).

**Overlap check (2026-11-22, before the first edit).** Open PRs: #83 review-followups, #82 install-ps1-cmdlets, #81
codium-run-headroom, #79 workspace-clone-depth, #75 vector-mention-fixes, #73 scope-finish and #68
review-pipeline-live. None of them touches a file this branch edits, and none of this branch's files is in
`REVIEW_PIPELINE_FILES` (core test/review/model-evidence.test.ts). #73 touches core `brain/brain.ts` and
`brain/knowledge.ts`; this branch leaves both alone.

**Overlap re-check (2026-11-23, before the merge of origin/main).** Open PRs: #93 holder-cold-proof, #92
review-retry-warning, #91 gateway-test-types, #90 connect-review-settings, #89 codium-judge-tests, #88 support-receipt,
#87 v2-followups, #86 hands-stop-measure, #73 scope-finish and #68 review-pipeline-live. None of them touches a file
this branch edits, and none of this branch's files is in #73's file list or in `REVIEW_PIPELINE_FILES`. No file this
branch edits changed on main between `edbc4a8c3` and `ab4b352d4`, and the merge was clean.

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

## 2026-11-22: playbooks-shared-constants, a database-free allowlist and one Codium role pattern

**Still open on `edbc4a8c3`.** `packages/core/src/playbooks/commands.ts` re-exported the skill command allowlist from
`../brain/skill`, whose imports load drizzle, BrainDatabase and `effect/app-node` (and with it `global.ts`, which
creates Vector's folders). Its own comment said so. The Codium role pattern was written twice:
`/^codium:(?:floor|default|ceiling)$/` in core `playbooks/check.ts` and `/^codium:(floor|default|ceiling)$/` in engine
`orchestration/runs.ts`, which also cast the role to `"floor" | "default" | "ceiling"`. #73 touches core
`brain/brain.ts` and `brain/knowledge.ts`. This branch leaves both alone. `brain/skill.ts` is in no open PR.

**Change.**

- New `packages/core/src/brain/skill-commands.ts`: `TARGETS`, `DENY_WORDS`, `CHECK_ENV`, `simple`, `helper`, `check`,
  `target` and their private helpers (`parts`, `unquote`, `script`, `checker`, `task`, the helper and runner tables)
  moved here from `brain/skill.ts` unchanged. `normal` moved too and is exported, because `skill.ts`'s `match` and
  `diverged` still use it. Its one import is `./document/sniff` for `SECRET_FILE`. That module is pure string code
  over `fflate` and `htmlparser2`, with no database and no `global.ts`, and the playbook check already imports it.
- `brain/skill.ts` re-exports the seven public names
  (`export { TARGETS, DENY_WORDS, CHECK_ENV, simple, helper, check, target } from "./skill-commands"`) and imports
  `check`, `helper`, `normal` and `target` for its own use. Every importer of `BrainSkill.*` keeps working.
- `playbooks/commands.ts` imports and re-exports from `../brain/skill-commands`. Its comment now says that importing
  it loads no Brain database. `commands.test.ts`'s identity case ("the allowlist is BrainSkill's own, not a copy")
  still holds, because both namespaces re-export the same bindings.
- New pure `packages/core/src/playbooks/codium-role.ts`: `CODIUM_ROLE = /^codium:(floor|default|ceiling)$/` (no `g`
  or `y` flag, so the shared object keeps no state) and `CodiumRole`. `CodiumRole` is `CodiumModelSelection.Role`, a
  type-only import, which is the same `"floor" | "default" | "ceiling"` that `provider.playbookModel` takes. `check.ts`
  uses `CODIUM_ROLE.test`. `runs.ts` uses `CODIUM_ROLE.exec(target.model ?? "")?.[1] as CodiumRole | undefined` and
  drops the later cast. The lead ruling picked a new module over exporting from `check.ts`, because `check.ts` imports
  `brain/scan` and the workflow spec.

**Tests (fail without).**

- `packages/core/test/playbooks/commands.test.ts`: "the allowlist module loads no Brain database". It is a static
  scan, with no subprocess. Neither `playbooks/commands.ts` nor `brain/skill-commands.ts` names `./database`,
  `../brain/skill`, `drizzle-orm`, `global` or `effect/app-node`. Following every value import (not `import type`)
  from `playbooks/commands.ts` reaches neither `brain/skill.ts`, `brain/database.ts`, `global.ts`,
  `effect/app-node.ts` nor the `drizzle-orm` package. Red with `playbooks/commands.ts` put back: it names
  `../brain/skill`.
- `packages/core/test/playbooks/check.test.ts`: "CODIUM_ROLE takes the three roles and nothing else, and answers the
  role" (it refuses `codium:max`, `codium:floor ` with a trailing space, `Codium:default`, `codium:ceiling:x` and
  others), and "the playbook check and the engine's runner use the one constant, with no copy of the pattern" (a
  source scan: neither `runs.ts` nor `check.ts` holds a `codium:(floor` or `codium:(?:floor` literal). Red without:
  `codium-role.ts` does not exist. With the module but `check.ts` and `runs.ts` put back, the source scan is red.
- Unchanged and expected to stay green: the rest of `commands.test.ts` (the identity case included),
  `core/test/brain/skill-commands.test.ts`, `skill.test.ts`, and engine `test/orchestration/runs.test.ts` and
  `owner-models.test.ts`.

**Red-before.** Put back `packages/core/src/playbooks/commands.ts` (database scan red), and
`packages/core/src/playbooks/check.ts` with `packages/engine/src/orchestration/runs.ts` (pattern scan red).

**Mutation.** In `playbooks/commands.ts`, import `check` and `helper` from `../brain/skill` again: "the allowlist module
loads no Brain database" goes red.

**Runs.** Pending the Bun turn: `bun test --timeout 30000 test/playbooks/commands.test.ts`, then
`test/playbooks/check.test.ts` and `test/brain/skill-commands.test.ts` from `packages/core`, then
`bun test --timeout 30000 test/orchestration/runs.test.ts` from `packages/engine`, and a typecheck of core and engine.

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

## 2026-11-23: managed-policy-acl-followups, PowerShell reads no stdin for the Windows ACL check

**Still open on `ab4b352d4`.** On Windows, `ConfigManaged.check` reads who may change a managed policy file through
`powershellAcl` in `packages/core/src/config/managed.ts`: a synchronous `spawnSync` of `powershell.exe` with
`["-NoProfile", "-NonInteractive", "-EncodedCommand", …]`, a 20 s timeout and the default piped stdin. PowerShell
reads its standard input unless told not to, so an input pipe nobody writes to or closes could hold that read until
the timeout. The follow-up was named in `ci-harness-repairs.md` (the `-InputFormat None` note after the
`local-policy.test.ts` folder-test fix). The engine's own Windows shell holder already passes `-InputFormat`.

**Change.** A new exported `aclCommand(paths)` answers the PowerShell run as `{ file, args, options }`, and
`powershellAcl` spawns exactly that. The args gain `"-InputFormat", "None"` before `-EncodedCommand`, and the options
gain `stdio: ["ignore", "pipe", "pipe"]`. Nothing else changes: the absolute `POWERSHELL`, the minimal environment,
`encoding: "utf8"`, `windowsHide` and the 20 s timeout all stay. A failed read still answers no entries, so the check
still fails closed. ACL_SCRIPT takes its paths from the `VECTOR_ACL_PATHS` variable and never reads stdin, so ignoring
stdin takes nothing from it. `None` is one of the values PowerShell's `-InputFormat` takes, alongside `Text` and `XML`.

**Lead ruling (recorded): keep the read synchronous.**

- A complete ACL read is cached until a path's stat changes (`cachedAcl`), so PowerShell starts again only after a
  path changes or after a failed or partial read.
- The desktop's computer-use policy reader (`desktop/src/main/computer-policy.ts`) refreshes at most once per five
  minutes. The 30 s Vector Local recheck in `desktop/src/main/local-mode.ts` reaches PowerShell only through that
  cache.
- The likely stall cause, an inherited stdin pipe, is removed here.
- Every caller of `ConfigManaged.check` is synchronous, Vector Local's read at process start included. An async reader
  would change all of them.

Revisit only if a Windows run shows a stall with stdin ignored. The ruling sits as a comment above `powershellAcl`.

**Test (fail without).** New `packages/core/test/config/managed-acl-args.test.ts`. It runs on every platform and starts
no PowerShell:

- "passes -InputFormat None before -EncodedCommand": `-InputFormat` is followed by `None`, comes before
  `-EncodedCommand`, and the encoded script stays the last argument;
- "ignores stdin and keeps the 20 s limit, the hidden window and the minimal environment": `stdio` is
  `["ignore", "pipe", "pipe"]`, no `input`, timeout 20000, `windowsHide`, and only the four variables;
- "the script takes its paths from VECTOR_ACL_PATHS, never from stdin": it decodes the script and finds no `$input`,
  `[Console]::In`, `ReadLine(` or `Read-Host`;
- "the reader starts PowerShell only through aclCommand": a source pin that `powershellAcl` spawns `aclCommand(paths)`
  and that no `spawnSync(POWERSHELL` is left.

The real PowerShell read stays covered on Windows by the engine's `config/managed-trust.test.ts`, which is unchanged.
`engine/test/spawn-inventory.test.ts` still lists `managed.ts` as a fixed helper: it still imports `spawnSync` from
`child_process`, and the program and its arguments are still fixed.

**Red-before.** Put back `packages/core/src/config/managed.ts`. All four cases go red: `aclCommand` does not exist, and
the source pin finds `spawnSync(` followed by `POWERSHELL`.

**Mutation.** Drop `"-InputFormat", "None"` from `aclCommand`'s args: "passes -InputFormat None before
-EncodedCommand" goes red.

**Runs.** Pending the Bun turn: `bun test --timeout 30000 test/config/managed-acl-args.test.ts` and
`bun test --timeout 30000 test/config/managed.test.ts` from `packages/core`, and a typecheck of `packages/core`.

## Lane pointers to fold back

- `docs/vector/build/codium-deviations.md`, R45a "For the lead", item 2 (PR5): built on branch `core-cleanups` as
  `@vectordevai/schema/vault-restore`. See `v2-p0/core-cleanups.md`, 2026-11-22 pr5-vault-followups.
- `docs/vector/build/codium-a45-desktop-vault-notes.md`, the README note ("from the desktop that wording is slightly
  off"): the README now names the desktop app and the CLI (`core-cleanups`).
- `docs/vector/build/codium-deviations.md`, B01/R36 review points 2 and 7, and "For the lead" items 1 and 2 of that
  review: the database-free allowlist is `brain/skill-commands.ts`, re-exported by `brain/skill.ts` and
  `playbooks/commands.ts`. The one Codium role constant is `CODIUM_ROLE` in core `playbooks/codium-role.ts`, used by
  `check.ts` and engine `orchestration/runs.ts` (`core-cleanups`). With the allowlist split, loading the playbook
  check no longer creates Vector's folders. The XDG roots that local runs set stay as they are.
- `docs/vector/build/ci-harness-repairs.md`, the Worker.terminate-while-loading note: host.ts's start timeout and
  tui.ts's `stop()` now terminate through core `util/worker-settled.ts` (`core-cleanups`).
- `docs/vector/build/ci-harness-repairs.md`, the optional follow-ups after the `local-policy.test.ts` folder-test fix
  (`-InputFormat None`, and the review of the synchronous 20 s `spawnSync`): `-InputFormat None` and an ignored stdin
  are in core `config/managed.ts` (`aclCommand`). The read stays synchronous by lead ruling (`core-cleanups`, 2026-11-23
  managed-policy-acl-followups).
