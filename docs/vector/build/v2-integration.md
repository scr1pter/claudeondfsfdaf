# Vector v2 integration

Vector v2 is the next release. It ships together with the desktop redesign. There is no separate 1.99.113 release.

**Current source assembly (14 November):** PR #33 joins the surviving feature branches for direct integration into
`main`, including the owner-approved historical benchmark and the archive-only legal disposition. It is awaiting
exact-head CI and preview qualification. The earlier `v2` merge-order table below is historical; see
[the current integration record](./main-integration-2026-11-14.md) for included source and held runtime/owner gates.
No branch should be deleted from this assembly until its contents are verified in `main` and its last SHA is recorded.

**Update (21 November):** PR #33 merged into `main` as `b362fdf6`. See "Merged pull requests" below for every merge since.

**How integration works:**

- Every finished feature branch merges into the `v2` branch. Only Vercel previews deploy from it.
- `main` and the live site stay as they are until v2 ships. Then `v2` merges into `main` once, and that merge publishes the site.
- Each branch merges only when it is finished, reviewed, and green on CI at its head.
- Conflicts are resolved on the feature branch, never on `v2`.

The version becomes **2.0.0**. The 1.99.112 and 1.99.113 strings are retargeted in one change after the feature merges.

## Merge order and status (2026-11-14)

