# cl-everywhere-engine-guards: EV-16-workspace-replays, EV-28 (c) engine half, EV-14-fork-hardening

Branch `cl-everywhere-engine-guards`, cut from origin/main `c89a69bd1`. Three Vector everywhere hardening items in
engine files that no open PR touches. Everything stays dormant: Vector everywhere (`VECTOR_EVERYWHERE_ENABLED`),
workspaces (`VECTOR_WORKSPACES_ENABLED`) and the outward roles stay behind their switches, and engine changes reach
users only in a release.

Files: `packages/engine/src/control-plane/workspace.ts` and its test,
`packages/engine/src/cli/cmd/github.cloud.ts` and `packages/engine/test/everywhere/github-agent-body.test.ts`,
`packages/engine/src/session/fork.ts` and `packages/engine/test/session/fork.test.ts`, and this entry.

The lane's deviations log (`docs/vector/build/vector-everywhere-deviations.md`) is not edited here; the pointers it
needs are listed under "Lane pointers to fold back".

## 2026-11-22, EV-16-workspace-replays

Drafted on 2026-11-22 under the entry name `everywhere-engine-hardening` (not on main); the section moved here on
2026-11-25 with the commit.

**The gap** (verified on `edbc4a8c3`, and again on `c89a69bd1`: `workspace.ts` has not changed since, and its only
`replayRefusal` caller is still `handlers/sync.ts` :60). POST /sync/replay runs `UnattendedShell.replayRefusal` before
it replays anything, for the owner too (handlers/sync.ts), but a remote workspace's events reached `events.replay` with
no such check: `syncHistory` (each `/sync/history` event, :422 on `c89a69bd1`) and the SSE loop (each `sync` payload,
:473) in `packages/engine/src/control-plane/workspace.ts`. A remote whose history held a `session.updated` that dropped
`vector.unattended` and `vector.unattended.shell`, or a `session.deleted` of a marked session, replaced or deleted the
local session, so the marks that keep an unattended job's commands in the offline sandbox could be lost through a
workspace. The deviations log (EV-16 (d)) left the check here to the workspaces lane.

**The fix** (`packages/engine/src/control-plane/workspace.ts` only):

- `replayable(space, event)` runs `UnattendedShell.replayRefusal(session, [event], true)`, with `LineageError` taken as
  its message (a refusal), as handlers/sync.ts does. On a reason it logs the fixed warning "workspace replay refused"
  with `workspaceID` and a short reason code (`owner-only`, `invalid-marks`, `marks-fixed`, `marked-lineage`,
  `lineage-unreadable`) and answers false.
- `syncHistory` and the SSE loop call it before each replay and skip a refused event. In the SSE loop a skipped event
  is also not forwarded to the GlobalBus, as a failed replay is not.
- `syncHistory` also skips the later events of a session whose event was refused in the same history. Each would fail
  on its sequence (the refused event was never stored), and a failed replay ends the whole history, so without this
  one refusal would keep every later event of every other session from syncing at each reconnect. The SSE loop needs
  no such rule: there a later event of that session fails its replay alone, is logged and is not forwarded, and the
  stream goes on.
- The `Session` service was already in the workspace layer (`const session = yield* Session.Service`), so the layer
  and its deps are unchanged. Workspaces stay behind `VECTOR_WORKSPACES_ENABLED` (off).

**Lead ruling (2026-11-22, confirmed 2026-11-25).** The check runs with `owner = true`: the remote is the owner's own
engine. It still refuses a replayed update that adds, changes or drops a mark, a deletion in a marked lineage and a
move of one. Refused events are skipped with a fixed log line, not failed.

**Consequence (fail-closed, intended).** Once a marked session's event is refused, that session stops following the
remote: its later events are skipped (history) or fail on their sequence (SSE). The local session keeps its marks and
its content; every other session keeps syncing.

**Tests** (`packages/engine/test/control-plane/workspace.test.ts`, describe "workspace sync state"; fakes only, a local
HTTP server on 127.0.0.1):

- "sync history skips an update dropping unattended marks, the session's later events and a deletion": two marked
  sessions and a plain one in a remote workspace. The remote history holds a `session.updated` that drops the first
  session's marks, that session's next event (marks kept, seq + 2), a `session.deleted` of the second and, last, a
  title change of the plain session. Once the plain session's title lands: the first session still has its marks and
  its title, and the second still exists with its marks.
- "SSE skips a sync event that drops an unattended session's marks, and forwards nothing of it": the remote's event
  stream sends a `sync` payload dropping a marked session's marks, then a custom event. Once the custom event is
  forwarded: the session keeps its marks and title, and no `sync` event was forwarded for the workspace.

