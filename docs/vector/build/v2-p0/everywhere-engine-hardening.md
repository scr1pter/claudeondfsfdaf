# everywhere-engine-hardening: EV-12 worktree hardening, EV-12 test gaps, EV-16 workspace replays

Branch `everywhere-engine-hardening`, cut from origin/main `edbc4a8c3`. It covers three Vector v2 leftover items in the engine's Vector everywhere code: P1-5 EV-12-worktree-hardening, EV-12-test-gaps and EV-16-workspace-replays. Every feature stays dormant: `VECTOR_EVERYWHERE_ENABLED` and `VECTOR_WORKSPACES_ENABLED` stay off, and no route, flag or generated file changes.

The lane deviations, handoff and spec files are not edited here. Their pointers are listed under "Lane pointers to fold back" at the end, for the fold-back after merge (wave-b-lane-pointers).

Files: `packages/engine/src/worktree/index.ts`, `packages/engine/test/everywhere/worktree.test.ts`, the new `packages/engine/test/everywhere/worktree-race-child.ts` (see EV-12-test-gaps), `packages/engine/src/control-plane/workspace.ts`, `packages/engine/test/control-plane/workspace.test.ts` and this file. Before cutting, no open PR touched any of them (`git diff --name-only origin/main...origin/<head>` for #68, #73, #75, #77 to #81 and install-ps1-cmdlets).

The drafter did not hold the Bun turn, so nothing here was run when it was written. Each section names the runs the verifier owes (one file at a time, `bun test --timeout 30000 <file>` from packages/engine) and has a place for their results.

## 2026-11-21, P1-5 EV-12-worktree-hardening

**The gap** (verified on `edbc4a8c3`). `Worktree.remove` hardened git (`core.fsmonitor=false`, `core.hooksPath` at the null device, `core.longpaths=true`, `GIT_LFS_SKIP_SMUDGE=1`) only when `removeForTask` passed `expectedBranch`. The owner-only `/experimental/worktree` remove route reaches it with no branch for any folder, a Vector everywhere checkout included, so `worktree remove --force` and `branch -D <whatever the checkout has>` ran plain git and fired the repository's hooks (a `.husky` file the job may have edited among them). `Worktree.reset` ran plain git and then the project's start scripts. Nothing ever removed an everywhere checkout: `everywhere-worktree` appeared only as createUnattended's root.

**The fix** (`packages/engine/src/worktree/index.ts`):

- `unattendedPlace(directory)` answers `{ project, jid }` when the canonical folder is `<data>/everywhere-worktree/<project>/<jid>` or below it, with `jid` matching `JOB_ID_PATTERN`. It compares folders as `canonical()` does (real paths, case folded on Windows), as session/instruction.ts `jobBase` does, and decides by place, never by git.
- `remove`: `hardened` is `expectedBranch !== undefined || place !== undefined`, and `removeGit` and both `stopFsmonitor` calls use it, so an everywhere checkout gets exactly the task removal's flags and environment. The branch is deleted only when it is one of `branchFor`'s two forms for that job (`jobBranch`: `BRANCH_PATTERN` and either `vector/ve-<last 12 of jid>` or a name ending `-<last 8 of jid>`). A checkout the job switched to any other branch keeps that branch.
- `reset`: an everywhere checkout, or a folder in one, is refused with `ResetFailedError` "A Vector everywhere checkout cannot be reset; remove it instead." right after the Git project check, before any git or start script.
- `sweepUnattended(projectID, cwd, common, own)` runs inside createUnattended's worktree lock, after the request and checkout checks and before the authoritative config check, so `worktree add` and `reset` still follow that check with nothing else awaited between. It:
  - looks only at real directories named by a job id directly in `<data>/everywhere-worktree/<this project>`, and only when that folder's canonical path is exactly `<canonical data>/everywhere-worktree/<project>` (never through a link, so never task-worktree, another project's folder or anything outside). It skips the current job's own jid, takes the oldest first (job ids sort by time) and acts on at most 20 per create (`UNATTENDED_SWEEP`);
  - counts an entry stale when the newest mtime of the folder, its `.git` marker and `<common>/worktrees/<jid>/{index,HEAD}` is older than 7 days (`UNATTENDED_KEEP`);
  - keeps an entry that has, in the folder or below it, a session updated in the last 7 days, or any root session other than the job's own (the root session whose `vector.unattended` mark names this jid). A child session is decided by its root;
  - runs git only when something is left to remove, only while `unattendedConfig` says the repository's configuration can run no program, and only through `unattendedGit` (the runner's hardening, no inherited environment, 60 s limit): `worktree list --porcelain`, then `worktree remove --force` for a registered entry (one the desktop's trust check refused included), `fs.remove` for the folder (an unregistered one, or what git left), `project.removeSandbox` for the sandbox createUnattended registered, and finally `branch -D` for each removed job's own branches that no remaining worktree checks out;
  - fails nothing: a git failure skips that entry, and any other error is logged ("unattended worktree sweep failed") and swallowed. An interruption is passed on.

**Lead rulings recorded.**

- Reset of an everywhere checkout is refused, not hardened: resetting an unattended job's checkout has no use, and refusing is the only way to be sure its start scripts never run.
- Branches are deleted only when they match `vector/ve-*`, and only the job's own two forms (stricter than any `vector/ve-*`, so one job's removal never deletes another job's branch).
- Sessions: the triage spec says "a session updated within 7 days, other than the job's own"; the deviations log (EV-21 (o)) and the handoff's EV-21 annotation say the sweep "must not delete a checkout that has a session other than the job's own, or one updated in the last seven days". Both are applied, which keeps the most: any session updated in the week keeps the checkout, and so does a continued session of any age. Deleting a continued session's checkout could lose the owner's uncommitted work.
- The Session service is not used: Worktree already holds the database, so the sweep reads `SessionTable` directly (as `runStartScripts` reads `ProjectTable`), with no new layer dependency and no module cycle.
- Not added: a check for an instance open in the folder. `InstanceStore.loaded()` awaits every booting instance, which must not happen while the worktree lock is held; the session rules cover a continued session.
- `fsmonitor--daemon stop` is not run by the sweep: createUnattended never enables fsmonitor (its flags turn it off), and a removal that a running daemon blocks is logged and retried at the next create.

**Tests** (`packages/engine/test/everywhere/worktree.test.ts`, describe "Worktree.remove, Worktree.reset and the sweep of Vector everywhere checkouts (EV-12)"). The fixture plants `.husky` hooks (core.hooksPath) and a project start script, each writing a marker; each case starts with a positive control that plain git fires the hook.

- (a) "remove without a reserved branch runs no hook and deletes only the job's own branch": with core.hooksPath, the checkout, its registration and `vector/ve-…` go and no marker appears; a checkout the job switched to `feature/kept` is removed and `feature/kept` stays; with the repository's own `.git/hooks/{post-checkout,reference-transaction}` instead, the same. No start-script marker.
- (b) "reset of a job's checkout, or of a folder in it, is refused before any git, hook or start script runs": both are refused with the exact message, no marked command ran (the reset runs under the `Marked` reference, so a forked start script would count too), the job's edit to `a.txt` is still there, and neither marker exists.
- (c) "the next create sweeps this project's job checkouts nothing touched for a week, and nothing else": a registered checkout aged 8 days whose only sessions are the job's own and one below it (8 days old) is removed with its branch, registration and sandbox; an unregistered reserved folder aged 8 days goes with its leftover `vector/ve-…` branch; kept are a checkout touched a day ago, one aged 8 days with the job's own session updated a day ago in a folder below it, one aged 8 days with a continued session 8 days old, an aged task-worktree folder, an aged folder of another project's jobs and a `vector/other` branch. No hook or start-script marker appears, and every command the create ran (the sweep's included) starts with `GIT_HARDENING`.
- (d) "an ordinary worktree's reset and remove are unchanged": reset still restores the default branch and runs the start script; remove still deletes the folder and its `feature/ordinary` branch.

**Red before** (verifier to run): revert only `packages/engine/src/worktree/index.ts` to `origin/main`. Expected: (a) red (the hook marker exists after the first remove), (b) red (the reset answers true), (c) red (the stale checkout is still there); (d) green either way.

**Mutation** (verifier to run): in `remove`, `const hardened = expectedBranch !== undefined`. Expected: (a) red. Restore and record the file's sha256.

**Evidence:** not run yet (no Bun turn). Results go here.
