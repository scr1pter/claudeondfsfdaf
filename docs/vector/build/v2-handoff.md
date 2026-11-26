# Vector v2: master handoff (2026-11-14)

Read this first. It is enough to pick up all the in-flight work from a fresh `git clone` of `scr1pter/claudeondfsfdaf` (public).

## The goal

1. **Finish every in-flight feature and get all of it into `main`.**
2. **Delete every branch except `main`.** Delete each one only once its work is fully in `main`, and record each deleted branch's last commit.
3. **Then** build the desktop redesign, Vector Signature (`docs/vector/design/signature/`).
4. **Then** build the new features it shows: On-call, Plan and Artifacts (plus the Simulator, commands and walkthrough).
5. **Ship as Vector v2, version 2.0.0.** There is no 1.99.113 release.

## Owner decisions in force

- **No long-lived integration branch.** Everything merges straight into `main`.
  - Every push to `main` deploys vectordev.ai (site, `api/` functions, redirects, crons) to production through Vercel.
  - New features therefore stay off by default behind their flags.
  - Check the branch's Vercel preview before each merge.
  - The temporary `v2` branch was used for the first merges. Once `main` equals `v2`, retarget any PR whose base is `v2` to `main`, then delete `v2`.
- **Merges.** The agent finishing this work may merge finished, reviewed, CI-green branches into `main` in the planned order without asking each time, and tells the owner after each merge.
  - Still ask first for: cutting or publishing a release, public or comparative claims, purchases, platform app registrations, and deleting branches that are not yet fully in `main`.
- **Ownership.** Every area is now this work's to finish, including Hands, which the owner says is done.
- **Version:** 2.0.0.
- **agent-environment** (the agent fully controls its own terminals and browser) is in v2 as a main feature.

## Rules (binding)

- **Never:**
  - force-push or use `--no-verify` (fix whatever the pre-push typecheck reports);
  - use `git stash`;
  - rebase or rewrite history that exists on origin (use merge commits).
- **Installs and turbo:**
  - Install with `bun install --ignore-scripts`.
  - Set `TURBO_CACHE_DIR` inside your own checkout before any turbo command or push.
- **Tests:** run them one file at a time from the package directory (`bun test --timeout 30000 <file>`), and typecheck per package or with `bun turbo typecheck --concurrency=2`. Full suites, browser and native lanes run only in GitHub CI. Heavy local runs crashed the owner's Vector app before.
- **Never, anywhere:**
  - read credential files;
  - put the owner's email in the repository (commit as `Vector <bot@vectordev.ai>`);
  - name the open-source project this code was forked from, in code, docs or commits.
- **Tokenomics and benchmarks:** never edit tokenomics or benchmark *files*; another agent owns them. The merged tokenomics branches were deleted with the owner's yes.
- **The owner's computer:**
  - Never start or restart the owner's Vector app.
  - Never let Hands or any test drive the owner's real screen, keyboard or browser.
- **Pushing `main`:**
  - On the owner's Mac, push `main` only from `~/.cache/vector-main` with `git push origin main-wt:main`.
  - Elsewhere, only fast-forward pushes or GitHub PR merges.
  - Never touch the owner's main checkout in the session folder.
