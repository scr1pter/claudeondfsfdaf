# Connections: Connected tools

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Connections.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U31

**Size:** 1600 x 1000. Sidebar: More row selected.

**Tweaks:** `filter` all | computer | actions | vectorcloud | remote (all) (the value `vectorcloud` is the "Vector cloud" place = the Cloud computer, not Deploy: keep); `selected` vectorscope | hands | cloud | none (vectorscope); `local` boolean (false); `dialog` none | mcp | plugins (none); `glass`; `accent`.

**Deploy:** `Connections.dc.html:134` (first More list).

**Status:** approved.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Connections shot.png --clip window` |
| `filter=computer` | <a href="filter=computer.png"><img src="filter=computer.png" width="480" alt="filter=computer.png"></a><br>[text](filter=computer.txt)<br>Below the fold: [full length](filter=computer.full.png), [its text](filter=computer.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Connections shot.png filter=computer --clip window` |
| `filter=actions` | <a href="filter=actions.png"><img src="filter=actions.png" width="480" alt="filter=actions.png"></a><br>[text](filter=actions.txt) | `bun e2e/tools/board-shot.ts Connections shot.png filter=actions --clip window` |
| `filter=vectorcloud` | <a href="filter=vectorcloud.png"><img src="filter=vectorcloud.png" width="480" alt="filter=vectorcloud.png"></a><br>[text](filter=vectorcloud.txt) | `bun e2e/tools/board-shot.ts Connections shot.png filter=vectorcloud --clip window` |
| `filter=remote` | <a href="filter=remote.png"><img src="filter=remote.png" width="480" alt="filter=remote.png"></a><br>[text](filter=remote.txt) | `bun e2e/tools/board-shot.ts Connections shot.png filter=remote --clip window` |
| `selected=hands` | <a href="selected=hands.png"><img src="selected=hands.png" width="480" alt="selected=hands.png"></a><br>[text](selected=hands.txt)<br>Below the fold: [full length](selected=hands.full.png), [its text](selected=hands.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Connections shot.png selected=hands --clip window` |
| `selected=cloud` | <a href="selected=cloud.png"><img src="selected=cloud.png" width="480" alt="selected=cloud.png"></a><br>[text](selected=cloud.txt)<br>Below the fold: [full length](selected=cloud.full.png), [its text](selected=cloud.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Connections shot.png selected=cloud --clip window` |
| `selected=none` | <a href="selected=none.png"><img src="selected=none.png" width="480" alt="selected=none.png"></a><br>[text](selected=none.txt)<br>Below the fold: [full length](selected=none.full.png), [its text](selected=none.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Connections shot.png selected=none --clip window` |
| `local=true` | <a href="local=true.png"><img src="local=true.png" width="480" alt="local=true.png"></a><br>[text](local=true.txt)<br>Below the fold: [full length](local=true.full.png), [its text](local=true.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Connections shot.png local=true --clip window` |
| `dialog=mcp` | <a href="dialog=mcp.png"><img src="dialog=mcp.png" width="480" alt="dialog=mcp.png"></a><br>[text](dialog=mcp.txt) | `bun e2e/tools/board-shot.ts Connections shot.png dialog=mcp --clip window` |
| `dialog=plugins` | <a href="dialog=plugins.png"><img src="dialog=plugins.png" width="480" alt="dialog=plugins.png"></a><br>[text](dialog=plugins.txt) | `bun e2e/tools/board-shot.ts Connections shot.png dialog=plugins --clip window` |

