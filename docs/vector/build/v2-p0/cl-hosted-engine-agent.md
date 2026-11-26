# cl-hosted-engine-agent: item 23 (the engine on a cloud computer), steps 1-3 and 5

Branch `cl-hosted-engine-agent`, cut on 2026-11-25 from origin/main `c89a69bd1` (#152 is the newest merge). It lands
P1 #23 steps 1-3 and 5 (the engine on a cloud computer cannot reach Codium, the computer socket or hostd's git), picked
from the drafted local branch `hosted-engine-agent` (cut from `edbc4a8c3`, never pushed). Step 4 (tool-call bounds in
the shell tool), step 6 (the handoff wait) and the OWNER-build item hosted-background-shells are not on this branch
(see "2026-11-25: assembled on cl-hosted-engine-agent").

Nothing here is user-visible: the cloud computer and the `computer` perk are not live, and every new engine path is a
no-op unless `HostedAgent.read()` sees hostd's agent environment. Engine and core changes reach people only in a
release.

Files: `packages/core/src/hosted-agent.ts` (new), `packages/core/src/model-plans.ts`,
`packages/core/test/model-plans.test.ts`, `packages/engine/src/computer/transport.ts`,
`packages/engine/test/computer/hosted-transport.test.ts` (new), `packages/engine/src/hosted/git.ts` (new),
`packages/engine/test/hosted/git.test.ts` (new), `docs/vector/build/codium-a54-hosted-image-notes.md` and this file.
Not changed although the drafted plan listed them: `model-plan-status.ts` (the catalog URL is not built there),
`plugin/provider/vector-plan.ts` (see step 2) and `computer/session.ts` (see step 3).

Flags: none flipped. `MODEL_PLANS_ENABLED`, native isolation, Hands and every other switch stay as they were.

## Status of the evidence

Neither the drafter nor the assembler of this branch held the Bun turn, so no test, typecheck or mutation has run.
Every red-before, green and mutation line below is the planned check; the holder of the Bun turn runs them one file at
a time (`bun test --timeout 30000 <file>` from the package folder) and records the results here. sha256 prefixes of the
sources as committed on this branch (identical to the draft's, since main had not changed these files):
`hosted-agent.ts` f97b33206f24d6e3, `model-plans.ts` 4d97230e562ec03a, `transport.ts` 5a2d51d91b5f9146,
`hosted/git.ts` 34810e527054d675. A restore after a mutation must give the same prefix.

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
- `provider.ts` needs no edit: it already passes `modelPlans.request` and a catalog function whose token may be
  undefined.
- `model-plans.ts` is the Codium client, not a tokenomics file; `model-plan-config.ts` and every spend or budget file
  are untouched.

Tests (`packages/core/test/model-plans.test.ts`):
- "a hosted agent sends Codium to the run-API host with no credential and no Sec-Fetch header". Red before: restore
  `packages/core/src/model-plans.ts` from origin/main (keep `hosted-agent.ts`); the request goes to `vectordev.ai`
  with `Authorization`. Mutation: re-add `Authorization: "Bearer mutation"` in `hostedChat`'s headers; this case goes
  red.
- "a hosted agent refuses what the gateway would refuse without sending anything".
- "a hosted agent reads the catalog from the run-API host with no token, so Codium lists signed out". Red before: the
  same restore (no catalog read without a token).
- "outside hosted mode the request is byte-identical to today": the pin for the branch's named risk (`createFetch` is
  the path every desktop Codium request takes). It passes before and after: URL, init keys and order, header names and
  order, and body of the desktop request and the catalog read.
- "a hosted Codium request goes out with only its own headers and follows no redirect": `hostedRequest` against a
  local `node:http` server through an injected connect. Red before: the same restore (`hostedRequest` is missing).

## 2026-11-22, item 23 step 3: the computer action transport

- `ComputerTransport.hostd` sends one JSON request to hostd's Unix socket (`http.request` with `socketPath`), decided
  by Vector Local as the `computer-bridge` source as the desktop bridge is (the decision sits a few lines before the
  call, so the connection inventory sees it gated). It caps the body and answer at the bridge's limits and rejects with
  `HostdError` (`unavailable`, `timeout`, `stopped`); hostd's own refusals come back as answers.
- `ComputerTransport.hosted(agent, input, options)` posts `{v: 1, input, format?}` to `/v1/computer` and returns
  hostd's `ActionResult` as it is. `list_apps`, `open_app`, `focus_window`, `read_ui` and any `ref` are refused locally
  with `unsupported_action` and hostd's own words (`HOSTED_UNSUPPORTED`, matching `actions.ts` `UNSUPPORTED`).
- Not wired (lead ruling 2026-11-25 below): choosing this backend in the computer tool. The tool reaches the desktop
  through bridge commands in `packages/engine/src/tool/computer.ts`, and listing the tool on a cloud computer while
  Hands stays off is a tool-registry change (`registry.ts` is a pinned review-pipeline file). `computer/session.ts`
  holds the desktop lease protocol and is not where a backend is chosen, so it is unchanged. Hands, its flag and its
  bridge are untouched.

Tests (`packages/engine/test/computer/hosted-transport.test.ts`, a fake hostd on a socket in the test's temp folder):
- "a computer action reaches hostd's /v1/computer as {v: 1, input}, and its answer comes back as is". Red before:
  restore `packages/engine/src/computer/transport.ts` from origin/main (no `hosted`).
- "an action a cloud computer cannot do never reaches the socket, refused in hostd's own words". It compares the
  messages with `packages/hosted-computer/src/actions.ts` `toStep`. Mutation: drop `read_ui` from
  `HOSTED_UNSUPPORTED`; this case goes red.
- "a cloud computer that does not answer is unavailable, and a stopped call says so".

## 2026-11-22, item 23 step 4: tool-call bounds in the shell tool

Dropped 2026-11-25: step 4 edits `packages/engine/src/tool/shell.ts` and `packages/engine/src/task/shells.ts`, and
`tool/shell.ts` is held by open PRs (#128, #161, #162, #163, #167, #170 at planning time). Its draft (`3c077e71d`) and
its text move with the waiting work; see the lead ruling below.

## 2026-11-22, item 23 step 5: git through hostd

`HostedGit.run(agent, request, signal?)` posts `{op, repository: {owner, name}, directory, branch?}` to `/v1/git` and
answers `{ok: true, path?}` or `{ok: false, message}`. A clone or fetch keeps hostd's reason (control characters
removed, at most 300 characters) or says `UNAVAILABLE`. Lead ruling (2026-11-21): any push that did not happen
answers the one fixed line `HostedGit.PUSH_REFUSED` until the owner's git-token route exists. `hosted/git.ts` imports
only `HostedAgent` (a type), `ComputerTransport` (step 3) and `isRecord`: nothing step 4 adds.

Not wired (lead ruling 2026-11-25 below): the engine has no clone, fetch or push path for a hosted job today (no
hosted job runner on the engine side), so the module has no caller. The runner that adds it uses `HostedGit.run`.

Tests (`packages/engine/test/hosted/git.test.ts`): "clone, fetch and push reach hostd's /v1/git with exactly its
bodies" and "a push hostd refuses surfaces as one fixed line; a clone or fetch keeps hostd's reason". The second case
pins `PUSH_REFUSED` word for word (added 2026-11-25). Red before: delete `packages/engine/src/hosted/git.ts` (new on
this branch; the import fails). Mutation: change the `PUSH_REFUSED` text, or return hostd's message for a push; the
second case goes red.

## 2026-11-22, item 23 step 6: handoff wait (stopped)

Not built. The item assumed `GET /v1/status` reports `handoff {reason, since}`. On main it answers
`{booted, done, control, wrapping, browser}` (`packages/hosted-computer/src/daemon.ts` `status`): a requested handoff
is reported only in hostd's heartbeat to Vector, and once the person takes over (`control: "person"`) hostd pauses every
agent process itself, so the agent cannot start a tool call then. Waiting on a requested handoff needs either a
`handoff` field in hostd's status (`packages/hosted-computer`, not in this branch) or a wait in the agent loop
(`session/prompt.ts`, `processor.ts`, pinned review-pipeline files). Still blocked on 2026-11-25 (lead ruling below).

## 2026-11-22, hosted-background-shells

Dropped 2026-11-25: it edits `packages/engine/src/tool/shell.ts` (held by the open #128 stack) and
`packages/engine/src/task/shells.ts`. Its draft (`55847795a`), its sections and its lane addenda move with the waiting
work.

## 2026-11-25: assembled on cl-hosted-engine-agent

Commits on this branch, oldest first:
- `57bd75bda` feat(core): send Codium from a cloud computer to the run-API host with no credential (steps 1-2), picked
  whole from `61ca1ce6c`.
- `15e014b78` feat(engine): hostd socket client and the cloud computer's computer action transport (step 3), picked
  whole from `26af22f2b`.
- `24cc12c37` feat(engine): git through hostd for a cloud computer job, push refusal as one fixed line (step 5),
  picked whole from `c11526253`.
- `3f352914c` test(engine): pin HostedGit's fixed push line word for word (step 5). New: the drafted test compared a
  refused push with `PUSH_REFUSED` by name, so the planned mutation (change the push message) would have stayed green.
- The docs commit that adds this file, picked in part from `5afd9a2b7`.

All three code picks applied cleanly: `git log edbc4a8c3..origin/main` over their files, the hosted-computer package,
the hosted schema and the A54 notes is empty, and no file on this branch changed on main since the draft.

Dropped from the picks, and why:
- `3c077e71d` (step 4) and `55847795a` (hosted-background-shells): not picked; both edit `tool/shell.ts`, which open
  PRs hold.
- From `5afd9a2b7`: the step 4 and hosted-background-shells sections of the drafted entry (replaced by the "Dropped"
  lines above), their test and mutation lines, the `shells.test.ts` pins, their lane addenda, and the step-4 words in
  the A54 pointer (rewritten for this branch and this entry's name). The drafted entry
  `docs/vector/build/v2-p0/hosted-engine-agent.md` is renamed to this file.

Overlap check (2026-11-25, live `gh pr list` and `gh pr diff --name-only` for all 42 open PRs): no open PR touches any
file on this branch. No Codex PR, open or merged, covers item 23: none adds a `VECTOR_HOSTED*`,
`VECTOR_COMPUTER_SOCKET` or `HostedAgent` reader, and none touches `model-plans.ts`, `computer/transport.ts` or
`packages/engine/src/hosted/git.ts`.

Connection inventory (read by hand, not run): `packages/engine/test/compliance/egress-inventory.test.ts` sees
`transport.ts`'s new `http.request(` as gated (`Egress.decide` sits within its 25-line window; `transport.ts` is
already a `computer-bridge` call site). `model-plans.ts` keeps its one excused call,
`(input.request ?? fetch)(CHAT_URL`, ungated, so that excuse stays current. `hosted-agent.ts` and `hosted/git.ts` make
no connection and write no address of their own.

### Lead rulings (2026-11-25)

- Partial landing: steps 1-3 and 5 land now, inert outside hostd. Step 4 (every shell command inside hostd's tool-call
  bounds, plus the drafter's refusal of background commands on a cloud computer, kept as the fail-closed reading of
  the 2026-11-21 bounds ruling) and hosted-background-shells wait for `tool/shell.ts` (the #128 stack).
- Step 6 (handoff wait) stays blocked: hostd's `status()` (`packages/hosted-computer/src/daemon.ts`) has no `handoff`
  field.
- Step 3's backend choice in `tool/computer.ts` and the registry, and a step 5 caller (the engine has no hosted job
  runner yet), are not wired in v2. The safest option is to leave both unwired until hosted computers go live, so no
  new path activates; `registry.ts` is a pinned review-pipeline file.
- A failed tool-bound call fails the call closed; a push refusal is one fixed line until the git-token route exists
  (2026-11-21, kept).

### Runs owed

Runs (owed to the Bun-turn holder), one file at a time:
- Steps 1-2: red-before: restore `packages/core/src/model-plans.ts` from origin/main (keep `hosted-agent.ts`), run
  `bun test --timeout 30000 test/model-plans.test.ts` from `packages/core`, expect "a hosted agent sends Codium to the
  run-API host with no credential and no Sec-Fetch header", "a hosted agent reads the catalog from the run-API host
  with no token, so Codium lists signed out" and "a hosted Codium request goes out with only its own headers and
  follows no redirect" red; green: the same on the branch, every case green; mutation: add
  `Authorization: "Bearer mutation"` to `hostedChat`'s headers, expect "a hosted agent sends Codium to the run-API
  host with no credential and no Sec-Fetch header" red; sha256 of `packages/core/src/model-plans.ts` after restore:
  owed (expect prefix 4d97230e562ec03a).
- Step 3: red-before: restore `packages/engine/src/computer/transport.ts` from origin/main, run
  `bun test --timeout 30000 test/computer/hosted-transport.test.ts` from `packages/engine`, expect all three cases red;
  green: the same on the branch; mutation: drop `"read_ui"` from `HOSTED_UNSUPPORTED`, expect "an action a cloud
  computer cannot do never reaches the socket, refused in hostd's own words" red; sha256 of
  `packages/engine/src/computer/transport.ts` after restore: owed (expect prefix 5a2d51d91b5f9146).
- Step 5: red-before: delete `packages/engine/src/hosted/git.ts` (origin/main has none), run
  `bun test --timeout 30000 test/hosted/git.test.ts` from `packages/engine`, expect both cases red; green: the same on
  the branch; mutation: change the `PUSH_REFUSED` text, expect "a push hostd refuses surfaces as one fixed line; a
  clone or fetch keeps hostd's reason" red; sha256 of `packages/engine/src/hosted/git.ts` after restore: owed (expect
  prefix 34810e527054d675).

Regressions owed, each alone: `packages/core` `test/local-mode/egress.test.ts`, `test/local-mode/guard.test.ts`;
`packages/engine` `test/spawn-inventory.test.ts`, `test/compliance/egress-inventory.test.ts`,
`test/computer/transport.test.ts`; the root `test/no-personal-paths.test.ts`. Typecheck owed: `bun typecheck` in
`packages/core` and `packages/engine`. Also owed: push, a non-draft PR and its CI.

## Lane pointers to fold back

- `docs/vector/build/codium-a56-hosted-clients-notes.md:110-111` (another lane owns it): point at this file for the
  engine side of item 23.
- Waiting with hosted-background-shells, not for fold-back from this branch: the `docs/vector/build/v2-spawn-review.md`
  addendum ("§6 Q3 decided") and the `docs/vector/build/native-qualify-notes.md` item 3 note (owned by
  cl-native-isolation-qual this wave). They describe a refusal this branch does not land.

## Owner items

- hosted-git-token: the `/api/hosted/sessions/<id>/git-token` route (the push leg end to end). Until it exists hostd
  refuses every push and the engine answers `HostedGit.PUSH_REFUSED`.
