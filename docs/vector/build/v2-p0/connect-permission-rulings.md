# connect-permission-rulings: Connect permission rulings for v2

Branch `connect-permission-rulings`, cut from origin/main `edbc4a8c3`, with origin/main `f3db26e12` (#88) merged in
on 23 Nov 2026 (no merged commit touched this branch's files). It covers six Vector v2 leftover items:
CW-22-github-handoff, CW-07-oldclient, CW-07-oldclient-wider, Q6-start-routes, hosted-computer-handoff and
registry-ops-rows. This note replaces the planned `connect-oldclient-marker.md`, `actions-withhold-connect.md` and the
`owner-lane-rulings.md` entries for Q6, hosted-computer-handoff and registry-ops-rows.

The item rulings were made on 21 Nov 2026 by the session that holds the lead role for v2; the rulings taken while
drafting on 23 Nov 2026 (what is held, what is left unchanged) are marked in their sections, under the same role.

| Item | State | Commit |
|---|---|---|
| CW-22-github-handoff | built | `66fc11c10` |
| CW-07-oldclient | built | `fea749bc5` |
| CW-07-oldclient-wider | built, except `prompt_source` (held: its pins are in two test files outside this branch) | `58edd87b4` |
| Q6-start-routes | docs-only ruling | `9ffa05053` |
| hosted-computer-handoff | docs-only ruling | `bfe60bbe7` |
| registry-ops-rows | docs-only ruling | `338f6eedd` |

New files, each named by no open PR and no other wave-B branch:
`packages/schema/test/fixtures/199112/permission-policy.ts` (fixture),
`packages/app/src/phone/remote/permission-view.test.ts` (beside `model.ts`) and
`packages/engine/test/cli/run/permission-marker.test.ts` (the test folder of `cli/cmd/run/permission.shared.ts`).

**Runs.** The drafter of this branch did not hold the Bun turn, so no test, typecheck or mutation was run while
drafting. Each section names its proving test, the source files to revert for the red run, and the planned mutation.
The verifier that holds the Bun turn records the red and green runs and each mutation's result here, one test file at a
time (`bun test --timeout 30000 <file>` from the package folder), and compares the sha256 after each restore with the
one recorded below.

## 2026-11-22: CW-22, `connect` is withheld on GitHub Actions; `task` is not built in v2

**Evidence (main `edbc4a8c3`).** Core `github-agents.ts` `WITHHELD` held `browser`, `vector_cloud`, `vectorcloud`,
`research_browser` and `researchbrowser`, not `connect`. Engine `tool/registry.ts` `actionsWithheld(id)` (:134) reads
`GithubAgents.withheldOnActions` per call and filters every tool by it (:456). The registry offers `connect` whenever
`experimentalConnect` is on (:443). So a run on GitHub Actions whose environment set `VECTOR_EXPERIMENTAL_CONNECT` was
offered `connect`, which hands code to the other connected members. `registry-actions.test.ts`'s Connect case checked
only the bridged and computer ids on Actions.

**Rulings (lead).** (1) `connect` is withheld on GitHub Actions. (2) CW-22's `task` action (posting a `/vector`
request) is not built in v2; the @vector on GitHub row stays list-only. Neither is money, copy or configuration.

**Change.**

- `packages/core/src/github-agents.ts`: `"connect"` joins `WITHHELD`, and the comment says why. The match stays the
  exact id, so `connected`, `reconnect` and the `connect_fix` agent's name are not withheld. The hosted API also loads
  this file (`api/_lib/*`), but none of it calls `withheldOnActions`, and the change only narrows. No import was added.
- `packages/engine/src/connect/adapters/github-agent.ts`: the header comment records both rulings. No code changed.
- `packages/engine/src/tool/registry.ts` and `registry.test.ts` are not edited (scope-finish touches both): the
  registry reads the set.

**Tests (red before).**

- `packages/core/test/github-agents.test.ts` › "bridged, computer and Connect tools are withheld, close names are not"
  (renamed from "bridged and computer tools are withheld, close names are not"): `connect` is in the withheld list, and
  `connected`, `reconnect` and `connect_fix` are in the offered list. Red with `packages/core/src/github-agents.ts`
  reverted.
- `packages/engine/test/tool/registry-actions.test.ts` › "explicit Connect opt-in offers it to build without changing
  private GitHub tool fences": after the Actions block, `actions.ids` and `actions.build` do not contain `connect`. The
  local half is unchanged. Red with `packages/core/src/github-agents.ts` reverted.
- Mutation: remove `"connect"` from `WITHHELD`; both new assertions go red. Restore and compare sha256
  `7e6ce1497db20c58f48f8d198ee6ab6950b118738fe012fb145da5537425ad5b` (`packages/core/src/github-agents.ts` as
  committed).

**Docs.** `owner-actions/connected-tools.md` §3 (dated line replaces the "@vector's owner's decision" bullet),
`connected-workspace-release.md` §1.4 (dated note), `vector-at-mention-spec.md` INV-S13 (dated note) and a dated
pointer in `connected-workspace-deviations.md`.

**Owner items.** None. A later yes to `task` stays the owner's, after v2.

## 2026-11-23: CW-07-oldclient, a 1.99.111 or 1.99.112 client asks every time for `connect_write` and `connect_cloud`

**Evidence (main `ab4b352d4`; none of these files changed since `edbc4a8c3`).** Schema `permission-policy.ts`
`CONNECT_ALWAYS` (:9) holds `connect_write` and `connect_cloud`, and `requiresApproval` (:167) reads it (:173), so
today's clients and engine ask for both every time. Engine `permission/index.ts` puts `request.patterns` (:121) into
the request that `list()` returns and `Event.Asked` carries (:130). A 1.99.111 or 1.99.112 client decides with its own
copy of the policy: the frozen 1.99.111 source (`packages/schema/test/fixtures/199111/permission-policy.ts`) and the
1.99.112 source (`dfc98974`, the release-engine-1.99.112 source sha; the same file as `78526052`, the "desktop 1.99.112
published" commit) know neither permission, so their `canAutoApprove` is true for both and their auto-accept could
answer them. Both copies ask every time, with no "Always allow", for any pattern that starts with `after-web `
(`AFTER_WEB`). Recorded as CW-07 "Left open" (1) and CN-14's precondition (3), and in the release checklist §1.3.

**Ruling (lead).** The engine publishes these two asks with the marker `after-web <permission>` (for example
`after-web connect_write`) as their last pattern. The alternative of adding the marker only at the HTTP boundary was
not taken: it needs proof that every client reads through that boundary.

**Change.**

- `packages/schema/src/permission-policy.ts`: `oldClientMarker(permission)` (`AFTER_WEB + permission`),
  `publishedPatterns(permission, patterns)` (an `OLD_CLIENT_ASKS` permission gets the marker as its last pattern, always
  appended, so the round trip is exact; every other request keeps its own patterns) and `shownPatterns(permission,
  patterns)` (drops exactly that trailing marker of such a permission, nothing else). `computer_*` and `workflow` are
  never marked: the desktop's computer grants require `patterns.length === 1` (desktop `computer-grants.ts`,
  `computer-session.ts`), and an elevated workflow already carries an `after-web workflow:` pattern.
- `packages/engine/src/permission/index.ts`: the published request's `patterns` are
  `PermissionPolicy.publishedPatterns(request.permission, request.patterns)`. The rules (:95 to :112) still read the
  request's own patterns, so the engine decides exactly as before; the "always" reply and its re-check skip these two
  permissions through `requiresApproval`.
- Current clients show the request's own patterns: the desktop dock's pattern list
  (`packages/app/src/pages/session/composer/session-permission-dock.tsx`) and the phone's detail line
  (`packages/app/src/phone/remote/model.ts` `permissionView`) read `shownPatterns`.
- New fixture `packages/schema/test/fixtures/199112/permission-policy.ts`: the shipped 1.99.112 source with a
  provenance line, as the 199111 fixture is. The 199111 fixture is unchanged.
- Not changed for these two permissions, by ruling: the TUI prompt (`packages/tui/src/routes/session/permission.tsx`)
  lists patterns only for `external_directory` and workflow asks, which are never marked, and decides "Always" on
  `canAlwaysApprove`, which is false for both connect permissions either way; the CLI run prompt shows neither connect
  ask's patterns (it falls back to "Call tool"). Both change with CW-07-oldclient-wider below, where they matter. The
  optional `task/attention.ts` summary (a quiet note to the agent, which may now end with the marker) is left as is.
  The app dock has no new unit test: its fixture (`session-permission-dock.test.tsx`) is outside this branch's files;
  the shared `shownPatterns` is tested in schema and through the phone.

**Known effect.** A 1.99.111 or 1.99.112 client lists the raw `after-web connect_write` or `after-web connect_cloud`
as a pattern. It still asks every time, which is the point.

**Scope.** The marker reaches clients that know the `after-web ` prefix, which arrived on 22 Oct 2026 (`6e9b5de6d`),
before the 1.99.111 source (`ee6b9a41`, 25 Oct). A client older than 1.99.111 does not know it; for such a client the
gap stays CN-14 (3)'s other remedy, raising the client floor, which is the owner's.

**Tests (red before).**

- `packages/schema/test/permission-policy.test.ts` › "connect_write and connect_cloud ask every time in the 1.99.111
  and 1.99.112 clients once published": for both permissions, patterns `src/a.ts` and `hosted.review`, and `always`
  `[]`, `["*"]` and the pattern itself, both legacy policies auto-approve the own patterns (the gap) and refuse
  `canAutoApprove` and `canAlwaysApprove` on the published ones; the current policy refuses both; `shownPatterns` gives
  the own patterns back; `edit`, `connect` and a `computer_app` ask are published and shown unchanged. Red with
  `packages/schema/src/permission-policy.ts` reverted (`publishedPatterns` is missing).
- `packages/engine/test/permission/next.test.ts` › "ask - publishes an ask old clients do not know with the old-client
  marker in list() and the asked event": `connect_write` and `connect_cloud` asks publish
  `[own, "after-web <permission>"]` in `list()` and `Event.Asked`; an `edit` ask publishes its own. Red with
  `packages/engine/src/permission/index.ts` reverted.
- `packages/app/src/phone/remote/permission-view.test.ts` (new) › "connect_cloud and a connect_write that is not the
  hub's list their own patterns, never the marker": red with `packages/app/src/phone/remote/model.ts` reverted (the
  detail ends with `after-web connect_cloud`).
