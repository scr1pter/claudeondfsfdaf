# Who builds what

Set by the redesign lead on 2026-12-22. The owner asked the lead to decide. If another file here disagrees about who owns a unit or what it waits for, this file wins.

**Goal:** Vector v2 looks and works exactly like the design boards, 1:1, and ships by January 1, 2027.

**Four builders, one per account** (updated 2026-12-22, evening). Each may run several agents at once.
- **Lead:** Claude. Has the design history. Merges, compares every screen with its board, keeps the frame, and does the final sweep.
- **A:** the second Claude account.
- **B:** the first Codex account.
- **C:** the second Codex account.

New here? Read `START-HERE.md`, then this page. `lanes.md` has each unit's size, files and states, and `contracts.md` the code to plug into.

## See the designs

Every board is already in this repository: `docs/vector/design/signature/canvas/<Board>.dc.html`. Do not work from the HTML alone. Draw it and look at it. This needs only Bun and Chrome, on any computer:

```bash
git clone https://github.com/scr1pter/claudeondfsfdaf.git vector && cd vector && git checkout redesign
```

```bash
bun install --ignore-scripts
```

```bash
cd packages/app && bun e2e/tools/board-shot.ts Oncall "$HOME/oncall.png" --clip window view=inbox request=needs
```

- The words after `--clip window` are the board's states. Each unit's row in `plan.md` lists the states to match, and `maps/board-index.md` lists every state of every board.
- `Main` and `Sidebar` are replaced by newer boards. Never build from them.
- Some older boards still show a Deploy item in More. It was removed. Do not build it.
- Pictures of every board in every state are being added on the branch `redesign-boards`, for agents that only want to look.

## Prove a screen matches

Start the app with a faked back end (from `packages/app`), then compare it with the board:

```bash
VITE_VECTOR_SERVER_HOST=127.0.0.1 VITE_VECTOR_SERVER_PORT=4096 bun run dev -- --host 127.0.0.1 --port 3204
```

```bash
bun e2e/tools/signature-run.ts Changes --url http://127.0.0.1:3204 --state view=list --region 989,44,531,43
```

A state passes at 0.5% differing pixels or less, no differing block over 24 by 24 px, and exactly the same words. Look at the pictures too: a number can pass while something looks wrong. A board and the app must be compared on the same computer, because fonts differ between computers.

## The split

Work down your own list, several units at once if you can. When yours is empty or blocked, take from the shared list, then from anyone's unclaimed units. A claim (below) decides who has a unit. `plan.md` says every Stage 3 unit waits for U16: that no longer applies.

| Builder | Start now | Then |
|---|---|---|
| **Lead** | U14 New session and Home; one row per session in the sidebar; the 383 px sidebar | U16 frame check, every merge, U50 to U55 |
| **A** | **U17 Settings frame (first: twelve units wait for it)**, U07B doors and bridge, U20 Browser, U19 Tasks | U21, U22A, U22B, U43A and U43B commands, U44 Plan, U45 Artifacts, U46A to U46C iOS Simulator |
| **B** | U53A first CI run of `redesign`, U27 Vectorscope, U34C, U25A Agent Dashboard | U28, U34A, U34B, U35, U25B, U26A to U26C Workflows, U32 Codium, U47A and U47B On-call, U49 Cloud computer pane |
| **C** | U24A Model picker, U18 Changes | U24B, U23 Search, and after U17 the Settings pages U37A to U42B |
| **Shared** | U31A, U31B Connections and Automations, U36 other More screens | U29A, U29B Brain, U30A, U30B Onboarding, U33 Research, U48 Walkthrough, U56 screens no board shows |

- **U33, U43 to U49 and U56 need their document first.** First versions are on the branch `redesign-features` and are being reviewed. Start when they are on `redesign`.
- **U17 and U07B touch files the lead owns.** A may edit them for these two units. The lead reviews both the same day.
- **U46 needs a Mac with the full Xcode app.** Build against a fake first; it must be checked on a real simulator before launch.

**Dates:** every unit merged by the evening of December 28. December 29 to 31 is for the full comparison, fixes and switching the new design on.

## Decided by the owner

- **The sidebar starts at 383 px wide**, in the app and on every board (2026-12-22; this replaces 264 everywhere else in these files). 17 boards still draw 264, and the lead is changing them. Your screen must work at any sidebar width from 228 to 460. Compare your own part with `--region`; the compare tool uses the width the board draws.
- **A running session shows once in the sidebar:** in Live while it runs or needs you, otherwise in its project. The lead is changing the boards' sidebars. Do not build or fix sidebar parts.

## Working together

1. **Claim a unit first.** Create `redesign-uNN` from `origin/redesign`. Make the first commit add `status/uNN.md` with one line: who and when. Push it without force. If the push is rejected or the branch exists, the unit is taken.
2. **One pull request per unit, into `redesign`.** Open it as a draft at the start. Put questions there.
3. **To finish:** put in the pull request the compare results for every state, board and app pictures side by side, the tests you ran, and what is left. Fill in `status/uNN.md`.
4. **Merging:** a builder may merge its own unit when its states pass and checks are green, except in the case below. Merge one at a time, with a merge commit, after merging the latest `redesign` into the branch. The lead compares merged screens with the boards and sends back anything that is off.
5. **Ask the lead before changing** `signature/frame/`, `signature/sidebar/`, `signature/header/`, `signature/composer/`, `signature/registry/`, or a file whose owner in `plan.md` 1.6 is someone else. Such a pull request waits for the lead.
6. **Never wait for an answer.** If a decision is missing, take the default in `plan.md` section 8, or the simplest choice that matches the board, write it in the pull request, and go on.
7. **Fetch before every push.** Someone else may have pushed.
8. **Near a usage limit:** commit, push, and write in the status file what is done and what is next.

**Pull requests into `main`:** #191, #192 and #193 change nine files the redesign also changes. Whoever opened them gets them passing first. The lead then brings `main` into `redesign`.

## Rules for everyone

- Match the board exactly. Add no control the board does not draw. Nothing may look clickable and do nothing.
- The new design stays behind the flag `shell.signature`. With the flag off, the app must not change. Never edit legacy CSS.
- New screens plug into the registries in `packages/app/src/signature/registry/`. One writer per file. New words go in `signature/i18n/`.
- No force-push, rebase, amend, `git stash` or `--no-verify`. Never push to `main`.
- Never turn on a feature flag, and never skip or loosen a test.
- Do not touch tokenomics, benchmark or budget files.
- Tests use fakes only, never a real outside service. Run single test files, not whole suites.
- Never start or restart the owner's own Vector app.
- This repository is public: no email addresses, personal paths, keys or tokens. Never name the open-source project Vector came from.
