# Settings-Models: Settings: Default models

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Settings-Models.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U38

**Size:** 1440 x 960 / 1360 x 860.

**Tweaks:** `shell` route | takeover (route); `menu` none | review-model (none); `local` boolean (false: Vector Local on); `glass`; `accent`.

**Deploy:** `Settings-Models.dc.html:116`.

**Status:** approved.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-Models shot.png --clip window` |
| `shell=takeover` | <a href="shell=takeover.png"><img src="shell=takeover.png" width="480" alt="shell=takeover.png"></a><br>[text](shell=takeover.txt)<br>Below the fold: [full length](shell=takeover.full.png), [its text](shell=takeover.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-Models shot.png shell=takeover --clip window` |
| `menu=review-model` | <a href="menu=review-model.png"><img src="menu=review-model.png" width="480" alt="menu=review-model.png"></a><br>[text](menu=review-model.txt) | `bun e2e/tools/board-shot.ts Settings-Models shot.png menu=review-model --clip window` |
| `local=true` | <a href="local=true.png"><img src="local=true.png" width="480" alt="local=true.png"></a><br>[text](local=true.txt)<br>Below the fold: [full length](local=true.full.png), [its text](local=true.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-Models shot.png local=true --clip window` |