- Pins moved to the published shape, each still an exact array, each red with
  `packages/engine/src/permission/index.ts` reverted: `packages/engine/test/connect/hub.test.ts` › "no rule, saved
  approval or auto-accept answers connect_cloud" (`["hosted.review", "after-web connect_cloud"]`, read from
  `permissions.list()`); `packages/engine/test/connect/fix.test.ts` › "an agent's merge asks connect_write with the
  diff before its edit ask, every time, and a no merges nothing" (`[path.join("src", "list.ts"),
  "after-web connect_write"]`, read from `permissions.list()`); `packages/engine/test/connect/loop.test.ts` › "fix in
  a worktree: the child writes only its owned files, has no network, and merging asks again with the diff" (the same
  pair, read from `Permission.list()` by `answering`). The case before it in `hub.test.ts` ("an action declared cloud
  when the hub was built asks connect_cloud on every hand-off…") reads the hub's own `call.ask` input and stays
  `["hosted.review"]`.
- Mutations: (a) `index.ts` back to `patterns: request.patterns`: next.test and the hub, fix and loop pins go red.
  (b) `oldClientMarker` without its trailing space (`"after-web" + permission`): the schema case goes red (the legacy
  policies auto-approve again). (c) `shownPatterns` returns its input: the schema case's round trip and the phone case
  go red. Restore hashes: see "Restore hashes" at the end of this note.

**Commands** (one file at a time, holding the Bun turn): `cd packages/schema && bun test --timeout 30000
test/permission-policy.test.ts`; `cd packages/engine && bun test --timeout 30000 test/permission/next.test.ts`, then
`test/connect/hub.test.ts`, `test/connect/fix.test.ts` and `test/connect/loop.test.ts`, each alone; `cd packages/app &&
bun test --timeout 30000 --preload ./happydom.ts src/phone/remote/permission-view.test.ts`; then typecheck schema,
engine and app.

**Docs.** `connected-workspace-release.md` §1.3 (dated note on the old-client gap) and a dated pointer in
`connected-workspace-deviations.md` against CW-07 "Left open" (1) and CN-14's precondition (3).

**Owner items.** Once this lands, the owner may drop the draft connect page's review bracket about the old-client gap
(release checklist §2; website copy is the owner's, so it is not edited here).

## 2026-11-23: CW-07-oldclient-wider, the other forced asks old clients do not know (`prompt_source` held)

**Evidence (main `ab4b352d4`).** CW-07 "Left open" (1) already named `agent_marker`, `prompt_source` and
`research_keep`. Today's schema `permission-policy.ts` makes a person answer `prompt_source` (:29), `agent_marker`
(:36), `research_keep` (:47) and any shell ask with an `#after-screen ` pattern (`AFTER_SCREEN_COMMAND_PREFIX`, :105,
added by engine `tool/shell.ts` `afterScreenPatterns`) every time, and `canAutoApprove` never answers
`unsandboxed_terminal` (:144) or a `terminal`/`terminal_input` ask about a terminal the agent did not open (`other:`,
`otherTerminal`, :147). The 1.99.111 policy knows none of these; the 1.99.112 policy knows only `research_keep`. So an
old client's auto-accept could answer each of them.

