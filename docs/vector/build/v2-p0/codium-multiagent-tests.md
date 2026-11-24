# codium-multiagent-tests: multi-agent and Codium coverage, and a test runner that stops timed-out bodies

Branch `codium-multiagent-tests`, cut from origin/main `ab4b352d4` (#85). No feature flag changes: MODEL_PLANS_ENABLED,
VECTOR_EXPERIMENTAL_CONNECT, VECTOR_EVERYWHERE_ENABLED, VECTOR_GITHUB_BRAIN_ENABLED, VECTOR_WORKSPACES_ENABLED,
VECTOR_SHIP_DESK, native isolation and Hands stay off. Every test uses fakes only (the engine's fake model server, the
app's mocked engine, the Codium store and Stripe fakes); nothing reaches an external host.

Four items, all P2, one commit each:

1. interrupt-other-conversation-test
2. multiagent-test-gaps (real SIGINT, Open output, reload mid-queue)
3. isolation-git-calls-harness, the harness half (the isolation.ts half stays blocked by #73)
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

## 2026-11-23, multiagent-test-gaps: a real Ctrl+C, Open output's path check, and a reload mid-queue

The merge plan's "Not covered by automated tests" bullets (`multiagent-merge-plan.md`) named three gaps. Each now has a
test, and Open output also gets the path check it lacked. The merge plan has a dated pointer under those bullets.

### A real Ctrl+C on `vector run`

**The gap.** Main's one real-signal case, run-process.test.ts "SIGINT interrupts an active non-interactive run without
leaking the process", runs with piped output. `handlesInterrupt` (`src/cli/cmd/run/interrupt.ts`) needs a terminal, so
there the CLI never handles the press; the case only checks a non-zero exit within 30 s. The interrupt rules
(interrupt.ts): without `--attach` the engine runs in the CLI's process and every press stops everything and exits 130;
with `--attach` the first press stops the main turn and says which helpers keep running (`helpersLeftMessage`), and a
second press within 5 s (`INTERRUPT_WINDOW_MS`) stops them too and exits 130 (`INTERRUPT_EXIT_CODE`).

**Lead ruling (from the spec, built as written).** A new `packages/engine/test/cli/run/run-sigint.test.ts` runs the CLI
under Bun 1.3.14's pseudo-terminal (`Bun.spawn({ terminal })`) and sends a real `SIGINT` with `proc.kill("SIGINT")`.
`packages/engine/test/lib/cli-process.ts` is not edited: the test takes `withCliFixture` and `testModelID` from it,
repeats its 13-line isolated environment (HOME, XDG folders, the inline provider config, VECTOR_PURE and the rest) and
spawns `bun run --conditions=browser src/index.ts` itself, as `startRun` does. The pseudo-terminal exists only on POSIX,
so both cases are skipped on Windows with `process.platform === "win32" ? it.live.skip : it.live`, the form
github.agent-codium.test.ts uses for its POSIX-only case. This is a new test, so it loosens nothing.

**Tests.**

- (a) "one real Ctrl+C on an in-process run at a terminal stops everything, exits 130 and leaves no child running". The
  fake model first asks for a background `bash` command, `sleep 300`, then never answers again. Once the command's
  result reaches the model, the test lists the CLI's process tree with `ps -A -o pid= -o ppid= -o command=` and checks
  that `sleep 300` is in it. One SIGINT must end the CLI by its own handler within 15 s: exit code 130 and no signal.
  Every process that was in the tree must be gone within 5 s of that exit. A process left over is killed by the test
  before it fails, so a failing run leaves nothing behind.
- (b) "with --attach, a first real Ctrl+C stops the main turn and names the running helper, and a second exits 130". A
  real `vector serve` on 127.0.0.1 (the fixture's `vector.serve`) talks to the same fake model. The main agent starts one
  background helper (`task` with `background: true`, `--size thorough` as run-process.test.ts's helper cases use), and
  both the helper's request and the main turn after it hang. The first SIGINT must print `helpersLeftMessage(1)` within
  4 s while the CLI keeps running; a second, inside the 5 s window, must end it with exit code 130 and no signal.

Both cases have a 60 s deadline, as run-process.test.ts's attach cases do, and bound each wait inside it. Case (b) was
reachable with fakes only, so the item is not partial on that account; if the runner finds otherwise, case (b) goes back
to the merge plan as open and the item is reported partial.

**Red before.** Coverage addition; the mutation is the proof.

**Mutation (to run).** In interrupt.ts `watchInterrupts`, make `handler` return at once (`const handler = () => {}`).
Both cases must fail: (a) with "the run kept running after one Ctrl+C", (b) with "the first Ctrl+C never said the helper
keeps running". Restore and compare the sha256.

**Proof.** Pending the Bun turn: `bun test --timeout 30000 test/cli/run/run-sigint.test.ts` from `packages/engine`, then
the same once more for flakiness.

### Open output opens only the engine's own log folder

**The bug.** `canOpenOutput` and `openOutput` in `packages/app/src/features/background-tasks/background-tasks.ts`
opened `outputFolder(shell.outputPath)` for any `outputPath` the server sent, so a desktop connected to a local engine
would open whatever folder that path named. The engine writes each command's log to `<data>/tool-output/shell-<id>.log`
(`ShellJobs.outputPath`, engine `src/task/shells.ts`; `Truncate.DIR` is the data folder's `tool-output`).

**Lead ruling (from the spec, built as written).** A new exported pure helper, `shellOutputFolder(shell)`, gives the
folder to open, or undefined. It opens only an absolute path (POSIX `/`, a Windows drive or a `\\` share) whose base
name is exactly `shell-${shell.id}.log`, whose parent folder is named `tool-output`, and that has no `.` or `..`
segment; either separator is read. `canOpenOutput` is true only when the helper gives a folder (and, as before, the
desktop can open paths and the server is local), and `openOutput` opens the helper's folder, so the check and the path
opened cannot drift apart. The absolute-path requirement is stricter than the ruling's wording; the engine only ever
sends an absolute path, and a relative one names nothing on this computer by itself. Existing exports, `outputFolder`
included, and the `BackgroundTasks` type keep their signatures (connect-app's pane uses them). Desktop `ipc.ts` and
`background-tasks-pane.tsx` are not edited.

**Test.** New `packages/app/src/features/background-tasks/open-output.test.ts` (the app's unit runner finds every
`*.test.ts` under `src`):

- accepted: a POSIX path, a Windows path with backslashes, and one with forward slashes (the same folder `outputFolder`
  gives);
- refused: another command's log, a different extension, `..` segments (POSIX and Windows), a `.` segment, a folder
  other than tool-output (a home folder, a nested folder under tool-output, `tool-output-old`), a relative path, and no
  or an empty `outputPath`.

**Red before (to run).** Put main's `background-tasks.ts` back: the test file fails to load, since `shellOutputFolder`
does not exist there.

**Mutation (to run).** In `shellOutputFolder`, drop the two checks after the `..` test (return `outputFolder(path)` once
the path is absolute): the "another command's log" and "outside a tool-output folder" cases must fail. Restore and
compare the sha256.

**Proof.** Pending the Bun turn: `bun test --preload ./happydom.ts src/features/background-tasks/open-output.test.ts`
from `packages/app` (the app's own runner, `scripts/test-unit.mjs`, uses the same preload).

### A reload while a queued message is being sent

**The gap.** No spec reloaded during a queued send; followup-steer-queue.spec.ts only checks that the send carries the
claimed message ID. The drainer (`packages/app/src/features/followup/followup-queue.tsx`, `deliver`) claims an ID before
it sends and, for an item that still holds a claim (a reload, a crash, a failure), first asks the engine whether it has
that message (`GET /session/:id/message/:messageID`) and drops the item if so. The send carries the claimed ID
(`prompt-input/submit.ts`, the `messageID` passed to `promptAsync`).

**Test.** New `packages/app/e2e/regression/followup-reload-queue.spec.ts`, "a reload while a queued message is being
sent sends each queued message once, and the queue drains". With Follow-ups set to Queue and the root mid-turn, it queues
two messages. The spec answers `prompt_async` itself and records each body: the first send reaches the "engine" (its
message ID is recorded as taken) but gets no answer before the page reloads; later sends are answered at once. It also
answers `GET /session/:id/message/:messageID`: found for a taken ID, 404 otherwise. The turn ends, the first message
goes out and is held, the page reloads, and then:

- the reloaded page asked for the first message's claimed ID;
- exactly two sends went out in all, each queued text exactly once, the second with a new ID;
- the dock is empty.

The spec reuses `setup` and the event stream from `e2e/utils/multiagent.ts` and changes no shared fixture.

**Red before.** Coverage addition; the mutations are the proof.

**Mutations (to run, each temporary).**

- In followup-queue.tsx `deliver`, skip the delivered check for a claimed item (resend it under its claim): the first
  text goes out twice and the spec fails.
- In submit.ts, ignore the claimed ID (`const messageID = Identifier.ascending("message")`): the engine never took the
  claimed ID, the reloaded page sends the first text again, and the spec fails. submit.ts is not in #73, but
  submit.test.ts is: it is not touched.

**Proof.** Pending the e2e run: `bunx playwright test e2e/regression/followup-reload-queue.spec.ts` from `packages/app`.

**Typecheck gap.** `packages/app/e2e/tsconfig.json` lists its files one by one (no glob) and is in #73's diff, so the new
specs are not typechecked until it lists them; Playwright still runs them (`testDir: "./e2e"`). This goes under "Lane
pointers to fold back" below.

## 2026-11-23, isolation-git-calls-harness (harness half): the test runner stops a body Bun has timed out

**The problem.** `packages/engine/test/lib/effect.ts` ran each test body (`isolatedRun`, `sharedRun`) with a bare
`Effect.runPromise` and no abort signal. When Bun times a test out it moves on and kills the test's child processes, but
the body keeps running into later tests and reports its failure "between tests" (multiagent-parity-deviations.md, SE-4:
the CI12 continuation and finding (a); the SE-4 follow-up line now has a dated pointer here). Core's
`packages/core/test/lib/effect.ts` has the same runner.

**Correction to the spec.** Bun does not read a timeout from bunfig.toml (engine bunfig.toml says so). The default
deadline is the `--timeout 30000` flag in each package's `test` script and in CI (test.yml), and Bun's own 5000 ms when
no flag is given.

**Lead ruling (built as written).** Abort at the test's explicit timeout (the `opts` number or `{ timeout }`), never
earlier. For a test without one, abort at the run's `--timeout` only when this process's arguments carry it; otherwise
the body runs exactly as before. Bun's 5000 ms default is never assumed, since a run started with `--timeout 30000`
would then cut its tests at 5000 ms.

**The change (both files, the same shape).**

- `cliTimeout(argv)`: the run's `--timeout` from process arguments, `--timeout 30000` or `--timeout=30000`, or
  undefined.
- `testTimeout(opts, argv = process.argv)`: the test's own timeout when it has one (a non-positive or infinite one counts
  as none), else `cliTimeout(argv)`.
- `runTest(value, layer, opts, run?)`: when a deadline is known, runs the body with an `AbortController` whose `abort()`
  fires at that deadline (`Effect.runPromise(effect, { signal })` interrupts the body's fiber, so its finalizers run and
  the processes its scopes own are stopped) and clears the timer when the body ends; with no deadline it runs the body as
  before (`Effect.runPromise(effect)`, no options).
- The runners take an optional signal, and every helper (`effect`, `live` and, in the engine, `instance`, each with
  `.only` and `.skip`) calls `runTest` with the same options it passes to Bun's `test`. The timer starts inside the test
  callback, after Bun's own timer, so the abort can only come at Bun's deadline or a moment after it.
- Unchanged: `cliIt.concurrent` (it runs its own `Effect.runPromise`), every deadline, and `awaitWithTimeout` and
  `pollWithTimeout`.

**Tests.** New `packages/engine/test/lib/effect-timeout.test.ts` and `packages/core/test/lib/effect-timeout.test.ts`
(core's own red-before test), each calling the exported `runTest` directly:

- a body that never ends (`Effect.never` with `Effect.onInterrupt`) and a 50 ms deadline is interrupted, its finalizer
  runs, and the run settles as interrupted (bounded by a 2 s race, so a missing abort fails fast);
- the same with `{ timeout: 50 }`;
- a 400 ms deadline is not hit at 100 ms, then is;
- a body that ends in time keeps its value;
- `cliTimeout` and `testTimeout`: both spellings, a bare `--timeout`, a test's own timeout winning, and no deadline at
  all when neither is known.

**Red before (to run).** Put main's `test/lib/effect.ts` back in each package: each new test file fails to load
(`runTest`, `testTimeout` and `cliTimeout` do not exist there).

**Mutation (to run, in each package).** In `runTest`, call `run(value, layer)` without the signal: the three
interruption cases must fail (the race answers "running"). Restore and compare the sha256.

**Default deadline: still open until one Bun run confirms it.** Whether a test process started by `bun test --timeout
30000` sees the flag in `process.argv` has not been checked; the drafter did not hold the Bun turn. The runner checks it
once (for example, a throwaway `console.log(process.argv)` in a test file, never committed). If the flag is there, tests
without their own timeout are interrupted at 30 s, the same deadline Bun uses. If it is not, `cliTimeout` finds nothing
and those tests keep today's behaviour; the default-deadline case then stays open and is recorded here. Either way no
test is ever cut before Bun's own deadline.

**Proof.** Pending the Bun turn: the two new files, then the full engine lanes on CI (the runner change touches every
engine and core test): `bun test --timeout 30000 test/lib/effect-timeout.test.ts` from `packages/engine` and from
`packages/core`, then `task-manage.test.ts` and `run-process.test.ts` in the engine as the heaviest users of explicit
deadlines.

**Risk.** A body that Bun has timed out is now interrupted, so a failure that used to be reported "between tests" in
the next test now ends inside the timed-out test. That is the point of the change, but it can surface latent interrupts
in other engine tests; read such a failure before blaming the runner.

**Still blocked.** The isolation half (fewer `git` calls in `packages/engine/src/task/isolation.ts`: one verify per
operation, `rev-parse` cached per isolation) waits for #73, whose diff includes that file.
