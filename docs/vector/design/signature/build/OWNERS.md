# Who builds what

Set by the redesign lead on 2026-12-22. The owner asked the lead to decide. If another file here disagrees about who owns a unit or what it waits for, this file wins.

**Goal:** Vector v2 looks and works exactly like the design boards, 1:1, and ships by January 1, 2027.

**The two builders**
- **Lead:** has the design history. Keeps the parts every other screen sits on, the parts with the most judgement, and the final check.
- **Partner:** has more usage. Takes most of the screens and all the heavy back-end work.

Sizes are the token caps in `plan.md`. Lead: 4.4M (27%). Partner: 11.65M (73%).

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

### Lead

| Unit | What | Why the lead |
|---|---|---|
| U14 | New session and Home (in progress) | Part of the frame |
| U16 | Frame check: sidebar, header, composer | Every screen sits on it |
| U17 | Settings frame and navigation (next) | Unblocks six Settings units |
| U43 | Commands: `/computer`, `/cloud`, `/simulator`, `/plan`, the "/" menu, ⌘K | Shares the composer's files |
| U44 | Plan pane | New behaviour, needs the design history |
| U45 | Artifacts pane | New behaviour, needs the design history |
| U50-U55 | Full comparison of every board, fixes, final review, switching the new design on | The last word on 1:1 |

### Partner

**Start now.** What these need is already merged. `plan.md` says every Stage 3 unit waits for U16; that no longer applies to any partner unit.

| Order | Unit | What |
|---|---|---|
| 1 | U20, then U21, U22 | Browser pane, in its three views |
| 2 | U24 | Model picker |
| 3 | U19 | Tasks pane |
| 4 | U18 | Changes pane |
| 5 | U34, then U35 | Session tools: context, editor, terminal, find, share, fork, push |

**Next.** Their briefs come first, in `briefs/`.

| Group | Units |
|---|---|
| Full screens | U27 and U28 Vectorscope, U25 Agent Dashboard (after U24), U26 Workflows (after U19 and U25), U31 Connections and Automations, U36 the other More screens |
| Panels and flows | U23 Search (after U17), U29 Brain (after U17), U30 Onboarding (after U14), U32 Codium (after U19 and U38), U48 Walkthrough |
| Settings pages, after U17 | U37, U38, U39, U40, U41, U42 |
| New features with back-end work | U46 iOS Simulator, U47 On-call, U49 Cloud computer pane, U33 Research |
| Screens no board shows | The ones its own pull requests add (Permissions, Zero data retention, the engine-stopped notice and others) |

Detailed plans for U33 and U43 to U49, and for the screens no board shows, are being written on the branch `redesign-features`. Do not start those units before their document is on `redesign`.

**U46 needs a Mac with the full Xcode app.** The lead's Mac does not have it. Build against a fake first; the owner checks it on a real simulator.

## Working together

1. **Claim a unit first.** Create `redesign-uNN` from `origin/redesign`. Make the first commit add `status/uNN.md` with one line: who and when. Push it without force. If the push is rejected or the branch exists, the unit is taken.
2. **One pull request per unit, into `redesign`.** Open it as a draft at the start. Put questions there.
3. **To finish:** put in the pull request the compare results for every state, board and app pictures side by side, the tests you ran, and what is left. Fill in `status/uNN.md`.
4. **Merging:** the partner may merge its own unit when its states pass and checks are green, except in the case below. Merge one at a time, with a merge commit, after merging the latest `redesign` into the branch. The lead compares merged screens with the boards and sends back anything that is off.
5. **Ask the lead before changing** `signature/frame/`, `signature/sidebar/`, `signature/header/`, `signature/composer/`, `signature/registry/`, or a file whose owner in `plan.md` 1.6 is someone else. Such a pull request waits for the lead.
6. **Never wait for an answer.** If a decision is missing, take the default in `plan.md` section 8, or the simplest choice that matches the board, write it in the pull request, and go on.
7. **Fetch before every push.** Someone else may have pushed.
8. **Near a usage limit:** commit, push, and write in the status file what is done and what is next.

**Pull requests into `main`:** #191, #192 and #193 change nine files the redesign also changes. Get them finished first. The lead then brings `main` into `redesign`.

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
