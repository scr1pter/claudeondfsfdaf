# Oncall: On-call: @vector requests from GitHub, Slack, Linear and Jira

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Oncall.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U47

**Size:** 1600 x 1000. Sidebar: On-call verb selected (meta "◆ 1").

**Tweaks:** `view` inbox | rules | sources | setup | empty (inbox); `request` working | pr | needs | declined (working); `duty` on | off (on).

**Deploy:** `Oncall.dc.html:113` (first More list). Lines 414, 820 and 1354 say "Vector never merges or deploys" or list "Deploy or publish" as something Vector will not do: that is the On-call rule, not the console. Keep.

**Status:** new feature.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt) | `bun e2e/tools/board-shot.ts Oncall shot.png --clip window` |
| `view=rules` | <a href="view=rules.png"><img src="view=rules.png" width="480" alt="view=rules.png"></a><br>[text](view=rules.txt)<br>Below the fold: [full length](view=rules.full.png), [its text](view=rules.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Oncall shot.png view=rules --clip window` |
| `view=sources` | <a href="view=sources.png"><img src="view=sources.png" width="480" alt="view=sources.png"></a><br>[text](view=sources.txt) | `bun e2e/tools/board-shot.ts Oncall shot.png view=sources --clip window` |
| `view=setup` | <a href="view=setup.png"><img src="view=setup.png" width="480" alt="view=setup.png"></a><br>[text](view=setup.txt) | `bun e2e/tools/board-shot.ts Oncall shot.png view=setup --clip window` |
| `view=empty` | <a href="view=empty.png"><img src="view=empty.png" width="480" alt="view=empty.png"></a><br>[text](view=empty.txt) | `bun e2e/tools/board-shot.ts Oncall shot.png view=empty --clip window` |
| `request=pr` | <a href="request=pr.png"><img src="request=pr.png" width="480" alt="request=pr.png"></a><br>[text](request=pr.txt)<br>Below the fold: [full length](request=pr.full.png), [its text](request=pr.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Oncall shot.png request=pr --clip window` |
| `request=needs` | <a href="request=needs.png"><img src="request=needs.png" width="480" alt="request=needs.png"></a><br>[text](request=needs.txt) | `bun e2e/tools/board-shot.ts Oncall shot.png request=needs --clip window` |
| `request=declined` | <a href="request=declined.png"><img src="request=declined.png" width="480" alt="request=declined.png"></a><br>[text](request=declined.txt) | `bun e2e/tools/board-shot.ts Oncall shot.png request=declined --clip window` |
| `duty=off` | <a href="duty=off.png"><img src="duty=off.png" width="480" alt="duty=off.png"></a><br>[text](duty=off.txt) | `bun e2e/tools/board-shot.ts Oncall shot.png duty=off --clip window` |

