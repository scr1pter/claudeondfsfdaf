# Commands: Computer use and more as commands (/computer, /cloud …)

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Commands.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U43

**Size:** 1600 x 1000 (window 1520; 1180 in `running` + `alongside`). Sidebar: new session "Put the Codium bugs in a note" selected.

**Tweaks:** `state` menu | palette | firstrun | running | cloud (menu); `mode` screen | alongside (screen; only for running).

**Deploy:** none.

**Status:** new feature (restyle of existing Hands plus new menu).

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Commands shot.png --clip window` |
| `state=palette` | <a href="state=palette.png"><img src="state=palette.png" width="480" alt="state=palette.png"></a><br>[text](state=palette.txt) | `bun e2e/tools/board-shot.ts Commands shot.png state=palette --clip window` |
| `state=firstrun` | <a href="state=firstrun.png"><img src="state=firstrun.png" width="480" alt="state=firstrun.png"></a><br>[text](state=firstrun.txt) | `bun e2e/tools/board-shot.ts Commands shot.png state=firstrun --clip window` |
| `state=running` | <a href="state=running.png"><img src="state=running.png" width="480" alt="state=running.png"></a><br>[text](state=running.txt) | `bun e2e/tools/board-shot.ts Commands shot.png state=running --clip window` |
| `state=cloud` | <a href="state=cloud.png"><img src="state=cloud.png" width="480" alt="state=cloud.png"></a><br>[text](state=cloud.txt) | `bun e2e/tools/board-shot.ts Commands shot.png state=cloud --clip window` |
| `mode=alongside,state=running` | <a href="mode=alongside,state=running.png"><img src="mode=alongside,state=running.png" width="480" alt="mode=alongside,state=running.png"></a><br>[text](mode=alongside,state=running.txt) | `bun e2e/tools/board-shot.ts Commands shot.png mode=alongside state=running --clip window` |

## Identical to the default

These draw the same picture and the same words as `default` (apart from the renderer's own jitter), so no file is stored:

- `mode=alongside`

