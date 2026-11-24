# v2-docs-foldback: the v2 leftover fold-back and the docs rulings

Branch `v2-docs-foldback`. Its worktree was cut at origin/main `edbc4a8c3` and fast-forwarded, with no commit of its own yet, to origin/main `f3db26e12` (#88) before the first commit. It covers nine Vector v2 follow-up items, all documentation: FU-v2p0-foldback, FU-spec-3.13-endedjobs, FU-hosted-ops-deletion, FU-MODEL-PLANS-141, deferred-by-choice, everywhere-doc-drift, EV-06-fair-use, Q13-R-A6-laptop-first and DOC-BRANCHES. One commit per item; the commits after the nine touch only this file. No code, test, flag, generated file or website copy changes, and nothing here says a feature is available.

This file is the docs entry for all nine. It replaces the three entries the triage named (`v2-p0-foldback.md`, `everywhere-guides-docs.md` and `owner-lane-rulings.md`), none of which was written.

Files: `docs/vector/build/vector-everywhere-deviations.md`, `vector-everywhere-handoff.md`, `vector-everywhere-spec.md`, `codium-deviations.md`, `codium-a46-ops-worker-notes.md`, `v2-p0/everywhere-push-guard.md`, `v2-p0/job-instruction-hold.md`, `v2-p0/erase-gap-fixes.md`, `v2-p0/hosted-download-billing.md`, `v2-handoff.md` and `v2-integration.md` (all under `docs/vector/build/`), `docs/vector/owner-actions/hosted-ops.md`, `docs/vector/owner-actions/vector-everywhere-github.md`, `docs/vector/MODEL-PLANS.md`, and this file. No open pull request touches any of them (checked on 2026-11-23 against the open #68, #73, #86, #87 and #89 to #96).

**Tests.** None apply to any item: every change is documentation, so no test can fail before it and pass after it, and no mutation applies. The drafter did not hold the Bun turn and ran nothing. To run with the Bun turn, one file at a time:

```sh
bun test --timeout 30000 test/no-personal-paths.test.ts
cd packages/web && bun test --timeout 30000 test/everywhere-docs.test.ts
cd packages/web && bun test --timeout 30000 test/everywhere-lane.test.ts
```

`everywhere-docs.test.ts` reads `owner-actions/vector-everywhere-github.md` (item 8); `everywhere-lane.test.ts` names the lane's spec and deviations log as lane paths but does not read their text; `no-personal-paths.test.ts` scans every file under `docs/`. Then a Prettier check (the repository's pinned Prettier and root config) of every changed file. `v2-integration.md` is Prettier-formatted since #67 (`64659f494`). Several of the other files were not Prettier-clean on main (the spec's and the handoff's unpadded tables, for example), so for them the check shows only whether this branch added a new difference.

## 2026-11-23, FU-v2p0-foldback: the four v2-p0 records folded into the lane docs

**Why.** #69, #70, #71 and #76 merged while the lane docs were held by other branches, so each kept its dated record in `v2-p0/` and asked for a fold-back "once that PR merges" or "once that is wanted". Those branches have merged (v2-closeout-ci as #67, codium-run-headroom as #81), and no open pull request names these files now.

**Lead ruling (FU 8.1).** The four `v2-p0/` files stay as the build records: they hold the red and green runs and the mutations, and the codium-a46, a53 and a54 notes cite them. The lane docs get dated pointers and the decisions, and each record's fold sentence now says where it was folded.

**What changed.**

- `vector-everywhere-deviations.md`:
  - EV-03, "The draft PR after a stop heard during the push": decided and built in #69, no draft PR after `cancelled`; `over-budget` and `interrupted` still open one.
  - EV-16, Left open, "Unix sockets elsewhere on disk": still open; R3's seccomp filter is planned as branch `everywhere-socket-filter`, which waits for scope-finish (#73, open), because both edit `packages/engine/src/tool/shell/sandbox.ts`.
  - EV-16, Left open, "Plaintext stores and other projects' files in the home folder": closed for pushes by #69's staged-diff scan, which fails closed to `held`; reads stay open, and the tmpfs home folder stays deferred.
  - EV-21 (o): review round four's hold is built in #70, by content against the job's base in `instruction.ts`, covering rules and memory files too, not as the session-based hold.
  - EV-23 (j) and Left open, "An ended job's sealed summary outlives its installation": closed by #71's `endedjobs:<installation>` set.
- `vector-everywhere-handoff.md`: the EV-03 row of "Current state", the lane-work line naming the instruction-file hold, EV-03 in "Decisions waiting for the lead", and the "Instruction files in a continued session" bullet (now held while the folder is untrusted, unless the bytes equal the base's blob).
- `vector-everywhere-spec.md` §10, "Codium listing": the instruction-file precondition is met in the engine by #70. The page's `CONTINUE_NOTE` still says a new session reads those files. Narrowing it is a separate code item (`FU-CONTINUE_NOTE`), so it is not called done here.
- `codium-deviations.md`: the A46 "Review note (21 Nov 2026): the gap the list leaves" is closed by option 1, the `ops:worker` record (#71); and one dated pointer line closes the "Codium finish: H1 computer (15 Nov 2026)" observations O1, O2, O4, PR3 and O6 with `8137e4032`, `ea20bb677` and `f51d57538` (#76).
- `v2-p0/everywhere-push-guard.md`, `v2-p0/job-instruction-hold.md` and `v2-p0/hosted-download-billing.md`: each fold sentence now reads "Folded on 2026-11-23 … into …". `v2-p0/erase-gap-fixes.md` lists five folds, so its sentence is rewritten with the last of them (FU-MODEL-PLANS-141 below).
- `v2-handoff.md`: a "Status on 23 Nov 2026" paragraph in the lead's log says the four records are folded.

**Not called closed here.** Only what is on main is folded. Gates that wave-B code branches still open will close (the production repository port, EV-30's live mode read, EV-23's summaries, `CONTINUE_NOTE` and the rest) keep their open wording until those branches merge.

**Tests.** None (docs only).

## 2026-11-23, FU-spec-3.13-endedjobs: the `endedjobs` key in spec §3.13

**Why.** #71 added `everywhereKeys.installationEnded(installation)`, `vector:everywhere:endedjobs:<installation>` (`api/_lib/everywhere/keys.ts:201`), and spec §3.13 had no word of it.

**What changed.** `vector-everywhere-spec.md` §3.13 has a dated note after the EV-30 note, in the same style: the set's shape (jid to end time, jids only), its writer (the transition script, when a job ends), its retention (entries older than 30 days trimmed; the set kept `KEEP_MS.job` from the newest end), installation erase (clears each ended job's `summaryEnc` and keeps the record) and account deletion (removes its jids from the set of each job's installation). Each point was read against `TRANSITION_SCRIPT`, `eraseInstallationJobs` and `eraseAccountJobs` in `api/_lib/everywhere/jobs.ts` on main. A note was chosen over a table row, as for EV-27 and EV-30.

**Tests.** None (docs only). The optional `everywhereKeys.installationEnded` line in `packages/web/test/everywhere-keys.test.ts` is not added: it would pass before and after, so it proves nothing about this change, and this branch touches no test.

## 2026-11-23, FU-hosted-ops-deletion: the deletion paragraph in owner-actions/hosted-ops.md

**Why.** Since #71, `owesWorkerErase` (`api/_lib/ops-cleanup.ts`) checks `ops:worker` as well as `ops:accounts`, in both Stripe modes, but the owner's guide still named only `ops:accounts`.

**What changed** in `docs/vector/owner-actions/hosted-ops.md`:

- The cleanup bullet (:139): `ops:accounts` is described as the cleanup's work list, and `ops:worker` is named beside the cleanup's and the guard's records, as the record the cleanup never touches. These hold account ids and times only.
- The account deletion bullet (:141): a deletion stays pending, while the Worker's address or secret is missing, for an account on `ops:accounts` or `ops:worker` (either mode). One sentence says what `ops:worker` records (each account from its first `plan`, `config`, `release` or `suspend` call), that it outlives the cleanup's drop and goes only when the account's erasure finishes, and that a Worker call whose record the store cannot take is refused before it reaches the Worker. Each point was read against `opsCall` (`api/_lib/ops-worker.ts`), `forgetOpsAccount` (`api/_lib/ops-accounts.ts`) and `eraseAccountOps` on main.
- Checked, unchanged: :18, "Account deletion calls `erase`", still holds (`eraseAccountOps` calls `opsCall("erase")` while the Worker is configured).
- `codium-a46-ops-worker-notes.md` (:158-159): "wait for v2-closeout-ci" now says both follow-ups are done.

**Tests.** None (docs only).

## 2026-11-23, FU-MODEL-PLANS-141: the ops records in MODEL-PLANS.md

**Why.** `docs/vector/MODEL-PLANS.md` (:141, the "Ops screens and crons (A50)" bullet) still described `ops:accounts` as "every account that had ops caps", which the daily cleanup's drop (`cleanAccount` in `api/_lib/ops-cleanup.ts`) and the header of `api/_lib/ops-accounts.ts` contradict, and it did not name `ops:worker`. The plan held this line until branch `hosted-download-billing`, which owned the file, merged; it merged as #76.

**What changed.** `ops:accounts` is now the cleanup's work list (accounts with ops caps, dropped once nothing is left to expire and no plan gives the Worker work), and one sentence adds `ops:worker`: every account the ops Worker may hold data for, from its first `plan`, `config`, `release` or `suspend` call until its erasure, which account deletion waits on while the Worker's address or secret is unset. It names `opsCall`, not the provisioner, as its writer, because that is where the code writes it. MODEL-PLANS.md is a docs file: not a tokenomics, benchmark or budget file, and not website copy.

With this, the last of `v2-p0/erase-gap-fixes.md`'s five folds is in, so its fold sentence (line 5) now says "Folded on 2026-11-23 … into …" and names each place.

**Tests.** None (docs only).

## 2026-11-23, deferred-by-choice: six Vector everywhere items outside v2

**Why.** `vector-everywhere-handoff.md` (:96) listed six items as "Not built by choice" but did not say whether any is a v2 gate: VE-32 (the knowledge snapshot, waiting for V27's `manifest.files[]`, R-A7, Q6), VE-43 (the CLI, Q11: none), R-C10 (phone passkey approvals, Q7: later), R-M4 (optional: background mode counts "This computer takes jobs"), R-H1 (optional: the `unattended` label) and R-W1 (the connect lane's owner entry, with its SDK regeneration).

**Lead ruling (2026-11-23).** All six are outside v2, by choice; none is a v2 gate. Each is optional, waits on another lane, or was answered no or later by the owner (Q6, Q7, Q11), and none is needed for any of the activation steps in "Current state".

**What changed.** The handoff's "Not built by choice" line and the spec's status paragraph (`vector-everywhere-spec.md` :3) each carry the dated ruling.

**Tests.** None (docs only).

## 2026-11-23, everywhere-doc-drift: the lane docs said the lane was not on main

**Why.** Vector everywhere merged into main as #56 (`153f9a22`, 21 Nov 2026), but its handoff and spec still said it had not.

**What changed.** Dated annotations only; the stale sentences stay as written, and the owner's rules at the end of the handoff are byte-identical.

- `vector-everywhere-handoff.md`:
  - :7 ("Nothing from this branch is on main"): merged as #56; `everywhere-finish`'s last commit `36a7d96d` is an ancestor of main.
  - :57 and activation step 4 (:70) ("not on main yet", "after this lane's PR merges"): the per-minute `/api/everywhere/sweep` entry is in main's vercel.json since #56, and with the flag off it answers before any switch or store read (`api/_lib/everywhere/sweep.ts`).
  - "Current gates" (:137): the lane merged.
  - Closed items marked with their commit: the body route's api-module-loading entry (on main through #65, `94823aee`), the two vector-at-mention.yml paths (in main's workflow since #56), and `9944b7b5`'s model-plan-admit fix (on main through #56), in both places the handoff names it.
- `vector-everywhere-spec.md` :3 ("Nothing from this branch is on main yet."): merged as #56, dormant behind `VECTOR_EVERYWHERE_ENABLED`.

**Left alone, on purpose.** `api/_lib/everywhere/ports.ts:36` and `api/_lib/everywhere/runtime.ts:21` name "EV-30" for the live mode read. That read is still unbuilt (P1 EV-30-live-mode-visibility), so the comments are accurate, and this branch changes no code.

**Tests.** None (docs only). `packages/web/test/everywhere-docs.test.ts` reads the owner guides and the docs draft, not the handoff or the spec.

## 2026-11-23, EV-06-fair-use: no relay fair-use refusal in v2 (a recorded no)

**State on main.** No `fair-use` reason exists in the relay or in `jobOffer` (`packages/relay/src/account-relay.ts` answers `killed`, `suspended`, no account, the hourly cap or delivery). EV-06 recorded it as an open option: an account over its awake-hours still gets an offer on a socket that is already open, and adding a `fair-use` reason was "EV-09's or Codium's choice" (deviations log, EV-06, "No fair-use check" and the optional request to Codium; EV-09 (g)).

**Lead ruling (2026-11-23).** EV-06 fair-use: not built in v2. Awake-hours are a plan allowance, so enforcing them on job offers is a plan and limits decision for the plan owner, not for this lane. A refusal at the relay would also turn an owner pricing rule into a job that silently never reaches the computer. The question can come back after v2 as a plan decision; nothing here changes the relay's existing awake-hours handling of connections.

**What changed.** A dated note under EV-06's "No fair-use check" bullet in `vector-everywhere-deviations.md`, and a pointer under EV-09 (g). No code changes.

**Tests.** None (docs only).

## 2026-11-23, Q13-R-A6-laptop-first: no laptop-first in v2 (lead ruling)

**State on main.** No laptop-first exists. The owner's Q13 answer of 2026-11-11 (`owner-actions/vector-everywhere-github.md` :18) is "GitHub laptop-first only if @vector agrees", so the remaining call is @vector's, which is the lead's now. Every binding says `laptopFirst: false` (`vector-everywhere-handoff.md` :62), and the handoff answers 501, 404 or `{handled: false}` (github.md :20). Before laptop-first could run, EV-31's Left open also needs the handoff's IP rate limit and switch order, and the desktop's GitHub calls (thread read, private check, draft PR), which are not wired.

**Lead ruling (2026-11-23).** Q13/R-A6: no laptop-first in v2. @vector's route job gets no `id-token: write` and no `laptopFirst` option. Revisit after the EV-31 handoff hardening (the IP rate limit and the switch order) and the EV-31 desktop push path (the GitHub thread, private check, draft PR, git auth and `github` egress labels) are built. The owner can overrule this.

**What changed.**

- `docs/vector/owner-actions/vector-everywhere-github.md`: one dated line under :20, in "Before you start": @vector's answer for v2 is no, and R-A6 is not built. It says nothing is available and moves no pinned text: `everywhere-docs.test.ts` reads this guide (`PLATFORMS`, the section headings, "Before you start" for `LAPTOP_ROUTE_WIRED`, `OFFER_KEYS` and "Ruling on (a)", "Turning it on" at :348, and `HANDOFF_UNAVAILABLE` and `Q13` anywhere), and each of those strings is unchanged and still present.
- `vector-everywhere-deviations.md`: a dated pointer under EV-31, Left open, "R-A6 and Q13".
- `vector-everywhere-handoff.md`: activation step 8 carries the dated ruling.

**Tests.** None (docs only). Run `packages/web/test/everywhere-docs.test.ts` with the Bun turn to confirm no pin moved.

## 2026-11-23, DOC-BRANCHES: the merged-PR table and the branch lists in v2-integration.md

**Why.** `v2-integration.md`'s "Merged pull requests" table stopped at #59, and "Branches to delete" was checked on 21 November against `f3d7ac74`. `v2-handoff.md` (:148-149 on main) still said `version-regen` was not merged.

**How it was checked (2026-11-23).** GitHub's branch list (`gh api repos/<owner>/<repo>/branches`, read-only) had 77 branches, and each tip equalled the local remote-tracking tip, which another agent had fetched that day; the drafter fetched nothing. `main` on GitHub was `f3db26e1` (#88), the same as `origin/main`. Every branch was then checked with `git merge-base --is-ancestor <tip> origin/main`, and the ones that are not ancestors with `git cherry origin/main <tip>`, in the full (not shallow) clone. The merged pull requests, head branches and merge times come from `gh pr list --state merged` and the merge commits from `git log --first-parent`. The open ones come from `gh pr list --state open`: #68, #73, #86, #87 and #89 to #96.

**What it found.**

- 63 branches are ancestors of `main`, 30 of them merged since 21 November, among them everywhere-push-guard, job-instruction-hold, erase-gap-fixes, hosted-download-billing, startup-acl-fixture (#74), and the later vector-mention-fixes, windows-shard-split, spend-cap-follow, workspace-clone-depth, phone-review-window, codium-run-headroom, install-ps1-cmdlets, review-followups, task-wait-listen and Codex's attention-fixture and support-receipt.
- 33 branches of the 21 November lists are no longer on GitHub: 29 that were fully in `main` and the four patch-equivalent ones (`build-coordination`, `codium-track`, `finish-checks`, `owner-setup`). Their recorded tips still match and are still in `main`, so nothing was lost. When they went is not known here.
- 13 branches are not ancestors: the twelve open pull requests' heads, and `uia-first-lookup` (2 commits not in `main`, `1e13790d` and `321a0298`).
- `design-whole-app` merged as #72, so "keep it for the redesign" now means "merged; delete when the owner agrees".

**What changed.**

- `v2-integration.md`, "Merged pull requests (16 to 24 November 2026)": rows for #58, #60 to #67, #69 to #72, #74 to #85 and #88 in merge order, with a sentence on how they were checked, and the pull requests still open on 23 November. The table's padding was written to the column widths Prettier gives (no new cell is wider than the Branch column's `windows-engine-timeouts`), because this file has been Prettier-formatted since #67 (`64659f494`).
- `v2-integration.md`, "Branches to delete": rewritten against `f3db26e1`. "Fully in main" lists the 62 branches still on GitHub that are in `main`, `benchmark-before` aside: it is in `main`, but benchmark branches belong to another agent and are deleted only on the owner's word, so it has its own "Kept" table. "Already gone from GitHub" keeps the 33 deleted branches' last commits for a restore. "Needs the owner's decision" is down to `uia-first-lookup`. Open pull requests' heads, Codex's among them, are named as not listed.
- `v2-handoff.md`, item 6 of "After those merges": a dated line says `version-regen` merged as #60 (`bcfdbf81`): the 1.99.120 placeholder version, `bun.lock` and the GitHub workflow snapshot. Its diff touches no SDK, openapi or help snapshot file, so this line does not call item 6 done, and item 7's 2.0.0 retarget is still the owner's version decision.

**Owner item.** Deleting branches stays the owner's: this session's GitHub access gets HTTP 403 on branch deletion.

**Tests.** None (docs only).

## Lane pointers to fold back

For the later item wave-b-lane-pointers, after the branches that hold these files merge:

- `docs/vector/owner-actions/vector-everywhere-slack.md`, `vector-everywhere-linear.md` and `vector-everywhere-jira.md` (branch `everywhere-repository-port`): each "Before you start" repeats the Q13 line ("GitHub laptop-first only if @vector agrees", :18). Add the same dated line as github.md's under it: @vector's answer for v2 is no, and R-A6 is not built.
