# Brain: Memory, learned skills and the prompt guard

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Brain.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U29

**Size:** 1600 x 1000. Settings route with Memory selected; Chat's session for `chat` and `consent`.

**Tweaks:** `tab` skills | memory | insights | documents | document | backup | chat | consent (skills); `guard` boolean (false).

**Deploy:** `Brain.dc.html:143, 1614, 1625`.

**Status:** approved.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Brain shot.png --clip window` |
| `tab=memory` | <a href="tab=memory.png"><img src="tab=memory.png" width="480" alt="tab=memory.png"></a><br>[text](tab=memory.txt)<br>Below the fold: [full length](tab=memory.full.png), [its text](tab=memory.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Brain shot.png tab=memory --clip window` |
| `tab=insights` | <a href="tab=insights.png"><img src="tab=insights.png" width="480" alt="tab=insights.png"></a><br>[text](tab=insights.txt) | `bun e2e/tools/board-shot.ts Brain shot.png tab=insights --clip window` |
| `tab=documents` | <a href="tab=documents.png"><img src="tab=documents.png" width="480" alt="tab=documents.png"></a><br>[text](tab=documents.txt)<br>Below the fold: [full length](tab=documents.full.png), [its text](tab=documents.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Brain shot.png tab=documents --clip window` |
| `tab=document` | <a href="tab=document.png"><img src="tab=document.png" width="480" alt="tab=document.png"></a><br>[text](tab=document.txt)<br>Below the fold: [full length](tab=document.full.png), [its text](tab=document.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Brain shot.png tab=document --clip window` |
| `tab=backup` | <a href="tab=backup.png"><img src="tab=backup.png" width="480" alt="tab=backup.png"></a><br>[text](tab=backup.txt) | `bun e2e/tools/board-shot.ts Brain shot.png tab=backup --clip window` |
| `tab=chat` | <a href="tab=chat.png"><img src="tab=chat.png" width="480" alt="tab=chat.png"></a><br>[text](tab=chat.txt)<br>Below the fold: [full length](tab=chat.full.png), [its text](tab=chat.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Brain shot.png tab=chat --clip window` |
| `tab=consent` | <a href="tab=consent.png"><img src="tab=consent.png" width="480" alt="tab=consent.png"></a><br>[text](tab=consent.txt)<br>Below the fold: [full length](tab=consent.full.png), [its text](tab=consent.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Brain shot.png tab=consent --clip window` |
| `guard=true` | <a href="guard=true.png"><img src="guard=true.png" width="480" alt="guard=true.png"></a><br>[text](guard=true.txt)<br>Below the fold: [full length](guard=true.full.png), [its text](guard=true.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Brain shot.png guard=true --clip window` |