**Rulings (lead).** (1) The marker covers `agent_marker`, `research_keep`, `unsandboxed_terminal`, a shell ask carrying
an `#after-screen ` pattern and a terminal ask carrying an `other:` pattern; an old client then asks every time and
offers no Always for them (for a terminal the agent did not open that is stricter than before on old clients only).
`computer_*` and `workflow` are never marked. (2) `prompt_source` is held from this branch: its marker moves three
exact pins in two test files outside this branch's file list, `packages/engine/test/session/prompt-guard.test.ts`
(:416 and :422, `toMatchObject` with a one-element `patterns` array read from `permission.list()`) and
`packages/engine/test/task/isolation-merge-ask.test.ts` (:208, `toEqual([config])` on `permissions.list()` patterns).
No open PR and no wave-B branch names either file. The follow-up is small: add `PROMPT_SOURCE` to `OLD_CLIENT_ASKS`,
a row to the schema and next.test tables, and move those three pins to `[..., "after-web prompt_source"]` (still
exact). Reported to the lead; until then a 1.99.111 or 1.99.112 client's auto-accept can still answer `prompt_source`.

**Change.**

- `packages/schema/src/permission-policy.ts`: `OLD_CLIENT_ASKS` adds `AGENT_MARKER`, `RESEARCH_KEEP` and
  `TERMINAL_UNSANDBOXED`; `oldClientAsk(permission, patterns)` also marks a shell permission with an `#after-screen `
  pattern and an `otherTerminal` ask. `shownPatterns` drops a trailing marker only when the rest still qualifies. Every
  pattern test is "some pattern starts with", which the marker never does, so the round trip stays exact and a last
  pattern that only reads like the marker is kept. Today's policy functions are unchanged.
