# Artifacts: Artifacts pane (side panel)

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Artifacts.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U45

**Size:** 1600 x 1000. Sidebar: "Stack the Codium plan cards on phones" selected.

**Tweaks:** `view` list | preview | empty (list); `scope` session | project (project).

**Deploy:** none.

**Status:** new feature.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt) | `bun e2e/tools/board-shot.ts Artifacts shot.png --clip window` |
| `view=preview` | <a href="view=preview.png"><img src="view=preview.png" width="480" alt="view=preview.png"></a><br>[text](view=preview.txt)<br>Below the fold: [full length](view=preview.full.png), [its text](view=preview.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Artifacts shot.png view=preview --clip window` |
| `view=empty` | <a href="view=empty.png"><img src="view=empty.png" width="480" alt="view=empty.png"></a><br>[text](view=empty.txt) | `bun e2e/tools/board-shot.ts Artifacts shot.png view=empty --clip window` |
| `scope=session` | <a href="scope=session.png"><img src="scope=session.png" width="480" alt="scope=session.png"></a><br>[text](scope=session.txt) | `bun e2e/tools/board-shot.ts Artifacts shot.png scope=session --clip window` |
| `open-panels-menu` | <a href="open-panels-menu.png"><img src="open-panels-menu.png" width="480" alt="open-panels-menu.png"></a><br>[text](open-panels-menu.txt) | `bun e2e/tools/board-shot.ts Artifacts shot.png --clip window --click '[aria-label="Panels"]'` |

