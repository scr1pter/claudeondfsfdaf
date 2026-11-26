# cl-connect-rulings: Connect and cloud-workspace rulings and small fixes for v2

Branch `cl-connect-rulings`, cut from origin/main `c89a69bd1`. It covers seven Vector v2 leftover items:
CW-22-github-handoff (OWNER-14), Q6-start-routes (OWNER-11, the `connected-tools.md` part), hosted-computer-handoff
(OWNER-15, the `connected-tools.md` part), registry-ops-rows (OWNER-18), B8c-flag-readers, cw-doc-line33 and
cw-limit-wording. It folds in the drafted entries `connect-permission-rulings.md` and `connect-workspaces-fixes.md`
(never on main), keeping only these seven items' sections.

The lead rulings below were made on 21 Nov 2026 (CW-22) and 23 Nov 2026 (the others) by the session that holds the
lead role for v2, and recorded on this branch on 25 Nov 2026. None is money, public copy or production configuration.

**Runs.** The drafter of this branch did not hold the Bun turn, so no test, typecheck or mutation was run while
drafting. Each section names its proving test, the source file to restore for the red run, and the mutation. The
Bun-turn holder records the red and green runs and each mutation's result here, one test file at a time
(`bun test --timeout 30000 <file>` from the package folder), and records the sha256 of the source file after each
restore.

## 2026-11-25: CW-22, `connect` is withheld on GitHub Actions; `task` is not built in v2

**Evidence (main `c89a69bd1`).** Core `github-agents.ts` `WITHHELD` (:78) holds `browser`, `vector_cloud`,
`vectorcloud`, `research_browser` and `researchbrowser`, not `connect`. Engine `tool/registry.ts` `actionsWithheld(id)`
(:140) reads `GithubAgents.withheldOnActions` per call, and the registry filters every listed tool by it (:478). The
registry offers `connect` whenever `experimentalConnect` is on (:463). So a run on GitHub Actions whose environment set
`VECTOR_EXPERIMENTAL_CONNECT` was offered `connect`, which hands code to the other connected members.
`registry-actions.test.ts`'s Connect case checked only the bridged and computer ids on Actions.

**Rulings (lead, 2026-11-21).** (1) `connect` is withheld on GitHub Actions. (2) CW-22's `task` action (posting a
`/vector` request) is not built in v2; the @vector on GitHub row stays list-only. A later yes to `task` stays the
owner's, after v2.

**Change.**

- `packages/core/src/github-agents.ts`: `"connect"` joins `WITHHELD`, and the comment says why. The match stays the
  exact id, so `connected`, `reconnect` and the `connect_fix` agent's name (core `connect/policy.ts` `FIX_AGENT`) are
  not withheld. The hosted API also loads this file (`api/_lib/cloud-agents-*.ts`), but none of it calls
  `withheldOnActions`, and the change only narrows. No import was added.
- `packages/engine/src/connect/adapters/github-agent.ts`: the header comment records both rulings. No code changed.
- `packages/engine/src/tool/registry.ts` and `registry.test.ts` are not edited: the registry reads the set.

**Tests (red before).**

- `packages/core/test/github-agents.test.ts` › "bridged, computer and Connect tools are withheld, close names are not"
  (renamed from "bridged and computer tools are withheld, close names are not"): `connect` is in the withheld list, and
  `connected`, `reconnect` and `connect_fix` are in the offered list.
- `packages/engine/test/tool/registry-actions.test.ts` › "explicit Connect opt-in offers it to build without changing
  private GitHub tool fences": after the Actions block, `actions.ids` and `actions.build` do not contain `connect`. The
  local half is unchanged. The registry is built outside Actions, so this also proves the withholding is read per call.

**Runs (owed to the Bun-turn holder).** Red-before: restore `packages/core/src/github-agents.ts` from origin/main, run
`bun test --timeout 30000 test/github-agents.test.ts` from `packages/core`, expect "bridged, computer and Connect tools
are withheld, close names are not" red (`connect` left in the withheld filter); then, still restored, run
`bun test --timeout 30000 test/tool/registry-actions.test.ts` from `packages/engine`, expect "explicit Connect opt-in
offers it to build without changing private GitHub tool fences" red (`actions.ids` contains `connect`). Green: the same
two runs on the branch. Mutation: remove `"connect"` from `WITHHELD`, expect both cases red. sha256 of
`packages/core/src/github-agents.ts` after restore: owed.

**Docs.** `owner-actions/connected-tools.md` §3 (a dated line replaces the "@vector's owner's decision" bullet) and
`vector-at-mention-spec.md` INV-S13 (dated note). The pointers for `connected-workspace-deviations.md` and
`connected-workspace-release.md` §1.4 are under "Lane pointers to fold back".
