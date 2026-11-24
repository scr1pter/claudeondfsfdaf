# connect-permission-rulings: Connect permission rulings for v2

Branch `connect-permission-rulings`, cut from origin/main `edbc4a8c3`. It covers six Vector v2 leftover items:
CW-22-github-handoff, CW-07-oldclient, CW-07-oldclient-wider, Q6-start-routes, hosted-computer-handoff and
registry-ops-rows. This note replaces the planned `connect-oldclient-marker.md`, `actions-withhold-connect.md` and the
`owner-lane-rulings.md` entries for Q6, hosted-computer-handoff and registry-ops-rows.

Every lead ruling below was made on 21 Nov 2026 by the session that holds the lead role for v2.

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
- Not changed, by ruling: the TUI prompt (`packages/tui/src/routes/session/permission.tsx`) lists patterns only for
  `external_directory` and workflow asks, which are never marked, and decides "Always" on `canAlwaysApprove`, which is
  false for both connect permissions either way; the CLI run prompt shows neither connect ask's patterns (it falls back
  to "Call tool"); the optional `task/attention.ts` summary (a quiet note to the agent, which may now end with the
  marker) is left as is. The app dock has no new unit test: its fixture (`session-permission-dock.test.tsx`) is outside
  this branch's files; the shared `shownPatterns` is tested in schema and through the phone.

**Known effect.** A 1.99.111 or 1.99.112 client lists the raw `after-web connect_write` or `after-web connect_cloud`
as a pattern. It still asks every time, which is the point.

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
  `permissions.list()`); `packages/engine/test/connect/fix.test.ts` › "an agent's merge asks connect_write with the diff
  before its edit ask, every time, and a no merges nothing" (`[path.join("src", "list.ts"), "after-web connect_write"]`,
  read from `permissions.list()`); `packages/engine/test/connect/loop.test.ts` › "fix in a worktree: the child writes
  only its owned files, has no network, and merging asks again with the diff" (the same pair, read from
  `Permission.list()` by `answering`). The case before it in `hub.test.ts` ("an action declared cloud when the hub was
  built asks connect_cloud on every hand-off…") reads the hub's own `call.ask` input and stays `["hosted.review"]`.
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

## Restore hashes

After each mutation, restore the file and compare its sha256 with the one below (the file as of the newest commit that
changed it on this branch).

| File | sha256 |
|---|---|
| `packages/core/src/github-agents.ts` | `7e6ce1497db20c58f48f8d198ee6ab6950b118738fe012fb145da5537425ad5b` |
| `packages/engine/src/permission/index.ts` | `06e595b0c1a3ab9e9b985a5d0da6c722e6831295d6c76b459e4169de7577c778` |
| `packages/schema/src/permission-policy.ts` | `7e97ed944dcdb945ba5a9b9babcd42f5a41365b583848ec92921d0c29c865f92` |
| `packages/app/src/phone/remote/model.ts` | `431bd1090b5189eeff807545ec6e7e54c6d385091fd3da1a81118560621cd4ef` |
