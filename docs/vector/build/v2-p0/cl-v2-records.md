# cl-v2-records: the v2 records, rulings and fold-backs

Branch `cl-v2-records`, cut from origin/main `c89a69bd1` (#152, the newest first-parent merge when it was planned) with no upstream, and fast-forwarded before its first commit to the local origin/main `dbeb06661` (#117), which changed none of this branch's files. It carries twelve Vector v2 documentation items, one commit each where possible: P1-4's docs remainder (V31-SHIPDESK, the same work as V31-hosted-ops-note), FU-hosted-ops-deletion, FU-MODEL-PLANS-141, EV-06-fair-use, the free part of FU-v2p0-foldback, the free part of OWNER-6 Q13-R-A6-laptop-first, a15-a16-phase-review, hosted-spend-route-drift, ci-fix-confirmations, ci-flake-docs, track-b-records-closure and DOC-BRANCHES. No code, test, workflow, flag, generated file or website copy changes, and nothing here says a feature is available.

This file is the docs entry for all twelve. It replaces two drafted entries that never reached main: `v2-p0/v2-docs-foldback.md` (items 2 to 6 and 12) and the a15-a16 and hosted-spend sections of `v2-p0/codium-server-review.md` (items 7 and 8). Their reasoning is kept below; each section names the draft commit it reuses.

Files: `docs/vector/owner-actions/hosted-ops.md`, `docs/vector/owner-actions/vector-everywhere-github.md`, `docs/vector/MODEL-PLANS.md`, and under `docs/vector/build/`: `codium-a46-ops-worker-notes.md`, `vector-everywhere-deviations.md`, `codium-deviations.md`, `v2-handoff.md`, `v2-p0/erase-gap-fixes.md`, `v2-p0/everywhere-push-guard.md`, `v2-p0/job-instruction-hold.md`, `v2-p0/hosted-download-billing.md`, `codium-p2-repairs.md`, `codium-build-spec.md`, `ci-harness-repairs.md`, `v2-master-prompt.md`, `connected-workspace-handoff.md`, `codium-track-b-checkpoint.md`, `codium-multiagent-integration.md`, `v2-integration.md` and this file.

**Open pull requests.** Checked on 2026-11-25 before the first edit (`gh pr list --state open`, then `gh pr diff <n> --name-only` for each): 42 open, #68 (the owner's held draft) and Codex's drafts #98 to #171. None touches a file this branch edits. These lane docs are held, so this branch leaves them alone and lists their pointers under "Lane pointers to fold back": `vector-everywhere-handoff.md` (#116, #121, #123, #138, #150, #157, #160), `vector-everywhere-spec.md` (#123, #150, #157, #160), `vector-at-mention-deviations.md` (#106, #160), `connected-workspace-deviations.md` and `connected-workspace-release.md` (#162, #163, #167, #170), and `codium-a49-ship-desk-notes.md` (#147).

**Tests.** Docs only: no red-before test applies to any item, because no test reads the changed sentences, so none can fail before them and pass after them, and no mutation applies. The drafter did not hold the Bun turn and ran nothing. Runs owed to the Bun-turn holder, one file at a time:

```sh
bun test --timeout 30000 test/no-personal-paths.test.ts
cd packages/web && bun test --timeout 30000 test/everywhere-docs.test.ts
cd packages/web && bun test --timeout 30000 test/everywhere-lane.test.ts
```

`no-personal-paths.test.ts` scans every file under `docs/`; `everywhere-docs.test.ts` reads `owner-actions/vector-everywhere-github.md` (item 6); `everywhere-lane.test.ts` names the lane's spec and deviations log as lane paths but does not read their text. Then a Prettier check (the repository's pinned Prettier 3.6.2 and the root config) of every changed file. `v2-integration.md` is Prettier-formatted since #67 (`64659f494`); several of the other files were not Prettier-clean on main, so for them the check shows only whether this branch added a new difference.

## 2026-11-25, FU-hosted-ops-deletion: `ops:worker` in the owner's deletion and cleanup paragraphs

Reuses draft `b194ea7d1` (its `v2-docs-foldback.md` hunk is this section).

**Why.** Since #71, `owesWorkerErase` (`api/_lib/ops-cleanup.ts`) checks `ops:worker` as well as `ops:accounts`, in both Stripe modes, but the owner's guide named only `ops:accounts`.