- **Flags stay off by default:** `MODEL_PLANS_ENABLED` (Codium), `VECTOR_EXPERIMENTAL_CONNECT`, `VECTOR_EVERYWHERE_ENABLED`, `VECTOR_GITHUB_BRAIN_ENABLED`, native isolation, Hands (until onboarding), cloud workspaces.
- **Known CI flakes.** Re-run once with `gh run rerun <id> --failed`, and only when the failed job matches one of these and nothing else failed:
  - class (d): a job whose log shows 'oh no: Bun has crashed' and no failing test (any OS); a panic in scrollback.surface or runtime.test.ts needs a root cause (ci-harness-repairs.md, re-run classes; 25 Nov 2026);
  - Windows: `local-fit`, `prompt` 3 s, `task-size` 30 s, effect-flock contention, `task-manage-abort` 2 s (`local.test.ts` probe 400 was dropped on 21 Nov 2026: `e817fe51`, merged with PR #40, gives one-address identity reads the full identify budget, and later Windows shards holding `local.test.ts` are green);
  - packet-capture DNS (UDP to 198.18.0.53:53) or the 55-minute setup timeout;
  - GitHub "Failed to CreateArtifact";
  - Vite "Outdated Optimize Dep" 504;
  - `engine review.test.ts:1050` failing because a random SHA contains "987". That is a known test bug in tokenomics territory: never edit that file.
- **CI triggers:**
  - `test.yml` and `verify.yml` run on `pull_request`.
  - `typecheck.yml` runs on PRs into `main` and `v2`.
  - On other branches, dispatch them with `gh workflow run <file> --ref <branch>`.

## Where things stand (2026-11-14, about 07:30 UTC)

**Status on 21 Nov 2026 (v2-closeout-ci; this section is kept as the 14 Nov record).** Every lane in the table below
reached `main`. PR #33 (`release-finish`, merge `b362fdf6`) carried the assembly; GitHub shows #21, #25, #29, #30, #31
and #32 as merged with it because #33 contains their heads. Later work merged in #34 to #54 (v2-integration.md "Merged
pull requests"), then #55 (`3e90df62`), #57 (`5a5b5619`), the Everywhere PR #56 (`153f9a22`) and #59 (`4fc245b6`); each
of those merge commits is on main's first-parent history. Per lane, now:

- `v2-hands`: in #33, finished in #40 (`hands-finish`, `2f64aca2`).
- `v2-complete`: never created as a branch; superseded by the #33 assembly plus the connect (#38, `7e440a27`),
  brain-transport (#43, `7c7508d2`) and Everywhere (#56) lanes. VectorScope (`scope-finish`) is still open.
- `cloud-workspaces`: in #33, finished in #34 (`workspaces-finish`, `1b1563dd`).
- `agent-environment` and `v2-locks`: in #33.
- `v2-codium-acceptance`: B09 to B11 were done in #36 (`codium-finish`, `b5cbad1c`; codium-deviations.md "Codium
  finish: B10 acceptance" and the two "Codium finish: B09" entries). B08 and A59 moved to the brain-transport lane
  (codium-deviations.md "What stays open").

**Status on 25 Nov 2026 (cl-v2-records).** The four v2 leftover P0 records that waited for a fold-back are folded
where their files are free (`v2-p0/cl-v2-records.md`): #69 `everywhere-push-guard` (`23d09a96`), #70
`job-instruction-hold` (`31dcb41b`), #71 `erase-gap-fixes` (`3d3b508d`) and #76 `hosted-download-billing`
(`609763f7`) merged, #71's and #76's decisions are in codium-deviations.md, and the records stay in `v2-p0/`. Their
pointers for vector-everywhere-deviations.md, vector-everywhere-handoff.md and vector-everywhere-spec.md wait until no
open pull request holds those files. Every other merge since 21 Nov is in v2-integration.md "Merged pull requests".

"Other branches still to resolve" below is superseded by v2-integration.md "Branches to delete".

**In `v2` (and going to `main`):**
- #26 process ownership (supersedes #23, closed).
- #27 release coordination.
- Codium #24 (Track A A29–A58, Track B B01–B11 source; supersedes #28, closed).
- The docs: `v2-integration.md` (merge log, plus the list of deleted branches with their SHAs), `v2-spawn-review.md`, `v2-finish-plan.md`, and this file.
- The design folder.

**Done 2026-11-14:** `main` was fast-forwarded to `v2` at `983fe7025` (#26, #27, Codium and the docs; `v2` test run 43567384542 green on its re-run). Open PRs were retargeted to `main` (#21, #29, #30, #31). `v2` now equals `main`. Delete it once no running lane still references it, and target `main` for everything.

**Lanes that were in progress.** Each may have pushed commits and a draft PR into `v2`. Check `gh pr list`, re-fetch, and continue from the branch head.

| Branch | What it is | Left to do |
|---|---|---|
| `v2-hands` | Hands (computer use) integration, from `hands`. Hands is done: last code commit `a0e5ce8e8` all green; unsigned package handoff `4eb9f52fd` | Merge `main` in and resolve 10 conflicts per `v2-spawn-review.md`:<br>• `task/shells.ts`: Hands' `beforeSpawn` recheck runs before #26's `background.start` writes a job row.<br>• `pages/layout.tsx`: Codium's `sendPhoneAlert` moves into Hands' `ask-notifications.ts`.<br>• Eight mechanical files.<br>Then review, CI and merge. Close #22 |
| `v2-complete` (**not created yet**: the build step stopped before pushing; follow `docs/vector/build/v2-notes/v2-complete-plan.md`, which gives the exact merge order, all 14 conflict resolutions and the Tier A / B / C fix lists) | One combined branch for @vector, VectorScope, connected workspace and Vector everywhere, built from `build-complete` (`00b87034f`). Estimate: 1–1.5 days for a reviewed, green branch with Tier A fixed; 2–3 days with Tier B | Fold in `v2`/`main`, plus the stopped lanes `v2-vector`, `v2-scope`, `v2-connect` and `v2-everywhere` (all on origin), and the review findings for connect and everywhere.<br>Resolve process spawn per `v2-spawn-review.md`: one signaler per spawn, the owner is the outermost layer, and the Windows background path keeps the isolation floor.<br>Renumber VectorScope's Brain migrations after Codium's `20261213`/`20261214` and add an ordering test.<br>After Hands lands, merge `main` again and resolve the Hands × @vector/scope/connect conflicts.<br>Full CI, three-lens review, merge. Close #25 |
| `cloud-workspaces` (#21, base `v2`) | Persistent cloud sessions | Merge `main` in. Move `closeCloudWorkspaces` into Codium's staged `finishAccountDeletion`. Change "credits" to percentages-only copy. CI, review, merge |
| `agent-environment` | The agent's own terminals and browser (original commit `0806bafd7`) | Bug review, finish on top of `main`'s newer process and browser pieces, tests, CI, review, merge |
| `v2-codium-acceptance` | Codium B09, B10 and B11 acceptance runs | Finish, CI, merge. B08 waits until @vector is in |
| `v2-locks` | Lock follow-ups: `forceRemove` swallowed errors, twin `flock.ts` mkdir, `LockCompromisedError` message | Finish, CI, merge |

**State when this session stopped its lanes (2026-11-14, about 18:00 UTC).** All work was pushed; nothing is left only on the owner's Mac. Re-fetch, check each PR's latest CI, and continue from these heads:
- `v2-hands` at `3d5a45a09`, PR #30 (base `main`): the v2 merge and conflict resolution were in progress. Last commit: "count Hands' computer.state in the public event manifest". Full CI not confirmed.
- `agent-environment` at `fa938a090`, PR #32: Verify and typecheck green. Last commit: "double and right clicks". Full test not confirmed. Set the PR base to `main` if it still says `v2`.
- `cloud-workspaces` at `d0300404e`, PR #21 (base `main`): Verify and typecheck green. Full test not confirmed.
- `v2-locks` at `06814f1df`, PR #31 (base `main`): the three lock fixes are done and documented. Verify and typecheck green. Full test not confirmed.
- `v2-codium-acceptance`: never started. Do B09–B11 from scratch.
- `v2-complete`: not created. Follow `docs/vector/build/v2-notes/v2-complete-plan.md`.
- Draft PR #29 (`v2-scope`) is superseded by the `v2-complete` plan. Close it once `v2-complete` has its own PR.

**Other branches still to resolve:**
- `build-native-shell` and `build-isolation` (@vector native isolation): merge switched off after `v2-complete`. Its real-machine qualification is a shipping gate.
- `owner-setup`, `build-coordination` and `codium-legal`: docs-only, merge them. `codium-legal` holds the legal drafts for the owner's legal read.
- `hands-diagnostics`: 10 commits not on `hands`. Check whether they are superseded, then merge or drop.
- `hands-ui-check`: contained in `hands`.
- `finish-checks` and `codium-track`: everything in them is already merged. Delete them.
- `benchmark-before`: one benchmark commit that conflicts in `test.yml`. The owner decides.
- `vectorscope`: stale and superseded by the scope fold. Delete it after `v2-complete` merges.
- Only on the owner's Mac: `r2-downloads` (parked; the owner decides) and `ci-tmp-90acb30c` (temporary; drop).
- `build-candidate`, `build-complete`, `build-integrate`, `build-github-ui`, `vector-at-mention`, `build-scope*`, `build-connect`, `connected-workspace`, `vector-everywhere` and `build-everywhere`: all fold into `v2-complete`. Check that `build-everywhere`'s extra runner tests are included.

## After those merges

1. **Codium:**
   - B08: job dispatch screen, live run reader, Redis/Lua upload hardening, Brain-history encryption.
   - The A59 joint check with @vector. The last two registrations (repository binding reader, ops run starter) are built on `codium-api-fixes` (2026-11-21, `api/_lib/ops-registration.ts`); the joint check on main follows its merge.
   - _21 Nov 2026 (v2-closeout-ci):_ B08 is built in source through the brain-transport lane: BT03 `c4ec2c83`
     (upload store against real Redis), BT07a `1d36447e` and BT07b `569d1643`, merged in #43 (`7c7508d2`); its
     leftovers are in the B08 row of codium-track-b-checkpoint.md. A59: see the line above; its two missing registrations are now in
     `api/_lib/ops-registration.ts` on main.
2. **@vector:** V27 runtime (save and restore, runner attestation, desktop Brain transport, preview and import) and V30 acceptance. V31 comes after A49.
   _21 Nov 2026 (v2-closeout-ci):_ V27 is built (BT05 `8f742520` save and attest, BT06 `a89fe7a0` restore); V30's two halves are BT09
   `aa925ff8` and BT10 `d49acedf`; V31's opt-in Ship Desk capture job is BT12 `1b6c02d9`, with `VECTOR_SHIP_DESK`
   unset. All are in main through #43. Still with the lead: the artifact-key thread binding, the server-side visibility
   field and the Ship Desk mitigations (vector-at-mention-progress.md, "Still with the lead" and "Deferred, and for the
   lead").
3. **VectorScope:**
   - The VS-12 executor, VS-14, 15, 18, 19 and 26.
   - Wiring of VS-23/24/25/27/28/34/42/43/44, with defaults unchanged.
   - VS-05 and VS-13, plus the GitHub and Codium halves.
   - _21 Nov 2026 (v2-closeout-ci):_ owned by the VectorScope lane (`scope-finish`), which has not merged.
   - _25 Nov 2026 (cl-v2-records):_ `scope-finish` merged as #73 (`f8451dc0`, 24 Nov); v2-integration.md "Merged pull
     requests".
4. **Connected workspace:** CW-20 to CW-25. Turning it on by default is the owner's Q1.
   _21 Nov 2026 (v2-closeout-ci):_ CN-01 to CN-20 merged in #38 (`7e440a27`), with Connect off. Open: the lead's PR items in
   connected-workspace-handoff.md ("For the lead at PR review"), and the owner's Q1 and Q6.
5. **Vector everywhere:** Phase 3 (laptop route), Phase 4 (Actions fallback) and Phase S (settings, site pages, docs).
   _21 Nov 2026 (v2-closeout-ci):_ EV-01 to EV-33 merged in #56 (`153f9a22`), behind `VECTOR_EVERYWHERE_ENABLED`. What remains before go-live
   is vector-everywhere-handoff.md "Lane work with no package yet".
6. Regenerate the SDK, openapi and help snapshots once, and fix the fallout.
   _21 Nov 2026 (v2-closeout-ci):_ items 6 and 7 are being done on the `version-regen` branch (version 1.99.120 and the one-time
   regeneration), not yet merged.
   _25 Nov 2026 (cl-v2-records):_ `version-regen` merged as #60 (`bcfdbf81`, 21 Nov). It set the desktop version to the
   1.99.120 placeholder, moved `MIN_AGENTS_CLI` to 1.99.121 above it, and updated `bun.lock` and the GitHub workflow
   snapshot; it changed no SDK, openapi or help snapshot file, so this line does not call item 6 done. Item 7's 2.0.0
   retarget waits for the owner's version decision.
7. **Version 2.0.0 everywhere:**
   - desktop and CLI;
   - `MIN_AGENTS_CLI` and `MODEL_PLANS_MIN_CLIENT`;
   - the 44+ files that mention 1.99.113;
   - the live site's "Coming in desktop 1.99.113";
   - the release docs and policy names.
8. Full CI green on `main`, plus a check of the production site.
   _21 Nov 2026 (v2-closeout-ci):_ not yet: main's post-#56 test.yml run 44885765033 failed in computer-helper mac-test (macos-15-intel);
   see codium-deviations.md, B01 under the open items.
   _25 Nov 2026 (cl-v2-records):_ main's test.yml push run 45732340721 at `dbeb0666` passed (41 jobs; the 10 skipped are
   dispatch-only lanes), and B01 is closed by it (codium-track-b-checkpoint.md). The other workflows and the
   production-site check are not recorded here.
9. **Delete every remaining branch except `main`.** Verify each first with `git rev-list --count main..<b>` or `git cherry`, and record its last commit in `v2-integration.md`. Close leftover PRs.

## Owner-only items

These block shipping, not merging.

- **Hands:**
  - Apple Developer ID and Azure Trusted Signing.
  - Device checks: a clean Mac, Windows 11, and reset on macOS 14, 15, 26 and 27.
  - Legal, name and icon.
  - Decisions O1–O5.
- **Codium A60:**
  - The legal read.
  - Stripe, an OpenRouter account and terms, Cloudflare.
  - Signing and HMAC keys, VAPID, vault salt, R2, `remote.vectordev.ai`, Supabase SQL, the Vercel spend webhook.
  - The go-live switches, and the open questions in spec section 8.3.
- **@vector:**
  - Register the GitHub App (not named "vector").
  - Set `VECTOR_RUN_TOKEN_SECRET` and `VECTOR_RUN_ARTIFACT_SECRET`.
  - A live OIDC check and acceptance on a private repository.
- **Vector everywhere:** Slack, Linear and Jira apps; the data key and the offer signing keys; privacy text.
- **VectorScope:** an evaluation key with a $50 limit, a pilot, and publishing the CLI to npm.
- **Cloud workspaces:** the hosting list and the billing decision.
- **Connected workspace:** Q1, and the held-back capabilities.
- **GitHub:** the `codium-test`, `hosted-production` and `vectorscope-eval` environments, plus branch protection on `main`.
- **Release:**
  - Release-candidate checks RC-01 to RC-12 on Mac and Windows.
  - The default-behavior sign-offs and privacy wording.
  - Whether helpers get terminal access, and whether settings import works in non-git folders.
  - Vector Labs on the pricing page, which the current tests forbid.
  - The two Codium sentences on `docs/tokenomics.astro`.
- **Outside:**
  - Security reviews of Remote, the hosted computer and the revert-PR path.
  - A trademark search for "Vector Hands".

## Key documents

- `docs/vector/build/v2-notes/`: the combined-branch plan (`v2-complete-plan.md`), the @vector and VectorScope plan notes, and the review findings for connect and everywhere.

- `docs/vector/build/v2-finish-plan.md`: the full assessment, conflicts and merge simulation, and owner decisions A0–A21. It was written before the owner's later answers, which this file supersedes.
- `docs/vector/build/v2-spawn-review.md`: how process spawn, ownership and isolation must combine.
- `docs/vector/build/v2-integration.md`: the merge log and the list of deleted branches with their SHAs.
- **Per-area specs and handoffs:**
  - `codium-build-spec.md` and `codium-track-b-checkpoint.md`;
  - `vector-at-mention-spec.md` and its progress notes;
  - `vectorscope-remaining.md`;
  - `connected-workspace-handoff.md` and `vector-everywhere-handoff.md`;
  - the hands docs on `hands`.
- `docs/vector/design/signature/`: the redesign. Its README links the live canvas.

## How to work

- **One lane per area, each on its own branch.** For each lane: build, then review from two or three angles (correctness and security, data, fit), repair, get CI green, check the Vercel preview, then merge.
- **Re-fetch before every push.** If someone else's commits appeared, merge them in; never overwrite them.
- **Too many lanes at once** fill GitHub's runner queue and hit the shared API rate limit, so poll gently.