- `packages/engine/src/permission/index.ts`: a pending entry keeps the request's own patterns, and the reply decides on
  them: `canAlwaysApprove` for an "always" answer, and `requiresApproval` and the rule match when that answer resolves
  the session's other pending asks. On the published patterns an "always" on a terminal the agent did not open would
  become "once", save nothing and leave that terminal's other ask pending.
- `packages/tui/src/routes/session/permission.tsx`: "Allow always" is decided on `shownPatterns`, so the TUI still
  offers it for a terminal the agent did not open.
- `packages/engine/src/cli/cmd/run/permission.shared.ts`: the run prompt's patterns are `shownPatterns` (a shell ask
  with no command in its metadata lists its patterns).
- The desktop dock and the phone already show `shownPatterns` (CW-07-oldclient above).

**Known effects.** An old client lists the raw marker. An ACP client no longer offers "Always" for a terminal the agent
did not open: `packages/engine/src/acp/permission.ts`:73 decides that option with `canAlwaysApprove` on the published
patterns, and that file is outside this branch's list (stricter, so left; lane pointer below). The engine still saves
an "always" given from any other client. The auto-reject line of `vector run` (`cli/cmd/run.ts`) and the GitHub run
log (`cli/cmd/github.run-helpers.ts`) print the published patterns, marker included.

