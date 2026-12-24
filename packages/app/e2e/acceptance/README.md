# Acceptance suite

Drives the real Vector app in headless Chromium against a real engine. Models come only from a local scripted
OpenAI-compatible server, so nothing reaches a real provider, and every run starts from a fresh temporary HOME, XDG
folders and git project.

## Run

From `packages/app`:

```sh
bun run test:acceptance                                   # every spec
bun run test:acceptance smoke/prompt.spec.ts             # one spec
VECTOR_E2E_DESIGN=new bun run test:acceptance            # in the new design (e2e/utils/test.ts)
```

On the Vector agents' shared machine every bun workload goes through the serial lock, from `packages/app`:

```sh
/home/user/.tools/vector-serial bun run test:acceptance
```

In a cloud container the shell is root's. VectorScope's Git verifier refuses a root process, so the specs that need it
(`quality/vectorscope-local.spec.ts`) run as an ordinary user, through the lock as well:

```sh
e2e/acceptance/as-user.sh bun run test:acceptance quality/vectorscope-local.spec.ts
```

The suite is not part of CI. A first run takes a few minutes longer while Vite optimizes every dependency into
`node_modules/.vite-acceptance`; later runs reuse it.

- Reports: `e2e/playwright-report/acceptance`; traces, screenshots and videos of failures: `e2e/test-results/acceptance`.
- Engine, app and model server logs: `e2e/test-results/acceptance-harness/*.log`, kept until the next run starts.
  `engine.log` holds the engine's own log (it runs with `--print-logs`) with a `--- acceptance: started` and `ended` line
  around each test; `model.log` has one line per request the engine sent the model (time, kind, where the answer came
  from, session, the prompt and the reply) and a `reset` line naming each test as it starts.
- A failed test's report carries its part of `engine.log` and every request the engine sent the model during it, next to
  Playwright's trace, screenshot and video.
- `VECTOR_ACCEPTANCE_KEEP=1` keeps the temporary folder (HOME, XDG, projects) after the run and prints its path.
- One run at a time per checkout. A run started while another in the same checkout still runs stops at once and says
  so; a run stops whatever an earlier run that died without its teardown left behind.
- `VECTOR_ACCEPTANCE_CHROMIUM=/path/to/chrome` picks the browser. Without it the suite uses Playwright's own Chromium,
  or the newest headless shell in `PLAYWRIGHT_BROWSERS_PATH` when Playwright's revision is not installed.

## How it fits together

- `global-setup.ts` starts, on free loopback ports: `model-server.ts` (Bun), the engine (`serve` from packages/engine,
  as its dev script runs it) and the app (Vite with `vite.config.ts`). The engine's only provider is the scripted model;
  the model catalog is a copy of the engine's test fixture; update checks and downloads are off. The children get only
  PATH, the temporary HOME, XDG and TMPDIR folders and their own settings, never the shell's keys. A control server lets
  a spec restart the engine with other config. Teardown stops everything (see below) and removes the temporary folder.
  On Linux that folder is made in `/var/tmp`, not `/tmp`: the shell sandbox mounts an empty `/tmp` over the real one, so
  a HOME under it would not be the read-only HOME a user's sandboxed command sees.
- Loopback only. The children's `HTTP_PROXY`, `HTTPS_PROXY` and `ALL_PROXY` point at a closed loopback port, with
  `NO_PROXY` for `127.0.0.1` and `localhost`, and the browser gets the same proxy: Bun's fetch, npm and bun install,
  git and curl, whatever an agent runs, and the page all fail at once on anything else (a plugin or provider download, a
  remote MCP server, webfetch), instead of passing only where the internet is reachable. Git reads no system config
  (`GIT_CONFIG_NOSYSTEM`) and finds no repository above the temporary folder (`GIT_CEILING_DIRECTORIES`).
- The browsers, warm-up's and the tests', write their profiles and scratch files under the temporary folder's `tmp`
  (TMPDIR), so a run that dies leaves none in the system's.
- The app's Vite server runs with no file watcher and no HMR: the checkout may change while a run lasts (people and
  agents edit it, switch branches), and a page under test never reloads, nor the server restarts, because of it.
- Nothing runs in the checkout. Every child starts in the temporary HOME, so a request that names no directory opens
  that HOME, and the engine never opens, watches or writes the checkout or its shared git folder. Bun resolves a
  preload from the working directory, so the setup resolves the engine's `bunfig.toml` preloads from packages/engine
  and passes them by absolute path, and Bun never auto-installs (`--no-install`); a setting in that file other than
  `preload` stops the run until the harness passes it on. Vite runs by path with the app as its root.
- Teardown fails the run if the engine's log names a directory outside the temporary folder (a project it resolved, an
  instance it made, a folder it watched).
- The children run in process groups of their own, and each carries a mark in its environment:
  `VECTOR_ACCEPTANCE_PROCESS=<temporary folder>#<child>`. The engine passes its environment on to what it runs, and runs
  every shell command (an agent's background job too) in a process group of its own, which stopping the engine's group
  misses. So each engine stop (a restart, the teardown) also stops every process carrying the engine's mark, and the
  teardown every process carrying the run's or, on Linux, working inside the temporary folder (read from `/proc`; macOS
  reads the marks from `ps -E`). A process still running after that fails the run, or the restart.