| Step | Branch / PR                                                      | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `process-finish` (#26): background command ownership and cleanup | Merged into v2. Supersedes #23 (closed).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2    | `release-coordination` (#27): release tooling                    | Merged into v2. Its 1.99.113 names move to 2.0.0 in the version change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 3    | `codium` (#24)                                                   | Merged into v2. Off behind `MODEL_PLANS_ENABLED`. Supersedes #28 (closed). Still open: B08–B11 acceptance, the A59 joint check after @vector, and the A60 owner gates.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 4    | `v2-vector`: @vector, built from `build-integrate`; replaces #25 | In progress: sandbox lane, red test groups, V27 runtime, V30 acceptance. The process-spawn conflict with #26 is resolved per `v2-spawn-review.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 5    | `cloud-workspaces` (#21)                                         | Finished on `workspaces-finish` (WS-01 to WS-05), awaiting its PR: workspace cleanup inside Codium's staged account deletion, tested against the real workspace supervisor; the token revocation re-asserted in each follow-up check pass, stopping at `revoke` when the write fails (`review-fixes`' DP-2 fix `cbf83048`, not yet in `release-finish`, is the best-effort form); usage shown only as percentages; the account and workspace page tests in CI. The `cloud-workspaces` branch is retired (its head `d0300404` is in PR #33). CW-24's proxy routes moved to the Connect lane (CN-19, not built yet). Off by default. |
| 6    | `hands` (#22)                                                    | Built by Codex. Codex merges v2 into `hands` and resolves its conflicts there, following `v2-spawn-review.md`. Then it merges into v2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 7    | `v2-scope`: VectorScope, the fold of the `build-scope*` branches | In progress: fold, Brain migration order after Codium, the 7 known failures, missing modules.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 8    | `v2-connect`: connected workspace, from `build-connect`          | In progress: final review, the CW-08 gaps, Verify. CW-20 to CW-25 come after their dependencies.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 9    | `v2-everywhere`: Vector everywhere                               | In progress: final review, runner tests, Verify. Phases 3, 4 and S come after Codium and @vector are on v2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 10   | `build-native-shell`: @vector native isolation                   | After step 4. Needs its qualification matrix.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 11   | `agent-environment`: the agent's own terminals and browser       | In progress: bug review, finish, update onto v2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

Closing note, 21 Nov 2026 (v2-closeout-ci): every step above reached `main`, through #33 (`b362fdf6`) and the lane PRs
in "Merged pull requests" below, except step 7 (VectorScope, `scope-finish`), still open. Step 10's native isolation is
in main switched off (#35 `native-qualify`, `2034e1da`); its real-machine qualification is still a shipping gate.

## main

On 2026-11-14 the owner chose to have everything live in `main` with no long-lived integration branch. `main` was fast-forwarded to `v2` at `983fe7025`, and every later merge goes straight into `main`. Each push to `main` deploys vectordev.ai, so new features stay off by default.

## After the merges

1. Retarget the version to 2.0.0, including the live site copy that still says "Coming in desktop 1.99.113".
2. Build the redesign (Vector Signature) behind a flag on v2.
3. Then build the new features it shows: On-call, Plan and Artifacts.

Owner gates such as signing, the legal read, Stripe, platform registrations and device checks can finish during the redesign. They are listed in each area's own owner-actions notes.

## Merged pull requests (16 to 26 November 2026)

Each pull request below merged into `main` with a merge commit. The merge commits were checked against `git log` (each subject ends in its PR number, and each is an ancestor of `main` `f3d7ac74`), and the head branches against the GitHub API. Dates are UTC. The last four rows (#55, #57, #56, #59) were added on 21 Nov 2026 by v2-closeout-ci: each merge commit is on main's first-parent history at `4fc245b6`, and each head branch matches its PR's CI runs. The rows from #58 on were added on 25 Nov 2026 by cl-v2-records: each is a merge commit on main's first-parent history at `dbeb0666` (`git log --first-parent`), and each head branch, merge commit and merge time is the pull request's own on GitHub (`gh pr list --state merged`). From #85 on, most rows are Codex's pull requests; #73 is VectorScope's lane.

| PR   | Branch                       | Merge commit | Merged |
| ---- | ---------------------------- | ------------ | ------ |
| #33  | `release-finish`             | `b362fdf6`   | 16 Nov |
| #34  | `workspaces-finish`          | `1b1563dd`   | 16 Nov |
| #37  | `e2e-linux-budget`           | `33fc9fbc`   | 16 Nov |
| #35  | `native-qualify`             | `2034e1da`   | 16 Nov |
| #39  | `windows-stop-observe`       | `3ab7858e`   | 16 Nov |
| #40  | `hands-finish`               | `2f64aca2`   | 16 Nov |
| #38  | `connect-finish`             | `7e440a27`   | 16 Nov |
| #41  | `ci-install-retry`           | `dabc4821`   | 16 Nov |
| #44  | `parse-test-windows`         | `dc89e4ec`   | 17 Nov |
| #42  | `windows-stop-guardian`      | `4bb9bcb2`   | 17 Nov |
| #43  | `brain-transport`            | `7c7508d2`   | 17 Nov |
| #36  | `codium-finish`              | `b5cbad1c`   | 20 Nov |
| #47  | `ownership-windows`          | `56b2862b`   | 20 Nov |
| #46  | `stop-release-thread`        | `6a771354`   | 20 Nov |
| #48  | `windows-engine-timeouts`    | `481973c9`   | 20 Nov |
| #49  | `scrollback-bun-crash`       | `14cb9720`   | 20 Nov |
| #50  | `piped-output-drain`         | `8e34d05e`   | 20 Nov |
| #52  | `native-build-parallel`      | `c776fb60`   | 20 Nov |
| #51  | `policy-acl-timeout`         | `15f3ba77`   | 20 Nov |
| #53  | `region-compile-budget`      | `3670461a`   | 20 Nov |
| #54  | `windows-test-budgets`       | `f3d7ac74`   | 21 Nov |
| #55  | `v2-final-docs`              | `3e90df62`   | 21 Nov |
| #57  | `review-pipeline-site`       | `5a5b5619`   | 21 Nov |
| #56  | `everywhere-finish`          | `153f9a22`   | 21 Nov |
| #59  | `wal-busy-timeout`           | `4fc245b6`   | 21 Nov |
| #58  | `review-every-change`        | `c661617c`   | 21 Nov |
| #63  | `worktree-test-cleanup`      | `e2b72686`   | 21 Nov |
| #60  | `version-regen`              | `bcfdbf81`   | 21 Nov |
| #65  | `codium-api-fixes`           | `94823aee`   | 21 Nov |
| #66  | `engine-core-fixes`          | `b87cc462`   | 21 Nov |
| #69  | `everywhere-push-guard`      | `23d09a96`   | 21 Nov |
| #67  | `v2-closeout-ci`             | `6601d963`   | 21 Nov |
| #70  | `job-instruction-hold`       | `31dcb41b`   | 21 Nov |
| #71  | `erase-gap-fixes`            | `3d3b508d`   | 22 Nov |
| #64  | `hands-stop-guardian`        | `e0f5477a`   | 22 Nov |
| #72  | `design-whole-app`           | `0daede23`   | 22 Nov |
| #61  | `helper-pgrep-warmup`        | `a884354a`   | 22 Nov |
| #62  | `hands-native-diag`          | `f92ad134`   | 22 Nov |
| #76  | `hosted-download-billing`    | `609763f7`   | 22 Nov |
| #74  | `startup-acl-fixture`        | `edbc4a8c`   | 22 Nov |
| #80  | `phone-review-window`        | `e11d6466`   | 22 Nov |
| #78  | `spend-cap-follow`           | `a89bb094`   | 22 Nov |
| #77  | `windows-shard-split`        | `97553d29`   | 22 Nov |
| #83  | `review-followups`           | `7dfbed39`   | 22 Nov |
| #84  | `task-wait-listen`           | `c515de62`   | 22 Nov |
| #75  | `vector-mention-fixes`       | `e4509d4e`   | 22 Nov |
| #82  | `install-ps1-cmdlets`        | `32d676a2`   | 24 Nov |
| #81  | `codium-run-headroom`        | `150c362a`   | 24 Nov |
| #79  | `workspace-clone-depth`      | `4becdeb9`   | 24 Nov |
| #85  | `attention-fixture`          | `ab4b352d`   | 24 Nov |
| #88  | `support-receipt`            | `f3db26e1`   | 24 Nov |
| #86  | `hands-stop-measure`         | `01f911c2`   | 24 Nov |
| #73  | `scope-finish`               | `f8451dc0`   | 24 Nov |
| #89  | `codium-judge-tests`         | `14dd5437`   | 24 Nov |
| #90  | `connect-review-settings`    | `1bd36371`   | 24 Nov |
| #91  | `gateway-test-types`         | `0db585dc`   | 24 Nov |
| #92  | `review-retry-warning`       | `34a7629e`   | 24 Nov |
| #93  | `holder-cold-proof`          | `7bc89de9`   | 24 Nov |
| #95  | `brain-owner-import`         | `fe465939`   | 24 Nov |
| #96  | `publish-artifact-id`        | `b60d766c`   | 24 Nov |
| #101 | `everywhere-job-link`        | `0a81d682`   | 24 Nov |
| #94  | `github-session-fixture`     | `2631d4f7`   | 24 Nov |
| #97  | `relay-body-limit`           | `c3ad2671`   | 24 Nov |
| #105 | `phone-review-browser`       | `00613bfc`   | 24 Nov |
| #103 | `ops-resolver-status`        | `55c598dc`   | 24 Nov |
| #111 | `everywhere-relay-outage`    | `769ab1bd`   | 24 Nov |
| #126 | `github-status-outbox`       | `db9944cd`   | 25 Nov |
| #109 | `macos-process-ownership`    | `fc0c4825`   | 25 Nov |
| #107 | `brain-reply-screen`         | `0657fc7c`   | 25 Nov |
| #112 | `actions-body-visibility`    | `d3219350`   | 25 Nov |
| #164 | `normalize-stop-repeat`      | `2f13b2d6`   | 25 Nov |
| #155 | `pty-fd-evidence`            | `0f472f8b`   | 25 Nov |
| #137 | `protect-job-worktrees`      | `77c1d43c`   | 25 Nov |
| #173 | `windows-holder-fix`         | `60050e66`   | 25 Nov |
| #172 | `hands-stop-retry`           | `327fbc11`   | 25 Nov |
| #174 | `hands-worker-expiry`        | `eaab918e`   | 25 Nov |
| #152 | `windows-acl-completion`     | `c89a69bd`   | 25 Nov |
| #169 | `order-relay-flags`          | `8bc9a0b7`   | 25 Nov |
| #117 | `everywhere-repository-port` | `dbeb0666`   | 26 Nov |

GitHub also shows #25, #29, #30, #31 and #32 as merged at the same time as #33, because #33 contains their heads.

PR #45 (`uia-first-lookup`) was closed without merging. Still open on 21 November: the Everywhere lane (`everywhere-finish`) is about to open its pull request, and VectorScope (`scope-finish`) is in progress in another session.

Still open on 25 November 2026: 42 pull requests, #68 (`review-pipeline-live`, the owner's held draft) and Codex's drafts from #98 to #171 (their branches are under "Branches to delete", "Not listed"). The Everywhere lane merged as #56 and VectorScope as #73.

## Deleted branches

On 2026-11-14, with the owner's yes, these 41 branches were deleted from GitHub. Every commit in them was already in `main`. Each can be restored from its last commit with `git push origin <sha>:refs/heads/<name>`.

| Branch                     | Last commit                                |
| -------------------------- | ------------------------------------------ |
| `benchmark-browser-policy` | `6683a088471822927f5315172e69c1933f5781f2` |
| `cancellation-observation` | `b86c3fbf4824d46b2203de5a09de61359cdc285b` |
| `codex-continuation`       | `481ff836bbc2621c939c32947094c4676d313be0` |
| `codex-resume`             | `d3c52c7f68373a30eb973f531e13259d392a5a36` |
| `compaction-accounting`    | `1a3d07c4a947674c3db68f6bbc7690a8c0288587` |
| `cost-profiler`            | `ba05adb5300f1ebac62ab13c23a13498bd4cc703` |
| `funding-carry`            | `7c171eac9a5709a48272287653a80fd3ce6c7de2` |
| `funding-continuation`     | `6f68b7e8e8e339d16552f6ca1baa44fd0feba99a` |
| `harbor-heavy`             | `76ac36500fc116332c8fef4c0648095c24e26803` |
| `harbor-round-two`         | `367660e67ddd25c9f5b06e6ee150e2b55ec906e8` |
| `harbor-runner`            | `6abd514a5a467af62b96058f59a2bffb9873fd0c` |
| `headless-stage`           | `d858eda13c25d3e889c3fa8d86bdd7f52dd9c941` |
| `headless-startup`         | `39513195d5ddb2be3bda460a6864853a379a7b5e` |
| `heavy-foundry`            | `8ce4af881b98aaef2d73979073910f5a538c4f31` |
| `heavy-funding`            | `aef258212e5e320eb2e0ceed6432473d97997b93` |
| `heavy-nav-fix`            | `61fbc62b435db3c3912f4b74f447ea4532ff3c78` |
| `heavy-team-policy`        | `253936035a345bc9b93de3f1313472091d500fa8` |
| `heavy-team-runner`        | `ee12d1328ca3d63714a4aa61059924904ab9a3fa` |
| `idle-heartbeat`           | `661d3b36c34c68181d3b9c9b551862f8f40517ff` |
| `investor-brief`           | `30203938d4aad1281ae61c3bf5deb94295a58762` |
| `layout-diagnostics`       | `5a20e7faf764db2d6b4969a4fd028d091b986a90` |
| `legacy-step-accounting`   | `94c27c67185bbce343e0fa0eac4ec60bb801e343` |
| `maintenance-holdout`      | `764c217b897a645c93cec5486e8b1f742e866a29` |
| `maintenance-stage`        | `4760d3854ea37f581779f1e96aa1002a7de6e572` |
| `meter-source`             | `6f1e4181d517822db7d33270785ef3b60983e095` |
| `multiagent-study`         | `c9e8f3b656d8da5373704a1fe2d3c16f70dfd6e6` |
| `publication-accounting`   | `89525f448be3d2c650af528b1328d210e822d149` |
| `research-evidence`        | `914a9decafee2c6491d09e952510e8d325ec966b` |
| `self-evolving`            | `a68c0488191d42d26324dcac50ce94dfbfc44fba` |
| `support-inventory`        | `7324b427b29d18abbc0b946a49674d35791c4843` |
| `team-runner`              | `698acd510d4109af67c345c89b83077aa4f7309f` |
| `tokenomics-complete`      | `587be6478aff24e2cdf98192269bc2bd3ca755bd` |
| `tokenomics-delivery`      | `f2eb5a90f52309b3f77b67770686e484507c000d` |
| `tokenomics-efficiency`    | `bd537fd2ccd35984bf705264daa1331bb4f39feb` |
| `tokenomics-envelope`      | `a35c03d6a9bb16f16ec0187ad69c6c6420d10f19` |
| `tokenomics-focus`         | `893b9629224dc4249f08c0e18712511437a35a22` |
| `tokenomics-gaps`          | `94312a121d639919bfa5e78aadc421a0c8485d95` |
| `tokenomics-scale`         | `479303cf229badc0fa2c770f27d7d845dfa4fa68` |
| `tokenomics-unsettled`     | `46e63cdd28d32382c14a9a1e55afbf53cf9ee18f` |
| `tool-compose`             | `1bfcc3fbbcd47692a503576aef5f8be7859e2ac5` |
| `v2-loop-signatures`       | `dae48615985f03e85c9dede9ba0b4556a3da39f2` |

### Prepared final cleanup batch (not yet deleted)

Superseded on 21 November 2026 by "Branches to delete" below, which rechecks every remaining branch against `main` `f3d7ac74`.

The owner requested main-only branch storage. These 42 feature-branch tips were verified against source assembly
`2aaa4f5e28efe14c630e892146fad28239f48813`: each is an ancestor or has no unique patch under `git cherry`.
This is a recovery registry and prepared queue, not a claim that deletion already happened. Before deletion,
recheck each exact remote tip against the merged `main`; retain any branch that moved or has a unique patch.
The temporary assembly branch is handled only after its final CI-qualified tip reaches `main`.

| Branch                 | Recorded tip                               | Inclusion proof  |
| ---------------------- | ------------------------------------------ | ---------------- |
| `agent-environment`    | `fa938a090bc60f427809db5b904796594432cd7c` | ancestor         |
| `benchmark-before`     | `3abfbd1c3555c8efdc4e7a26b1ac178e3488c9d6` | ancestor         |
| `build-candidate`      | `dfc26ee931fb622beac46ce800e9a65dafadd915` | ancestor         |
| `build-codium`         | `1bff87a46d28f582aea829e19eb232cc9c5fe0e9` | ancestor         |
| `build-complete`       | `00b87034faa1e3c1604ab7160f5e5c33f3745805` | ancestor         |
| `build-connect`        | `a8234d9ac34f74bb84d48bce17c0de48d4b18c38` | ancestor         |
| `build-coordination`   | `41dac6f728ee67dc083950614fd143b0d45507b4` | patch-equivalent |
| `build-everywhere`     | `5053d4907383ef31a61844995215eb86a53e7845` | ancestor         |
| `build-github-ui`      | `017f7144b031649967c0a1cae4f0a5be23bef34c` | ancestor         |
| `build-integrate`      | `ceed2426aa546ecc7d18357ebb1058d4598b3832` | ancestor         |
| `build-isolation`      | `cf34ffe29e5cd1b5fd05d5749f6ee4a418500b8d` | ancestor         |
| `build-native-shell`   | `faa1fa09b697b900e6125ad316a7e961de616981` | ancestor         |
| `build-process`        | `a193d18d9053f4240443415c64b9935fb2a7f8ec` | ancestor         |
| `build-scope`          | `0dcd814e6ac69edefcdffb10ff4bbd95c7062398` | ancestor         |
| `build-scope-checks`   | `7bbf4d88bca2302bb74940919597fe513ea00979` | ancestor         |
| `build-scope-joined`   | `3bb2b2ba223ced69af19ff67465de1adee34e646` | ancestor         |
| `build-scope-owner`    | `892202d4a603e7e0afc75065bb8459c2825e17c8` | ancestor         |
| `build-scope-ui`       | `e00d579b3f7ffc1a62ea1f8050aadf5c266257d5` | ancestor         |
| `build-scope-wire`     | `82cbb103e3c8ebf1299ce81a1197e93dbf2205a4` | ancestor         |
| `build-scope-witness`  | `5d672a22898770f7b3cca865dacc36586b98d513` | ancestor         |
| `cloud-workspaces`     | `d0300404e9e280891cda85122bee21bf47eb2b02` | ancestor         |
| `codium`               | `1ce8f5f3012fa2b5de738dc234773e07ce226c0d` | ancestor         |
| `codium-legal`         | `fd4db7f47ff1553658aff5817049e1f6dbdbb1bb` | ancestor         |
| `codium-track`         | `c262f74b33fdf3b8b5faddbc24395891227878be` | patch-equivalent |
| `connected-workspace`  | `9d77e1942e596a00b4fb7739adf88466a3ba54c8` | ancestor         |
| `finish-checks`        | `00b50f72b90ed1885b50098ed2e9eaf0cbeedf5a` | patch-equivalent |
| `hands`                | `4eb9f52fdf2ee7d04a1da0bdc1f394ca9ff70dec` | ancestor         |
| `hands-diagnostics`    | `ead163391a558f7a94c1fdb589b87b2c71bb1a84` | ancestor         |
| `hands-ui-check`       | `24b21a02727f578fbefbd1d599f00da50b0c4237` | ancestor         |
| `native-finish`        | `f141ef16e1a1306c065531ef22088f06103d143e` | ancestor         |
| `owner-setup`          | `6f4a7c5bb8940bb32888677ea23247208b4c7c68` | patch-equivalent |
| `process-finish`       | `3ec7fb14b7533133e04589f754cb9041e054f26d` | ancestor         |
| `release-coordination` | `4df0956d98b4e0406d314c496a7054a0d9ecb1ae` | ancestor         |
| `v2-connect`           | `0c58e7f698ccc47fd7e4c16e2dea9f6e5ea22237` | ancestor         |
| `v2-everywhere`        | `40e7086143bad6bd6bc53d586f93ffae5082c55c` | ancestor         |
| `v2-hands`             | `3d5a45a09f0126f77591902901adfe934ec7511f` | ancestor         |
| `v2-locks`             | `06814f1df410c7105ef4f1a83dcf80d467a41611` | ancestor         |
| `v2-scope`             | `76b5619f1b63038c7c2fe7bbb9edb653baacbe6f` | ancestor         |
| `v2-vector`            | `5dbdcfb4669575ddb936c9d83b97d25613abfba4` | ancestor         |
| `vector-at-mention`    | `c0d10fb85a0cecc8264abd0bb37693a95d93e07d` | ancestor         |
| `vector-everywhere`    | `890bb072b096bf380d245321a4120ef07b12b2ea` | ancestor         |
| `vectorscope`          | `bee92d8e92ab8b058814e5825e381602b87d279a` | ancestor         |

## Branches to delete

This session's GitHub access refuses branch deletion (HTTP 403), so the owner deletes these on GitHub. Each can be restored from its last commit with `git push origin <sha>:refs/heads/<name>`. Branch deletion stays the owner's (OWNER #38).

Rechecked on 25 November 2026 by cl-v2-records, against `main` `dbeb0666` (#117). GitHub's branch list (`gh api repos/<owner>/<repo>/branches`, read-only) had 113 branches that day, `main` included, and every tip it listed equalled the local remote-tracking tip, so nothing was fetched: each branch was checked locally with `git merge-base --is-ancestor <sha> origin/main` and, when that failed, `git cherry origin/main <sha>`, in a full (not shallow) clone. A shallow clone gives false "not an ancestor" answers here, so do not repeat the check in one. The lists of 21 November (62 fully in main, 5 for the owner) were checked against `f3d7ac74`; since then 55 of those branches left GitHub, and 38 other branches on GitHub reached `main`.

Not listed: `main`, and the head branches of the 42 open pull requests, none of which is in `main`: #68 `review-pipeline-live`, #98 `github-error-label`, #99 `mint-step-env`, #100 `playbook-allowlist`, #106 `publish-check-evidence`, #108 `github-history-links`, #110 `phone-review-hold`, #113 `brain-preview-route`, #114 `everywhere-single-run-record`, #115 `brain-returned-import`, #116 `everywhere-harness-close`, #118 `everywhere-publication-ack`, #119 `brain-returned-ipc`, #121 `tracker-stage-copy`, #123 `everywhere-tracker-mappings`, #124 `linear-authority-batch`, #128 `scope-authorization-followups`, #131 `stabilize-engine-fixtures`, #133 `ci-node24-runtime`, #138 `retry-relay-refresh`, #139 `batch-task-git`, #140 `replay-held-settlements`, #141 `keep-jira-cancelled`, #142 `label-desktop-github`, #143 `phone-alert-status`, #144 `everywhere-pref-authority`, #145 `check-everywhere-continue`, #146 `test-task-output`, #147 `ship-local-validate`, #150 `verify-github-thread`, #153 `reserve-everywhere-worktrees`, #156 `bind-everywhere-sessions`, #157 `record-tracker-privacy`, #158 `race-lab-recognition`, #160 `estimate-cache-fence`, #161 `document-sandbox-writes`, #162 `polish-connected-reviews`, #163 `reclaim-dead-bindings`, #165 `check-cached-cost`, #167 `preserve-tool-metadata`, #170 `review-dismissal-reader`, #171 `workspace-sql-ownership`. All but #68 (the owner's held draft) are Codex's. No `cl-` branch is on GitHub.

### Fully in main (48 branches)

Each branch's last commit is an ancestor of `main` (`dbeb0666`). 30 of them are Codex's (marked in the last column): 29 from its own merged pull requests, and `shell-fd-evidence`, whose pull request (#151) was closed after its commit reached `main` through #155. Ask before deleting a branch Codex may still use. `scope-finish` is VectorScope's lane, merged as #73.

`design-whole-app` merged as #72 (`0daede23`), so the redesign reads its layout from `main` (`docs/vector/design/signature/`). The earlier advice to keep the branch for the redesign now means: merged, delete it when the owner agrees.

| Branch                       | Last commit                                | Date       | Pull request         |
| ---------------------------- | ------------------------------------------ | ---------- | -------------------- |
| `actions-body-visibility`    | `825ef466cad3f47a85294c512ec8ab5ee2ce2a64` | 2026-11-24 | #112 (Codex)         |
| `attention-fixture`          | `9f19b091caf2caf8a54ddf254dc9c835660f0db9` | 2026-11-22 | #85 (Codex)          |
| `brain-owner-import`         | `34c05708fdb475d61ed3b0983e7f7354f9526cbd` | 2026-11-24 | #95 (Codex)          |
| `brain-reply-screen`         | `e1ddd00ae07707f6dcee69d2347761b95c3a529e` | 2026-11-24 | #107 (Codex)         |
| `codium`                     | `1ce8f5f3012fa2b5de738dc234773e07ce226c0d` | 2026-11-12 | #24                  |
| `codium-judge-tests`         | `9f048b02a079c5f382defc8faa897d94f26e9617` | 2026-11-24 | #89 (Codex)          |
| `codium-legal`               | `fd4db7f47ff1553658aff5817049e1f6dbdbb1bb` | 2026-11-13 | none                 |
| `codium-run-headroom`        | `f12524e9cd07473849a90fcd3b421e1d31f5d13e` | 2026-11-22 | #81                  |
| `connect-review-settings`    | `a3630d65e952bd9f8136ef0f17bc540b27890c16` | 2026-11-24 | #90 (Codex)          |
| `design-whole-app`           | `43f8870041620facfafe47e491ad509a309dcbf4` | 2026-11-21 | #72                  |
| `e2e-linux-budget`           | `0137cda3e2b403fd241558da807a70cc216364a3` | 2026-11-16 | #37                  |
| `everywhere-job-link`        | `28cb83ae682be0af98312c6b3a76b9e0014558ca` | 2026-11-24 | #101 (Codex)         |
| `everywhere-relay-outage`    | `f29d2abb5a595b261c48aae93933bffc136f0e99` | 2026-11-24 | #111 (Codex)         |
| `everywhere-repository-port` | `ef24cac09951e997d580815e84e1b53a68f978aa` | 2026-11-25 | #117 (Codex)         |
| `gateway-test-types`         | `07e8d7eb8b4120a209c9bc31565a602f6da92bf3` | 2026-11-24 | #91 (Codex)          |
| `github-session-fixture`     | `e70195bdf11fdc4d12f7fcb91d99c291ccc701ac` | 2026-11-24 | #94 (Codex)          |
| `github-status-outbox`       | `5e4b86049ae895677f50f8b8c766e89f26a13c16` | 2026-11-24 | #126 (Codex)         |
| `hands-stop-measure`         | `7b94b24a320d072614ed774d66f992e751d449b3` | 2026-11-24 | #86 (Codex)          |
| `hands-stop-retry`           | `27583df3c03b2a89cad3d914b551f16b2f03a3b3` | 2026-11-25 | #172 (Codex)         |
| `hands-worker-expiry`        | `ece4d14d6563524f059f287bd064c8a56511d64e` | 2026-11-25 | #174 (Codex)         |
| `holder-cold-proof`          | `54f3a137108598eae70f9ce7dff4a4c32c4cd3be` | 2026-11-24 | #93 (Codex)          |
| `hosted-download-billing`    | `5a404d6b94c28a75f584e546f6da8e50ac08a000` | 2026-11-21 | #76                  |
| `install-ps1-cmdlets`        | `c2735a6e8c93ed484f622aa09ac11edceaa35baf` | 2026-11-22 | #82                  |
| `macos-process-ownership`    | `dc84861868ee3b5998e94675fcc87dbf9f797e4b` | 2026-11-24 | #109 (Codex)         |
| `normalize-stop-repeat`      | `8895036ff5ef5ffe187e6506ae0b4ee6e637ba3c` | 2026-11-25 | #164 (Codex)         |
| `ops-resolver-status`        | `db8dda3b944623aeac254de661791a81562a8eb4` | 2026-11-24 | #103 (Codex)         |
| `order-relay-flags`          | `c4d1c606fb58158326aaf3b86313cea444f52b43` | 2026-11-25 | #169 (Codex)         |
| `phone-review-browser`       | `99758e1d75bbe7a8d796a798cda59eb74d361238` | 2026-11-24 | #105 (Codex)         |
| `process-finish`             | `3ec7fb14b7533133e04589f754cb9041e054f26d` | 2026-11-13 | #26                  |
| `protect-job-worktrees`      | `0a4ed5d90d24919212681acb50a0c4f6d0ff3888` | 2026-11-25 | #137 (Codex)         |
| `pty-fd-evidence`            | `434d6c5e550fd7fb88ee144962218e8a2e59e0fe` | 2026-11-25 | #155 (Codex)         |
| `publish-artifact-id`        | `bd91e0a105432f24a3277985e4f8b64ee4f92b6b` | 2026-11-24 | #96 (Codex)          |
| `region-compile-budget`      | `5002a8ce40891b919f2da5fc37485374284c97cb` | 2026-11-20 | #53                  |
| `relay-body-limit`           | `442b67620cda1dc9c5f500b71212bb08fc7678de` | 2026-11-24 | #97 (Codex)          |
| `release-coordination`       | `4df0956d98b4e0406d314c496a7054a0d9ecb1ae` | 2026-11-13 | #27                  |
| `release-finish`             | `67ec3a60a59973b252cf442ae25e1b3311ce60e5` | 2026-11-16 | #33                  |
| `review-retry-warning`       | `3cdf3b0a6e0e6b2a98c315c8523bbeaa0f6a463c` | 2026-11-24 | #92 (Codex)          |
| `scope-finish`               | `95b06fc4332492095270702bcb9d06a17cf5211b` | 2026-11-24 | #73                  |
| `shell-fd-evidence`          | `c5ffeaf3fe677d7b086330e5efac580e60720245` | 2026-11-24 | #151 (closed, Codex) |
| `spend-cap-follow`           | `05fa5518e5784730561b97970422a50d1c186658` | 2026-11-22 | #78                  |
| `stop-release-thread`        | `47ca8cca8275c78a3f21cf82df181334ee1cb0b1` | 2026-11-20 | #46                  |
| `support-receipt`            | `6f9c37a4137f0f8ed34857247731886dc6f9df78` | 2026-11-24 | #88 (Codex)          |
| `vector-mention-fixes`       | `c373b1d8665123a65ad64a3d5d1a4605c79ab8b7` | 2026-11-22 | #75                  |
| `vectorscope`                | `bee92d8e92ab8b058814e5825e381602b87d279a` | 2026-11-08 | none                 |
| `windows-acl-completion`     | `33854ed63eff60688f728906ee6fd8ab18d63a5c` | 2026-11-25 | #152 (Codex)         |
| `windows-holder-fix`         | `09f1c8520f1079f3d4111ae41a1fe2d71dfcbfb7` | 2026-11-25 | #173 (Codex)         |
| `windows-test-budgets`       | `625153c74946bd0e8b0e46ca8806980d7843a5f1` | 2026-11-20 | #54                  |
| `workspace-clone-depth`      | `1c6a0fb4d2ca653fb8beca3aae79a6cd872463fb` | 2026-11-22 | #79                  |

### Kept (1 branch)

`benchmark-before` is in `main`, but benchmark branches belong to another agent and are deleted only on the owner's word.

| Branch             | Last commit                                | Date       |
| ------------------ | ------------------------------------------ | ---------- |
| `benchmark-before` | `3abfbd1c3555c8efdc4e7a26b1ac178e3488c9d6` | 2026-11-10 |

### Already gone from GitHub (55 branches of the 21 November lists)

These branches of the 21 November lists are no longer on GitHub. Each recorded last commit is still in `main`: 51 as ancestors, and `build-coordination`, `codium-track`, `finish-checks` and `owner-setup` with every patch in `main` (`git cherry`). So nothing was lost; when they went is not known here. A branch merged after 21 November and since deleted is restorable from its merge commit under "Merged pull requests".

| Branch                    | Last commit                                | Date       | In main as       |
| ------------------------- | ------------------------------------------ | ---------- | ---------------- |
| `agent-environment`       | `fa938a090bc60f427809db5b904796594432cd7c` | 2026-11-14 | ancestor         |
| `brain-transport`         | `0d18f75035688348171f5f97b878fb3303bbc7cc` | 2026-11-17 | ancestor         |
| `build-candidate`         | `dfc26ee931fb622beac46ce800e9a65dafadd915` | 2026-11-14 | ancestor         |
| `build-codium`            | `1bff87a46d28f582aea829e19eb232cc9c5fe0e9` | 2026-11-12 | ancestor         |
| `build-complete`          | `00b87034faa1e3c1604ab7160f5e5c33f3745805` | 2026-11-14 | ancestor         |
| `build-connect`           | `a8234d9ac34f74bb84d48bce17c0de48d4b18c38` | 2026-11-14 | ancestor         |
| `build-everywhere`        | `5053d4907383ef31a61844995215eb86a53e7845` | 2026-11-14 | ancestor         |
| `build-github-ui`         | `017f7144b031649967c0a1cae4f0a5be23bef34c` | 2026-11-12 | ancestor         |
| `build-integrate`         | `ceed2426aa546ecc7d18357ebb1058d4598b3832` | 2026-11-14 | ancestor         |
| `build-isolation`         | `cf34ffe29e5cd1b5fd05d5749f6ee4a418500b8d` | 2026-11-12 | ancestor         |
| `build-native-shell`      | `faa1fa09b697b900e6125ad316a7e961de616981` | 2026-11-14 | ancestor         |
| `build-process`           | `a193d18d9053f4240443415c64b9935fb2a7f8ec` | 2026-11-12 | ancestor         |
| `build-scope`             | `0dcd814e6ac69edefcdffb10ff4bbd95c7062398` | 2026-11-13 | ancestor         |
| `build-scope-checks`      | `7bbf4d88bca2302bb74940919597fe513ea00979` | 2026-11-12 | ancestor         |
| `build-scope-joined`      | `3bb2b2ba223ced69af19ff67465de1adee34e646` | 2026-11-14 | ancestor         |
| `build-scope-owner`       | `892202d4a603e7e0afc75065bb8459c2825e17c8` | 2026-11-13 | ancestor         |
| `build-scope-ui`          | `e00d579b3f7ffc1a62ea1f8050aadf5c266257d5` | 2026-11-12 | ancestor         |
| `build-scope-wire`        | `82cbb103e3c8ebf1299ce81a1197e93dbf2205a4` | 2026-11-14 | ancestor         |
| `build-scope-witness`     | `5d672a22898770f7b3cca865dacc36586b98d513` | 2026-11-13 | ancestor         |
| `ci-install-retry`        | `218d8991294e450c2090937f10cdb35478e215c6` | 2026-11-16 | ancestor         |
| `cloud-workspaces`        | `d0300404e9e280891cda85122bee21bf47eb2b02` | 2026-11-14 | ancestor         |
| `codium-finish`           | `58663f5b6256c453311a62d8e5e41ba92481e5b2` | 2026-11-17 | ancestor         |
| `connect-finish`          | `19c48b89267e61ab6d9aaf5eee23eb03f62578e8` | 2026-11-16 | ancestor         |
| `connected-workspace`     | `9d77e1942e596a00b4fb7739adf88466a3ba54c8` | 2026-11-12 | ancestor         |
| `hands`                   | `4eb9f52fdf2ee7d04a1da0bdc1f394ca9ff70dec` | 2026-11-13 | ancestor         |
| `hands-diagnostics`       | `ead163391a558f7a94c1fdb589b87b2c71bb1a84` | 2026-11-10 | ancestor         |
| `hands-finish`            | `8139e5fc4abd5bf1a8393b5f27a9166a31507cf1` | 2026-11-16 | ancestor         |
| `hands-ui-check`          | `24b21a02727f578fbefbd1d599f00da50b0c4237` | 2026-11-10 | ancestor         |
| `native-build-parallel`   | `8aa95269c1166e69a387309dceb74cb1f7d73ff5` | 2026-11-20 | ancestor         |
| `native-finish`           | `f141ef16e1a1306c065531ef22088f06103d143e` | 2026-11-14 | ancestor         |
| `native-qualify`          | `2677c32cb813e2c4c7d3262986a0d3e60286673d` | 2026-11-16 | ancestor         |
| `native-stop-fix`         | `a0fbfa3b16b65c0def4459d83892ee1f09c71daa` | 2026-11-14 | ancestor         |
| `ownership-windows`       | `42f7b3d490c7d507dd0ad769aee8998bc1318336` | 2026-11-20 | ancestor         |
| `parse-test-windows`      | `5dd70f9ed33ddd1674e50ca3c4678389e839afda` | 2026-11-17 | ancestor         |
| `piped-output-drain`      | `6f3071505e59a611665f2578774da5216d765442` | 2026-11-20 | ancestor         |
| `policy-acl-timeout`      | `a3fe7af1ed46240150d693263d36e2c59d410d4e` | 2026-11-20 | ancestor         |
| `review-fixes`            | `1433d10542073a123d2c85f3879bb36293d12edd` | 2026-11-15 | ancestor         |
| `scrollback-bun-crash`    | `79912e49120901855fec492ef068bccf31632982` | 2026-11-20 | ancestor         |
| `v2-connect`              | `0c58e7f698ccc47fd7e4c16e2dea9f6e5ea22237` | 2026-11-13 | ancestor         |
| `v2-everywhere`           | `40e7086143bad6bd6bc53d586f93ffae5082c55c` | 2026-11-13 | ancestor         |
| `v2-hands`                | `3d5a45a09f0126f77591902901adfe934ec7511f` | 2026-11-14 | ancestor         |
| `v2-locks`                | `06814f1df410c7105ef4f1a83dcf80d467a41611` | 2026-11-14 | ancestor         |
| `v2-scope`                | `76b5619f1b63038c7c2fe7bbb9edb653baacbe6f` | 2026-11-13 | ancestor         |
| `v2-vector`               | `5dbdcfb4669575ddb936c9d83b97d25613abfba4` | 2026-11-14 | ancestor         |
| `vector-at-mention`       | `c0d10fb85a0cecc8264abd0bb37693a95d93e07d` | 2026-11-12 | ancestor         |
| `vector-everywhere`       | `890bb072b096bf380d245321a4120ef07b12b2ea` | 2026-11-12 | ancestor         |
| `windows-engine-timeouts` | `506600e10d348f190c16b14ca8b615e57343953d` | 2026-11-20 | ancestor         |
| `windows-stop-guardian`   | `24436c868035b12caf2bd70efe72465826e56e48` | 2026-11-17 | ancestor         |
| `windows-stop-observe`    | `b6370e89fec521ae153e7e9578c645969565de87` | 2026-11-16 | ancestor         |
| `windows-stop-release`    | `10343ebde8ad5605440ced942a0351ec78084d41` | 2026-11-16 | ancestor         |
| `workspaces-finish`       | `e37ec1b5fd338ded9d39e4bf9b510162ab9088f7` | 2026-11-16 | ancestor         |
| `build-coordination`      | `41dac6f728ee67dc083950614fd143b0d45507b4` | 2026-11-14 | patch-equivalent |
| `codium-track`            | `c262f74b33fdf3b8b5faddbc24395891227878be` | 2026-11-10 | patch-equivalent |
| `finish-checks`           | `00b50f72b90ed1885b50098ed2e9eaf0cbeedf5a` | 2026-11-10 | patch-equivalent |
| `owner-setup`             | `6f4a7c5bb8940bb32888677ea23247208b4c7c68` | 2026-11-02 | patch-equivalent |

### Needs the owner's decision (21 branches)

None of these is an ancestor of `main`, and none is an open pull request's head. "Commits not in main" counts the branch's non-merge commits whose patch `git cherry origin/main <sha>` does not find in `main`, so deleting the branch loses them. `uia-first-lookup` (PR #45, closed without merging) holds the HF-7 (1) candidate (a) fix `1e13790d` and its docs follow-up `321a0298`. `holder-direct-probe` has no pull request; its commits test Windows containment holders, the work of #93, #104, #166 and #173. The other 19 are the heads of Codex's closed pull requests; the owner decides with Codex.

| Branch                         | Last commit                                | Date       | Pull request         | Commits not in main |
| ------------------------------ | ------------------------------------------ | ---------- | -------------------- | ------------------- |
| `actions-marker-admission`     | `0e84f2aed29ba7cdac278d628e2a2d90040562ce` | 2026-11-24 | #134 (closed, Codex) | 1                   |
| `document-everywhere-settings` | `43703fda201adf5897609c3b96a166de457cb8d5` | 2026-11-24 | #148 (closed, Codex) | 7                   |
| `everywhere-continue-proof`    | `39c5a8616b2f2e7072476f18f85a004932e95363` | 2026-11-24 | #132 (closed, Codex) | 1                   |
| `everywhere-route-copy`        | `3f55dd739872f08f988bb9e5316d9df3c9c40784` | 2026-11-24 | #125 (closed, Codex) | 4                   |
| `helper-phone-alert`           | `59bfee11ef23829983dca21059ffe077f2f4a696` | 2026-11-24 | #102 (closed, Codex) | 1                   |
| `holder-direct-probe`          | `18160c02043f66eacb266b365dbc78885919d990` | 2026-11-25 | none                 | 14                  |
| `holder-phase-trace`           | `26e65caee9d66c966ee71e2e2d51ad0712c80feb` | 2026-11-24 | #104 (closed, Codex) | 1                   |
| `isolate-job-home`             | `ef83e961df9b6daf1beae4dc24beb37a885c4237` | 2026-11-24 | #149 (closed, Codex) | 7                   |
| `jira-stage-fence`             | `fadd9dfe58a641d10f5f32b5678d5c8a050fd363` | 2026-11-24 | #120 (closed, Codex) | 1                   |
| `measure-holder-delivery`      | `4f1d1933b05b48b29f76be44b3162cc083c53fb9` | 2026-11-25 | #166 (closed, Codex) | 3                   |
| `platform-admission-pause`     | `924fe1fb7fb01c05ecc7134ef268db5409bd1167` | 2026-11-24 | #130 (closed, Codex) | 5                   |
| `publish-agent-result`         | `684d6ef7cee616953263d360e5972ecbbd8958f6` | 2026-11-24 | #127 (closed, Codex) | 1                   |
| `qualify-phone-alert`          | `7473e4068652d41e9fff4b19e4a4ab18cb6d8f99` | 2026-11-24 | #168 (closed, Codex) | 14                  |
| `reconcile-everywhere-handoff` | `eda01cec58a825d1b4c9d65bae24cbc6c161f11b` | 2026-11-24 | #154 (closed, Codex) | 10                  |
| `recover-actions-start`        | `c9286e5140b1160f9e6ab785096083d98cacba7e` | 2026-11-24 | #129 (closed, Codex) | 1                   |
| `scope-release-readiness`      | `bb6d59b1fb03bcc4bcf9a7df70a53abf5a4300ea` | 2026-11-24 | #136 (closed, Codex) | 1                   |
| `skip-listonly-handoffs`       | `ceeddfc01319210f606d0c30c1b1416894152a35` | 2026-11-24 | #159 (closed, Codex) | 7                   |
| `tracker-oauth-return`         | `2acafb04165d1f024dc2f18c576cf0540c67cd33` | 2026-11-24 | #135 (closed, Codex) | 1                   |
| `truthful-review-copy`         | `08573a7f9cfb1329281c7a9e0e15fa1f5a04c89e` | 2026-11-24 | #122 (closed, Codex) | 1                   |
| `uia-first-lookup`             | `321a02983a8aa8f7a910d807280566fb893a81e2` | 2026-11-17 | #45 (closed)         | 2                   |
| `v2-followups`                 | `9395c88c2c35e8a6f438ff11a3450432c3d445da` | 2026-11-22 | #87 (closed, Codex)  | 2                   |
