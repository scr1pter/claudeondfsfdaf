# cl-multiagent-tests: multi-agent and Codium coverage, and a test runner that stops timed-out bodies

Branch `cl-multiagent-tests`, cut from origin/main `c89a69bd1` (#152). It is assembled from the unpushed drafts of the
local branch `codium-multiagent-tests` (cut from origin/main `ab4b352d4`, #85), whose entry this one replaces; the
section "2026-11-25: assembled on cl-multiagent-tests" at the end says what changed. No feature flag changes:
MODEL_PLANS_ENABLED, VECTOR_EXPERIMENTAL_CONNECT, VECTOR_EVERYWHERE_ENABLED, VECTOR_GITHUB_BRAIN_ENABLED,
VECTOR_WORKSPACES_ENABLED, VECTOR_SHIP_DESK, native isolation and Hands stay off. Every test uses fakes only (the
engine's fake model server, the app's mocked engine, the Codium store and Stripe fakes); nothing reaches an external
host.

Four items, all P2, one commit each, plus one commit that adds the two new e2e specs to the e2e typecheck and one that
assembles this entry:

1. interrupt-other-conversation-test
2. multiagent-test-gaps (real SIGINT and reload mid-queue; Open output was dropped on 2026-11-25, see its section)
3. isolation-git-calls-harness, the harness half (the isolation.ts half is Codex's open #139)
4. codium-test-gaps, the part still open (the Second opinion toggle e2e and the erased-account contract case)

Dropped before the build (refresh of 2026-11-23): the session-to-judge engine test and the A35 notes pointer. Codex's
PR #89 (`codium-judge-tests`, merged) covers both: its two `codium-auto.test.ts` cases drive `SessionPrompt.prompt`
through the judge gate with Second opinion on and off, and it adds "Completion judge integration (22 Nov 2026)" to
`codium-a35-second-opinion-notes.md`. This branch does not edit that file; the Second opinion spec's pointer for it is
under "Lane pointers to fold back".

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

## 2026-11-23, multiagent-test-gaps: a real Ctrl+C and a reload mid-queue

The merge plan's "Not covered by automated tests" bullets (`multiagent-merge-plan.md`) named three gaps. The real Ctrl+C
and the reload mid-queue now have tests; Open output's test is Codex's #146 (dropped here on 2026-11-25, see its
section). The merge plan has a dated pointer under those bullets.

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
snapshot.test.ts uses for its POSIX-only cases (`nonWindowsIt`). This is a new test, so it loosens nothing. (2026-11-25:
the test's `lastUserText` and `hasTool` helpers now read the model request exactly as run-process.test.ts's do, through
an `isRecord` guard, so the file follows a form that already typechecks.)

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

**Dropped 2026-11-25: Open output's test is Codex's open #146, and the path guard goes beyond the item.** The draft
added a pure `shellOutputFolder(shell)` helper to `packages/app/src/features/background-tasks/background-tasks.ts`
(open only `tool-output/shell-<id>.log`'s folder, either separator, no `.` or `..` segment) and a new
`open-output.test.ts` beside it. Codex's #146 (`test-task-output`, `packages/app/test-browser/background-tasks.test.ts`)
covers the item, opening a completed command's log folder through the real board and a fake desktop bridge, so both
files are left out of this branch (`background-tasks.ts` is unchanged from main and `open-output.test.ts` is not added);
the follow-up draft commit `ba4725c10`, which only edited `open-output.test.ts`, is not picked.

**Lead ruling (2026-11-25).** The path guard is dropped: it is a behaviour change beyond a test-gap item, and #146 owns
Open output's test. It can be revisited separately if wanted; the draft's design is kept in the local commit
`2986aeb30` on the never-pushed `codium-multiagent-tests` branch.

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
  claimed ID, the reloaded page sends the first text again, and the spec fails. The edit is temporary and never
  committed, and submit.test.ts is not touched.

**Proof.** Pending the e2e run: `bunx playwright test e2e/regression/followup-reload-queue.spec.ts` from `packages/app`.

**Typecheck (2026-11-25).** `packages/app/e2e/tsconfig.json` lists its files one by one (no glob), so a spec it does not
name is not typechecked, although Playwright still runs it (`testDir: "./e2e"`). The draft could not list the new specs
because the file was in #73's diff; #73 has merged, so this branch adds `regression/followup-reload-queue.spec.ts` (after
`followup-steer-queue.spec.ts`) and `regression/codium-second-opinion.spec.ts` (after `codium-vault-sections.spec.ts`)
to its `include` list in a commit of their own. Lead ruling (2026-11-25): the two new specs join the explicit include
list. Owed: `bun run typecheck:e2e` from `packages/app` (it runs `tsgo -p e2e/tsconfig.json`).

## 2026-11-23, isolation-git-calls-harness (harness half): the test runner stops a body Bun has timed out

**The problem.** `packages/engine/test/lib/effect.ts` ran each test body (`isolatedRun`, `sharedRun`) with a bare
`Effect.runPromise` and no abort signal. When Bun times a test out it moves on and kills the test's child processes, but
the body keeps running into later tests and reports its failure "between tests" (multiagent-parity-deviations.md, SE-4:
the CI12 continuation and finding (a); the SE-4 follow-up line now has a dated pointer to this entry). Core's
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

**Known limits (2026-11-25).**

- A test file that calls Bun's `setDefaultTimeout` would give its tests a deadline `runTest` cannot see; none in the
  engine or core does today (`git grep setDefaultTimeout` finds nothing). One that is added later must pass its tests'
  timeout explicitly, or `runTest` would abort them at the run's `--timeout`.
- In `sharedRun`, an interrupted body's own scope closes (its finalizers run), but the layer scope built through the
  shared memo map is closed only when the body ends normally, as before: the change adds the interruption and nothing
  else, so the shared layer is left exactly as a timed-out test leaves it on main.

**The isolation half is Codex's (2026-11-25).** Fewer `git` calls in `packages/engine/src/task/isolation.ts` (one
verify per operation, `rev-parse` cached per isolation) is Codex's open #139 (`batch-task-git`, "batch task worktree
metadata reads"), whose diff is that file. This branch does not touch it.

## 2026-11-23, codium-test-gaps (part): the Second opinion toggle e2e and the erased-account contract case

### The Second opinion toggle in Settings > General

**The gap.** No browser spec covered the Second opinion row (WP A35). `packages/app/src/components/settings-v2/general.tsx`
shows it inside `<Show when={settings.general.llmJudge()}>` and then `<Show when={secondOpinionOffered(codiumPlan())}>`;
`secondOpinionOffered` (second-opinion-model.ts) needs `signedIn && !error && entitlements.secondOpinion === true`, and
`codiumPlan` reads `platform.vectorAccount.codium()`, the desktop's account bridge. Only the unit test
second-opinion-model.test.ts existed.

**What stood in the way, and the ruling.** The web build has no account bridge (`entry.tsx`'s platform has no
`vectorAccount`, and its only e2e hook is the fake computer), and the existing stand-in bridge,
`e2e/fixtures/account-settings.jsx`, renders Settings > Account alone, without the providers General needs (server sync,
global state, the shell picker). Ruling (safest that fully closes it, test-only): a new fixture page,
`packages/app/e2e/fixtures/second-opinion.html` and `.jsx`, renders the web App itself (`AppBaseProviders` and
`AppInterface`, as `entry.tsx` does, with the default router) with a web platform plus a stand-in bridge whose Codium
status `?plan=` picks: `signed-out`, `error` (a failed read that still names the perk), `absent` (a plan without
entitlements), `off` (`secondOpinion: false`) or `on` (`secondOpinion: true`). `?server=` is the mocked engine and
`?path=` the route it opens (the page moves there with `history.replaceState` before the App starts). It counts status
reads on `window.secondOpinionFixture`. These two files are outside the spec's file list; no open PR and no other wave-B
branch names them, and the e2e build picks up every fixture HTML on its own (`e2e/vite.config.ts`). MODEL_PLANS_ENABLED
stays off and nothing reaches vectordev.ai: the bridge answers from objects in the page. The e2e `setup` from
`e2e/utils/multiagent.ts` mocks the engine and turns LLM-as-a-judge on (`settings: { llmJudge: true }`), so the rows
under it show.

**Tests.** New `packages/app/e2e/regression/codium-second-opinion.spec.ts`:

- "the web build, which has no account bridge, never offers Second opinion": the real web App; Settings > General shows
  "Tasks the judge checks" and no Second opinion row.
- "Second opinion stays hidden when the plan status is signed-out / error / absent / off": the fixture; after General's
  own status read has landed (the read count rises once General opens) and 500 ms more, no row.
- "Second opinion shows when the plan includes it, is off by default, and its toggle is saved": the fixture with `on`;
  the row shows unchecked, a click checks it, `settings.v3` then holds `general.secondOpinion: true` (with
  `llmJudge: true`), and closing and opening Settings again shows it checked.

**Red before.** Coverage addition; the mutation is the proof.

**Mutation (to run).** In general.tsx, drop the `<Show when={secondOpinionOffered(codiumPlan())}>` guard (keep its
`ToggleRow`): the web-build case and all four hidden cases must fail. Restore and compare the sha256.

**Proof.** Pending the e2e run: `bunx playwright test e2e/regression/codium-second-opinion.spec.ts` from `packages/app`.
This is the riskiest file of the branch to have drafted without a run (a whole App in a fixture page); if the fixture
needs a provider or a mocked route the drafter did not foresee, the fix stays inside the fixture or the spec.

**Typecheck (2026-11-25).** As for the reload spec: this branch adds the spec to `e2e/tsconfig.json`'s `include` list
(see the reload spec's section). The fixture is plain JSX and is not typechecked by design, as the other fixtures are
not.

### The erased-account contract case

**The gap.** `packages/web/test/cloud-agents-entitlement-contract.test.ts` had no case for an account that deletion
(WP A57) erased.

**Test.** "an erased account has no allowance, and its run tokens are refused", in the "A59 through Codex's seam"
block. It seeds an active Max snapshot with the file's `seed`, checks that Codex's seam answers an active allowance and
that the account's tokens are not revoked, then sets the tombstone (`markAccountDeleting`) and runs deletion through its
own runner, `finishAccountDeletion` (`api/_lib/codium-erase.ts`). The token revocation (`revokeAccountTokens`), the
close (reconcile under the tombstone) and the billing step run as they do in production, against the Codium store and
Stripe fakes. The erase parts are the account's own Codium records and the key sweep (`ERASE_PARTS` filtered to
`codium` and `keys`), the parts that remove the snapshot; the workspace host's close, the usage counts and the identity
are stubbed. It then expects:

- the deletion answers `{ state: "deleted", tokens: "revoked", usage: "deleted" }` and the snapshot key is gone;
- every enabled source Codex's seam serves answers `{ active: false, reason: "closing" }`, and reading it writes no
  snapshot back;
- `requireUnrevokedAccount` refuses the account with 401 `CLI_TOKEN_INVALID`. That is the account revocation key
  (`vector:cli-revoked:<account>`) the run-token check reads in the same store read as a run's state
  (`api/_lib/cloud-agents-run-token.ts`, `requireLive` and `revokedKey`), so every run token of the account is refused.

**Finding, for the lead (test-only here; nothing changed in api/).** The spec expected `cloudAgentRevokedBefore` to
answer a mark at or after the erase time. Deletion never writes that mark: `runs:revoked-before:<account>` is raised
only by the `github-runs` provisioner from a snapshot's `revokedBefore` (`api/_lib/codium-provisioners.ts`), which
`buildSnapshot` sets only when an account becomes frozen (`api/_lib/codium-snapshot.ts`); the closing snapshot keeps
the previous value. An erased account's run tokens are still refused, through the account revocation key above, which
deletion writes first and each follow-up pass writes again. So the case asserts that contract and does not assert the
mark. If the lead wants the seam itself to answer for erased accounts too, the change belongs in `codium-erase.ts` (raise
the mark during `finishAccountDeletion`) on a separate branch, with this case extended.

**Red before.** Coverage addition; the mutation is the proof.

**Mutations (to run, each temporary).**

- In `api/_lib/codium-cloud-agents.ts` `cloudAgentView`, drop the `snapshot.reason === "closing"` line: the erased
  account then answers `reason: "none"` and the case fails.
- In `finishAccountDeletion`, pass a `revoke` that answers true without writing (`revoke: async () => true` in the
  case's options is the quickest form): `requireUnrevokedAccount` resolves and the case fails.

Restore and compare the sha256 each time.

**Proof.** Pending the Bun turn: `bun test --timeout 30000 test/cloud-agents-entitlement-contract.test.ts` from
`packages/web`. If the case fails against main's api/, record it here and report it; do not change api/ on this branch.

## Lane pointers to fold back (later item wave-b-lane-pointers)

- `docs/vector/build/codium-a35-second-opinion-notes.md`: "no browser spec covers the Second opinion toggle" is closed by
  `packages/app/e2e/regression/codium-second-opinion.spec.ts` and the `second-opinion` fixture page (branch
  `cl-multiagent-tests`).
- `docs/vector/build/codium-multiagent-integration.md` (branch `cl-v2-records` edits it): the multi-agent and Codium test
  gaps closed here: Stop including helpers spares another conversation (task-manage.test.ts), a real Ctrl+C on
  `vector run` (run-sigint.test.ts, POSIX), a reload mid-queue (followup-reload-queue.spec.ts), the Second opinion
  toggle (codium-second-opinion.spec.ts), the erased-account contract case, and the engine's and core's test runners
  interrupting a timed-out body (effect-timeout.test.ts).
- Codium deviations or the A57 notes (`codium-a57-account-deletion-notes.md`): the erased-account finding above
  (deletion writes no `runs:revoked-before` mark; run tokens are refused through the account revocation key).
- Done on this branch, no longer a pointer: the e2e `include` list (`packages/app/e2e/tsconfig.json`) now names both new
  specs.

## Still open after this branch

- The isolation half of isolation-git-calls-harness: Codex's open #139 (`packages/engine/src/task/isolation.ts`).
- The default-deadline case of the runner change, until one Bun run shows whether `process.argv` carries `--timeout`.
- Open output: the board-level test is Codex's open #146. The desktop's IPC handler behind it
  (`packages/desktop/src/main/ipc.ts`) and the app-side path guard (dropped here, see its section) have no test of
  their own.
- The erased-account finding (no `runs:revoked-before` mark at deletion), if the lead wants the seam itself to answer
  for erased accounts: a separate branch in `api/_lib/codium-erase.ts`.
- Every proof above, until the runner holds the Bun turn.

## 2026-11-25: assembled on cl-multiagent-tests

**Base and picks.** Cut from origin/main `c89a69bd1` (#152). Main moved on to `dbeb06661` (#169, #117) while this was
assembled; neither touches a file of this branch or a source file its tests cover, so the branch was not brought up to
it. The draft commits of the never-pushed local branch `codium-multiagent-tests`, in order:

| Draft | Here | What |
| --- | --- | --- |
| `e8ca0ee8e` | `ecbef6d4d` | interrupt-other-conversation-test, whole |
| `2986aeb30` | `6d2671145` | multiagent-test-gaps, partial (below) |
| `57ae486bf` | `71da50a08` | isolation-git-calls-harness (harness half), whole; docs now name this branch and #139 |
| `6788e06a0` | `05edbfcf7` | codium-test-gaps (remainder), whole; only the entry was merged into this one |
| (new) | `ecbcd962b` | the two new specs join `packages/app/e2e/tsconfig.json`'s `include` list |
| `ba4725c10` | not picked | it only edited `open-output.test.ts`, which is not on this branch |

Commit `05edbfcf7`'s message names the draft as "7788e06a0" by a typing slip; the draft is `6788e06a0`. History is not
rewritten on these branches, so the correction is recorded here.

**Dropped hunks, and why.**

- From `2986aeb30`: the `shellOutputFolder` path guard in `packages/app/src/features/background-tasks/background-tasks.ts`
  and the new `open-output.test.ts` beside it. The guard is a behaviour change beyond a test-gap item, and Codex's open
  #146 (`test-task-output`) owns Open output's test.
- From `57ae486bf`: the "Still blocked ... waits for #73" paragraph and the deviations pointer's "#73" wording: #73 has
  merged and the isolation half is Codex's open #139.
- From the drafts' entry: its "Typecheck gap" paragraphs and the tsconfig fold-back pointer, which this branch now does
  itself.

**Lead rulings (2026-11-25).**

- Open output's path guard is dropped (beyond the item; #146 owns Open output's test); revisit separately if wanted.
- Harness: abort only at a deadline the runner really applies (the test's own timeout, or the run's `--timeout` when the
  process arguments carry it); never earlier, and Bun's 5000 ms default is never assumed.
- e2e tsconfig: the two new specs join the explicit include list.
- The erased-account case asserts the contract deletion keeps (closing allowance on every enabled source, tokens refused
  through the account revocation key) and does not assert a `runs:revoked-before` mark; the finding goes to the lead.

**Files.** Only the spec's list: `task-manage.test.ts`, the new `run-sigint.test.ts`, the new
`followup-reload-queue.spec.ts`, engine and core `test/lib/effect.ts` with their new `effect-timeout.test.ts`, the new
`codium-second-opinion.spec.ts` with its new `fixtures/second-opinion.html` and `.jsx`,
`cloud-agents-entitlement-contract.test.ts`, `packages/app/e2e/tsconfig.json`, `multiagent-merge-plan.md`,
`multiagent-parity-deviations.md` and this entry. No product source changes. Open-PR overlap was checked live on
2026-11-25 (`gh pr list --state open`, then `gh pr diff --name-only` for each of the 42 open PRs, #68 included): none of
these files is in any of them.

**Owner items.** None: no public claim, release, registration, purchase or production configuration change.

**Owed (to the Bun-turn holder), one file at a time:**

- interrupt-other-conversation-test: green: `bun test --timeout 30000 test/tool/task-manage.test.ts` from
  `packages/engine`; red-before: coverage addition, so the proof is the mutation in its section (the extra running-job
  sweep in `src/task/manager.ts` `interrupt`), expect the new case red on B's jobs; sha256 of `src/task/manager.ts`
  after restore: owed.
- run-sigint (POSIX): green: `bun test --timeout 30000 test/cli/run/run-sigint.test.ts` from `packages/engine`, twice;
  mutation: `watchInterrupts`' handler a no-op in `src/cli/cmd/run/interrupt.ts`, expect both cases red; sha256 of
  `src/cli/cmd/run/interrupt.ts` after restore: owed.
- reload mid-queue: `bunx playwright test e2e/regression/followup-reload-queue.spec.ts` from `packages/app` (or the e2e
  job in CI); mutations in its section (`followup-queue.tsx` `deliver`, `prompt-input/submit.ts`), expect red; sha256
  after restore: owed.
- harness: red-before: restore `test/lib/effect.ts` from origin/main, run `bun test --timeout 30000
  test/lib/effect-timeout.test.ts` from `packages/engine`, expect it red (the exports do not exist); green: the same on
  the branch; mutation: `runTest` calls `run(value, layer)` without the signal, expect the three interruption cases red;
  sha256 of `test/lib/effect.ts` after restore: owed. The same from `packages/core` for core's pair. Then the one-off
  `process.argv` check for the default-deadline case, and the full engine (Linux 8 and Windows 18 shards) and core runs
  in CI.
- Second opinion: `bunx playwright test e2e/regression/codium-second-opinion.spec.ts` from `packages/app`; mutation:
  drop the `<Show when={secondOpinionOffered(codiumPlan())}>` guard in `src/components/settings-v2/general.tsx`, expect
  the web-build case and the four hidden cases red; sha256 after restore: owed.
- erased account: `bun test --timeout 30000 test/cloud-agents-entitlement-contract.test.ts` from `packages/web`;
  mutations in its section (`cloudAgentView`'s closing line in `api/_lib/codium-cloud-agents.ts`; a `revoke` that
  writes nothing), expect the new case red; sha256 of `api/_lib/codium-cloud-agents.ts` after restore: owed. If the case
  fails on main's api/, record and report it; no api/ change on this branch.
- Typechecks: `bun run typecheck:e2e` from `packages/app`, and the engine, core and web typechecks.
- `bun test --timeout 30000 test/no-personal-paths.test.ts` from the repository root.
- Push, a non-draft PR, and its CI (test.yml's e2e job runs both new specs).
