# hosted-engine-agent: item 23 (engine on a cloud computer) and hosted-background-shells

Branch `hosted-engine-agent`, cut from origin/main `edbc4a8c3`. It covers P1 #23 (the engine on a cloud computer cannot
reach Codium, the computer socket or hostd's git) and the OWNER-build item hosted-background-shells. Nothing here is
user-visible: the cloud computer and the `computer` perk are not live, and every new engine path is a no-op unless
`HostedAgent.read()` sees hostd's agent environment. The background refusal applies only while
`ProcessIsolation.required()` (a hosted GitHub agent run). Engine and core changes reach people only in a release.

Files: `packages/core/src/hosted-agent.ts` (new), `packages/core/src/model-plans.ts`,
`packages/engine/src/computer/transport.ts`, `packages/engine/src/tool/shell.ts`, `packages/engine/src/task/shells.ts`,
`packages/engine/src/hosted/git.ts` (new), their tests (below), `docs/vector/build/codium-a54-hosted-image-notes.md`
and this file. Not changed although listed for the branch: `model-plan-status.ts` (the catalog URL is not built there),
`plugin/provider/vector-plan.ts` (see step 2) and `computer/session.ts` (see step 3).

Flags: none flipped. `MODEL_PLANS_ENABLED`, native isolation, Hands and every other switch stay as they were.

## Status of the evidence

The drafter of this branch did not hold the Bun turn, so no test, typecheck or mutation was run while drafting. Every
red-before, green and mutation line below is the planned check; the reviewer who holds the Bun turn runs them one file
at a time (`bun test --timeout 30000 <file>` from the package folder) and records the results here. sha256 prefixes of
the sources as committed: `shell.ts` 6520d853ab7285f1, `model-plans.ts` 4d97230e562ec03a, `shells.ts`
3596d92766c1df8e, `transport.ts` 5a2d51d91b5f9146, `hosted/git.ts` 34810e527054d675, `hosted-agent.ts`
f97b33206f24d6e3. A restore after a mutation must give the same prefix.

## 2026-11-22, item 23 step 1: hosted detection in one place

`HostedAgent.read(env = process.env)` answers `{runHost, session, socket}` only when `VECTOR_HOSTED === "1"`,
`VECTOR_HOSTED_RUN_HOST` matches hostd's own `HOST` rule (copied from `hostd.ts`), `VECTOR_HOSTED_SESSION` passes
`Hosted.SESSION_ID`, and `VECTOR_COMPUTER_SOCKET` is an absolute path; anything else is not hosted. `chatURL` and
`catalogURL` build `https://<runHost>/api/model-plans/{chat,models}`.

Test: `packages/core/test/model-plans.test.ts` "the engine reads a cloud computer only from hostd's exact environment".

## 2026-11-22, item 23 step 2: Codium to the run-API host

- `createFetch` takes an optional `hosted` (default `HostedAgent.read`). When hosted it never reads the account
  credential: it reads the catalog with no token, refuses what the gateway would refuse (Codium off, unknown model,
  Codium Auto) without sending, and posts to `chatURL` with only `X-Vector-Client`, `X-Vector-Catalog`,
  `X-Vector-Purpose` and `Content-Type`. The provider's proxy adds the run token for that host only
  (`api/_lib/hosted-provider.ts` `runTokenInjection`).
- The catalog client reads `catalogURL` with no token while hosted, kept under the session as an account's catalog is
  kept under its token; `disabled` (Vector Local, `VECTOR_DISABLE_MODELS_FETCH`, the startup hold) still wins.
- Transport: `ModelPlans.hostedRequest` goes through Vector Local's decision (`Egress.fetch` with its own send) and then
  `node:https` `request`, never `fetch`, because a runtime's fetch may add `sec-fetch-mode` by itself. It refuses an
  `Origin`, `Cookie`, `Authorization`, `Proxy-Authorization` or any `Sec-Fetch-*` header before sending, sends https
  only, follows no redirect and streams the answer. The node layer picks it for both `request` (chat) and the catalog
  only while hosted; elsewhere it is `Egress.fetch` / `plansCatalog` as before.
- `vector-plan.ts` needs no edit: it reads `credentials.get("vector")` and passes whatever it gets to
  `plans.catalog`, and the client ignores the token while hosted, so Codium lists on a cloud computer with no
  credential.