**Tests (red before).** "At `fea749bc5`" means the file as of the CW-07-oldclient commit.

- `packages/schema/test/permission-policy.test.ts` › "every forced ask old clients do not know asks every time in the
  1.99.111 and 1.99.112 clients once published": for each marked case and `always` `[]`, `["*"]` and the own patterns,
  an old policy auto-approves the own patterns (the gap), both refuse auto and Always on the published ones, and
  today's auto-accept refuses both; a terminal the agent did not open keeps Always on its shown patterns and loses it
  on the published ones; eight unmarked cases (an ordinary edit and shell command, `unsandboxed_shell`, the agent's own
  terminal, an elevated workflow, an after-web address and a computer ask) keep their patterns, a look-alike last
  pattern included; a marked request whose own last pattern is the marker round-trips. Red with
  `packages/schema/src/permission-policy.ts` at `fea749bc5`.
- `packages/engine/test/permission/next.test.ts` › "ask - publishes an ask old clients do not know with the old-client
  marker in list() and the asked event" (new rows for the five kinds, and the agent's own terminal unmarked): red with
  `packages/schema/src/permission-policy.ts` at `fea749bc5`.
- `packages/engine/test/permission/next.test.ts` › "reply - always on a terminal the agent did not open saves its rule
  and answers its other ask": red with `packages/engine/src/permission/index.ts` at `fea749bc5` (the reply answers
  "once", saves no rule, and the second ask stays pending).
- `packages/app/src/phone/remote/permission-view.test.ts` › "a terminal the agent did not open and a kept research run
  list their own patterns": red with `packages/schema/src/permission-policy.ts` at `fea749bc5`.
- `packages/engine/test/cli/run/permission-marker.test.ts` (new) › "a shell ask after the screen was read lists its
  own patterns, never the marker": red with `packages/engine/src/cli/cmd/run/permission.shared.ts` at `fea749bc5` (an
  extra `- after-web bash` line).