**What changed** in `docs/vector/owner-actions/hosted-ops.md`:

- The cleanup bullet (:139): `ops:accounts` is described as the cleanup's work list, and `ops:worker` is named beside the cleanup's and the guard's records, as the record the cleanup never touches. These hold account ids and times only.
- The account deletion bullet (:141): a deletion stays pending, while the Worker's address or secret is missing, for an account on `ops:accounts` or `ops:worker` (either mode). One sentence says what `ops:worker` records (each account from its first `plan`, `config`, `release` or `suspend` call), that it outlives the cleanup's drop and goes only when the account's erasure finishes, and that a Worker call whose record the store cannot take is refused before it reaches the Worker. Each point was read again on `c89a69bd1` against `opsCall` (`api/_lib/ops-worker.ts`), the header of `api/_lib/ops-accounts.ts`, `forgetOpsAccount` and `eraseAccountOps`.
- Checked, unchanged: :18, "Account deletion calls `erase`", still holds (`eraseAccountOps` calls `opsCall("erase")` while the Worker is configured).
- `codium-a46-ops-worker-notes.md` (:158-159): "wait for v2-closeout-ci" now says both follow-ups are done (the `codium-deviations.md` one is item 5 below, on this branch).

**Tests.** Docs only; no red-before test applies.

## 2026-11-25, P1-4 V31-SHIPDESK docs remainder (V31-hosted-ops-note): the capture job's residual in hosted-ops.md

A new commit; no draft existed.

**State on main.** The code half is on main through Codex's merged #96 (`b60d766c9`, 24 Nov 2026): the agent job's bundle upload step has `id: bundle`, the agent job hands its `artifact-id` on as the `bundle` output, publish downloads with `artifact-ids` from that output, and the workflow goldens were regenerated there. `owner-actions/hosted-ops.md`'s "Ship Desk (A49)" section did not record the residual risk or the three capture-job decisions.

**Lead ruling (2026-11-25).** P1-4's code half is #96's. This item records, in the owner's guide, (a) the artifact-poisoning residual, (b) what the log note lacked and (c) the three capture-job decisions as decided. The workflow and its goldens are not changed here.

**What changed** in `docs/vector/owner-actions/hosted-ops.md`, one new bullet after "Screenshots.":