- `provider.ts` (frozen by #73) needs no edit: it already passes `modelPlans.request` and a catalog function whose token
  may be undefined.

Tests (`packages/core/test/model-plans.test.ts`):
- "a hosted agent sends Codium to the run-API host with no credential and no Sec-Fetch header". Red before: revert
  `packages/core/src/model-plans.ts` (keep `hosted-agent.ts`); the request goes to `vectordev.ai` with
  `Authorization`. Mutation: re-add `Authorization: Bearer ...` in `hostedChat`'s headers; this case goes red.
- "a hosted agent refuses what the gateway would refuse without sending anything".
- "a hosted agent reads the catalog from the run-API host with no token, so Codium lists signed out". Red before: the
  same revert (no catalog read without a token).
- "outside hosted mode the request is byte-identical to today": the pin for the risk named in the branch plan. It
  passes before and after: URL, init keys and order, header names and order, and body of the desktop request and the
  catalog read.
- "a hosted Codium request goes out with only its own headers and follows no redirect": `hostedRequest` against a
  local `node:http` server through an injected connect.

## 2026-11-22, item 23 step 3: the computer action transport

- `ComputerTransport.hostd` sends one JSON request to hostd's Unix socket (`http.request` with `socketPath`), decided
  by Vector Local as the `computer-bridge` source as the desktop bridge is. It caps the body and answer at the bridge's
  limits and rejects with `HostdError` (`unavailable`, `timeout`, `stopped`); hostd's own refusals come back as answers.
- `ComputerTransport.hosted(agent, input, options)` posts `{v: 1, input, format?}` to `/v1/computer` and returns
  hostd's `ActionResult` as it is. `list_apps`, `open_app`, `focus_window`, `read_ui` and any `ref` are refused locally
  with `unsupported_action` and hostd's own words (`HOSTED_UNSUPPORTED`, matching `actions.ts` `UNSUPPORTED`).
- **Stopped, not wired:** choosing this backend in the computer tool. The tool reaches the desktop through bridge
  commands in `packages/engine/src/tool/computer.ts`, and listing the tool on a cloud computer while Hands stays off is
  a tool-registry change; neither file is in this branch. `computer/session.ts` holds the desktop lease protocol and is
  not where a backend is chosen, so it is unchanged. Hands, its flag and its bridge are untouched.

Tests (`packages/engine/test/computer/hosted-transport.test.ts`, a fake hostd on a socket in the test's temp folder):
- "a computer action reaches hostd's /v1/computer as {v: 1, input}, and its answer comes back as is". Red before:
  revert `packages/engine/src/computer/transport.ts` (no `hosted`).
- "an action a cloud computer cannot do never reaches the socket, refused in hostd's own words". It compares the
  messages with `packages/hosted-computer/src/actions.ts` `toStep`. Mutation: drop `read_ui` from
  `HOSTED_UNSUPPORTED`; this case goes red.
- "a cloud computer that does not answer is unavailable, and a stopped call says so".

## 2026-11-22, item 23 step 4: tool-call bounds in the shell tool

- While hosted, the shell tool sends `POST /v1/tool {phase: "begin", id}` before the command starts (so a failed begin
  runs nothing), `{phase: "begin", id: "<id>.group", pgid}` once the command's process group exists (POSIX commands
  start detached as their group's leader, so the group id is the pid; Windows sends none), and both ends once the
  command has ended, by itself, on abort or on timeout. The scope sends the ends too after an interruption; they are
  sent once. The ids are a random UUID (hostd's id rule is `[A-Za-z0-9_.:-]{1,64}`).
- Why two begins: hostd's `begin` notes the processes running at that moment, and `end` kills, among processes started
  since, those in the call's group and those no longer under the agent. The first begin catches anything the command
  starts that leaves the agent's tree; the group begin names the group as the item asks.
- Lead ruling (2026-11-21): a failed bound fails the call closed. A failed open runs nothing
  (`HOSTED_BOUNDS_REFUSAL`); a failed group begin kills the command with SIGKILL and refuses; an end hostd does not
  confirm reports the call as failed (`HOSTED_BOUNDS_UNCLOSED`).
- Drafter's call, recorded for the lead: a background command is refused on a cloud computer
  (`ShellJobs.CLOUD_COMPUTER_REFUSAL`), because ShellJobs starts it outside the bounds and it would run unbounded,
  which the ruling above forbids. ShellJobs itself is unchanged.
- **Kept as is:** the child's pgid came from `handle.pid`, so `cross-spawn-spawner.ts` (native-isolation-qual) was not
  needed.

Tests (`packages/engine/test/tool/shell-hosted-bounds.test.ts`, a fake hostd on a socket in the test's temp folder;
macOS and Linux, since the bounds name a POSIX group):
- "begin comes before the command and carries its process group; end follows the command" (`echo $$` gives the pgid).
  Red before: revert `packages/engine/src/tool/shell.ts`; hostd hears nothing.
- "end is sent after a timeout"; "end is sent after an abort".
- "a failed begin runs nothing". Mutation: make `bounds.open` answer true; the marker file is written and the case
  goes red.
- "a failed group begin stops the command before it does anything".
- "an end hostd does not confirm reports the call as failed".
- "a background command is refused before anything is asked, and hostd hears nothing" (`CLOUD_COMPUTER_REFUSAL`).
- "outside a cloud computer nothing reaches hostd".
- `packages/engine/test/task/shells.test.ts` :769-770 pins `cloudComputerRefusal`.

## 2026-11-22, item 23 step 5: git through hostd

`HostedGit.run(agent, request, signal?)` posts `{op, repository: {owner, name}, directory, branch?}` to `/v1/git` and
answers `{ok: true, path?}` or `{ok: false, message}`. A clone or fetch keeps hostd's reason (control characters
removed, at most 300 characters) or says `UNAVAILABLE`. Lead ruling (2026-11-21): any push that did not happen
answers the one fixed line `HostedGit.PUSH_REFUSED` until the owner's git-token route exists.

**Not wired yet:** the engine has no clone, fetch or push path for a hosted job today (no hosted job runner on the
engine side), so the module has no caller. The runner that adds it uses `HostedGit.run`.

Tests (`packages/engine/test/hosted/git.test.ts`): "clone, fetch and push reach hostd's /v1/git with exactly its
bodies" and "a push hostd refuses surfaces as one fixed line; a clone or fetch keeps hostd's reason". Red before: delete
`packages/engine/src/hosted/git.ts` (the import fails). Mutation: return hostd's message for a push; the second case
goes red.

## 2026-11-22, item 23 step 6: handoff wait (stopped)

Not built. The item assumed `GET /v1/status` reports `handoff {reason, since}`. On main it answers
`{booted, done, control, wrapping, browser}` (`packages/hosted-computer/src/daemon.ts` `status`): a requested handoff
is reported only in hostd's heartbeat to Vector, and once the person takes over (`control: "person"`) hostd pauses every
agent process itself, so the agent cannot start a tool call then. Waiting on a requested handoff needs either a
`handoff` field in hostd's status (`packages/hosted-computer`, not in this branch) or a wait in the agent loop
(`session/prompt.ts`, `processor.ts`, pinned by #73). Recorded for the lead.

## 2026-11-22, hosted-background-shells

Lead ruling (2026-11-21, spawn review section 6 Q3): while `ProcessIsolation.required()`, the shell tool refuses a
background command on every platform, before any ask, row or slot, until native qualification (P1 #27). The owner may
lift it later.

- `packages/engine/src/task/shells.ts`: `HOSTED_REFUSAL = "A GitHub run does not start background commands. Run the
  command without background."` and `hostedRefusal(required)`.
- `packages/engine/src/tool/shell.ts`: `ShellJobs.hostedRefusal(ProcessIsolation.required())` is the first term of the
  background `refused` chain.
- Unchanged: `ShellJobs.start`, `ShellJobs.isolationRefusal`, the spawn-inventory regex and the Linux qualification
  tests (`shell-required-isolation-posix*.test.ts`) that start owned background shells under required isolation
  directly through ShellJobs.

Tests:
- `packages/engine/test/task/shells.test.ts` :766-767 in "a subagent may not start one, and the shell tool refuses
  before it asks anything": `hostedRefusal(true)` is `HOSTED_REFUSAL`, `hostedRefusal(false)` is undefined. Red
  before: revert `packages/engine/src/task/shells.ts`.
- `packages/engine/test/tool/shell-hosted-background.test.ts` "a hosted GitHub run refuses a background shell command
  at the shell tool": a child process (`VECTOR_TEST_SHELL_HOSTED_BACKGROUND=1`, 25 s kill, 30 s budget, as
  `shell-required-isolation.test.ts`) calls `requireIsolation()`, runs `echo hi` in the background through the shell
  tool with background commands on, and checks the refusal is `HOSTED_REFUSAL`, nothing was asked, and no job exists.
  Not platform-skipped. Red before and mutation: delete the `hostedRefusal` term in `shell.ts`; on Linux the command
  asks and starts, elsewhere it asks and is refused with another reason.
- Regression to run alone afterwards: `test/task/shells.test.ts`, `test/task/shell-required-isolation-posix.test.ts`,
  `test/spawn-inventory.test.ts`.

## Lane pointers to fold back

- `docs/vector/build/v2-spawn-review.md`, at the end: "§6 Q3 decided (lead ruling, 2026-11-21): background shell
  commands are refused at the shell tool while `ProcessIsolation.required()`, on every platform, until native
  qualification; ShellJobs and its qualification evidence are unchanged (branch hosted-engine-agent)." Do not edit
  earlier text.
- `docs/vector/build/native-qualify-notes.md:2563`, item 3: a dated note that hosted GitHub runs refuse background shells
  at the tool (`ShellJobs.hostedRefusal`) until qualification lifts it.
- `docs/vector/build/codium-a56-hosted-clients-notes.md:110-111` (codium-app-fixes owns it this wave): point at this
  file for the engine side.

## Owner items

- hosted-git-token: the `/api/hosted/sessions/<id>/git-token` route. Until it exists hostd refuses every push and the
  engine answers `HostedGit.PUSH_REFUSED`.

## Open for the lead

- Step 3 wiring (computer tool backend and its listing on a cloud computer) needs `tool/computer.ts` and the tool
  registry.
- Step 5 needs a hosted job runner on the engine side to call `HostedGit.run`.
- Step 6 needs a `handoff` field in hostd's status or a wait in the agent loop.
