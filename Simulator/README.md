# Simulator: iOS Simulator pane (side panel)

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Simulator.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U46

**Size:** 1600 x 1000. Sidebar: "Check Remote's Sessions screen on iPhone" selected. This file is also the copy source for the shared blocks every MAP board reuses (MAP 4.1 lists its line ranges).

**Tweaks:** `state` driving | control | permission | building | idle | failed | off | noapp (driving); `logs` boolean (false).

**Deploy:** none.

**Status:** new feature.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt) | `bun e2e/tools/board-shot.ts Simulator shot.png --clip window` |
| `state=control` | <a href="state=control.png"><img src="state=control.png" width="480" alt="state=control.png"></a><br>[text](state=control.txt) | `bun e2e/tools/board-shot.ts Simulator shot.png state=control --clip window` |
| `state=permission` | <a href="state=permission.png"><img src="state=permission.png" width="480" alt="state=permission.png"></a><br>[text](state=permission.txt) | `bun e2e/tools/board-shot.ts Simulator shot.png state=permission --clip window` |
| `state=building` | <a href="state=building.png"><img src="state=building.png" width="480" alt="state=building.png"></a><br>[text](state=building.txt) | `bun e2e/tools/board-shot.ts Simulator shot.png state=building --clip window` |
| `state=idle` | <a href="state=idle.png"><img src="state=idle.png" width="480" alt="state=idle.png"></a><br>[text](state=idle.txt) | `bun e2e/tools/board-shot.ts Simulator shot.png state=idle --clip window` |
| `state=failed` | <a href="state=failed.png"><img src="state=failed.png" width="480" alt="state=failed.png"></a><br>[text](state=failed.txt) | `bun e2e/tools/board-shot.ts Simulator shot.png state=failed --clip window` |
| `state=off` | <a href="state=off.png"><img src="state=off.png" width="480" alt="state=off.png"></a><br>[text](state=off.txt) | `bun e2e/tools/board-shot.ts Simulator shot.png state=off --clip window` |
| `state=noapp` | <a href="state=noapp.png"><img src="state=noapp.png" width="480" alt="state=noapp.png"></a><br>[text](state=noapp.txt) | `bun e2e/tools/board-shot.ts Simulator shot.png state=noapp --clip window` |
| `logs=true` | <a href="logs=true.png"><img src="logs=true.png" width="480" alt="logs=true.png"></a><br>[text](logs=true.txt) | `bun e2e/tools/board-shot.ts Simulator shot.png logs=true --clip window` |
| `open-panels-menu` | <a href="open-panels-menu.png"><img src="open-panels-menu.png" width="480" alt="open-panels-menu.png"></a><br>[text](open-panels-menu.txt) | `bun e2e/tools/board-shot.ts Simulator shot.png --clip window --click '[aria-label="Panels"]'` |
| `open-simulator-menu` | <a href="open-simulator-menu.png"><img src="open-simulator-menu.png" width="480" alt="open-simulator-menu.png"></a><br>[text](open-simulator-menu.txt) | `bun e2e/tools/board-shot.ts Simulator shot.png --clip window --click '[aria-label="More simulator options"]'` |

