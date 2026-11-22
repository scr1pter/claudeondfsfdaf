# hands-records-metadata: Hands docs link, step metadata and lane records

Branch `hands-records-metadata`, cut from origin/main `edbc4a8c3`. It covers six Vector v2 leftover items for Hands:
hands-user-guide-publish, D8-executed-count, D12.5-typed-handoff-reasons, HF-6-arm64-rows, HF-7-2-release-thread-credit
and hands-lead-rulings-D19-HF5. This file replaces the planned `hands-docs-link.md`, `hands-computer-metadata.md` and
`hands-ci-records.md`.

Hands stays off. No flag changes, `helperVersion` stays 1.0.15 (the native change is Windows-only fixture source), and
no generator runs: `ComputerPartMetadata` and `Computer.ToolInput` are not in `packages/sdk/openapi.json` or the
generated SDK types. `.github/workflows/computer-helper.yml`, `computer-workflow.test.ts`, `test.yml`,
`build-computer-helper.ts`, every `macos/` file, `identity.json` and `blocklist.json` are unchanged.

Test runs: the drafter did not hold the Bun turn, so no test was run while drafting. Each section names the test that
fails without its fix and the mutation to run; the verifier records the red run, the green run and the sha256 after
each restore under "Runs" below.

## 2026-11-21, hands-user-guide-publish: the Settings docs link stays hidden while the guide is a draft

**Problem.** `packages/app/src/components/settings-v2/computer.tsx` always rendered a button opening
`https://vectordev.ai/docs/${Hands.DOCS}`. That page is an unrouted draft (`packages/web/src/drafts/docs/vector-hands.astro`,
pinned unpublished by `packages/web/test/docs-hands.test.ts`), and the Computer tab shows on every desktop, so the
link opened a 404.

**Lead ruling (recorded).** Hide the link behind `Hands.DOCS_PUBLISHED = false`. Publishing the guide is the owner's,
with the Hands release.

**Change.**

- `packages/schema/src/hands.ts`: `export const DOCS_PUBLISHED: boolean = false` next to `DOCS`. Typed `boolean` so
  publishing is a one-word change and nothing narrows on the literal.
- `packages/app/src/components/settings-v2/computer-model.ts`: `docsLink(published = Hands.DOCS_PUBLISHED)` returns
  `https://vectordev.ai/docs/${Hands.DOCS}` when published, else `undefined`. Imports `Hands` from
  `@vectordevai/schema/hands` (no imports of its own, so no cycle).
- `computer.tsx`: the `computer-actions` block is wrapped in `<Show when={ComputerSettings.docsLink()}>{(url) => …}</Show>`
  and opens `url()`, the pattern `everywhere.tsx` uses for its jobs link. No i18n change: `computer.settings.docs`
  stays, still read by the hidden button.

**Tests (fail without, pass with).**

- `packages/app/src/components/settings-v2/computer-model.test.ts`, "docs link > Settings links to the Hands guide only
  once vectordev.ai serves it": `docsLink(false)` is `undefined`, `docsLink(true)` is the URL, `Hands.DOCS_PUBLISHED`
  is `false` and `docsLink()` is `undefined`. Red before: `docsLink` does not exist (TypeError) and
  `Hands.DOCS_PUBLISHED` is `undefined`.
- `packages/web/test/docs-hands.test.ts`, "the unreleased feature's page stays out of the published docs until Hands
  ships": adds `expect(Hands.DOCS_PUBLISHED).toBe(false)`, so publishing the page, which must change this test, also
  flips the constant and brings the link back. Red before: `undefined`.
- Mutation: make `docsLink` ignore `published` (always return the URL). The model test goes red on `docsLink(false)`.

**Docs.** Pointers in `docs/vector/build/hands-handoff.md` (header) and `docs/vector/owner-actions/hands-release.md`
(user guide bullet: publishing the page also means setting `DOCS_PUBLISHED = true`).

**Owner item.** Approve and publish the guide at /docs/vector-hands with the Hands release, and set
`Hands.DOCS_PUBLISHED = true` (and the docs-hands pin) in the same change.
