# native-isolation-qual: 27 NATIVE-QUAL and S6-5-foreground-shell

Branch `native-isolation-qual`, cut from origin/main `ab4b352d4` (#85) on 2026-11-23. The S6-5 commit was first
drafted on 22 November on `edbc4a8c3` under a mistyped bot address; it was re-created on the new base with
`git cherry-pick --no-commit` and committed with the required identity (no amend, no rebase; the first draft was
never pushed). `packages/engine/src/tool/shell.ts` and every other file cited below are byte-identical between the two
bases, so the line references hold. Draft PR: no. `FLOOR` stays false,
`native-shell.yml` stays dispatch-only, and nothing here activates native isolation. This file replaces the
`shell-foreground-isolation-order.md` entry the copied S6-5 spec named.

Files changed:

- (new) `packages/engine/test/computer/shell-required-isolation-foreground.test.ts`
- `docs/vector/build/v2-spawn-review.md` (S6-5 row, the "Owed" bullet, a dated addendum)
- this file

No production source, workflow, fixture or generated file changed.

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

## Lane pointers to fold back

- `docs/vector/build/hands-current-state.md`, "Open for the spawn test lanes" (`:41`): S6-5's foreground-shell half
  is added (this branch); the POSIX background half stays open. That file belongs to `hands-ci-records`.
- `docs/vector/build/v2-handoff.md` and `v2-integration.md` (`v2-docs-foldback`): S6-5's foreground-shell half is
  added.
- `hosted-engine-agent`'s §6 Q3 addendum is folded back after both branches merge (branch correction); not written
  here.
