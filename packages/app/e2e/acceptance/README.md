# Acceptance suite

Drives the real Vector app in headless Chromium against a real engine. Models come only from a local scripted
OpenAI-compatible server, so nothing reaches a real provider, and every run starts from a fresh temporary HOME, XDG
folders and git project.

## Run

From `packages/app`:

```sh
bun run test:acceptance                                   # every spec
bun run test:acceptance smoke/prompt.spec.ts             # one spec
```

On the Vector agents' shared machine every bun workload goes through the serial lock, from `packages/app`:

```sh
/home/user/.tools/vector-serial bun run test:acceptance
```

The suite is not part of CI. A first run takes a few minutes longer while Vite optimizes every dependency into
`node_modules/.vite-acceptance`; later runs reuse it.

- Reports: `e2e/playwright-report/acceptance`; traces, screenshots and videos of failures: `e2e/test-results/acceptance`.
- Engine, app and model server logs: `e2e/test-results/acceptance-harness/*.log`, kept until the next run starts.
  `engine.log` holds the engine's own log (it runs with `--print-logs`); `model.log` has one line per request the engine
  sent the model.
- `VECTOR_ACCEPTANCE_KEEP=1` keeps the temporary folder (HOME, XDG, projects) after the run and prints its path.
- One run at a time per checkout: a run stops whatever the previous run in the same checkout left behind.
- `VECTOR_ACCEPTANCE_CHROMIUM=/path/to/chrome` picks the browser. Without it the suite uses Playwright's own Chromium,
  or the newest headless shell in `PLAYWRIGHT_BROWSERS_PATH` when Playwright's revision is not installed.

## How it fits together

- `global-setup.ts` starts, on free loopback ports: `model-server.ts` (Bun), the engine (`serve` from packages/engine,
  as its dev script runs it) and the app (Vite with `vite.config.ts`). The engine's only provider is the scripted model;
  the model catalog is a copy of the engine's test fixture; update checks and downloads are off. The children get only
  PATH, the temporary HOME, XDG and TMPDIR folders and their own settings, never the shell's keys. A control server lets
  a spec restart the engine with other config. Teardown stops everything and removes the temporary folder.
- Nothing runs in the checkout. Every child starts in the temporary HOME, so a request that names no directory opens
  that HOME, and the engine never opens, watches or writes the checkout or its shared git folder. Bun resolves a
  preload from the working directory, so the setup resolves the engine's `bunfig.toml` preloads from packages/engine
  and passes them by absolute path, and Bun never auto-installs (`--no-install`); a setting in that file other than
  `preload` stops the run until the harness passes it on. Vite runs by path with the app as its root.
- Teardown fails the run if the engine's log names a directory outside the temporary folder (a project it resolved, an
  instance it made, a folder it watched).
- The children run in process groups of their own. SIGTERM or SIGHUP to the runner stops them and removes the
  temporary folder before it exits with 128 plus the signal's number. `acceptance-harness/processes.json` records each
  group and the temporary folder while a run lasts; when a run dies without its teardown (SIGKILL), the next run stops
  the groups that still run their recorded command and removes that folder.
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
  - `chats()` returns only the turns of the sessions a spec drives: no title or helper request and no subagent turn.
  - After the test body the fixture waits until no reply is streaming and no request has come for a second (at most 15
    seconds), and fails the test if a turn reached the model after the body ended.
- `pageErrors`: what went wrong in the page: uncaught errors, console errors, and engine responses with status 400 or
  more. A test fails if any are left at its end that its `allowedErrors` do not match.
- `allowedErrors`: `test.use({ allowedErrors: { "why it is not a failure": /pattern/ } })` lets a spec expect some of
  those. It is a record, not an array, because Playwright reads an array of two in `test.use` as a value and its
  options.
- `firstRun`: `test.use({ firstRun: "show" })` keeps the first-run checklist, which is otherwise closed whenever it
  covers the app (every test starts with a fresh browser profile, so it is always a first run).

Steps: `openHome`, `openProject(page, directory?)` (Add repository, type the `~/` path, pick it), `newSession`,
`sendPrompt`, `waitForReply`, `waitForIdle`, `answerPermission(page, "once" | "always" | "deny")`,
`openSettings(page, tab?)`, `composer`, `transcript`, and `engineRequests(page)`, whose `settled()` waits until no
request to the engine has been in flight for half a second (event streams aside), so what the answers show is on
screen before a check that something is absent.

Harness: `harness()` (URLs, temporary root, project, logs), `newProject(name)` for a fresh git project of a spec's own at
`~/projects/<name>`, and `restartEngine({ config, env })`, which deep-merges `config` over the default engine config
(`restartEngine()` restores it). A spec that restarts the engine restores it in `afterAll`; feature flags turned on
through `env` stay inside that temporary engine.