- The TUI change has no unit test (a prompt test needs the opentui renderer, and the TUI test files are outside this
  branch's list); the schema case pins the rule it relies on.
- Mutations: (a) drop `AGENT_MARKER` from `OLD_CLIENT_ASKS` (the spec named `prompt_source`, which is held): the schema
  table case and the next.test publishing case go red. (b) `shownPatterns` without the `oldClientAsk(permission, own)`
  check: the schema case's look-alike rows and the phone and CLI look-alike cases go red. (c) the reply's
  `existing.patterns` back to `existing.info.patterns`: the next.test reply case goes red.

**Commands** (one file at a time, holding the Bun turn): `cd packages/schema && bun test --timeout 30000
test/permission-policy.test.ts`; `cd packages/engine && bun test --timeout 30000 test/permission/next.test.ts`, then
`test/cli/run/permission-marker.test.ts`, `test/computer/shell-after-screen.test.ts` and `test/tool/terminal.test.ts`
(both read the real Permission service in places; neither asserts these published patterns, so neither is edited);
`cd packages/app && bun test --timeout 30000 --preload ./happydom.ts src/phone/remote/permission-view.test.ts`; then
typecheck schema, engine, app and tui.

**Lane pointers to fold back.** ACP's "Always" option for a terminal the agent did not open
(`packages/engine/src/acp/permission.ts`:73 could pass `PermissionPolicy.shownPatterns(...)`), and the `prompt_source`
follow-up above.

**Docs.** A dated pointer in `connected-workspace-deviations.md` beside the CW-07-oldclient one.

## 2026-11-23: Q6-start-routes, option (a) for v2 (lead ruling)

**Evidence (main `ab4b352d4`).** Connect has its two review start routes,
`POST /experimental/session/:sessionID/connect` and `POST /experimental/connect/review` (engine
`server/routes/instance/httpapi/groups/connect.ts`), and its own request-key file ledger
(`packages/engine/src/connect/directory-request.ts`). VectorScope has its own owner-only
`POST /experimental/session/:sessionID/review` (`groups/review.ts`) and `ReviewRequestTable` (core
`review/request.sql.ts`, read by `review/request-store.ts`). Connect's reviews already run through VectorScope's review
service (CW-20). `owner-actions/connected-tools.md` §2 lists (a) keep, (b) thin aliases over VectorScope's route with
the ledger moved onto `ReviewRequestTable`, and (c) delete.

**Ruling (lead, safest).** Option (a): connect's routes and ledger stay as they are for v2, behind
`VECTOR_EXPERIMENTAL_CONNECT`. Options (b) and (c) change the public API and the regenerated SDK, move the desktop's
Remote allowlist, the workspace supervisor's allowlist, the app's, the phone's and the CLI's clients with them, and
need VectorScope files and its owner's agreement while scope-finish (#73) is open. Consolidation is revisited after the
redesign, with VectorScope's owner. No code, route, generated file or VectorScope doc changes.

**Docs.** `owner-actions/connected-tools.md` §2 (dated line) and a dated pointer in
`connected-workspace-deviations.md`.
`connected-workspace-spec.md`'s status paragraph ("consolidating the start routes and ledger waits on Q6") is outside
this branch's files and is left for the fold-back.

**Lane pointers to fold back.** `connected-workspace-spec.md` status paragraph and §13 Q6: a dated note that Q6 is
answered (a) for v2.

**Test.** None (docs only).

## 2026-11-23: hosted-computer-handoff, not in v2 (lead ruling)

**Evidence (main `ab4b352d4`).** The `cloud` effect and the always-asked `connect_cloud` consent exist (CN-14); no
member declares a `cloud` action, and the hosted-computer adapter (`connect/adapters/hosted-computer.ts`, Codium's
per spec §6) is not on main (`connect/adapters/index.ts` lists VectorScope, Hands and the GitHub agent). So nothing can
send code or a screen to the hosted computer today (`owner-actions/connected-tools.md` §5).

**Ruling (lead, safest; spends nothing).** Not in v2: no member gets a `cloud` action, and `connect_cloud` stays
unused. Whether any hand-off may ever send code to Codium's hosted computer, which spends money there, stays the
owner's question for after v2. Of CN-14's four preconditions for the first member that declares `cloud`, (3), the
old-client gap, is closed for 1.99.111 and 1.99.112 clients by CW-07-oldclient above; (1), (2) and (4) stay open.

**Docs.** `owner-actions/connected-tools.md` §5 (dated line) and a dated pointer in
`connected-workspace-deviations.md`.

**Owner items.** Any later yes to sending code to the hosted computer (it spends money).

**Test.** None (docs only).

## 2026-11-23: registry-ops-rows, no status-only rows in v2 (lead ruling)

**Evidence (main `ab4b352d4`).** The Connected tools list is built from the members `connect/adapters/index.ts`
registers (VectorScope, Hands and the GitHub agent) and the tool-reached members; it has no Codium ops (On Call,
Release Guard, Ship Desk), Remote or cloud-workspace rows. `connected-workspace-spec.md` §5 lists Codium ops as "status
only" once "a design for Vector everywhere" exists.

**Ruling (lead, safest; redesign UI is out of scope).** No status-only rows in v2: the list shows only members connect
can describe from this computer. Rows for Codium ops, Remote and cloud workspaces are revisited in the redesign, which
owns the Connected tools surfaces. No code, adapter or UI changes.

**Docs.** A dated pointer in `connected-workspace-deviations.md`.

**Test.** None (docs only).

## Restore hashes

After each mutation, restore the file and compare its sha256 with the one below (the file as of the newest commit that
changed it on this branch).

| File | sha256 |
|---|---|
| `packages/core/src/github-agents.ts` | `7e6ce1497db20c58f48f8d198ee6ab6950b118738fe012fb145da5537425ad5b` |
| `packages/engine/src/permission/index.ts` | `301e6f9a5326b3ad59656db13dd61726893763f004910444a3fe263069c24a12` |
| `packages/schema/src/permission-policy.ts` | `1685b4927527cdf3ecf22986903214dc3b73e8259503ae995a33c5d01cbdbd3c` |
| `packages/app/src/phone/remote/model.ts` | `431bd1090b5189eeff807545ec6e7e54c6d385091fd3da1a81118560621cd4ef` |
| `packages/engine/src/cli/cmd/run/permission.shared.ts` | `8a8c8c468140ae9d38e8661a45eb9ff51030d62df7aa840d730b10ab94494561` |
