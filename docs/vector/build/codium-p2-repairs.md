# P2 integration review repairs

These repairs follow clean main integration commit `9ccc9372` (Codium `615855fb` plus exact approved main `dfc98974`). The canonical and next worktrees remain frozen while the parent coordinator reviews and publishes the integration tree. No live provider call, setup application, deployment, sales change or account setting was performed.

## Payment-method portal flow

The contract's explicit `payment_method_update` flow was missing from the billing route and account helper. It now opens that Stripe portal flow with the account's own customer and the existing no-change configuration. Only cancellation performs the paid-subscription lookup and releases a scheduled downgrade. Card updates therefore work for an existing customer with no active subscription or a past-due plan, while sales and Codium are off and provider management is unavailable. The completion redirect uses the existing account `model_plan=updated` return recognized by the desktop billing window. The request contains no subscription field for a card update.

The actual HTTP regression exercises both a desktop token with no subscription and a browser session with a past-due subscription. It verifies the exact portal form and preservation of the saved downgrade. It failed against the prior source with HTTP 400 before the repair. Existing legacy change-flow refusals and cancellation behavior remain covered by the complete HTTP file.

## Owner sales readiness

The owner dashboard's effective sales summary now calls the same `requireModelPlans` configuration guard used by checkout. It no longer treats a present Stripe key and four price IDs as full service readiness. Its generic configuration reason exposes no missing secret or raw exception. Stripe owner diagnostics are still read independently when their own credentials are usable.

The new regression starts with complete configuration and a fresh open funding reading, confirms sales ready, then removes `OPENROUTER_MANAGEMENT_KEY`. The old source still reported sales open; the repaired source reports configuration incomplete while retaining the known subscription count. The owner fixture explicitly supplies the previously omitted webhook and portal settings so this failure is isolated to the management key.

## Historical Stripe identities and the name guard

A14's CI [run 40798014006](https://github.com/scr1pter/claudeondfsfdaf/actions/runs/40798014006) failed the repository plan-name scan in [job 123199080856](https://github.com/scr1pter/claudeondfsfdaf/actions/runs/40798014006/job/123199080856). Its four matches were the exact historical product comparisons and fixtures required to migrate old monthly products and archive owned one-time prices safely. The ownership checks and their readable strings are preserved.

The guard now has four explicit exact-file/exact-trimmed-line historical exceptions, each with a migration or fixture reason and each required to occur exactly once. Regression cases still reject numbered names in current product creation, modified lines in the permitted files and the same historical lines in any other path. No setup file or current offer is broadly exempted. The complete guard and setup migration tests pass after the repair.

## Validation

Files ran individually through `vector-serial` from package directories with thirty-second per-test timeouts, local fake provider/auth services and an ephemeral localhost Valkey. The server is stopped at the end of the validation batch.

- `packages/web/test/model-plans-api.test.ts`: **44 passing**.
- `test/codium-owner.test.ts`: **35 passing**, including its real-Valkey atomic intent case.
- `test/codium-plan-names.test.ts`: **6 passing**, including the complete repository scan and exact exception checks.
- `packages/web/test/model-plan-setup.test.ts`: **31 passing** against the in-memory Stripe setup fake.
- API typecheck from `packages/engine`: `bun typecheck --project ../../tsconfig.json` passed.
- Web Astro check passed across 187 files with zero errors, zero warnings and 101 informational hints.

Total: **116 passing tests across four files**. Both behavioral regressions failed against unchanged source first. The first broader owner run then exposed a test assertion that compared a one-row array to the full four-tier projection; it was narrowed to the intended plan row and the complete file passed. Independent targeted review closed with no confirmed blocker in the portal, dashboard or historical-name exception changes. Parent-coordinated full pre-push checks, push and phase CI remain pending.

## A15/A16 phase review (2026-11-21)

No recorded phase review covered A15 (`73cd78a4`, the staged catalog) or A16 (`071dfe37`, marked callers and token
revocation): both lie between P2's `d04a2808` and P3's range (`codium-deviations.md`, "Phase reviews still to run").
This is that review, by a reviewer who wrote neither package, on origin/main `edbc4a8c3` (drafted on wave B branch
`codium-server-review`; record in `v2-p0/cl-v2-records.md`). It is a static review: no test was run for it.

