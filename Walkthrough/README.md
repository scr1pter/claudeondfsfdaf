# Walkthrough: Walkthrough: a quick tour for beginners

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Walkthrough.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U48

**Size:** 1600 x 1000 over Chat's session view.

**Tweaks:** `step` welcome | 1 | 2 | 3 | 4 | replay (welcome); `replay` shows no overlay and the Help menu open with "Take the tour" first.

**Deploy:** none.

**Status:** new feature (replaces the tour).

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Walkthrough shot.png --clip window` |
| `step=1` | <a href="step=1.png"><img src="step=1.png" width="480" alt="step=1.png"></a><br>[text](step=1.txt)<br>Below the fold: [full length](step=1.full.png), [its text](step=1.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Walkthrough shot.png 'step="1"' --clip window` |
| `step=2` | <a href="step=2.png"><img src="step=2.png" width="480" alt="step=2.png"></a><br>[text](step=2.txt)<br>Below the fold: [full length](step=2.full.png), [its text](step=2.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Walkthrough shot.png 'step="2"' --clip window` |
| `step=3` | <a href="step=3.png"><img src="step=3.png" width="480" alt="step=3.png"></a><br>[text](step=3.txt)<br>Below the fold: [full length](step=3.full.png), [its text](step=3.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Walkthrough shot.png 'step="3"' --clip window` |
| `step=4` | <a href="step=4.png"><img src="step=4.png" width="480" alt="step=4.png"></a><br>[text](step=4.txt)<br>Below the fold: [full length](step=4.full.png), [its text](step=4.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Walkthrough shot.png 'step="4"' --clip window` |
| `step=replay` | <a href="step=replay.png"><img src="step=replay.png" width="480" alt="step=replay.png"></a><br>[text](step=replay.txt)<br>Below the fold: [full length](step=replay.full.png), [its text](step=replay.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Walkthrough shot.png step=replay --clip window` |

