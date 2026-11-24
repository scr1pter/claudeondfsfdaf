# cl-multiagent-tests: multi-agent and Codium coverage, and a test runner that stops timed-out bodies

Branch `cl-multiagent-tests`, cut from origin/main `c89a69bd1` (#152). It is assembled from the unpushed drafts of the
local branch `codium-multiagent-tests` (cut from origin/main `ab4b352d4`, #85), whose entry this one replaces; the
section "2026-11-25: assembled on cl-multiagent-tests" at the end says what changed. No feature flag changes:
MODEL_PLANS_ENABLED, VECTOR_EXPERIMENTAL_CONNECT, VECTOR_EVERYWHERE_ENABLED, VECTOR_GITHUB_BRAIN_ENABLED,
VECTOR_WORKSPACES_ENABLED, VECTOR_SHIP_DESK, native isolation and Hands stay off. Every test uses fakes only (the
engine's fake model server, the app's mocked engine, the Codium store and Stripe fakes); nothing reaches an external
host.

Four items, all P2, one commit each:

1. interrupt-other-conversation-test
2. multiagent-test-gaps (real SIGINT and reload mid-queue; Open output was dropped on 2026-11-25, see its section)
3. isolation-git-calls-harness, the harness half (the isolation.ts half is Codex's open #139)
4. codium-test-gaps, the part still open (the Second opinion toggle e2e and the erased-account contract case)

Dropped before the build (refresh of 2026-11-23): the session-to-judge engine test and the A35 notes pointer. Codex's
PR #89 (`codium-judge-tests`) covers both: its two `codium-auto.test.ts` cases drive `SessionPrompt.prompt` through the
judge gate with Second opinion on and off, and it adds "Completion judge integration (22 Nov 2026)" to
`codium-a35-second-opinion-notes.md`, which #87 also touches. This branch does not edit that file.

**How this was built.** The drafter did not hold the Bun turn, so no test, typecheck or mutation has run yet. Every
import, type and signature was checked against its source. Each section below says which test proves the change, which
source files to put back to see it fail, and which mutation to run. The runner records the red run, the green runs and
each mutation with its sha256 after the restore under "Proof" in each section.

## 2026-11-23, interrupt-other-conversation-test: Stop including helpers spares another conversation

**The gap.** Every `interrupt` case in `packages/engine/test/tool/task-manage.test.ts` used a single root, so nothing
proved that "Stop including helpers" in one conversation leaves a second conversation's helpers, jobs and background
commands running. `TaskManager.interrupt` (`packages/engine/src/task/manager.ts`, `interrupt`, with `helpersOf` above
it) sweeps `halt({ sessionID, all: true, helpers: true })`, then the session's own background commands, then the
terminals of `helpersOf(session.id)`. Test only; no product change.

**Test.** `task-manage.test.ts`, "interrupt with helpers leaves another conversation's helpers, jobs and background
commands running", right after "interrupt with helpers stops live descendants, dependents and workflow runs, and records
who stopped them". Two roots, A and B. Each has a running helper, that helper's own running helper, a background job for
each (`jobs.start({ id, type: "task", run: Effect.never })`) and one background command (`shells.start` with the file's
`sleeper()`, as the existing background-command interrupt case does). It interrupts A with `helpers: true` and a `cancel`
that records every session it is asked to cancel. It expects:

- A: the result's tasks are exactly A's helper and grandchild, `shells: 1`, A's root is cancelled first and both
  helpers after it, both jobs are cancelled, both lifecycles are `cancelled` with `stop.by: "user"`, and A's command is
  stopped;
- B: no cancel names B's root or helpers, both of B's jobs are still `running`, both lifecycles are still `running` with
  no `stop`, and B's command is still running.

The case stops B's jobs and command at the end. It keeps the file's default deadline.

**Red before.** This is a coverage addition: the code it covers is correct on main, so the case passes there. The proof
is the mutation.

**Mutation (to run).** In `manager.ts` `interrupt`, right after the `halt(...)` call in the sweep loop, add a sweep over
every running task job:
`yield* Effect.forEach((yield* jobs.list()).filter((job) => job.type === "task" && job.status === "running"), (job) => jobs.cancel(job.id), { discard: true })`.
The new case must fail on B's jobs (`cancelled`, expected `running`), and the existing single-root cases must still pass.
Restore and compare the sha256.

**Proof.** Pending the Bun turn: `bun test --timeout 30000 test/tool/task-manage.test.ts` from `packages/engine`.
