# Models: Model picker

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Models.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U24

**Size:** 1600 x 1000. Picker opens upward from the model chip, 360 wide, max 520 tall.

**Tweaks:** `view` picker | search | training | manage | sent (picker); `account` codium | free | keys (codium); `local` boolean (false); `limit` boolean (false).

**Deploy:** `Models.dc.html:147-149`.

**Status:** approved; Codium shows as a share of the month, never tokens or prices.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Models shot.png --clip window` |
| `view=search` | <a href="view=search.png"><img src="view=search.png" width="480" alt="view=search.png"></a><br>[text](view=search.txt) | `bun e2e/tools/board-shot.ts Models shot.png view=search --clip window` |
| `view=training` | <a href="view=training.png"><img src="view=training.png" width="480" alt="view=training.png"></a><br>[text](view=training.txt) | `bun e2e/tools/board-shot.ts Models shot.png view=training --clip window` |
| `view=manage` | <a href="view=manage.png"><img src="view=manage.png" width="480" alt="view=manage.png"></a><br>[text](view=manage.txt)<br>Below the fold: [full length](view=manage.full.png), [its text](view=manage.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Models shot.png view=manage --clip window` |
| `view=sent` | <a href="view=sent.png"><img src="view=sent.png" width="480" alt="view=sent.png"></a><br>[text](view=sent.txt) | `bun e2e/tools/board-shot.ts Models shot.png view=sent --clip window` |
| `account=free` | <a href="account=free.png"><img src="account=free.png" width="480" alt="account=free.png"></a><br>[text](account=free.txt) | `bun e2e/tools/board-shot.ts Models shot.png account=free --clip window` |
| `account=keys` | <a href="account=keys.png"><img src="account=keys.png" width="480" alt="account=keys.png"></a><br>[text](account=keys.txt) | `bun e2e/tools/board-shot.ts Models shot.png account=keys --clip window` |
| `local=true` | <a href="local=true.png"><img src="local=true.png" width="480" alt="local=true.png"></a><br>[text](local=true.txt) | `bun e2e/tools/board-shot.ts Models shot.png local=true --clip window` |
| `local=true,view=sent` | <a href="local=true,view=sent.png"><img src="local=true,view=sent.png" width="480" alt="local=true,view=sent.png"></a><br>[text](local=true,view=sent.txt) | `bun e2e/tools/board-shot.ts Models shot.png view=sent local=true --clip window` |
| `account=free,limit=true` | <a href="account=free,limit=true.png"><img src="account=free,limit=true.png" width="480" alt="account=free,limit=true.png"></a><br>[text](account=free,limit=true.txt)<br>Below the fold: [full length](account=free,limit=true.full.png), [its text](account=free,limit=true.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Models shot.png limit=true account=free --clip window` |

## Identical to the default

These draw the same picture and the same words as `default` (apart from the renderer's own jitter), so no file is stored:

- `limit=true`

