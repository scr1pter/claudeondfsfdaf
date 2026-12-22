# Codium: Codium: limits, Done by Morning and the cloud computer

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Codium.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U32, U49 (watch and control)

**Size:** 1600 x 1000. Sidebar: "Reproduce Windows packaging limit" under Cloud computer for watch/control/morning/jobs; Chat's session for alert/limit.

**Tweaks:** `view` watch | control | morning | jobs | alert | limit (watch).

**Deploy:** `Codium.dc.html:133, 1016` (static More menu row).

**Status:** approved. This is the Cloud computer, which stays.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt) | `bun e2e/tools/board-shot.ts Codium shot.png --clip window` |
| `view=control` | <a href="view=control.png"><img src="view=control.png" width="480" alt="view=control.png"></a><br>[text](view=control.txt) | `bun e2e/tools/board-shot.ts Codium shot.png view=control --clip window` |
| `view=morning` | <a href="view=morning.png"><img src="view=morning.png" width="480" alt="view=morning.png"></a><br>[text](view=morning.txt) | `bun e2e/tools/board-shot.ts Codium shot.png view=morning --clip window` |
| `view=jobs` | <a href="view=jobs.png"><img src="view=jobs.png" width="480" alt="view=jobs.png"></a><br>[text](view=jobs.txt) | `bun e2e/tools/board-shot.ts Codium shot.png view=jobs --clip window` |
| `view=alert` | <a href="view=alert.png"><img src="view=alert.png" width="480" alt="view=alert.png"></a><br>[text](view=alert.txt) | `bun e2e/tools/board-shot.ts Codium shot.png view=alert --clip window` |
| `view=limit` | <a href="view=limit.png"><img src="view=limit.png" width="480" alt="view=limit.png"></a><br>[text](view=limit.txt) | `bun e2e/tools/board-shot.ts Codium shot.png view=limit --clip window` |