- SIGTERM or SIGHUP to the runner stops the children and removes the temporary folder before it exits with 128 plus the
  signal's number. `acceptance-harness/processes.json` records the runner, each group and the temporary folder while a
  run lasts. A new run whose record names a runner still alive stops with a message. When the runner died without its
  teardown (SIGKILL), the next run stops the groups that still run their recorded command and every process carrying
  that run's mark or working in its folder, and removes the folder.
- `helpers.ts` exports `test` and `expect` with fixtures, and the steps specs share. Import from it, not from
  `@playwright/test`.
- `smoke/` holds the specs that prove the harness works end to end.

## Writing a spec

```ts
import { expect, newSession, openProject, sendPrompt, test, waitForReply } from "../helpers"

test("the model's answer shows", async ({ page, model }) => {
  await model.text("Hello from the scripted model.")
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Say hello")
  await waitForReply(page, "Hello from the scripted model.")
  expect(await model.chats()).toHaveLength(1)
})
```

Fixtures:

- `model`: the scripted model server, emptied before each test. `text(reply)`, `tool(name, input, then)` (one reply that
  calls a tool, then the answer once the engine sends its result), `queue(...replies)` for anything else (reasoning,
  several tool calls, `hold` to keep a stream open, `match` to answer only a prompt containing some text),
  `error(status, body)`, `setDefault(reply)`, `setTitle(text)`, `setHelper(reply)`, and `hits()`, `chats()`, `pending()`
  to read back what the engine sent. `lastUserText`, `messagesOf` and `textOf` read a request's messages.
  - Each hit has a `kind`. A `chat` is a session's turn: the request offers tools. A `helper` request offers none (memory,
    skill drafts, compaction) and a `title` request asks for the title; neither ever takes a queued reply (helpers get
    `setHelper`'s reply, empty text by default; titles get `setTitle`'s). `session` and `parent` come from the request's
    session headers; a subagent's turns have a `parent`.
  - `chats()` returns only the turns of the sessions a spec drives: no title or helper request, no subagent turn and no
    stale turn.
  - After the test body the fixture stops every session the test's requests came from, as the app's Stop does (a retry
    the engine scheduled after `error(500)`, a queued turn and the session's background jobs end with it), and waits
    until the engine reports each idle. Then it waits until no reply is streaming and no request has come for a second
    (at most 15 seconds), and fails the test if a turn reached the model after its sessions were stopped: one the test
    never waited for.
  - Each reset retires every session seen so far. A later turn of one (`source: "stale"`) gets a 400, which the engine
    does not retry, so it never takes a reply queued for the test that runs then. A session belongs to one test.
- `pageErrors`: what went wrong in the page: uncaught errors, console errors, and engine responses with status 400 or
  more. A test fails if any are left at its end that its `allowedErrors` do not match. While `restartEngine` runs, and
  for two seconds after, the page's reports that a request found the engine gone (`net::ERR_CONNECTION_REFUSED` and
  the like for the engine's URLs, `TypeError: Failed to fetch` or `network error`) are left out; outside that window
  they count, so an engine that crashes later in the test still fails it.
- `allowedErrors`: `test.use({ allowedErrors: { "why it is not a failure": /pattern/ } })` lets a spec expect some of
  those. It is a record, not an array, because Playwright reads an array of two in `test.use` as a value and its
  options.
- `firstRun`: `test.use({ firstRun: "show" })` keeps the first-run checklist, which is otherwise closed whenever it
  covers the app (every test starts with a fresh browser profile, so it is always a first run).

Steps: `openHome`, `openProject(page, directory?)` (Add repository, type the `~/` path, pick it), `newSession`,
`sendPrompt`, `waitForReply` (the text in a visible part of the model's answer, never the prompt or the hidden session
title, then idle), `waitForIdle`, `answerPermission(page, "once" | "always" | "deny")`, `openSettings(page, tab?)`,
`composer`, `transcript`, `answers` (the transcript's answer parts), and `engineRequests(page)`, whose `settled()` waits
until no request to the engine has been in flight for half a second (event streams aside), so what the answers show is
on screen before a check that something is absent.

Harness: `harness()` (URLs, temporary root, project, logs), `newProject(name)` for a fresh git project of a spec's own at
`~/projects/<name>` (`<name>-2` and so on when an earlier test, such as a repeat or a retry, took the name: use the path
it returns), and `restartEngine({ config, env })`, which deep-merges `config` over the default engine config.
`restartEngine()` restores the default. A spec that restarts the engine restores it in `afterAll`; feature flags turned
on through `env` stay inside that temporary engine.

## What lasts between tests

Each test gets a fresh browser profile, but one engine and its folders serve the whole run.

- Every engine start begins with the global config folder (`XDG_CONFIG_HOME`) as the run's first engine left it. A
  setting saved through Settings writes that folder, so the first test of the next spec file finds it changed and gets
  the default engine back (the runner prints a line when it restarts it). Within a spec file the setting lasts.
- A restart clears the locks the stopped engine left in any of these folders. The next engine would wait a minute for
  one to turn stale, and the first page load needs two of them.
- `answerPermission(page, "always")` makes the engine allow that request in that project's folder until it restarts. A
  spec that answers it works in a project of its own (`newProject`), so no later test on the shared project goes
  without the prompt.
- Sessions, projects and everything else under the data folder last the whole run; restarts keep them.
