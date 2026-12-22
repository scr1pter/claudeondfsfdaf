# Changes: Changes: today's panel, kept

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Changes.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U18 (panel host: U15)

**Is:** the Changes side panel (file list, expanded hunks, reader, line comments) beside the chat.

**Size:** 1600 x 1000 / 1520 x 900, chat column 600, panel 655.

**Tweaks:** `view` list | expanded | reader | empty (list); `mode` git | branch | turn (git); `glass`; `accent`.

**Deploy:** `Changes.dc.html:153`.

**Status:** approved; "today's panel, unchanged" means build the frame and skin only.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Changes shot.png --clip window` |
| `view=expanded` | <a href="view=expanded.png"><img src="view=expanded.png" width="480" alt="view=expanded.png"></a><br>[text](view=expanded.txt)<br>Below the fold: [full length](view=expanded.full.png), [its text](view=expanded.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Changes shot.png view=expanded --clip window` |
| `view=reader` | <a href="view=reader.png"><img src="view=reader.png" width="480" alt="view=reader.png"></a><br>[text](view=reader.txt)<br>Below the fold: [full length](view=reader.full.png), [its text](view=reader.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Changes shot.png view=reader --clip window` |
| `view=empty` | <a href="view=empty.png"><img src="view=empty.png" width="480" alt="view=empty.png"></a><br>[text](view=empty.txt)<br>Below the fold: [full length](view=empty.full.png), [its text](view=empty.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Changes shot.png view=empty --clip window` |
| `mode=branch` | <a href="mode=branch.png"><img src="mode=branch.png" width="480" alt="mode=branch.png"></a><br>[text](mode=branch.txt)<br>Below the fold: [full length](mode=branch.full.png), [its text](mode=branch.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Changes shot.png mode=branch --clip window` |
| `mode=turn` | <a href="mode=turn.png"><img src="mode=turn.png" width="480" alt="mode=turn.png"></a><br>[text](mode=turn.txt)<br>Below the fold: [full length](mode=turn.full.png), [its text](mode=turn.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Changes shot.png mode=turn --clip window` |
| `open-changes-mode-menu` | <a href="open-changes-mode-menu.png"><img src="open-changes-mode-menu.png" width="480" alt="open-changes-mode-menu.png"></a><br>[text](open-changes-mode-menu.txt) | `bun e2e/tools/board-shot.ts Changes shot.png --clip window --click '[title="Choose which changes to show"]'` |
| `open-session-menu` | <a href="open-session-menu.png"><img src="open-session-menu.png" width="480" alt="open-session-menu.png"></a><br>[text](open-session-menu.txt) | `bun e2e/tools/board-shot.ts Changes shot.png --clip window --click '[aria-label="More options"]'` |
| `view=reader,open-reader-more-menu` | <a href="view=reader,open-reader-more-menu.png"><img src="view=reader,open-reader-more-menu.png" width="480" alt="view=reader,open-reader-more-menu.png"></a><br>[text](view=reader,open-reader-more-menu.txt) | `bun e2e/tools/board-shot.ts Changes shot.png view=reader --clip window --click '[aria-label="More actions"]'` |