- (a) The capture job runs the pull request's own code with the runner's `sudo`, so it can write into the run's cache and upload an artifact under any name. Nothing may read a run's artifacts by name. Since #96 publish reads the bundle only by the agent job's own artifact id, and any later reader must do the same.
- (b) The log note is the existing "Screenshots." paragraph ("GitHub prints a job's environment in its log ... a copy taken from the log cannot start or finish a capture"); it stays as written. The new bullet adds only what it lacked, each point read in `api/_lib/ship-desk.ts` on main (`mintCaptureTicket`, `readTicket`, `ticketCard` and the `start` action): the ticket reaches only its own run's card (`ticketCard` refuses another run's card), it is worth nothing once its 15-minute window from the first `start` is over (`ShipDesk.LIMITS.windowMs`) or after `finished`, and an unused ticket ends at the run's deadline plus an hour, at most 4 hours after minting (`ShipDesk.LIMITS.ticketGraceMs` and `SHIP_DESK_LIMITS.ticketMaxMs`). It also states the one race the paragraph leaves out: GitHub prints the step's environment (`VECTOR_CAPTURE_TICKET`) a moment before `vector ship capture` sends its first request (`cardWhenReady` in `packages/engine/src/cli/cmd/ship.ts`, before any install or build), so a log reader who binds the ticket first makes the real capture fail as `SHIP_DESK_TICKET_BOUND`, and still reaches only that card (at most 8 checked images). This is the same residual `vector-at-mention-spec.md` (:266) records for the lead.
- (c) Decided, read from the `capture` job in `packages/core/src/review/workflow.ts` at origin/main and cited by name: its `if:` starts with `!cancelled()` (publish runs `always()`; capture follows it whatever the agent job's result, only with publish's `pr` output, the ticket and `VECTOR_SHIP_DESK == '1'`, and never on a cancelled run); no cache (the capture job restores and saves none, and Codium's minting agent job restores no npm cache); and `GithubAgents.TIMEOUT_MIN.capture`, 15 minutes (`packages/core/src/github-agents.ts`), the length of the ticket's upload window.

**Not changed.** The workflow, its goldens and `GITHUB_WORKFLOW_VERSION`. `VECTOR_SHIP_DESK` stays unset on every repository (`owner-actions/vector-mention.md` names that gate).

**Tests.** Docs only; no red-before test applies. No test reads `hosted-ops.md`; `test/no-personal-paths.test.ts` is owed.

## 2026-11-25, FU-MODEL-PLANS-141: the ops records in MODEL-PLANS.md

Reuses draft `9cf59674f` (partial).

**Why.** `docs/vector/MODEL-PLANS.md` (:141, the "Ops screens and crons (A50)" bullet) still described `ops:accounts` as "every account that had ops caps", which the daily cleanup's drop (`cleanAccount` in `api/_lib/ops-cleanup.ts`) and the header of `api/_lib/ops-accounts.ts` contradict, and it did not name `ops:worker`. The plan held this line until branch `hosted-download-billing`, which owned the file, merged; it merged as #76.

**What changed.** `ops:accounts` is now the cleanup's work list (accounts with ops caps, dropped once nothing is left to expire and no plan gives the Worker work), and one sentence adds `ops:worker`: every account the ops Worker may hold data for, from its first `plan`, `config`, `release` or `suspend` call until its erasure, which account deletion waits on while the Worker's address or secret is unset. It names `opsCall`, not the provisioner, as its writer, because that is where the code writes it (`api/_lib/ops-worker.ts`; read again on this branch's base). MODEL-PLANS.md is a docs file: not a tokenomics, benchmark or budget file, and not website copy.

**Dropped from the draft.** Its `v2-p0/v2-docs-foldback.md` hunk (that entry is not on this branch; this section replaces it) and its `v2-p0/erase-gap-fixes.md` hunk: that record's fold sentence is rewritten with the other three records' in the FU-v2p0-foldback commit below, so all four say the same thing about the same date.

**Tests.** Docs only; no red-before test applies.

## 2026-11-25, EV-06-fair-use: no relay fair-use refusal in v2 (a recorded no)

Reuses draft `8d6bae7fd` (its entry hunk is this section; its two deviations lines are re-dated and re-tagged for this branch).

**State on main** (read again on `dbeb06661`, after #169 changed `packages/relay/src/account-relay.ts`). No `fair-use` reason exists in the relay or in `jobOffer`: it answers 400, `killed`, `suspended`, no account, the hourly cap (429) or delivery. `dropForFairUse` is still called only on a computer's message and the alarm, never for an offer. EV-06 recorded the refusal as an open option: an account over its awake-hours still gets an offer on a socket that is already open, and adding a `fair-use` reason was "EV-09's or Codium's choice" (deviations log, EV-06, "No fair-use check" and the optional request to Codium; EV-09 (g)).

**Lead ruling (2026-11-25; first drafted 2026-11-23).** EV-06 fair-use: not built in v2. Awake-hours are a plan allowance, so enforcing them on job offers is a plan and limits decision for the plan owner, not for this lane. A refusal at the relay would also turn an owner pricing rule into a job that silently never reaches the computer. The question can come back after v2 as a plan decision; nothing here changes the relay's existing awake-hours handling of connections.

**What changed.** A dated note under EV-06's "No fair-use check" bullet in `vector-everywhere-deviations.md`, and a pointer under EV-09 (g). No code changes.

**Tests.** Docs only; no red-before test applies. `packages/web/test/everywhere-lane.test.ts` names the deviations log as a lane path but does not read its text.

## 2026-11-25, FU-v2p0-foldback (free part): the four v2-p0 records folded into the lane docs

Reuses draft `654e521b3` (partial, `--no-commit`).

**Why.** #69, #70, #71 and #76 merged while the lane docs were held by other branches, so each kept its dated record in `v2-p0/` and asked for a fold-back "once that PR merges" or "once that is wanted". Those branches have merged (v2-closeout-ci as #67, codium-run-headroom as #81), and no open pull request names the deviations logs, `v2-handoff.md` or the four records now.

**Lead ruling (FU 8.1, 2026-11-23; kept).** The four `v2-p0/` files stay as the build records: they hold the red and green runs and the mutations, and the codium-a46, a53 and a54 notes cite them. The lane docs get dated pointers and the decisions, and each record's fold sentence now says where it was folded. Folds never change a ruling or an owner's text; they only add dated pointers.

**What changed.**

- `vector-everywhere-deviations.md`, each line dated 2026-11-25 and tagged `cl-v2-records`:
  - EV-03, "The draft PR after a stop heard during the push": decided and built in #69, no draft PR after `cancelled`; `over-budget` and `interrupted` still open one (main's `everywhere-runner.ts` skips `openPr` once `stopHeard()`).
  - EV-16, Left open, "Unix sockets elsewhere on disk": still open. R3's seccomp filter is planned as branch `everywhere-socket-filter` and not built. The draft said it waits for scope-finish (#73, open); #73 has merged since, so the line now says that the filter's file, `packages/engine/src/tool/shell/sandbox.ts`, is held by open pull requests on 25 Nov 2026 (#128, #161, #162, #163, #167 and #170 at this check).
  - EV-16, Left open, "Plaintext stores and other projects' files in the home folder": closed for pushes by #69's staged-diff scan, which fails closed to `held`; reads stay open, and the tmpfs home folder stays deferred (sandbox.ts held, and R3).
  - EV-21 (o): review round four's hold is built in #70, by content against the job's base in `instruction.ts`, covering rules and memory files too, not as the session-based hold (prompt.ts and read.ts were scope-finish's when #70 was built). `CONTINUE_NOTE` still says a new session reads those files (checked in `packages/app/src/components/settings-v2/everywhere-model.ts` on main), so FU-CONTINUE_NOTE is named as not done.
  - EV-23 (j) and Left open, "An ended job's sealed summary outlives its installation": closed by #71's `endedjobs:<installation>` set.
- `codium-deviations.md`: the A46 "Review note (21 Nov 2026): the gap the list leaves" is closed by option 1, the `ops:worker` record (#71); and one dated pointer line closes the "Codium finish: H1 computer (15 Nov 2026)" observations O1, O2, O4, PR3 and O6 with `8137e4032`, `ea20bb677` and `f51d57538` (#76). Each cited commit was checked as an ancestor of origin/main.
- `v2-handoff.md`: a "Status on 25 Nov 2026 (cl-v2-records)" paragraph in "Where things stand" says the four records are folded and that their handoff and spec pointers wait.
- `v2-p0/everywhere-push-guard.md`, `v2-p0/job-instruction-hold.md`, `v2-p0/erase-gap-fixes.md` and `v2-p0/hosted-download-billing.md`: each fold sentence now says "Folded on 2026-11-25 into …", names each lane doc it went into and names the handoff or spec pointer that still waits (none for `hosted-download-billing.md`). The plan's one-line wording ("Folded on 2026-11-25 into vector-everywhere-deviations.md, codium-deviations.md and v2-handoff.md; the handoff and spec pointers wait for those files' open PRs") was written per record, because the four records fold into different places.

**Dropped from the draft.** Its `vector-everywhere-handoff.md` hunks (the EV-03 row, the lane-work line naming the instruction-file hold, EV-03 in "Decisions waiting for the lead", and the "Instruction files in a continued session" bullet) and its `vector-everywhere-spec.md` §10 "Codium listing" note: open pull requests hold both files (handoff: #116, #121, #123, #138, #150, #157, #160; spec: #123, #150, #157, #160). They are listed under "Lane pointers to fold back" below. Its `v2-p0/v2-docs-foldback.md` (created by that commit): not on this branch; this section replaces it.

**Not called closed here.** Only what is on main is folded. Gates that code branches still open will close (the production repository port, EV-30's live mode read, EV-23's summaries, `CONTINUE_NOTE`, the socket filter and the rest) keep their open wording.

**Tests.** Docs only; no red-before test applies. `everywhere-lane.test.ts` names the deviations log as a lane path but does not read its text.

## 2026-11-25, OWNER-6 Q13-R-A6-laptop-first (free part): no GitHub laptop-first in v2

Reuses draft `84fa972ab` (partial).

**State on main.** No laptop-first exists. The owner's Q13 answer of 2026-11-11 (`owner-actions/vector-everywhere-github.md`, "Before you start") is "GitHub laptop-first only if @vector agrees", so the remaining call is @vector's, which is the lead's now. Every binding says `laptopFirst: false`, and the handoff answers 501, 404 or `{handled: false}` (the same guide). Before laptop-first could run, EV-31's Left open also needs the handoff's IP rate limit and switch order, and the desktop's GitHub calls (thread read, private check, draft PR), which are not wired.

**Lead ruling (2026-11-25; first drafted 2026-11-23).** Q13/R-A6: no laptop-first in v2. @vector's route job gets no `id-token: write` and no `laptopFirst` option. Revisit after the EV-31 handoff hardening (the IP rate limit and the switch order) and the EV-31 desktop push path (the GitHub thread, private check, draft PR, git auth and `github` egress labels) are built. The owner can overrule this. No availability wording anywhere.

**What changed.**

- `docs/vector/owner-actions/vector-everywhere-github.md`: one dated line under the "Laptop-first waits for @vector's R-A6" bullet in "Before you start": @vector's answer for v2 is no, R-A6 is not built in v2, the handoff keeps its answers, and the owner can overrule it. It says nothing is available and moves no pinned text: `packages/web/test/everywhere-docs.test.ts` reads this guide (the shared headings, "Before you start" for `` `LAPTOP_ROUTE_WIRED` `` and `` `OFFER_KEYS` `` and "Ruling on (a)", "Turning it on" for `` `HANDOFF_UNAVAILABLE` `` and "Do not add `github` to `VECTOR_EVERYWHERE_PLATFORMS`", and `HANDOFF_UNAVAILABLE` and `Q13` anywhere), and each of those strings is unchanged and still present. The line has no backticked repository path or relative link (the test resolves those), no email-like text and none of the test's denied words.
- `vector-everywhere-deviations.md`: a dated pointer under EV-31, Left open, "R-A6 and Q13" (the draft's line), and, as the plan asks, dated pointers under the two "until Q13" lines it names (`:677` and `:3020` on `c89a69bd1`; `:679` and `:3028` before this commit): "GitHub alone does not count" (EV-08) and EV-24 (g), "The docs promise only the laptop route".

**Dropped from the draft.** Its `vector-everywhere-handoff.md` hunk (activation step 8 carrying the ruling): open pull requests hold that file; listed under "Lane pointers to fold back". Its `v2-p0/v2-docs-foldback.md` hunk: this section replaces it.

**Tests.** Docs only; no red-before test applies. `packages/web/test/everywhere-docs.test.ts` is owed with the Bun turn, to confirm no pin moved.

## 2026-11-25, a15-a16-phase-review: the review A15 and A16 never had (zero confirmed findings)

Reuses draft `bf0e86400` (partial). Drafted 2026-11-21 on wave-B branch `codium-server-review`, whose entry `v2-p0/codium-server-review.md` never reached main; its section is this one.

**The gap.** `codium-deviations.md` ("Phase reviews still to run" and the 8 Nov "Deferred: ... review coverage for A15 and A16"): no recorded phase-review range includes A15 (`73cd78a4`, the staged catalog) or A16 (`071dfe37`, marked callers and token revocation).

**The review.** Written as "A15/A16 phase review (2026-11-21)" in `docs/vector/build/codium-p2-repairs.md`: what was read, the checklist (marked and unmarked callers, revocation on sign-out, deletion and plan end, `expect` on every consumer, one-time codes, rate limits, catalog staging), and the result. It is a static review by a reviewer who wrote neither package.

**Result: no confirmed finding** in the four files (`api/_lib/model-plan-caller.ts`, `api/_lib/desktop-account.ts`, `api/account/cli-exchange.ts`, `api/_lib/model-plan-models.ts`). Nothing is fixed, so no test or mutation applies; a zero-finding close is valid when what was read is recorded. Three observations go to the lead, none a defect against the contract: sign-out does not revoke a `cli` grant at the server (A16's deliberate choice), `/models` and status have no per-account rate limit (the contract asks for none), and S3's list of run-token routes omits estimate, which accepts run tokens by design.

**Re-check before committing (2026-11-25).** `git log edbc4a8c3..origin/main` over every file the review read: only `api/_lib/cloud-agents-api.ts` changed, by #75 (`e3b601aae`, B08's thread binding at mint and artifact-key's refusal of review tokens). That part was re-read and recorded in `codium-p2-repairs.md` ("Re-checked on 25 Nov 2026"): refusals only, revocation unchanged, no marked caller involved. No finding. The draft's "`model-plan-estimate.ts` is in another wave-B branch" is gone (no open pull request holds it now; the observation stays the spec owner's).

**What changed.** `codium-p2-repairs.md`: the review section, with its record pointer changed from `v2-p0/codium-server-review.md` to this entry, and the dated re-check. `codium-deviations.md`, which no open pull request holds now (the draft listed this as a lane pointer because `codium-run-headroom` held it; that merged as #81): one dated sub-bullet under "Phase reviews still to run" and one dated line after the 8 Nov "Deferred" sentence, each pointing to the review.

**Tests.** Docs only; no red-before test applies. A finding would have been recorded and reported, never fixed here.

## 2026-11-25, hosted-spend-route-drift: §4.19 lists a route that was never built

Reuses draft `e116ea93a` (partial; drafted 2026-11-21 on `codium-server-review`). Its `v2-p0/codium-server-review.md` hunk is this section.

**The drift.** `codium-build-spec.md` §4.19 ("Services") lists `/api/hosted/{..., spend, ...}`. The route was never built: A53 recorded the drop (`codium-a53-hosted-sessions-notes.md`, "Not done"; `codium-deviations.md`, "Not built"), and `api/hosted/` on main holds no `spend` route. The hosted Vercel team's spend webhook is A13's `POST /api/owner/spend-vercel`, whose `team.kind === "hosted"` branch escalates the hosted switch to `no-new` at 75% and `stop` at 100% (`api/owner/spend-vercel.ts`, read again on this branch's base).

**The change.** One dated note under §4.19's "Services" line saying so. The list itself is left as written, so the note reads against it.

**Lead ruling (2026-11-25; first drafted 2026-11-21).** No alias route: a new public route is more surface for no gain.

**Tests.** Docs only; no red-before test applies. `codium-build-spec.md` is not a tokenomics, benchmark, dataset or budget file, and no open pull request touches it (checked 2026-11-25).

## 2026-11-25, ci-fix-confirmations: wal-busy-timeout (#59) and worktree-test-cleanup (#63) on Windows CI

A new commit; no draft existed.

**Why.** Both entries in `docs/vector/build/ci-harness-repairs.md` ended by saying the change had not yet run on Windows CI (the WAL entry) or that CI must show the shard passing across repeated runs (the worktree entry). #82 changed the file since the plan's line numbers were read, so the entries were found by heading.

**How it was checked** (read-only `gh`, 2026-11-25). For runs 44889277281 (`4fc245b6`, #59's merge), 44934032350 (`bcfdbf81`, #60), 44935086757 (`94823aee`, #65), 44958858783 (`6601d963`, #67) and 44965063926 (`3d3b508d`, #71), all `push` runs of test.yml on `main`: `gh run view <id> --json jobs` (all 13 `unit (windows)` and `engine (windows, shard n/12)` jobs `success` in every run; for the two attempt-2 runs, `--attempt 1` shows that attempt 1 failed only `e2e (windows)` and only `engine (linux, shard 1/8)`), then `gh run view <id> --log --job <job id>` for each run's `unit (windows)` job and for the engine shard that runs `test\everywhere\worktree.test.ts` (shard 9/12, and shard 10/12 in 44965063926). `git merge-base --is-ancestor` confirms #59 is in all five heads and #63 in the last four.

**What it found.** `request-store.test.ts` passed 5 of 5 in all five `unit (windows)` jobs, its two-process case in 575-893 ms (it failed with `SQLITE_BUSY_RECOVERY` in #58's job before the fix). `worktree.test.ts` passed 20 of 20 in the four runs after #63, with the EV-13 "never trusted" case and the createUnattended refusal case green and no EBUSY anywhere in the shard's log.

**What changed.** One dated "Confirmed on Windows CI (25 Nov 2026)" paragraph under each of the two entries, with the run, job and shard ids.

**Tests.** Docs only; no red-before test applies.

## 2026-11-25, ci-flake-docs: re-run classes (b) and (c), Chocolatey, the "Bun segfault" wording, ARM64 ripgrep

A new commit; no draft existed.

**State on main.** `ci-harness-repairs.md` ("2026-11-21: re-run classes, Windows runner facts and open items") described classes (a) and (d) and said "This file does not describe classes (b) and (c)." No workflow uses Chocolatey (`.github/actions/install-ripgrep-windows/action.yml`), yet "Chocolatey or ripgrep 504" was still a known flake in `v2-handoff.md` and `v2-master-prompt.md`. Those two files and `connected-workspace-handoff.md` still listed "a Bun segfault on a Linux shard" (master prompt: "on a Linux engine shard"), while class (d) is any OS and the scrollback.surface / `runtime.test.ts` panic needs a root cause (the #49 entry).

**Lead ruling (2026-11-25).** (b) is a GitHub-infrastructure failure with no test result ("Failed to CreateArtifact" or another artifact upload error, packet-capture UDP DNS to 198.18.0.53:53 or its 55-minute setup timeout, Vite "Outdated Optimize Dep" 504). (c) is a listed Windows timing test (`local-fit`, `prompt` 3 s, `task-size` 30 s, effect-flock contention, `task-manage-abort` 2 s) failing on a slow VM (setup-node "Environment details" at 17 s or more). Anything else needs triage.

**What changed.**

- `ci-harness-repairs.md`: the "does not describe" line is replaced by (b) and (c) as ruled, "anything else needs triage", and one line that a ripgrep install failure is no longer a class while the action's ARM64 branch is still unexercised. A dated line under the 2026-11-16 ripgrep entry's Chocolatey proposal says the lead dropped it. A dated line under the warm-up evidence's "Still open" records the staged overlay lane as verified: main's test.yml (unchanged here) runs "Warm the protected PowerShell 7 compiler" right before "Run the actual medium-token staged overlay diagnostic" in `computer-helper-windows-units` and before the Electron overlay step in `computer-helper-windows-overlay`, since #64 (`5e1ccae79`).
- `v2-handoff.md` and `v2-master-prompt.md` ("Known CI flakes"): "Chocolatey or ripgrep 504" (master prompt: "download 504s") removed; the Bun line replaced with "class (d): a job whose log shows 'oh no: Bun has crashed' and no failing test (any OS); a panic in scrollback.surface or runtime.test.ts needs a root cause", with a pointer to the re-run classes.
- `connected-workspace-handoff.md` (its known-flake list): the same Bun line replaced. No open pull request holds this file (checked 2026-11-25).

**Owner item.** RULES-v2 is outside the repository; the owner's copy should get the same classes and drop the Chocolatey line.

**Tests.** Docs only; no red-before test applies. `.github/workflows/test.yml` is not edited.

## 2026-11-25, track-b-records-closure: B01, B02–B03 and B05 closed on main; B10 still open

A new commit; no draft existed.

**How it was checked** (read-only `gh`, 2026-11-25). `gh run list --branch main --workflow test.yml` gives test.yml 45732340721 (push, attempt 1, head `dbeb06661`, #117's merge) as the newest green main run: 41 jobs passed and 10 dispatch-only lanes were skipped. `gh run view 45732340721 --json jobs` gives the job ids, and `gh run view 45732340721 --log --job <id>` was read for `unit (linux)`, the eight `engine (linux)` shards, both `e2e` jobs and `computer-helper / mac-test (macos-15-intel)`. Each item was closed only where its named failing test is green in that run:

- B01 (the combined source's final checks; TB named four VectorScope e2e cases on each OS, the HttpApi exerciser's four review-memory MISS lines in `unit (linux)` and three Linux engine shards, and v2-closeout-ci added the macos-15-intel `channel-eof` pgrep failure): both e2e jobs 495 passed, 1 skipped, no retries; the exerciser's three modes each `pass=373 fail=0 skip=0 missing=0 extra=0`; all eight Linux shards green; mac-test (macos-15-intel) "31 passed, 1 skipped, 0 failed". Closed.
- B02–B03 (`session/prompt.test.ts` on Linux, "running task tool preserves metadata after tool-call transition", and the app memory models TB could not show): `prompt.test.ts` 157/0/1 skip with that case passing (shard 3/8); `memory-brain-model.test.ts` 12/0 and `memory-workflow-model.test.ts` 8/0 (`unit (linux)`). Closed.
- B05 (`tool/task.test.ts` never reached on Linux, and the same `prompt.test.ts` case): `task.test.ts` 161/0 on shard 3/8; `provider.test.ts` 121/0 and `second-opinion.test.ts` 9/0 too. Closed.
- B10 ("validate all lanes together"): still open. The plan's rule closes it only on a green full main run after every Track B lane merged, and b09a-1 (the helper waiting alert's 3 s settle) waits on Codex's open #110, which holds `packages/app/src/context/permission.tsx`.

**Lead ruling (2026-11-21, recorded here).** H1c's D1 and D2 and H2a's two hosted API fields are accepted as built; nothing moves to H1a.

**What changed.**

- `codium-track-b-checkpoint.md`: a dated status line under the top paragraph, and a "Status, 25 Nov 2026 (cl-v2-records)" block before "Executed receipts" with one dated line per item (closed with run, job ids and files, or still open with the reason). The 12 Nov table stays as written.
- `codium-deviations.md`, which repeats the Track B status under "What stays open": a dated line under B01's 21 Nov "still open" note, under "B02 to B03 and B05" and under "validate all lanes together"; and the D1/D2/H2a acceptance under the lead's decision list.
- `codium-multiagent-integration.md`: checked, unchanged. It does not repeat the Track B status (its only Track B line says helper behaviour is not proof of acceptance and the perks stay unlisted, which still holds).

**Tests.** Docs only; no red-before test applies.

## 2026-11-25, DOC-BRANCHES: the merged-PR table and the branch lists in v2-integration.md

Built last, against the newest local origin/main (`dbeb06661`, #117), with draft `88409a100` as the template (not picked: it reached only #88).

**Why.** `v2-integration.md`'s "Merged pull requests" table stopped at #59, and "Branches to delete" was checked on 21 November against `f3d7ac74`. `v2-handoff.md` (item 6 of "After those merges") still said `version-regen` was not merged.

**How it was checked (2026-11-25, nothing fetched).** GitHub's branch list (`gh api repos/<owner>/<repo>/branches`, read-only) had 113 branches, and each tip equalled the local remote-tracking tip. Every branch was checked with `git merge-base --is-ancestor <tip> origin/main`, and the ones that are not ancestors with `git cherry origin/main <tip>`. The merged pull requests come from `git log --first-parent 4fc245b68..origin/main` (54 merge commits, each subject ending in its PR number) matched against `gh pr list --state merged` (head branch, merge commit and UTC merge time, all 54 equal). The open ones come from `gh pr list --state open` (42), each head checked as not an ancestor.

**What it found.**

- 48 branches on GitHub are in `main` besides `benchmark-before`: the 10 of the 21 November list still there, and 38 more. 30 of the 48 are Codex's (29 merged pull requests, and `shell-fd-evidence`, whose #151 closed after #155 carried its commit).
- 55 branches of the 21 November lists are gone from GitHub. Their recorded tips are all still in `main` (51 ancestors, 4 patch-equivalent), so nothing was lost.
- 21 branches are neither in `main` nor an open pull request's head: `uia-first-lookup` (2 commits), `holder-direct-probe` (no pull request, 14 commits) and 19 heads of Codex's closed pull requests.
- `design-whole-app` merged as #72 (`0daede23`).

**What changed.**

- `v2-integration.md`, "Merged pull requests (16 to 26 November 2026)": rows for #58 to #117 in first-parent order (#117 merged at 00:56 UTC on 26 Nov), with a sentence on how they were checked and a "Still open on 25 November 2026" line. The table is re-padded to Prettier's column widths, because `#101` and `everywhere-repository-port` widen two columns (the file is Prettier-formatted since #67, `64659f494`).
- `v2-integration.md`, "Branches to delete": rewritten against `dbeb0666`: "Fully in main (48)" with each branch's pull request and Codex's marked, "Kept (1)" for `benchmark-before`, "Already gone from GitHub (55)" keeping the recorded tips for a restore, and "Needs the owner's decision (21)" with each branch's commits not in main. Not listed: `main` and the 42 open pull requests' heads (Codex's, and the owner's #68). No `cl-` branch is on GitHub. The tables were generated from the checks above with Prettier's padding.
- `v2-handoff.md`: dated lines that `version-regen` merged as #60 (`bcfdbf81`; the 1.99.120 placeholder, `MIN_AGENTS_CLI` 1.99.121, `bun.lock` and the workflow snapshot; no SDK, openapi or help snapshot, so item 6 is not called done), that `scope-finish` merged as #73, and that main's test.yml run 45732340721 passed (item 8; the other workflows and the production-site check are not recorded).

**Owner item.** Deleting branches stays the owner's (OWNER #38); this session's GitHub access gets HTTP 403 on branch deletion. A branch Codex may still use (its merged or closed pull requests' heads) is deleted only after asking.

**Tests.** Docs only; no red-before test applies.
