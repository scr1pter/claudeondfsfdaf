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

## 2026-11-21, EV-12-test-gaps

**The gap** (deviations EV-12, mutations M17 and M18 survived; the cross-process race and the Windows program lookup were untested). `unattendedGit` passes `timeout: "60 seconds"`, `maxOutputBytes` 8 MiB and `maxErrorBytes` 2 KiB to `AppProcess.run` and answers -1 for `stdoutTruncated`, and `UntrustedGit.program()` picks the git it runs, but no test pinned any of them: removing the time limit (M17) or the cut-off check (M18) left every case green.

**Tests only** (`packages/engine/test/everywhere/worktree.test.ts`, describe "Worktree.createUnattended at the process boundary (EV-12 test gaps)"). The file's observing `AppProcess` layer now also records each call's run options and lets a case change a finished call's answer (`Recorder.after`), still in front of the real process.

- (i) "every unattended git call has the runner's 60 second limit and 8 MiB output cap": every marked call (the create's own) carries `timeout: "60 seconds"`, `maxOutputBytes: 8 MiB` and `maxErrorBytes: 2 KiB`, without waiting 60 s.
- (ii) "a git answer cut off at the cap is refused, so a configuration listing that may hide a setting never passes": git's real answer to the repository-config listing comes back marked `stdoutTruncated`; the create is refused as unsafe configuration, before any `worktree` command, and neither the branch nor the folder exists.
- (iii) "a second engine process creating the same job at the same moment: exactly one wins, and git holds one worktree": the test spawns a second Bun process (`worktree-race-child.ts`, new, beside the test; no other wave-B branch or open PR names it) with the same environment. It loads the same repository as an instance with a bootstrap that does nothing, reports its project id and data folder (asserted equal to the test's, so both race for one folder and one branch), waits for "go" on stdin, and runs the same `createUnattended`. Both creates then run at once: exactly one succeeds, the loser is refused "This job's branch or folder is already reserved.", `.git/worktrees` holds only the jid, and the branch exists. The case keeps the file's existing 30 s budget.
- (iv) "on Windows a git.exe or git.com in the repository is never the git that runs": `wintest` (`it.instance` on win32, `it.instance.skip` elsewhere, as project/worktree-remove.test.ts does) is a platform guard, not a skip of a failing test: elsewhere the program is "git" from PATH. Bogus `git.exe` and `git.com` files are planted in the repository's root during the create; it succeeds, and every marked call ran `UntrustedGit.program()`, an absolute path outside the repository.

**Red runs** (a tests-only change has no unfixed state, so each mutation is the red run; verifier to run, each restored and its sha256 recorded):

- M17: drop `timeout: UNATTENDED_TIMEOUT` from `unattendedGit`'s run options (`packages/engine/src/worktree/index.ts`): (i) red.
- M18: drop `if (result.stdoutTruncated) return { code: -1, text: "", error }` from `unattendedGit`: (ii) red (the create succeeds).
- Cwd-first lookup: make `UntrustedGit.program()` (`packages/core/src/untrusted-git.ts`) return the bare name `"git"` on win32: (iv) red on a Windows runner (the recorded command is not the absolute path, and the planted file is what Windows starts). Locally on macOS or Linux (iv) is skipped, so this one is recorded from the Windows CI shard.
- (iii) has no single-line mutation in the module: replacing the exclusive `fs.makeDirectory(directory)` with `{ recursive: true }` makes the in-process race test's loser reach `worktree add` (its message becomes the FAILED one), and (iii) too when the timing overlaps; record what it shows.

**Evidence:** not run yet (no Bun turn). Results go here.

## 2026-11-22, EV-16-workspace-replays

**The gap** (verified on `edbc4a8c3`). POST /sync/replay runs `UnattendedShell.replayRefusal` before it replays anything, for the owner too (handlers/sync.ts), but a remote workspace's events reached `events.replay` with no such check: `syncHistory` (each `/sync/history` event) and the SSE loop (each `sync` payload) in `packages/engine/src/control-plane/workspace.ts`. A remote whose history held a `session.updated` that dropped `vector.unattended` and `vector.unattended.shell`, or a `session.deleted` of a marked session, replaced or deleted the local session, so the marks that keep an unattended job's commands in the offline sandbox could be lost through a workspace. The deviations log (EV-16 (d)) left the check here to the workspaces lane.

**The fix** (`packages/engine/src/control-plane/workspace.ts` only):

- `replayable(space, event)` runs `UnattendedShell.replayRefusal(session, [event], true)`, with `LineageError` taken as its message (a refusal), as handlers/sync.ts does. On a reason it logs the fixed warning "workspace replay refused" with `workspaceID` and a short reason code (`owner-only`, `invalid-marks`, `marks-fixed`, `marked-lineage`, `lineage-unreadable`) and answers false.
- `syncHistory` and the SSE loop call it before each replay and skip a refused event. In the SSE loop a skipped event is also not forwarded to the GlobalBus, as a failed replay is not.
- `syncHistory` also skips the later events of a session whose event was refused in the same history. Each would fail on its sequence (the refused event was never stored), and a failed replay ends the whole history, so without this one refusal would keep every later event of every other session from syncing at each reconnect. The SSE loop needs no such rule: there a later event of that session fails its replay alone, is logged and is not forwarded, and the stream goes on.
- The `Session` service was already in the workspace layer (`const session = yield* Session.Service`), so the layer and its deps are unchanged. Workspaces stay behind `VECTOR_WORKSPACES_ENABLED` (off).

**Lead ruling recorded.** The check runs with `owner = true`: the remote is the owner's own engine. It still refuses a replayed update that adds, changes or drops a mark, a deletion in a marked lineage and a move of one. Refused events are skipped with a fixed log line, not failed.

**Consequence (fail-closed, intended).** Once a marked session's event is refused, that session stops following the remote: its later events are skipped (history) or fail on their sequence (SSE). The local session keeps its marks and its content; every other session keeps syncing.

**Tests** (`packages/engine/test/control-plane/workspace.test.ts`, describe "workspace sync state"; fakes only, a local HTTP server on 127.0.0.1):

- "sync history skips an update dropping unattended marks, the session's later events and a deletion": two marked sessions and a plain one in a remote workspace. The remote history holds a `session.updated` that drops the first session's marks, that session's next event (marks kept, seq + 2), a `session.deleted` of the second and, last, a title change of the plain session. Once the plain session's title lands: the first session still has its marks and its title, and the second still exists with its marks.
- "SSE skips a sync event that drops an unattended session's marks, and forwards nothing of it": the remote's event stream sends a `sync` payload dropping a marked session's marks, then a custom event. Once the custom event is forwarded: the session keeps its marks and title, and no `sync` event was forwarded for the workspace.

**Red before** (verifier to run): revert only `packages/engine/src/control-plane/workspace.ts` to `origin/main`. Expected: both cases red (the first session's metadata is `{}` and the second session is gone; in SSE the marks are dropped and the `sync` event is forwarded).

**Mutations** (verifier to run, each restored and its sha256 recorded):

- Remove the `replayable` call from `syncHistory`: the history case red (marks dropped, deleted session gone).
- Remove the `replayable` call from the SSE loop: the SSE case red.
- Remove `refused.add(event.aggregate_id)`: the history case red (the seq + 2 event fails on its sequence, the history stops, and the plain session's title never lands).

**Evidence:** not run yet (no Bun turn). Results go here.

## Lane pointers to fold back

For the fold-back after merge (wave-b-lane-pointers). None of these lane files is edited by this branch.

- `docs/vector/build/vector-everywhere-handoff.md`, bullet "Unattended worktrees after creation (EV-12, for EV-13 and EV-21)": a dated annotation that `Worktree.remove` is hardened and `Worktree.reset` refused for `<data>/everywhere-worktree/**` (decided by place), and that the 7-day sweep is built in `createUnattended` (registered and unregistered checkouts, the job's own `vector/ve-*` branches, checkouts the desktop trust check refused, skipping a checkout with a session other than the job's own or one updated in the last 7 days), per v2-p0/everywhere-engine-hardening.md. The perk-listing precondition it names is then met.
- `docs/vector/build/vector-everywhere-deviations.md`, "2026-11-16, EV-12": a pointer under "Left open" (the 60 s limit, the output cap and the Windows lookup had no test) and on the mutation rows M17 and M18 (survives, untested) that tests now pin them, with the cross-process race and the Windows program lookup, per this file's EV-12-test-gaps section. M19 is unchanged.
- `docs/vector/build/vector-everywhere-deviations.md`, "2026-11-16, EV-16", (d): a pointer that workspace sync replays (history and SSE) now run `replayRefusal` with `owner = true` and skip a refused event with a fixed warning, per this file's EV-16-workspace-replays section.
- `docs/vector/build/vector-everywhere-deviations.md`, EV-21 (o): a pointer that the sweep skips a checkout that has a session other than the job's own, or one updated in the last 7 days.
