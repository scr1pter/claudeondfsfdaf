# Browser-C: Browser C: Inspect (device preview and console)

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Browser-C.dc.html) | [The plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/PLAN.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U22

**Size:** 1600 x 1000 / 1520 x 900, chat column 560, panel 577.

**Tweaks:** `state` empty | idle | driving | control | waiting (idle); `device` phone | tablet | desktop | fit (phone); `drawer` console | network | server | closed (console); `pick` boolean (true; forced off while driving); `glass`; `accent`.

**Deploy:** `Browser-C.dc.html:130`.

**Status:** approved mode.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt) | `bun e2e/tools/board-shot.ts Browser-C shot.png --clip window` |
| `state=empty` | <a href="state=empty.png"><img src="state=empty.png" width="480" alt="state=empty.png"></a><br>[text](state=empty.txt) | `bun e2e/tools/board-shot.ts Browser-C shot.png state=empty --clip window` |
| `state=driving` | <a href="state=driving.png"><img src="state=driving.png" width="480" alt="state=driving.png"></a><br>[text](state=driving.txt) | `bun e2e/tools/board-shot.ts Browser-C shot.png state=driving --clip window` |
| `state=control` | <a href="state=control.png"><img src="state=control.png" width="480" alt="state=control.png"></a><br>[text](state=control.txt) | `bun e2e/tools/board-shot.ts Browser-C shot.png state=control --clip window` |
| `state=waiting` | <a href="state=waiting.png"><img src="state=waiting.png" width="480" alt="state=waiting.png"></a><br>[text](state=waiting.txt) | `bun e2e/tools/board-shot.ts Browser-C shot.png state=waiting --clip window` |
| `device=tablet` | <a href="device=tablet.png"><img src="device=tablet.png" width="480" alt="device=tablet.png"></a><br>[text](device=tablet.txt) | `bun e2e/tools/board-shot.ts Browser-C shot.png device=tablet --clip window` |
| `device=desktop` | <a href="device=desktop.png"><img src="device=desktop.png" width="480" alt="device=desktop.png"></a><br>[text](device=desktop.txt) | `bun e2e/tools/board-shot.ts Browser-C shot.png device=desktop --clip window` |
| `device=fit` | <a href="device=fit.png"><img src="device=fit.png" width="480" alt="device=fit.png"></a><br>[text](device=fit.txt) | `bun e2e/tools/board-shot.ts Browser-C shot.png device=fit --clip window` |
| `drawer=network` | <a href="drawer=network.png"><img src="drawer=network.png" width="480" alt="drawer=network.png"></a><br>[text](drawer=network.txt) | `bun e2e/tools/board-shot.ts Browser-C shot.png drawer=network --clip window` |
| `drawer=server` | <a href="drawer=server.png"><img src="drawer=server.png" width="480" alt="drawer=server.png"></a><br>[text](drawer=server.txt) | `bun e2e/tools/board-shot.ts Browser-C shot.png drawer=server --clip window` |
| `drawer=closed` | <a href="drawer=closed.png"><img src="drawer=closed.png" width="480" alt="drawer=closed.png"></a><br>[text](drawer=closed.txt) | `bun e2e/tools/board-shot.ts Browser-C shot.png drawer=closed --clip window` |
| `pick=false` | <a href="pick=false.png"><img src="pick=false.png" width="480" alt="pick=false.png"></a><br>[text](pick=false.txt) | `bun e2e/tools/board-shot.ts Browser-C shot.png pick=false --clip window` |
| `open-browser-menu` | <a href="open-browser-menu.png"><img src="open-browser-menu.png" width="480" alt="open-browser-menu.png"></a><br>[text](open-browser-menu.txt) | `bun e2e/tools/board-shot.ts Browser-C shot.png --clip window --click '[aria-label="More"][aria-haspopup="menu"]:not(nav *)'` |