**Red before** (verifier to run): revert only `packages/engine/src/control-plane/workspace.ts` to `origin/main`.
Expected: both cases red (the first session's metadata is `{}` and the second session is gone; in SSE the marks are
dropped and the `sync` event is forwarded).

**Mutations** (verifier to run, each restored and its sha256 recorded):

- Remove the `replayable` call from `syncHistory`: the history case red (marks dropped, deleted session gone).
- Remove the `replayable` call from the SSE loop: the SSE case red.
- Remove `refused.add(event.aggregate_id)`: the history case red (the seq + 2 event fails on its sequence, the history
  stops, and the plain session's title never lands).

**Evidence:** not run yet (no Bun turn). Results go here.

## 2026-11-21, EV-28 (c): the engine reads a busy job body again

Drafted on 2026-11-21 under the entry name `everywhere-guards` (not on main) together with EV-28 (a) and (b), the
server half in `api/_lib/cloud-agents-start.ts`. Only (c), the engine half, is on this branch; (a) and (b) are dropped
here (see the assembly section).

**The gap** (verified on `c89a69bd1`). `packages/engine/src/cli/cmd/github.cloud.ts` `everywhereJobBody` read again
only after the body route's own 404 NOT_FOUND, so the route's 503 `EVERYWHERE_BUSY`
(`api/everywhere/jobs/[jid]/body.ts`, the `isBusy` branch) ended the run with a failed outcome, although that answer
leaves the once-only read unspent.

**Checked before committing (2026-11-25).** Since #112 merged, `readRunBody` (`api/_lib/everywhere/jobs.ts`) also asks
`isPrivate` before each read. `Busy` is still thrown there only after `ATTEMPTS` passes that each got `-1` from
`READ_BODY_ONCE_SCRIPT`, which answers `-1` (version or state changed) before its `SET NX` of the run's body-read
marker, so no read was spent. A visibility miss answers 404 at once, never `Busy`. `Busy` is a module-private class with
two throw sites, `change()` and `readRunBody`; `readRunBody` never calls `change()`, and the body route maps only
`isBusy` to 503 `EVERYWHERE_BUSY`. So a Busy never follows a spent read, and the item goes ahead.

**The fix** (`github.cloud.ts` only). `everywhereJobBody` reads a 503 whose body is the route's error shape with code
`EVERYWHERE_BUSY` again, in the same `EVERYWHERE_BODY_ATTEMPTS` (7) budget and at the same `EVERYWHERE_BODY_RETRY_MS`
(1 s) pause as the 404 NOT_FOUND. Any other 503, the busy code at another status, or a 503 that is not the route's
still ends the read at once. No deadline, timeout or budget changes: seven reads at most, as before.

**Lead ruling (2026-11-25).** A 503 EVERYWHERE_BUSY is read again inside the same seven-read budget (readRunBody throws
Busy only when no read was spent). EV-28 (a) and (b) are the server half and are not built here.

**Test changes that the ruling requires (not loosenings).** In
`packages/engine/test/everywhere/github-agent-body.test.ts` the "503 EVERYWHERE_BUSY" row leaves the two "any other
answer ends at once" lists (the client case, now titled "reads again only after the route's own 404 or busy answer, a
second apart and at most seven times", and the agent phase's "any other answer ends the run after its one read ..."),
each with a dated comment, because (c) reads that answer again; the new case pins the new behaviour.

**Test.** `packages/engine/test/everywhere/github-agent-body.test.ts`, "reads again after the route's own 503
EVERYWHERE_BUSY within the same seven reads, and after no other 503 (EV-28 (c))": busy then 200 gives the body after one
pause; seven busy answers, or busy and not-linked answers mixed, give `unavailable` after seven reads a second apart;
another 503 code, busy at 429 and a 503 that is not the route's still end after one read.

**Red before** (verifier to run): put back main's `packages/engine/src/cli/cmd/github.cloud.ts`; busy then 200 is
`unavailable` after one read, so the new case is red. **Mutation:** restrict `unspent` to the 404 again; the new case
goes red.

**Evidence:** not run yet (no Bun turn). Results go here.

## 2026-11-25, EV-14-fork-hardening

**The gap** (verified on `c89a69bd1`). `packages/engine/src/session/fork.ts` `inherited` reuses the parent's warm prefix
only when `entry.audience === i.audience` and no guest acted, but the `messages` it returns are the parent's window (its
history before the fork point and the launching message) whatever the fork's audience. Recall is saved on the parent's
request messages as a synthetic text part carrying `SessionMemory.RECALL` (prompt.ts `recallFor`; read back by
`SessionMemory.recall(part)` in `withheldRecall`), and a part with no personal entries and no cards is sent with its
saved text as it is. So an outward fork of an owner session, or a fork in a tree a guest has acted in, inherited the
repository memory recalled for the owner.

