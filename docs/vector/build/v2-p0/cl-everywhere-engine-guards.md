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
only after the body route's own 404 NOT_FOUND, so the route's 503 `EVERYWHERE_BUSY` (`api/everywhere/jobs/[jid]/body.ts`,
the `isBusy` branch) ended the run with a failed outcome, although that answer leaves the once-only read unspent.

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
