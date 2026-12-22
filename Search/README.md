# Search: Search palette (⌘K)

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Search.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U23

**Size:** 1600 x 1000. Palette 640 wide, 96 from the window top, over Chat's session view.

**Tweaks:** `query` empty | model (model); `scope` all | files (all); `glass`; `accent`.

**Deploy:** `Search.dc.html:112`.

**Status:** approved.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Search shot.png --clip window` |
| `query=empty` | <a href="query=empty.png"><img src="query=empty.png" width="480" alt="query=empty.png"></a><br>[text](query=empty.txt)<br>Below the fold: [full length](query=empty.full.png), [its text](query=empty.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Search shot.png query=empty --clip window` |
| `scope=files` | <a href="scope=files.png"><img src="scope=files.png" width="480" alt="scope=files.png"></a><br>[text](scope=files.txt)<br>Below the fold: [full length](scope=files.full.png), [its text](scope=files.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Search shot.png scope=files --clip window` |
| `query=empty,scope=files` | <a href="query=empty,scope=files.png"><img src="query=empty,scope=files.png" width="480" alt="query=empty,scope=files.png"></a><br>[text](query=empty,scope=files.txt)<br>Below the fold: [full length](query=empty,scope=files.full.png), [its text](query=empty,scope=files.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Search shot.png query=empty scope=files --clip window` |

