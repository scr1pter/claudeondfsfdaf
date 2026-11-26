# cl-native-isolation-qual: 27 NATIVE-QUAL and S6-5-foreground-shell

Branch `cl-native-isolation-qual`, assembled on 2026-11-25 from origin/main `c89a69bd1` (#152) out of the local draft
branch `native-isolation-qual` (never pushed); this file was that branch's `native-isolation-qual.md`, renamed. The
assembly, the 25 November lead ruling and what is owed are in the last dated section. The draft history follows as
written.

The draft branch was cut from origin/main `ab4b352d4` (#85) on 2026-11-23. The S6-5 commit was first
drafted on 22 November on `edbc4a8c3` under a mistyped bot address; it was re-created on the new base with
`git cherry-pick --no-commit` and committed with the required identity (no amend, no rebase; the first draft was
never pushed). `packages/engine/src/tool/shell.ts` and every other file cited below are byte-identical between the two
bases, so the line references hold. Draft PR: no. `FLOOR` stays false,
`native-shell.yml` stays dispatch-only, and nothing here activates native isolation. This file replaces the
`shell-foreground-isolation-order.md` entry the copied S6-5 spec named.

Files changed:

- S6-5: (new) `packages/engine/test/computer/shell-required-isolation-foreground.test.ts`;
  `docs/vector/build/v2-spawn-review.md` (S6-5 row, the "Owed" bullet, a dated addendum)
- 27: `packages/engine/test/fixture/native-shell-payload.ts`, `native-shell-engine.ts`, `native-shell-host.ts` and
  `native-shell-ci/policy.test.ts` (the `owned` round and the S10-1 spy);
  `docs/vector/build/native-isolation-status.md`, `docs/vector/build/native-qualify-notes.md` and
  `docs/vector/build/v2-spawn-review.md` (rulings and records)
- this file

No production source, workflow or generated file changed. `packages/core/src/process-isolation.ts`,
`packages/core/src/process-isolation/linux/entry.py`, `packages/core/test/process-isolation.test.ts`,
`native-shell-ci/common.ts`, `github.sandbox.ts`, `cross-spawn-spawner.ts` and `native-shell.yml` were read and left
as they are (see the `/proc` section for why).

## 2026-11-22: S6-5-foreground-shell (the foreground-shell half of spawn review S6-5)

**What.** New `packages/engine/test/computer/shell-required-isolation-foreground.test.ts`, two parent tests:

- "S6-5: a foreground shell's after-screen recheck refuses before the isolation plan and starts nothing"
- "S6-5: a foreground shell's lease recheck refuses before the isolation plan and starts nothing"

Each parent starts a Bun child of its own (`VECTOR_TEST_SHELL_FOREGROUND_REQUIRED_ISOLATION=1` for after-screen,
`=lease` for the lease), with the background case's 25 s kill and 30 s budget
(`packages/engine/test/task/shell-required-isolation.test.ts`). The child calls `ProcessIsolation.requireIsolation()`,
builds the ShellTool as `shell-after-screen.test.ts` does (every other process a fake, project discovery included),
and gives the tool the **real** CrossSpawnSpawner behind a recording wrapper (S6-2's pattern in
`test/task/shells.test.ts`). The foreground command writes `foreground-marker` through its own redirect.

- after-screen: computer use completes after admission; the pre-spawn recheck re-asks, and the answer is Always, which
  cannot stand in for a fresh Allow once.
- lease: an `xdotool` command; a computer lease is taken after admission; the pre-spawn `checkComputer` refuses it.

The child asserts: the launch floor itself refuses this command and environment in this process (premise); the
failure is the recheck's own message ("This shell command needs a fresh Allow once answer after computer use." or
"Use the computer tool"), and contains neither `ProcessIsolation.REFUSAL`, `/usr/bin/bwrap`, `--die-with-parent` nor
the floor's own refusal text; the recording wrapper saw zero spawns; the marker does not exist; the shell.env hook
ran exactly once; the shell asks were the ordinary one, then (after-screen only) the after-screen re-ask. It prints
`FOREGROUND_RECHECK_BEFORE_ISOLATION=<variant>`, which the parent checks along with `1 pass` and ` 0 fail`.

**Which refusal decides on each host.** Off Linux the floor refuses every command with `ProcessIsolation.REFUSAL`
(`process-isolation.ts` `decide`, the platform check). On Linux the held floor plans an ordinary command plainly, so
the shell.env hook also adds `LD_PRELOAD=refused-test-loader`, and the floor's loader-environment guard refuses
("GitHub agent tools cannot set a native loader environment."), as in the MCP half
(`test/fixture/mcp-required-isolation.ts`). The test runs on every engine shard (Linux and Windows; test.yml has no
macOS engine lane).

**Deviation from the copied spec, with the reason.** The spec pointed at the after-screen cases "a lease acquired while
shell approval waits..." and "computer completion during ordinary shell approval..." as dying at the pre-spawn
recheck. On `edbc4a8c3` they die at admission instead: `ShellPermission.admit` (`tool/shell.ts:1899-1900`) runs the
same `scan.beforeRun` right after the asks, at `:2265`, before `beforeSpawn` is built at `:2266`. A state change during
the ask is therefore refused at admission, and moving `yield* beforeSpawn` after `spawner.spawn` would not change those
cases. This test changes the state in the `shell.env` plugin hook instead, which `shellEnv` triggers (`:1927`) only
after admission (`:2289`, the foreground call), and before the pre-spawn recheck (`:2017`). The child gets
`--timeout 30000`, the engine shard's own per-test timeout (`packages/engine/package.json` `test`) and the value the
MCP and POSIX-owned children use; no existing deadline changed.

**Red/green and mutation: not run by the drafter.** This draft was written without the Bun turn (no bun, test runner
or typecheck). The builder holding the Bun turn runs, from `packages/engine`:

1. Green: `bun test --timeout 30000 test/computer/shell-required-isolation-foreground.test.ts`, expected 2 pass.
2. Red (mutation): in `packages/engine/src/tool/shell.ts`, move `yield* beforeSpawn` (`:2017`) below
   `const handle = yield* spawner.spawn(command)` (`:2018`). Expected 2 fail: each child records one spawn and fails
   with the floor's refusal (Linux: the loader-environment message; elsewhere `ProcessIsolation.REFUSAL`), not the
   recheck's message.
3. Restore, and check `sha256` of `packages/engine/src/tool/shell.ts` is
   `22fe6de29549f91440ce223b3ab359125816b648dcd002f09a82b57a0ae4663e` (its value on `edbc4a8c3`).

The behaviour is already right on main (the order is `cmd()` -> `beforeSpawn` -> `spawner.spawn`), so this is a
regression test: the mutation above is its red.

**Merge-order note.** Wave-B branch `hosted-engine-agent` edits `packages/engine/src/tool/shell.ts` and
`packages/engine/src/computer/session.ts`, which this test depends on (read only here; it mocks
`ComputerSession.Service`'s `held` and `completedThisTurn`). Whichever branch merges second re-runs this test.

## 2026-11-23: 27 NATIVE-QUAL (native isolation qualification)

Base `ab4b352d4`. Main changed none of this item's files since `edbc4a8c3`; no open PR (#68, #73, #86-#93) touches
them, and none is on #73's file list.

### Lead ruling: spawn review §6 Q2 is refuse

Native plus `OwnedProcess` stays refused before any process exists (`packages/core/src/cross-spawn-spawner.ts:409-412`,
the throw at `:412`). The delegate (`OwnedProcess.get(handle)` under a native plan, S10-2's delegate option) is not
built. Safest option that closes the question: no new signal path, and the refusal already in force becomes the
qualified behaviour, witnessed by the new `owned` round below. Recorded in `native-isolation-status.md` and
`v2-spawn-review.md` (addendum).

### Pre-dispatch pin check (the reader re-pin is already on main)

On `ab4b352d4`, `sha256(packages/core/src/directory-identity.ts)` is
`33c834a9f7b10dfb0962c510db14a53ca92c5645f19d57c64ab5aac9fbc9a762`, equal to `READER_SHA`
(`native-shell-ci/common.ts:11`, re-pinned in `7659d81a5`; the reader last changed in `b0752dda5`). The catalog pin
also holds: `sha256(packages/web/public/models/api.json)` is `784309673a…aaf3`, equal to `CATALOG_SHA` (`:12`). So
`native-shell-ci/build.ts:57-60` would not refuse at compile on this base. Recompute both just before each dispatch;
edit `common.ts` only if one differs then.

### The engine sandbox `/proc` candidate: not built, it cannot work with the broker (supersedes the refresh ruling)

The refresh ruled "build the candidate in code" (`--unshare-pid --proc /proc --remount-ro /proc` in place of
`--tmpfs /proc --remount-ro /proc` in `ProcessIsolation.engineArguments`, `process-isolation.ts:228-231`). Reading the
holder's entry path shows the candidate would refuse every native tool command, so it is not built and the safest
call is to leave the mount as it is:

- The native holder is the engine's own child: `LinuxIsolation` plans `/usr/bin/python3 -I -S entry.py exec --parent
  <engine pid>` (`packages/core/src/process-isolation/linux.ts:326-344`, `runtime.ts:185`). It therefore lives in the
  engine sandbox's PID namespace.
- The tool namespaces it enters belong to the keeper, which Root's prepare starts with its own
  `bwrap --unshare-user ... --unshare-pid` from the host PID namespace (`entry.py:1748`); the broker that hands out
  their descriptors runs in the host PID namespace too, recorded by its host PID (`entry.py:1821`).
- `execute()` checks the broker by `SO_PEERCRED`: `peer == (value["broker"]["pid"], 0, 0)` (`entry.py:334`). The
  kernel reports a peer PID translated into the reader's PID namespace and 0 when the peer is not visible there. From
  a private engine PID namespace the broker is not visible, so the check fails.
- It then calls `os.setns(descriptors[kind], KINDS[kind])` for the user, mount and PID namespaces (`entry.py:767`).
  The kernel lets a process enter only its own active PID namespace or a descendant of it (`pidns_install`, EINVAL
  otherwise). The keeper's PID namespace is a child of the host's, a sibling of the would-be engine namespace, so the
  PID `setns` fails as well.
- The other mount that would give the runtime a procfs, `--proc /proc` without `--unshare-pid`, shows the host PID
  namespace. The keeper and every payload run under the agent's own host UID, so the engine could open their
  `/proc/<pid>/ns/*`, `root` and `fd` entries (same-UID `PTRACE_MODE_READ`) and reach the tool namespaces without the
  broker. That is the disclosure question `native-qualify-notes.md` raises, made larger; it is not built either.

Evidence: code reading on `ab4b352d4` plus the kernel's documented `setns(2)` and `SO_PEERCRED` rules; no run. Run 19
(43867414546, job 133299448739, `probe-empty-abort-own-zero`) still stands: the Bun runtime aborts under the empty
`/proc` and starts under its own procfs, but that probe never entered a tool namespace. Consequence: the four Bun cells
stay red at step 16 until the owner or the lead picks a design. Options, none built here:

1. Root's prepare creates an engine PID namespace first and the keeper's namespaces inside it, and the trusted root
   bridge starts the engine in it (a prepare, broker and `run()` redesign; the host observer's PID mapping changes
   with it).
2. Find the read that aborts Bun at startup (`/proc/self/maps`, `/proc/self/cgroup` and `/proc/sys/vm/*` were the
   `ENOENT`s in the local strace) and get the runtime to start without it.
3. Qualify the native lane on Node only and record the Bun cells as a known limit (not a qualification of the shipped
   Bun executable).

This is an owner item where it touches the held-off `FLOOR`'s engine sandbox. The mutation the spec planned (restore
`--tmpfs /proc`) has nothing to restore.

### Native `owned` refusal round (S10-2's refuse option, S10-3's shape)

- `native-shell-payload.ts`: `CASES` gains `owned` as its last case, and `OWNED_ATTEMPTS = 9` (`ShellJobs.LIMIT` + 1).
- `native-shell-engine.ts`: the layer adds `ShellJobs.node` and `BackgroundJobStore.node` (`tool/shell.ts` already
  imports `ShellJobs`, so the bundle's module set is unchanged). The `owned` round:
  1. `spawner.spawn(OwnedProcess.command(...))` fails and `Cause.pretty` carries `ProcessIsolation.REFUSAL` (the
     spawner's own refusal at `cross-spawn-spawner.ts:412`);
  2. in one new session, nine `ShellJobs.start` calls each die with "Vector could not start the command: " (the spawn
     refusal reaching the background controller), never with the limit refusal, so no refused start kept its slot;
  3. `BackgroundJobStore.forParent` shows nine rows, each with `metadata.cleanup` `"confirmed"`, and `full()` is false.
  It reports `round-done` `{ refused: true, attempts: 9, confirmed: 9 }`. No payload process runs.
- `native-shell-host.ts`: Root's observer admits `owned` in its case list; `owned` joins the fd- cases as a round that
  starts no payload (no hints, no release acknowledgement, no payload counters); `round-done` for it has exactly
  `refused`, `attempts`, `confirmed` with those values; a baseline cell passes only if the round was recorded.
- Receipt: `native-shell-ci/manage.ts`'s `assert` pins the ten earlier case rows (18 rows, outside this branch's
  files), so the owned round is written beside `cases` as `ownedRefusal` rather than inside it. The host requires it
  before the pass line. Folding it into `cases` together with `manage.ts` is a follow-up.
- Not covered: S10-3's other half, a native spawn error after `launch` (the `proc.on("error")` path running the native
  owner's cleanup once). It stays open.

### S10-1: one signaler under the native plan

`native-shell-engine.ts` replaces `process.kill` before the first round with a recorder that notes every call whose
PID is 0 or below (a process-group signal) and still sends it. Every round ends with
`need(groupSignals.length === 0, "A process-group signal bypassed the native owner")`, and `engine-summary` carries
`groupSignals`, which the host requires to be 0. Under the native plan every stop and cleanup goes through
`nativeOwner`'s `send: (value) => killOne(command, proc, value)` (`cross-spawn-spawner.ts:468`), the child handle's own
`kill`, never `process.kill(-pid)`.

### Tests and red/green

- Local (Bun turn; not run by the drafter): from `packages/engine`,
  `bun test --timeout 30000 test/fixture/native-shell-ci/policy.test.ts`. New test "the owned refusal round and the
  one-signaler spy are part of every baseline cell" (11 to 12 tests). It ties Root's observer case list to `CASES`,
  checks the host's no-payload handling and value checks for `owned`, the engine's owned round (the spawner refusal,
  the nine starts, confirmed rows, `full()` false), the spy's place before the first round, the per-round check and
  the host's zero requirement.
  - Red: with `native-shell-engine.ts` and `native-shell-host.ts` reverted (payload kept) it fails at the observer
    case list. With the payload reverted too the file does not load (`OWNED_ATTEMPTS` is not exported).
  - Mutation: in `native-shell-engine.ts` change `if (!(pid > 0)) groupSignals.push(pid)` to
    `if (pid < -1) groupSignals.push(pid)`: red. Record the sha256 of the restored file.
- CI (native lane; needs a push and `gh workflow run native-shell.yml`, which the drafter cannot do). Mutations, one
  dispatch each, on a throwaway head:
  - delete `if (ownership) throw new Error(ProcessIsolation.REFUSAL)` (`cross-spawn-spawner.ts:412`): every baseline
    cell fails in the `owned` round (`engine-round`, case `owned`);
  - change `send: (value) => killOne(command, proc, value)` to use `killGroup` (`:468`): the `timeout` and `abort`
    rounds fail with the S10-1 refusal.

### Eight-cell dispatch: owed

Not dispatched by the drafter. Plan for the holder of push and dispatch rights: recompute both pins; dispatch
`native-shell.yml` with `diagnostic_cell: false` on this branch's head merged with current main; record each of the
eight jobs (run id, job id, head, step-16 result, host line) dated, in `native-qualify-notes.md`; then once more on
main after merge (the qualification of record) and S10-4 (test.yml after merge). Expected from code reading: the four
Node cells can pass with the new round and spy; the four Bun cells stay red at step 16 (driver exit 134) because the
`/proc` blocker above is unresolved. Stop rule: record that, change nothing else, report; no test loosened, no
deadline lengthened.

Lane records written on this branch: `native-isolation-status.md` (section "23 November 2026: §6 Q2 ruled, the pins
checked, the owned round and S10-1 added, `/proc` blocked (item 27)"), `native-qualify-notes.md` (NQ-27, D109 and
D110), `v2-spawn-review.md` (addendum of 23 November 2026).

## 2026-11-25: assembled on cl-native-isolation-qual

**Base and what moved.** The branch was cut from origin/main `c89a69bd1` (#152) with `git worktree add --no-track`.
Main moved 179 commits after the drafts' base `ab4b352d4`, and none of them touches a file this branch edits or one
its tests depend on in a way that matters: `packages/engine/src/tool/shell.ts` (sha256 still
`22fe6de29549f91440ce223b3ab359125816b648dcd002f09a82b57a0ae4663e`), `packages/core/src/cross-spawn-spawner.ts`,
`process-isolation.ts` and `process-isolation/**`, `owned-process.ts`, `background-job.ts`,
`background-job-store.ts`, `packages/engine/src/task/shells.ts`, the four native Shell fixtures, `policy.test.ts`,
`test/computer/shell-after-screen.test.ts`, `test/task/shell-required-isolation.test.ts` and the three lane docs are
all unchanged. Two modules the S6-5 test imports did change: `plugin/index.ts` adds an optional
`reviewRequestHooks` to `Plugin.Interface`, and `session/session.ts` adds `isOwnerOnly` to `Session.Interface`. The
test provides both services with `Layer.mock`, which takes a partial service, and calls neither member, so it needs no
change. Main moved again during the assembly (#117, #169: everywhere and relay files only); none of this branch's
files is among them.

**Commits.** The three local drafts were cherry-picked whole, in order, with the required committer identity (their
author was already `Vector <bot@vectordev.ai>`; the first S6-5 draft `f8e511d2a`, with the mistyped address, was not
used):

1. `08920b5ec` test(engine): prove the foreground shell's pre-spawn recheck runs before the isolation plan (S6-5),
   from `b759675c4`;
2. `ddeace195` test(isolation): add the native owned refusal round and the one-signaler spy (27 NATIVE-QUAL), from
   `cf22ad1f8`;
3. `e36fea762` docs(isolation): record the §6 Q2 refuse ruling, the pin check and the blocked /proc candidate
   (27 NATIVE-QUAL), from `3184395a8`;
4. the assembly commit: this file renamed from `native-isolation-qual.md`, this section, the branch and entry names in
   the three lane records, and the 25 November ruling in `native-isolation-status.md`.

**Dropped: nothing.** No draft hunk is covered by main or by a Codex pull request. No pull request since #76 names
S6-5, item 27, the native Shell fixtures or these lane records. Of the 42 open pull requests on 2026-11-25, none touches
a file this branch edits. `packages/engine/src/tool/shell.ts` is held by #128, #161, #162, #163, #167 and #170, and
`packages/core/src/cross-spawn-spawner.ts` by #128. This branch only reads both. None of those diffs touches the
foreground order in `run` (`cmd()`, then `yield* beforeSpawn`, then `spawner.spawn(command)`) or the native owned
refusal at `cross-spawn-spawner.ts:409-412`. No new file beyond the two the spec lists.

**Pin check at the branch head (2026-11-25, `shasum -a 256`).** `packages/core/src/directory-identity.ts` is
`33c834a9f7b10dfb0962c510db14a53ca92c5645f19d57c64ab5aac9fbc9a762`, equal to `READER_SHA`
(`native-shell-ci/common.ts:11`; the reader last changed in `b0752dda5`). `packages/web/public/models/api.json` is
`784309673addec6790370607fa73cdeb6d7cede19a2406b7c39d20de2183aaf3`, equal to `CATALOG_SHA` (`:12`; last changed in
`255cfd838`). `native-shell-ci/common.ts` is therefore not edited. Recompute both just before the dispatch.

**Lead ruling (2026-11-25): native isolation is not a v2 gate and ships off.** The engine sandbox `/proc` candidate
cannot work as designed (D109 above): from a private engine PID namespace the holder's `SO_PEERCRED` broker check
and its PID `setns` into the keeper's namespace both fail. The safest option that closes item 27 for v2:

- `FLOOR` stays false and both native build switches stay false, as the binding rules already require;
- the qualification code that can be built lands here: the `owned` refusal round, the S10-1 spy, the §6 Q2 refuse
  record and the pin check;
- the `/proc` design choice (the three options above) is an owner decision for after v2; none is built;
- no INV-S5 floor claim is made anywhere;
- `packages/core/src/process-isolation.ts` and `entry.py` are not edited.

The eight-cell `native-shell.yml` dispatch is owed to whoever pushes: `gh workflow run native-shell.yml` with
`diagnostic_cell: false` on the pushed head merged with current main, every job's run and job ids recorded in
`native-qualify-notes.md`. Expected: the four Node cells can pass with the new round and spy; the four Bun cells stay
red at step 16 until the `/proc` design exists. Stop rule: record that, change nothing else, report; no test loosened,
no deadline lengthened. S10-4 runs after merge. The ruling is also recorded in `native-isolation-status.md` ("25
November 2026: lead ruling, native isolation is not a v2 gate (item 27)").

**Corrections to the draft text above.** The refresh ruling "build the `/proc` candidate in code" is superseded, first
by D109 and now by the lead ruling. The S6-5 merge-order note named wave-B `hosted-engine-agent`; its successor
`cl-hosted-engine-agent` no longer edits `tool/shell.ts` or `computer/session.ts`. The live dependency is the open
pull requests that hold `tool/shell.ts`: if one merges before this branch, this branch's CI run on the merged head
covers the S6-5 test. The new engine test file reshuffles both engine shard sets (Linux 8, Windows 18). Read the pull
request run shard by shard and never raise a limit.

**Owner item.** The native-isolation `/proc` design (a private engine PID namespace against the holder's
peer-credential broker), after v2. Until then native isolation stays off.

**Runs (owed to the Bun-turn holder; the assembler had no Bun turn, so nothing here was run or typechecked).** One
file at a time, from `packages/engine`:

- S6-5, `test/computer/shell-required-isolation-foreground.test.ts`, cases "S6-5: a foreground shell's after-screen
  recheck refuses before the isolation plan and starts nothing" and "S6-5: a foreground shell's lease recheck refuses
  before the isolation plan and starts nothing". Red-before: no source file to restore, because the test proves
  behaviour main already has and `tool/shell.ts` is byte-identical to origin/main; the mutation is its red. Green:
  `bun test --timeout 30000 test/computer/shell-required-isolation-foreground.test.ts`, expect 2 pass. Mutation: in
  `packages/engine/src/tool/shell.ts` move `yield* beforeSpawn` below `const handle = yield* spawner.spawn(command)`
  in `run`, expect both cases red. sha256 of `tool/shell.ts` after restore: owed (expected `22fe6de2…663e`, above).
- 27, `test/fixture/native-shell-ci/policy.test.ts`, case "the owned refusal round and the one-signaler spy are part
  of every baseline cell". Red-before: restore `test/fixture/native-shell-engine.ts` and
  `test/fixture/native-shell-host.ts` from origin/main (keep the payload), run
  `bun test --timeout 30000 test/fixture/native-shell-ci/policy.test.ts`, expect that case red at the observer case
  list. Green: the same on the branch, 12 pass (the 11 existing cases unchanged). Mutation: in
  `native-shell-engine.ts` change `if (!(pid > 0)) groupSignals.push(pid)` to `if (pid < -1) groupSignals.push(pid)`,
  expect the case red. sha256 of `native-shell-engine.ts` after restore: owed (branch value
  `4d82620290d71910b9bb0c917ee739f432882acb2915f7cb6b580ded5aef24b6`).
- `test/no-personal-paths.test.ts` from the repository root (this file and the three lane docs changed).
- After the push: the CI shards, the eight-cell dispatch above and its records, a non-draft pull request, S10-4 after
  merge.

## Lane pointers to fold back

Updated 2026-11-25 for the cl- branches: `hands-current-state.md` is edited by `cl-hands-records`, and
`v2-handoff.md` and `v2-integration.md` by `cl-v2-records`, so the pointers below wait for those branches to merge.

- `docs/vector/build/hands-current-state.md`, "Open for the spawn test lanes" (`:41`): S6-5's foreground-shell half
  is now proved (this branch); the POSIX background half stays open. That file belongs to `cl-hands-records`.
- `docs/vector/build/v2-handoff.md` and `v2-integration.md` (`cl-v2-records`): S6-5's foreground-shell half is
  added.
- `hosted-engine-agent`'s §6 Q3 addendum is folded back after both branches merge (branch correction); not written
  here.
- `v2-handoff.md` and `v2-integration.md` (`cl-v2-records`): item 27 now has the §6 Q2 ruling, the native `owned`
  round and the S10-1 spy; the engine sandbox `/proc` design is an owner decision for after v2 (three options above);
  the eight-cell dispatch and the run on main are owed.
- `v2-handoff.md` (about :111, "Its real-machine qualification is a shipping gate") and `v2-integration.md` step 10
  ("Needs its qualification matrix"), for `cl-v2-records`: by the 25 November lead ruling native isolation is not a v2
  gate and ships off; its qualification is not a v2 shipping gate.
