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
