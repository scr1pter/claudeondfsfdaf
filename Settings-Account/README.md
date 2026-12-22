# Settings-Account: Settings: Account

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Settings-Account.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U38

**Size:** 1440 x 960 / 1360 x 860.

**Tweaks:** `shell` route | takeover (route); `branches` boolean (false); `signedIn` boolean (true); `plans` boolean (true: Monthly plans open); `change` none | downgrade (none); `payment` none | update-card | confirm (none); `codium` plan | soon (plan); `founding` boolean (false); `delete` boolean (false); `glass`; `accent`.

**Deploy:** `Settings-Account.dc.html:113`; `:970` keyword only.

**Status:** approved.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-Account shot.png --clip window` |
| `shell=takeover` | <a href="shell=takeover.png"><img src="shell=takeover.png" width="480" alt="shell=takeover.png"></a><br>[text](shell=takeover.txt) | `bun e2e/tools/board-shot.ts Settings-Account shot.png shell=takeover --clip window` |
| `branches=true` | <a href="branches=true.png"><img src="branches=true.png" width="480" alt="branches=true.png"></a><br>[text](branches=true.txt)<br>Below the fold: [full length](branches=true.full.png), [its text](branches=true.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-Account shot.png branches=true --clip window` |
| `signedIn=false` | <a href="signedIn=false.png"><img src="signedIn=false.png" width="480" alt="signedIn=false.png"></a><br>[text](signedIn=false.txt) | `bun e2e/tools/board-shot.ts Settings-Account shot.png signedIn=false --clip window` |
| `plans=false` | <a href="plans=false.png"><img src="plans=false.png" width="480" alt="plans=false.png"></a><br>[text](plans=false.txt) | `bun e2e/tools/board-shot.ts Settings-Account shot.png plans=false --clip window` |
| `change=downgrade` | <a href="change=downgrade.png"><img src="change=downgrade.png" width="480" alt="change=downgrade.png"></a><br>[text](change=downgrade.txt)<br>Below the fold: [full length](change=downgrade.full.png), [its text](change=downgrade.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-Account shot.png change=downgrade --clip window` |
| `payment=update-card` | <a href="payment=update-card.png"><img src="payment=update-card.png" width="480" alt="payment=update-card.png"></a><br>[text](payment=update-card.txt)<br>Below the fold: [full length](payment=update-card.full.png), [its text](payment=update-card.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-Account shot.png payment=update-card --clip window` |
| `payment=confirm` | <a href="payment=confirm.png"><img src="payment=confirm.png" width="480" alt="payment=confirm.png"></a><br>[text](payment=confirm.txt)<br>Below the fold: [full length](payment=confirm.full.png), [its text](payment=confirm.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-Account shot.png payment=confirm --clip window` |
| `codium=soon` | <a href="codium=soon.png"><img src="codium=soon.png" width="480" alt="codium=soon.png"></a><br>[text](codium=soon.txt) | `bun e2e/tools/board-shot.ts Settings-Account shot.png codium=soon --clip window` |
| `founding=true` | <a href="founding=true.png"><img src="founding=true.png" width="480" alt="founding=true.png"></a><br>[text](founding=true.txt)<br>Below the fold: [full length](founding=true.full.png), [its text](founding=true.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-Account shot.png founding=true --clip window` |
| `delete=true` | <a href="delete=true.png"><img src="delete=true.png" width="480" alt="delete=true.png"></a><br>[text](delete=true.txt)<br>Below the fold: [full length](delete=true.full.png), [its text](delete=true.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-Account shot.png delete=true --clip window` |