**Read in full.** `api/_lib/model-plan-caller.ts`, `api/_lib/desktop-account.ts`, `api/account/cli-exchange.ts`,
`api/account/cli-code.ts`, `api/_lib/model-plan-models.ts`, `api/_lib/cli-token.ts` and `api/_lib/revocation.ts`.
**Read in part.** The callers' exchange, sign-out and answer checks in `packages/desktop/src/main/vector-account.ts`
(`logout`, `consume`) and `packages/engine/src/cli/vector-account.ts` (`signOut`, `exchange`); the run verifiers'
revocation (`cloud-agents-run-token.ts` `requireLive`, `hosted-run.ts`, `hosted-sessions.ts` `runTokenRevoked`); chat's
catalog gate (`model-plan-chat.ts`, `gatewayPlanModels` and `verifiedGatewayModel` in `model-plan-catalog-policy.ts`);
`modelPlansMinClient` and `modelPlanRequireMarkedTokens` (`model-plan-config.ts`); estimate's caller gate; the test
names and cases of `packages/web/test/model-plan-caller.test.ts`, `desktop-account.test.ts`,
`model-plan-models-api.test.ts` and `test/model-plan-cli-tokens.test.ts`; `codium-a15-catalog-notes.md` and
`codium-a16-callers-notes.md`.

**Checklist.**
- Marked and unmarked callers: chat and `/models` accept a `vct_` grant only with a signed `desktop` or `cli` claim
  unless `MODEL_PLAN_REQUIRE_MARKED_TOKENS=false` (default true); an unmarked grant let through by the override, or by
  estimate's explicit `unmarked`, is a `cli` caller, never `desktop`. Headers choose a purpose hint only; run-only
  purposes from a header count as `task`. Holds.
- Token revocation: account deletion writes the account-wide mark (`revokeAccountTokens`), which every `vct_`, `vrt_`
  and `vht_` caller check reads, failing closed on a store error; a single `cli` grant's `jti` mark is checked at every
  use. A freeze moves `runs:revoked-before`, read by both run verifiers. A plan's end needs no token revocation: chat
  and `/models` read the snapshot. Sign-out (desktop `logout`, CLI `signOut`) deletes the local credential only; A16
  made single revocation an internal helper with no request-facing route by design (`codium-a16-callers-notes.md`,
  "PKCE and revocation"). Holds as designed.
- Code purpose (`expect`): both consumers of `/api/account/cli-exchange` send it (desktop `sign-in` or `delete`, CLI
  `cli`), the server refuses a code saved for another purpose before consuming it (`c3fad4228`), and each client still
  checks the credential it got (desktop: a `desktop` claim; CLI: a `cli` claim with a `jti` for the same user). Holds.
- Replay and one-time use: the exchange's Lua reads, checks state, PKCE challenge, expiry and purpose, and deletes in
  one step; a wrong binding never burns the code; the record also lapses after 300 seconds. Holds.
- Rate limits: code mint 20 per 5 minutes per IP and 10 per account; exchange 30 per 5 minutes per IP and 8 per code,
  all persistent (fail closed); chat per minute from the plan's caps; estimate 20 a minute per account. `/models` and
  status have none (observation 2).
- Catalog staging: `/models` lists only `servedPlanModels` (catalog minus `models-off` minus routes without accepted
  evidence); chat refuses a staged candidate (503), anything outside the catalog (400), a switched-off or unqualified
  route (503) and a locked model (403) before any hold; old clients get unlocked, non-manual models only.
  `CODIUM_CATALOG_UPDATED` is pinned by `model-plan-entitlements.test.ts`. Holds.

**Findings.** None confirmed in the four reviewed files, so nothing is fixed and no mutation applies. A review with no
finding is a valid close (the task's own rule); what was read is listed above.

**Observations for the lead (not defects against the contract; nothing changed).**
1. Sign-out does not revoke a `cli` grant at the server: a copied `cli` token stays valid until it expires (90 days)
   or the account is deleted. A16 chose this deliberately; a request-facing revoke route would be a new public route.
2. `/models` and status carry no per-account rate limit. The contract asks for none (§4.12: store reads only), and both
   are polled; a limit would need its own ruling.
3. Contract text: S3 (`codium-build-spec.md`) lists chat, `/models` and the services' own endpoints as the only places
   run tokens are accepted, while estimate accepts them through their verifiers by design (`model-plan-estimate.ts`,
   pinned by `model-plan-estimate-api.test.ts`). Left to the spec's owner.

**Re-checked on 25 Nov 2026** (branch `cl-v2-records`, origin/main `dbeb06661`). Of the files read in full or in part,
only `api/_lib/cloud-agents-api.ts` changed on main after `edbc4a8c3`: #75 (`e3b601aae`) checks a run's thread against
its event at mint (`runThreadAllowed`, 403 `EVENT_NOT_ALLOWED` before any token is minted) and refuses a review token at
artifact-key (403 `ARTIFACT_KEY_NOT_ALLOWED`). That part was re-read: it adds refusals only, and artifact-key still
calls `requireRunToken` with `revokedBefore` before them, so the revocation checks above are unchanged and no marked
caller is involved. The result stands: no confirmed finding.
