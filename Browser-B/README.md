# Browser-B: Browser B: Run view (full stage, floating chat)

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Browser-B.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U21

**Size:** 1600 x 1000 / 1520 x 900, page 1252 wide.

**Tweaks:** `state` driving | control | waiting | idle | empty (driving); `card` chat | steps | minimized (chat); `accent`.

**Deploy:** `Browser-B.dc.html:139`.

**Status:** approved mode. Its Changes and collapse buttons only show a note on the board ("Back to the side panel").

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt) | `bun e2e/tools/board-shot.ts Browser-B shot.png --clip window` |
| `state=control` | <a href="state=control.png"><img src="state=control.png" width="480" alt="state=control.png"></a><br>[text](state=control.txt)<br>Below the fold: [full length](state=control.full.png), [its text](state=control.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Browser-B shot.png state=control --clip window` |
| `state=waiting` | <a href="state=waiting.png"><img src="state=waiting.png" width="480" alt="state=waiting.png"></a><br>[text](state=waiting.txt)<br>Below the fold: [full length](state=waiting.full.png), [its text](state=waiting.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Browser-B shot.png state=waiting --clip window` |
| `state=idle` | <a href="state=idle.png"><img src="state=idle.png" width="480" alt="state=idle.png"></a><br>[text](state=idle.txt) | `bun e2e/tools/board-shot.ts Browser-B shot.png state=idle --clip window` |
| `state=empty` | <a href="state=empty.png"><img src="state=empty.png" width="480" alt="state=empty.png"></a><br>[text](state=empty.txt) | `bun e2e/tools/board-shot.ts Browser-B shot.png state=empty --clip window` |
| `card=steps` | <a href="card=steps.png"><img src="card=steps.png" width="480" alt="card=steps.png"></a><br>[text](card=steps.txt) | `bun e2e/tools/board-shot.ts Browser-B shot.png card=steps --clip window` |
| `card=minimized` | <a href="card=minimized.png"><img src="card=minimized.png" width="480" alt="card=minimized.png"></a><br>[text](card=minimized.txt) | `bun e2e/tools/board-shot.ts Browser-B shot.png card=minimized --clip window` |
| `open-browser-menu` | <a href="open-browser-menu.png"><img src="open-browser-menu.png" width="480" alt="open-browser-menu.png"></a><br>[text](open-browser-menu.txt) | `bun e2e/tools/board-shot.ts Browser-B shot.png --clip window --click '[aria-label="More"][aria-haspopup="menu"]:not(nav *)'` |

