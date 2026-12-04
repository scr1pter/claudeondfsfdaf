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
- Engine, app and model server logs: `e2e/test-results/acceptance/harness/*.log`.
- `VECTOR_ACCEPTANCE_KEEP=1` keeps the temporary folder (HOME, XDG, projects) after the run and prints its path.
- `VECTOR_ACCEPTANCE_CHROMIUM=/path/to/chrome` picks the browser. Without it the suite uses Playwright's own Chromium,
  or the newest headless shell in `PLAYWRIGHT_BROWSERS_PATH` when Playwright's revision is not installed.

## How it fits together

- `global-setup.ts` starts, on free loopback ports: `model-server.ts` (Bun), the engine (`serve` from packages/engine,
  as its dev script runs it) and the app (Vite with `vite.config.ts`). The engine's only provider is the scripted model;
  the model catalog comes from the engine's test fixture; update checks and downloads are off. The children get only
  PATH, the temporary HOME, XDG and TMPDIR folders and their own settings, never the shell's keys. A control server lets
  a spec restart the engine with other config. Teardown stops everything and removes the temporary folder.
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
  `error(status, body)`, `setDefault(reply)`, `setTitle(text)`, and `hits()`, `chats()`, `pending()` to read back what
  the engine sent. `lastUserText`, `messagesOf` and `textOf` read a request's messages.
- `pageErrors`: uncaught page errors. A test fails if any are left at its end.
- `firstRun`: `test.use({ firstRun: "show" })` keeps the first-run checklist, which is otherwise closed whenever it
  covers the app (every test starts with a fresh browser profile, so it is always a first run).

Steps: `openHome`, `openProject(page, directory?)` (Add repository, type the `~/` path, pick it), `newSession`,
`sendPrompt`, `waitForReply`, `waitForIdle`, `answerPermission(page, "once" | "always" | "deny")`,
`openSettings(page, tab?)`, `composer`, `transcript`.

Harness: `harness()` (URLs, temporary root, project, logs), `newProject(name)` for a fresh git project of a spec's own at
`~/projects/<name>`, and `restartEngine({ config, env })`, which deep-merges `config` over the default engine config
(`restartEngine()` restores it). A spec that restarts the engine restores it in `afterAll`; feature flags turned on
through `env` stay inside that temporary engine.