**The fix** (`fork.ts` only; the warm-prefix rule is unchanged):

- A new pure `withoutRecall(messages)` drops every text part whose metadata carries `SessionMemory.RECALL`.
- `inherited` applies it to the fresh copy (after `ComputerScreenshots.stripHistory(structuredClone(window))`) when
  `i.audience !== "owner"` or `i.guest`. An owner fork with no guest keeps the recall parts, so its requests (and the
  parent's prompt cache) are unchanged. The kept window and the parent's stored history are never touched.
- fork.ts imports `SessionMemory` from `./memory`. Neither file is a pinned review-pipeline file
  (`REVIEW_PIPELINE_FILES` in packages/core/test/review/model-evidence.test.ts names neither), and memory.ts's runtime
  imports never reach fork.ts, so the import adds no cycle.

**Lead rulings (2026-11-25).**

- Build the fork hardening (optional per triage, wave-b triage section 7; the safest reading). Screened recall for
  outward roles stays outside v2: v2 ships with no recall for outward roles, and the owner's EV-14 feature question
  (screened recall in unattended runs) stays open.
- The filter takes any text part with the recall key, wider than "parts `SessionMemory.recall(part)` answers for": a
  malformed recall part (no `ids`) is one `SessionMemory.recall` cannot read, so `withheldRecall` would send its saved
  text as it is. Only the engine writes that key (`SessionMemory.admitted` drops it from client metadata), so nothing
  else is dropped.
- A guest fork drops recall although a guest-marked owner session keeps its own recall (deviations EV-14, T4): a fork's
  prompt and output sit in a tree a guest has acted in, and the warm rule already treats a guest fork apart. Forks run
  no recall of their own (recall runs for root sessions only), so such a fork simply starts without the owner's recall.

**Interaction with the warm path.** A warm fork needs the same audience and no guest, so the only warm fork that is
filtered is an outward fork of an outward parent, and an outward root never runs recall (the Tier 1 gate needs
`audience === "owner"`), so there is nothing to strip there and its cache prefix is unchanged.

**Test** (`packages/engine/test/session/fork.test.ts`, describe "SessionFork.inherited"): "an outward or guest fork
inherits no recalled memory; an owner fork with no guest keeps it". The parent's request message carries a recall part,
its first message a recall part with no `ids`, and the request a command text part. The owner fork (warm) keeps both
recall parts; the outward fork, the guest fork and the outward guest fork keep none, and otherwise equal the owner
fork's history (same message ids, the user's words and the command's text, exactly `withoutRecall` of it). The parent's
stored history still has both, and an owner fork asked again still inherits them. The existing "warm only ..." case's
comment notes its history holds no recall part, so its "a cold fork still inherits the same history" check is
unchanged.

**Red before** (verifier to run): restore `packages/engine/src/session/fork.ts` from origin/main; the new case is red
on the outward row's `recalled: []` (both recall texts are inherited). **Mutation:** return `messages` for every fork
(drop the `withoutRecall` branch); the same assertion goes red.

**Evidence:** not run yet (no Bun turn). Results go here.

## 2026-11-25: assembled on cl-everywhere-engine-guards

Cut from origin/main `c89a69bd1` (#152 the newest merge). Before the first edit and again before this commit, the 42
open PRs' file lists were read (`gh pr diff --name-only`): none touches a file of this branch. No Codex PR, open or
merged, covers these three items.

**Commits.**

- `28aca58a4` fix(engine): keep unattended marks through workspace sync replays (EV-16). Draft `a47685460`, whole for
  workspace.ts and workspace.test.ts. Its hunk in `docs/vector/build/v2-p0/everywhere-engine-hardening.md` was a
  modify on an entry not on main: its EV-16 section is the "EV-16-workspace-replays" section above. The rest of that
  hunk (its lane pointers for EV-12 and EV-21) is not taken: those items (P1-5, EV-12 test gaps) are not on this branch,
  because `packages/engine/src/worktree/index.ts` and `worktree.test.ts` are held by open PRs #144, #153 and #156.
- `13264157f` test(engine): remove the EV-16 history case's workspace however it ends. Draft `b058f5207`, whole: the
  workspace is removed in an `Effect.ensuring`, so a red run names its real reason instead of the still-open event
  stream holding the instance's teardown. No expectation changes.
- `2f3a9e662` fix(engine): read a busy job body again within the same budget (EV-28 (c)). Draft `1e87cf3b7`, partial:
  `github.cloud.ts` and `github-agent-body.test.ts` kept (the two test comments on the moved row now carry the ruling's
  date); `api/_lib/cloud-agents-start.ts` dropped (EV-28 (a) and (b), the server half); its `everywhere-guards.md` hunk
  folded into the EV-28 (c) section above, without (a) and (b).
- `1fa16be2b` fix(engine): keep recalled memory out of outward and guest forks (EV-14). New.

**Not picked** (per the branch spec): `08e2b7b82`, `f9a4c1532`, `375af6b44` (P1-5 and the EV-12 test gaps; worktree
files held by #144, #153, #156), `9a6a3cb85` and `b32ce1429` (cloud-agents-start files).

**For the lead: EV-28 (a) and (b) are open again.** The branch spec left the server half to Codex's #134, which tied the
job id to the prompt marker at ticket admission. #134 was closed without merging (2026-11-26, UTC). At this commit
origin/main's `prepareCloudRun` still checks only the `jobId` pattern, and no open PR touches
`api/_lib/cloud-agents-start.ts`. Whether Codex carries it in a new PR, or a later cl- branch takes draft `1e87cf3b7`'s
cloud-agents-start hunk with draft `9a6a3cb85`'s tests, is a lead call. The engine half here does not depend on it.

**Lead rulings recorded** (dated in each section): EV-16 runs the replay refusal with `owner = true`; EV-28 (c) reads a
503 EVERYWHERE_BUSY again inside the same seven-read budget; EV-14 builds the fork hardening, filters any text part
with the recall key, and drops recall for guest forks; v2 ships with no recall for outward roles.

**Owner items.** None new. The owner's EV-14 feature question (screened recall for unattended runs in v2) stays open;
this branch does not answer it.

**Flags.** Nothing switches on: workspaces stay behind `VECTOR_WORKSPACES_ENABLED`, Vector everywhere behind
`VECTOR_EVERYWHERE_ENABLED`, and the outward roles (unattended sessions) behind both. No generated file changes.

**Runs (owed to the Bun-turn holder).** One file at a time, from `packages/engine`, each source restored afterwards and
its sha256 compared with the branch's:

- workspace.test.ts. red-before: restore `src/control-plane/workspace.ts` from origin/main, run
  `bun test --timeout 30000 test/control-plane/workspace.test.ts`, expect "sync history skips an update dropping
  unattended marks, the session's later events and a deletion" and "SSE skips a sync event that drops an unattended
  session's marks, and forwards nothing of it" red; green: the same on the branch; mutations: remove the `replayable`
  call from `syncHistory` (history case red), from the SSE loop (SSE case red), and `refused.add(event.aggregate_id)`
  (history case red); sha256 of `src/control-plane/workspace.ts` after restore: owed.
- github-agent-body.test.ts. red-before: restore `src/cli/cmd/github.cloud.ts` from origin/main, run
  `bun test --timeout 30000 test/everywhere/github-agent-body.test.ts`, expect "reads again after the route's own 503
  EVERYWHERE_BUSY within the same seven reads, and after no other 503 (EV-28 (c))" red; green: the same on the branch;
  mutation: restrict `unspent` to the 404 again, expect the same case red; sha256 of `src/cli/cmd/github.cloud.ts`
  after restore: owed.
- fork.test.ts. red-before: restore `src/session/fork.ts` from origin/main, run
  `bun test --timeout 30000 test/session/fork.test.ts`, expect "an outward or guest fork inherits no recalled memory;
  an owner fork with no guest keeps it" red; green: the same on the branch; mutation: return `messages` for every fork
  (drop the `withoutRecall` branch), expect the same case red; sha256 of `src/session/fork.ts` after restore: owed.
- The engine typecheck, and `test/no-personal-paths.test.ts` from the repository root (this entry).

Also owed: CI, the push and a non-draft PR (engine changes reach users only in a release).

## Lane pointers to fold back

`docs/vector/build/vector-everywhere-deviations.md` is not edited here (cl-v2-records edits it). After merge:

- "2026-11-16, EV-16", (d) (:1535 at `c89a69bd1`): a dated pointer that workspace sync replays (control-plane
  workspace.ts, the history and SSE paths) now run `replayRefusal` with `owner = true` and skip a refused event with a
  fixed warning, per this entry's EV-16 section. The same for (g) (:1538), whose aside "the workspace sync replays it
  leaves unchecked" no longer holds.
- "2026-11-20, EV-28", (d) (:3778) and its open question (:3834, "whether 503 `EVERYWHERE_BUSY` should be read
  again"): answered by EV-28 (c) here; the A3 and B3 rows (:3814, :3820) no longer list "503 busy", and mutation M4
  (:3858, "503 `EVERYWHERE_BUSY` retried") is now the built behaviour.
- "2026-11-16, EV-14" (:1262), Left open: a dated pointer that a fork that is outward or that a guest acted in no longer
  inherits the parent's recall parts, per this entry's EV-14 section; screened recall stays the owner's question.
