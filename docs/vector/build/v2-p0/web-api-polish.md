# web-api-polish: estimate race band, share revalidation, Codium usage strip and vote line

Branch `web-api-polish`, cut from origin/main `edbc4a8c3`. It covers three Vector v2 leftover items (wave B, 9 of 19):
24 (the estimate API's race band and the Race dialog's band), 25 (D7: the public share viewer revalidates with an ETag
instead of downloading the whole snapshot every 15 s) and website-cli-codium-polish (the account page's usage history
strip and the `vector codium` vote line). No other open PR touches these files (checked against every open head on
2026-11-21).

Flags: none flipped. `MODEL_PLANS_ENABLED` stays off, so the estimate route still answers 503 `MODEL_PLANS_DISABLED`
and the account page's Codium section stays gated. The share ETag (item 25) is live on the next deploy; it runs after
every existing check.

Drafted without the Bun turn: the tests below were written to fail without each fix, but the red and green runs and
the mutation checks are recorded by the holder of the Bun turn, one file at a time, in the "Runs" lines.

## 2026-11-21: 24, the estimate API's race band and the Race dialog's band

**Before.** `api/_lib/model-plan-estimate.ts` refused every `kind` except `hosted` with 400 `CODIUM_ESTIMATE_KIND`, so a
race (codium-build-spec.md B06, "share band from /estimate") had no band, and `packages/app/src/features/race/dialog.tsx`
showed none.

**Change.**

- API: the race form `{kind: "race", lanes, judge, task: "small" | "large"}`. Two to four different lane model ids
  and a judge id; a malformed body is 400 `MODEL_PLAN_REQUEST`. Every lane and the judge get the model form's refusals,
  through two helpers the model form now shares (`catalogModel`, `includedView`): unknown 400 `MODEL_PLAN_MODEL`, staged
  or unserved 503 `MODEL_PLAN_MODEL_UNAVAILABLE`, no plan 402 `MODEL_PLAN_REQUIRED`, above the plan 403
  `MODEL_PLAN_UPGRADE_REQUIRED` with the plan it needs. A model without a reviewed range is 400 `CODIUM_ESTIMATE_KIND`
  with the existing text. Each task is put on the 1.5x grid, so is their sum (`stepOf(Math.max(1, Math.ceil(...)))`),
  and the step is answered through `answerStep`: the same kept answer per (account, period, phase, daily share, step),
  the same pool rounding and the same bands as the model and hosted forms. `kind: "playbook"` keeps its 400
  `CODIUM_ESTIMATE_KIND` (24-playbook is the owner's).
- Desktop: `VectorAccountPlatform.estimate?(request)` (`packages/app/src/vector-account.ts`), the main-process
  `estimate(input)` beside `roadmap()` in `packages/desktop/src/main/vector-account.ts`, IPC `vector-account-estimate` in
  `ipc.ts` and the preload. The main process forwards only a race of two to four different `provider/model` ids, a
  judge id and a task size; the token goes only to vectordev.ai.
- App: the new pure module `packages/app/src/features/race/estimate-band.ts` (refs to whether to ask, and the line).
  The Race dialog asks after a successful Preview when every lane and the judge are `vector-plan/<id>` refs (not Codium
  Auto), and shows "About 2–5% of your Codium month, and 10–20% of today's limit." Refusals read as every Codium
  surface words that code (`ModelPlanStatus.gatewayFailure`, for example `CODIUM_ESTIMATE_KIND`: "Vector cannot
  estimate this kind of work yet."), otherwise vectordev.ai's or Vector's own words. Own-key races keep the plan view.
  A Task size choice (Large task, Small task) shows only for a Codium race; changing it asks again without a new
  Preview. Bands and percentages only.

**Lead rulings (recorded here).**

- Unit assumption, no new numbers: the reviewed `CODIUM_TASK_RANGES` (`api/_lib/model-plan-config.ts`, read only, never
  edited) are tasks per $10 of plan price, low end a large task, high end a small one. One task on model m uses the
  plan's monthly credits (the checked billing configuration's `credits` for the snapshot's plan) divided by
  `range * planPrice / 10`. The pool it is compared with is the account's own (`snapshotPool`: credits, carry, ramp), so
  a ramp raises the band and a carry lowers it, as on the other forms.
- The judge counts as one small task on its model, whatever task size the lanes do.
- Answers only on the 1.5x grid; bands and percentages only.
- The dialog's task size starts at Large: of the two, it never reads lower, the way every rounding of the estimate errs
  upward (P2).
- The API checks that lanes differ and does not check labs; the race spec (`packages/core/src/race/spec.ts`) already
  refuses two lanes or a judge from one lab before Preview succeeds.

**Tests.**

- `packages/web/test/model-plan-estimate-api.test.ts`, describe "the race form": "a race answers bands of the month and
  of today, with no amount, from the snapshot alone" (DeepSeek and GPT-6 Luna lanes, Haiku judge on the Plus fixture:
  small `1–2%`/`2–5%`, large `5–10%`/`20–40%`); "the same race asked twice answers the same kept step" (one key, cost
  step 26); "large tasks and more lanes never lower the band, and answers stay on the bands' grid"; "a run token is
  accepted, as on the model form"; "a lane or judge outside the plan, unknown, staged or unranged gets the model form's
  answers" (403 with no amount, 400, 503, malformed bodies, playbook still 400, unranged 400 `CODIUM_ESTIMATE_KIND`).
  The pinned case "locked, unknown, staged and unserved models and other kinds get chat's answers" now expects 400
  `MODEL_PLAN_REQUEST` for its malformed race body (the race form exists); playbook keeps 400 `CODIUM_ESTIMATE_KIND`.
  Red on main: every race answers 400 `CODIUM_ESTIMATE_KIND`.
- `packages/desktop/src/main/vector-account.test.ts`: "a race's Codium estimate is asked from the main process with the
  account token, in the dialog's shape only". Red on main: `controller.estimate` is not a function.
- `packages/app/src/features/race/estimate-band.test.ts` (new): whether a race asks, and the line. Red on main: the
  module does not exist.
- Mutation (to record): in `raceEstimateStep`, drop the judge's share
  (`const tasks = [...lanes.map((model) => taskMicro(model, body.task))]`). Expected red: "a race answers bands of the
  month and of today" (small race reads `under 1%`) and "the same race asked twice" (step 25). Restore and record the
  sha256 of `api/_lib/model-plan-estimate.ts`.
- CI: the web API lane that runs `model-plan-estimate-api.test.ts`, the desktop unit lane and the app unit lane.

Runs: (to record by the Bun-turn holder)
