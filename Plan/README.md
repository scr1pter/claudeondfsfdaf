# Plan: Plan pane (side panel)

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Plan.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U44

**Size:** 1600 x 1000, chat 600 | panel 655. Sidebar: "Warn on review model evidence".

**Tweaks:** `state` ready | drafting | running | done | stopped | empty (ready); `edit` boolean (false; only in ready).

**Deploy:** none.

**Status:** new feature, "none is built yet" (canvas note).

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Plan shot.png --clip window` |
| `state=drafting` | <a href="state=drafting.png"><img src="state=drafting.png" width="480" alt="state=drafting.png"></a><br>[text](state=drafting.txt) | `bun e2e/tools/board-shot.ts Plan shot.png state=drafting --clip window` |
| `state=running` | <a href="state=running.png"><img src="state=running.png" width="480" alt="state=running.png"></a><br>[text](state=running.txt)<br>Below the fold: [full length](state=running.full.png), [its text](state=running.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Plan shot.png state=running --clip window` |
| `state=done` | <a href="state=done.png"><img src="state=done.png" width="480" alt="state=done.png"></a><br>[text](state=done.txt)<br>Below the fold: [full length](state=done.full.png), [its text](state=done.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Plan shot.png state=done --clip window` |
| `state=stopped` | <a href="state=stopped.png"><img src="state=stopped.png" width="480" alt="state=stopped.png"></a><br>[text](state=stopped.txt)<br>Below the fold: [full length](state=stopped.full.png), [its text](state=stopped.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Plan shot.png state=stopped --clip window` |
| `state=empty` | <a href="state=empty.png"><img src="state=empty.png" width="480" alt="state=empty.png"></a><br>[text](state=empty.txt)<br>Below the fold: [full length](state=empty.full.png), [its text](state=empty.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Plan shot.png state=empty --clip window` |
| `edit=true` | <a href="edit=true.png"><img src="edit=true.png" width="480" alt="edit=true.png"></a><br>[text](edit=true.txt)<br>Below the fold: [full length](edit=true.full.png), [its text](edit=true.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Plan shot.png edit=true --clip window` |
| `open-panels-menu` | <a href="open-panels-menu.png"><img src="open-panels-menu.png" width="480" alt="open-panels-menu.png"></a><br>[text](open-panels-menu.txt) | `bun e2e/tools/board-shot.ts Plan shot.png --clip window --click '[aria-label="Panels"]'` |
| `open-plan-options-menu` | <a href="open-plan-options-menu.png"><img src="open-plan-options-menu.png" width="480" alt="open-plan-options-menu.png"></a><br>[text](open-plan-options-menu.txt) | `bun e2e/tools/board-shot.ts Plan shot.png --clip window --click '[aria-label="Plan options"], [title="Plan options"]'` |

