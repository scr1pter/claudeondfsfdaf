# core-cleanups: five P2 library cleanups

Branch `core-cleanups`, cut from origin/main `edbc4a8c3`. Wave B, 16 of 19. It covers five Vector v2 leftover items,
one commit each: pr5-vault-followups, playbooks-shared-constants, bun-worker-terminate-while-loading,
effect-sqlite-node-busy-order and managed-policy-acl-followups. Each change reaches people only in a release. No
switch changes, and no deadline, timeout, skip or assertion is loosened.

This one note replaces the per-item notes the triage named (vault-tally.md, playbooks-constants.md,
worker-terminate-settled.md, sqlite-node-busy-default.md and policy-acl-stdin.md).

**Overlap check (2026-11-22, before the first edit).** Open PRs: #83 review-followups, #82 install-ps1-cmdlets, #81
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

## Lane pointers to fold back

- `docs/vector/build/codium-deviations.md`, R45a "For the lead", item 2 (PR5): built on branch `core-cleanups` as
  `@vectordevai/schema/vault-restore`. See `v2-p0/core-cleanups.md`, 2026-11-22 pr5-vault-followups.
- `docs/vector/build/codium-a45-desktop-vault-notes.md`, the README note ("from the desktop that wording is slightly
  off"): the README now names the desktop app and the CLI (`core-cleanups`).
