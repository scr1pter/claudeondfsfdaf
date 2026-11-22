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
