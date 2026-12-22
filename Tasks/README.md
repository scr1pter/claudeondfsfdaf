# Tasks: Tasks pane

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Tasks.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U19

**Is:** the background-tasks pane (subagents, specialists, workflow card, Hands card, Cloud computer card, background commands, connected-tool rows, Race button).

**Size:** 1600 x 1000; pane 320 wide docked, 46vw clamp (699) expanded.

**Tweaks:** `mode` docked | floating | expanded (docked); `hands` working | needs | paused | off (working); `cloud` working | control | needs | off (working); `scroll` top | lower (top); `empty` boolean (false); `glass`; `accent`.

**Deploy:** `Tasks.dc.html:124`.

**Status:** approved. The "Control goes back to Vector in N minutes" line is today's behaviour and the Tasks board; Codium watch/control follows the spec instead (MAP section 8, item 1: owner to settle).

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Tasks shot.png --clip window` |
| `mode=floating` | <a href="mode=floating.png"><img src="mode=floating.png" width="480" alt="mode=floating.png"></a><br>[text](mode=floating.txt)<br>Below the fold: [full length](mode=floating.full.png), [its text](mode=floating.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Tasks shot.png mode=floating --clip window` |
| `mode=expanded` | <a href="mode=expanded.png"><img src="mode=expanded.png" width="480" alt="mode=expanded.png"></a><br>[text](mode=expanded.txt)<br>Below the fold: [full length](mode=expanded.full.png), [its text](mode=expanded.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Tasks shot.png mode=expanded --clip window` |
| `hands=needs` | <a href="hands=needs.png"><img src="hands=needs.png" width="480" alt="hands=needs.png"></a><br>[text](hands=needs.txt)<br>Below the fold: [full length](hands=needs.full.png), [its text](hands=needs.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Tasks shot.png hands=needs --clip window` |
| `hands=paused` | <a href="hands=paused.png"><img src="hands=paused.png" width="480" alt="hands=paused.png"></a><br>[text](hands=paused.txt)<br>Below the fold: [full length](hands=paused.full.png), [its text](hands=paused.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Tasks shot.png hands=paused --clip window` |
| `hands=off` | <a href="hands=off.png"><img src="hands=off.png" width="480" alt="hands=off.png"></a><br>[text](hands=off.txt)<br>Below the fold: [full length](hands=off.full.png), [its text](hands=off.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Tasks shot.png hands=off --clip window` |
| `cloud=control` | <a href="cloud=control.png"><img src="cloud=control.png" width="480" alt="cloud=control.png"></a><br>[text](cloud=control.txt)<br>Below the fold: [full length](cloud=control.full.png), [its text](cloud=control.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Tasks shot.png cloud=control --clip window` |
| `cloud=needs` | <a href="cloud=needs.png"><img src="cloud=needs.png" width="480" alt="cloud=needs.png"></a><br>[text](cloud=needs.txt)<br>Below the fold: [full length](cloud=needs.full.png), [its text](cloud=needs.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Tasks shot.png cloud=needs --clip window` |
| `cloud=off` | <a href="cloud=off.png"><img src="cloud=off.png" width="480" alt="cloud=off.png"></a><br>[text](cloud=off.txt)<br>Below the fold: [full length](cloud=off.full.png), [its text](cloud=off.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Tasks shot.png cloud=off --clip window` |
| `scroll=lower` | <a href="scroll=lower.png"><img src="scroll=lower.png" width="480" alt="scroll=lower.png"></a><br>[text](scroll=lower.txt)<br>Below the fold: [full length](scroll=lower.full.png), [its text](scroll=lower.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Tasks shot.png scroll=lower --clip window` |
| `empty=true` | <a href="empty=true.png"><img src="empty=true.png" width="480" alt="empty=true.png"></a><br>[text](empty=true.txt)<br>Below the fold: [full length](empty=true.full.png), [its text](empty=true.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Tasks shot.png empty=true --clip window` |

