# cl-v2-records: the v2 records, rulings and fold-backs

Branch `cl-v2-records`, cut from origin/main `c89a69bd1` (#152, the newest first-parent merge when it was planned) with no upstream, and fast-forwarded before its first commit to the local origin/main `dbeb06661` (#117), which changed none of this branch's files. It carries twelve Vector v2 documentation items, one commit each where possible: P1-4's docs remainder (V31-SHIPDESK, the same work as V31-hosted-ops-note), FU-hosted-ops-deletion, FU-MODEL-PLANS-141, EV-06-fair-use, the free part of FU-v2p0-foldback, the free part of OWNER-6 Q13-R-A6-laptop-first, a15-a16-phase-review, hosted-spend-route-drift, ci-fix-confirmations, ci-flake-docs, track-b-records-closure and DOC-BRANCHES. No code, test, workflow, flag, generated file or website copy changes, and nothing here says a feature is available.

This file is the docs entry for all twelve. It replaces two drafted entries that never reached main: `v2-p0/v2-docs-foldback.md` (items 2 to 6 and 12) and the a15-a16 and hosted-spend sections of `v2-p0/codium-server-review.md` (items 7 and 8). Their reasoning is kept below; each section names the draft commit it reuses.

Files: `docs/vector/owner-actions/hosted-ops.md`, `docs/vector/owner-actions/vector-everywhere-github.md`, `docs/vector/MODEL-PLANS.md`, and under `docs/vector/build/`: `codium-a46-ops-worker-notes.md`, `vector-everywhere-deviations.md`, `codium-deviations.md`, `v2-handoff.md`, `v2-p0/erase-gap-fixes.md`, `v2-p0/everywhere-push-guard.md`, `v2-p0/job-instruction-hold.md`, `v2-p0/hosted-download-billing.md`, `codium-p2-repairs.md`, `codium-build-spec.md`, `ci-harness-repairs.md`, `v2-master-prompt.md`, `connected-workspace-handoff.md`, `codium-track-b-checkpoint.md`, `codium-multiagent-integration.md`, `v2-integration.md` and this file.

**Open pull requests.** Checked on 2026-11-25 before the first edit (`gh pr list --state open`, then `gh pr diff <n> --name-only` for each): 42 open, #68 (the owner's held draft) and Codex's drafts #98 to #171. None touches a file this branch edits. These lane docs are held, so this branch leaves them alone and lists their pointers under "Lane pointers to fold back": `vector-everywhere-handoff.md` (#116, #121, #123, #138, #150, #157, #160), `vector-everywhere-spec.md` (#123, #150, #157, #160), `vector-at-mention-deviations.md` (#106, #160), `connected-workspace-deviations.md` and `connected-workspace-release.md` (#162, #163, #167, #170), and `codium-a49-ship-desk-notes.md` (#147).

**Tests.** Docs only: no red-before test applies to any item, because no test reads the changed sentences, so none can fail before them and pass after them, and no mutation applies. The drafter did not hold the Bun turn and ran nothing. Runs owed to the Bun-turn holder, one file at a time:

```sh
bun test --timeout 30000 test/no-personal-paths.test.ts
cd packages/web && bun test --timeout 30000 test/everywhere-docs.test.ts
cd packages/web && bun test --timeout 30000 test/everywhere-lane.test.ts
```

`no-personal-paths.test.ts` scans every file under `docs/`; `everywhere-docs.test.ts` reads `owner-actions/vector-everywhere-github.md` (item 6); `everywhere-lane.test.ts` names the lane's spec and deviations log as lane paths but does not read their text. Then a Prettier check (the repository's pinned Prettier 3.6.2 and the root config) of every changed file. `v2-integration.md` is Prettier-formatted since #67 (`64659f494`); several of the other files were not Prettier-clean on main, so for them the check shows only whether this branch added a new difference.

## 2026-11-25, FU-hosted-ops-deletion: `ops:worker` in the owner's deletion and cleanup paragraphs

Reuses draft `b194ea7d1` (its `v2-docs-foldback.md` hunk is this section).

**Why.** Since #71, `owesWorkerErase` (`api/_lib/ops-cleanup.ts`) checks `ops:worker` as well as `ops:accounts`, in both Stripe modes, but the owner's guide named only `ops:accounts`.

**What changed** in `docs/vector/owner-actions/hosted-ops.md`:

- The cleanup bullet (:139): `ops:accounts` is described as the cleanup's work list, and `ops:worker` is named beside the cleanup's and the guard's records, as the record the cleanup never touches. These hold account ids and times only.
- The account deletion bullet (:141): a deletion stays pending, while the Worker's address or secret is missing, for an account on `ops:accounts` or `ops:worker` (either mode). One sentence says what `ops:worker` records (each account from its first `plan`, `config`, `release` or `suspend` call), that it outlives the cleanup's drop and goes only when the account's erasure finishes, and that a Worker call whose record the store cannot take is refused before it reaches the Worker. Each point was read again on `c89a69bd1` against `opsCall` (`api/_lib/ops-worker.ts`), the header of `api/_lib/ops-accounts.ts`, `forgetOpsAccount` and `eraseAccountOps`.
- Checked, unchanged: :18, "Account deletion calls `erase`", still holds (`eraseAccountOps` calls `opsCall("erase")` while the Worker is configured).
- `codium-a46-ops-worker-notes.md` (:158-159): "wait for v2-closeout-ci" now says both follow-ups are done (the `codium-deviations.md` one is item 5 below, on this branch).

**Tests.** Docs only; no red-before test applies.
