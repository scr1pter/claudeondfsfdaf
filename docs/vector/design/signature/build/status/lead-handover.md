# Handover from the lead's account

Written December 23, 2026. The owner gave builder A the whole plan. This is what the plan did not say yet.

## The website

- [#233](https://github.com/scr1pter/claudeondfsfdaf/pull/233) goes into `main` as soon as its checks are green; the owner said yes. The lead's account finishes that, checks the live site, and closes #231, which it replaces. Do not merge #231.
- It changes `packages/web`, `bun.lock`, and three boards in `canvas/` it plays from: `AgentDashboard`, `Browser-A` and `Chat`. Merge `main` into `redesign` after it. If a board differs, keep the copy on `redesign`, then run `bun test test/board-words.test.ts` in `packages/web`.
- The home page says its screens show "the next version". Take those lines out when v2 is out: `Lander.astro`, `AppShots.astro` and `test/landing-copy.test.ts`.
- [#68](https://github.com/scr1pter/claudeondfsfdaf/pull/68) changes public claims about the review pipeline. It waits for the owner.

## Two billing jobs the owner approved on November 25

They are the only exception to "leave tokenomics alone", and they never change a price, a cap, a rate or the funding formula.

1. **No sales before a model can be served.** Plans cannot be sold while no paid model has an accepted route, and plans with cloud hours also need a cloud computer provider. Half built, on the branch `cl-sales-readiness-guard`. Its last edits were never tested or reviewed.
2. **A real month-end report for the owner:** what Stripe took in, its fees and refunds, what OpenRouter and Vercel cost, and what is left. The data shapes and the read-only sources are written, on the branch `cl-month-end-report`; the report itself is not.

Neither is in `main`. Codium is not on sale, so nothing is at risk meanwhile. Both must be done before it is. `codium-payments.test.ts` needs Redis, so it only runs on GitHub.

## Older work

- 38 branches from November and early December that never reached `main` are on the branch [`old-work`](https://github.com/scr1pter/claudeondfsfdaf/tree/old-work), with an index. Never merge that branch: open a single one from its index. Most were replaced by later pull requests; nobody has checked each one.
- The owner asked for the whole repository to be put in good order, last of all, after the release.
