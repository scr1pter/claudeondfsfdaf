# Automations: Automations

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Automations.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U31

**Size:** 1600 x 1000. Sidebar: Automations verb selected (meta 2:00).

**Tweaks:** `view` list | create | created | empty (list); `glass`; `accent`.

**Deploy:** `Automations.dc.html:118`.

**Status:** approved.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Automations shot.png --clip window` |
| `view=create` | <a href="view=create.png"><img src="view=create.png" width="480" alt="view=create.png"></a><br>[text](view=create.txt)<br>Below the fold: [full length](view=create.full.png), [its text](view=create.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Automations shot.png view=create --clip window` |
| `view=created` | <a href="view=created.png"><img src="view=created.png" width="480" alt="view=created.png"></a><br>[text](view=created.txt)<br>Below the fold: [full length](view=created.full.png), [its text](view=created.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Automations shot.png view=created --clip window` |
| `view=empty` | <a href="view=empty.png"><img src="view=empty.png" width="480" alt="view=empty.png"></a><br>[text](view=empty.txt) | `bun e2e/tools/board-shot.ts Automations shot.png view=empty --clip window` |

