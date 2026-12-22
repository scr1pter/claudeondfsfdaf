# SessionTools: In a session: editor, terminals, context, docks and sharing

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/SessionTools.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U34 (views), U35 (overlays)

**Size:** 1600 x 1000. Chat's session (child session "Swarm worker 2" on `view=child`; none on `notfound`).

**Tweaks:** `view` context | editor | terminal | docks | docks2 | notfound | child (editor); `overlay` none | find | status | share | fork | push | push-new | delete | watch (none).

**Deploy:** `SessionTools.dc.html:140, 1756, 1766` (static More row). The Push overlay's "Deploy › Connections' Push to GitHub / Push to GitLab" doors (MAP row, cloud-console.tsx 944-959) vanish with the console; the "…" menu and ⌘K doors remain.

**Status:** approved; the board departs from today's code in four places (MAP section 8, items 2, 3, 4, 8).

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts SessionTools shot.png --clip window` |
| `view=context` | <a href="view=context.png"><img src="view=context.png" width="480" alt="view=context.png"></a><br>[text](view=context.txt) | `bun e2e/tools/board-shot.ts SessionTools shot.png view=context --clip window` |
| `view=terminal` | <a href="view=terminal.png"><img src="view=terminal.png" width="480" alt="view=terminal.png"></a><br>[text](view=terminal.txt)<br>Below the fold: [full length](view=terminal.full.png), [its text](view=terminal.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts SessionTools shot.png view=terminal --clip window` |
| `view=docks` | <a href="view=docks.png"><img src="view=docks.png" width="480" alt="view=docks.png"></a><br>[text](view=docks.txt)<br>Below the fold: [full length](view=docks.full.png), [its text](view=docks.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts SessionTools shot.png view=docks --clip window` |
| `view=docks2` | <a href="view=docks2.png"><img src="view=docks2.png" width="480" alt="view=docks2.png"></a><br>[text](view=docks2.txt)<br>Below the fold: [full length](view=docks2.full.png), [its text](view=docks2.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts SessionTools shot.png view=docks2 --clip window` |
| `view=notfound` | <a href="view=notfound.png"><img src="view=notfound.png" width="480" alt="view=notfound.png"></a><br>[text](view=notfound.txt) | `bun e2e/tools/board-shot.ts SessionTools shot.png view=notfound --clip window` |
| `view=child` | <a href="view=child.png"><img src="view=child.png" width="480" alt="view=child.png"></a><br>[text](view=child.txt) | `bun e2e/tools/board-shot.ts SessionTools shot.png view=child --clip window` |
| `overlay=find` | <a href="overlay=find.png"><img src="overlay=find.png" width="480" alt="overlay=find.png"></a><br>[text](overlay=find.txt) | `bun e2e/tools/board-shot.ts SessionTools shot.png overlay=find --clip window` |
| `overlay=status` | <a href="overlay=status.png"><img src="overlay=status.png" width="480" alt="overlay=status.png"></a><br>[text](overlay=status.txt) | `bun e2e/tools/board-shot.ts SessionTools shot.png overlay=status --clip window` |
| `overlay=share` | <a href="overlay=share.png"><img src="overlay=share.png" width="480" alt="overlay=share.png"></a><br>[text](overlay=share.txt) | `bun e2e/tools/board-shot.ts SessionTools shot.png overlay=share --clip window` |
| `overlay=fork` | <a href="overlay=fork.png"><img src="overlay=fork.png" width="480" alt="overlay=fork.png"></a><br>[text](overlay=fork.txt) | `bun e2e/tools/board-shot.ts SessionTools shot.png overlay=fork --clip window` |
| `overlay=push` | <a href="overlay=push.png"><img src="overlay=push.png" width="480" alt="overlay=push.png"></a><br>[text](overlay=push.txt) | `bun e2e/tools/board-shot.ts SessionTools shot.png overlay=push --clip window` |
| `overlay=push-new` | <a href="overlay=push-new.png"><img src="overlay=push-new.png" width="480" alt="overlay=push-new.png"></a><br>[text](overlay=push-new.txt) | `bun e2e/tools/board-shot.ts SessionTools shot.png overlay=push-new --clip window` |
| `overlay=delete` | <a href="overlay=delete.png"><img src="overlay=delete.png" width="480" alt="overlay=delete.png"></a><br>[text](overlay=delete.txt) | `bun e2e/tools/board-shot.ts SessionTools shot.png overlay=delete --clip window` |
| `overlay=watch` | <a href="overlay=watch.png"><img src="overlay=watch.png" width="480" alt="overlay=watch.png"></a><br>[text](overlay=watch.txt) | `bun e2e/tools/board-shot.ts SessionTools shot.png overlay=watch --clip window` |

