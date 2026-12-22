# Research: Deep research

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Research.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U33

**Size:** 1600 x 1000. Adds the vectordev.ai project and session "Draft the Codium FAQ" to the sidebar data (selected).

**Tweaks:** `view` plan | running | report (running).

**Deploy:** `Research.dc.html:147-149`.

**Status:** approved.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Research shot.png --clip window` |
| `view=plan` | <a href="view=plan.png"><img src="view=plan.png" width="480" alt="view=plan.png"></a><br>[text](view=plan.txt) | `bun e2e/tools/board-shot.ts Research shot.png view=plan --clip window` |
| `view=report` | <a href="view=report.png"><img src="view=report.png" width="480" alt="view=report.png"></a><br>[text](view=report.txt) | `bun e2e/tools/board-shot.ts Research shot.png view=report --clip window` |

