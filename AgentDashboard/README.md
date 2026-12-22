# AgentDashboard: Agent Dashboard

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/AgentDashboard.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U25

**Size:** 1600 x 1000. Sidebar: More row selected (session row selected on `view=agent`).

**Tweaks:** `view` board | list | empty | agent | opening (board); `card` none | review (none); `conflict` boolean (true); `messages` boolean (true); `picker` boolean (false; on `view=agent`); `failed` boolean (false; on `view=opening`).

**Deploy:** `AgentDashboard.dc.html:137, 915, 939` (Deploy row in its static More menu).

**Status:** approved; wording change "team" to "group" (D6).

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt) | `bun e2e/tools/board-shot.ts AgentDashboard shot.png --clip window` |
| `view=list` | <a href="view=list.png"><img src="view=list.png" width="480" alt="view=list.png"></a><br>[text](view=list.txt) | `bun e2e/tools/board-shot.ts AgentDashboard shot.png view=list --clip window` |
| `view=empty` | <a href="view=empty.png"><img src="view=empty.png" width="480" alt="view=empty.png"></a><br>[text](view=empty.txt) | `bun e2e/tools/board-shot.ts AgentDashboard shot.png view=empty --clip window` |
| `view=agent` | <a href="view=agent.png"><img src="view=agent.png" width="480" alt="view=agent.png"></a><br>[text](view=agent.txt) | `bun e2e/tools/board-shot.ts AgentDashboard shot.png view=agent --clip window` |
| `view=opening` | <a href="view=opening.png"><img src="view=opening.png" width="480" alt="view=opening.png"></a><br>[text](view=opening.txt) | `bun e2e/tools/board-shot.ts AgentDashboard shot.png view=opening --clip window` |
| `card=review` | <a href="card=review.png"><img src="card=review.png" width="480" alt="card=review.png"></a><br>[text](card=review.txt)<br>Below the fold: [full length](card=review.full.png), [its text](card=review.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts AgentDashboard shot.png card=review --clip window` |
| `conflict=false` | <a href="conflict=false.png"><img src="conflict=false.png" width="480" alt="conflict=false.png"></a><br>[text](conflict=false.txt) | `bun e2e/tools/board-shot.ts AgentDashboard shot.png conflict=false --clip window` |
| `messages=false` | <a href="messages=false.png"><img src="messages=false.png" width="480" alt="messages=false.png"></a><br>[text](messages=false.txt) | `bun e2e/tools/board-shot.ts AgentDashboard shot.png messages=false --clip window` |
| `picker=true,view=agent` | <a href="picker=true,view=agent.png"><img src="picker=true,view=agent.png" width="480" alt="picker=true,view=agent.png"></a><br>[text](picker=true,view=agent.txt) | `bun e2e/tools/board-shot.ts AgentDashboard shot.png picker=true view=agent --clip window` |
| `failed=true,view=opening` | <a href="failed=true,view=opening.png"><img src="failed=true,view=opening.png" width="480" alt="failed=true,view=opening.png"></a><br>[text](failed=true,view=opening.txt) | `bun e2e/tools/board-shot.ts AgentDashboard shot.png failed=true view=opening --clip window` |

## Identical to the default

These draw the same picture and the same words as `default` (apart from the renderer's own jitter), so no file is stored:

- `picker=true`
- `failed=true`

