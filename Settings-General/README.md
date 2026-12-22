# Settings-General: Settings: General

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Settings-General.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U17 (shell), U37, U42 (usage and agents)

**Is:** the route shell plus six pages.

**Size:** 1440 x 960 / 1360 x 860.

**Tweaks:** `page` general | usage | appearance | browser | providers | agents (general); `shell` route | takeover (route); `branches` boolean (false: shows the branch-only nav rows Roadmap vote, Remote, Production, Vector Hands); `glass`; `accent`.

**Deploy:** `Settings-General.dc.html:116`; `:1639` has the word "deploy" only as a search keyword of the Production row (harmless; the Production page is not the console, see section 5).

**Status:** approved. The nav here lacks the GitHub and Playbooks rows that Settings-More adds (see Q5).

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-General shot.png --clip window` |
| `page=usage` | <a href="page=usage.png"><img src="page=usage.png" width="480" alt="page=usage.png"></a><br>[text](page=usage.txt)<br>Below the fold: [full length](page=usage.full.png), [its text](page=usage.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-General shot.png page=usage --clip window` |
| `page=appearance` | <a href="page=appearance.png"><img src="page=appearance.png" width="480" alt="page=appearance.png"></a><br>[text](page=appearance.txt) | `bun e2e/tools/board-shot.ts Settings-General shot.png page=appearance --clip window` |
| `page=browser` | <a href="page=browser.png"><img src="page=browser.png" width="480" alt="page=browser.png"></a><br>[text](page=browser.txt)<br>Below the fold: [full length](page=browser.full.png), [its text](page=browser.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-General shot.png page=browser --clip window` |
| `page=providers` | <a href="page=providers.png"><img src="page=providers.png" width="480" alt="page=providers.png"></a><br>[text](page=providers.txt) | `bun e2e/tools/board-shot.ts Settings-General shot.png page=providers --clip window` |
| `page=agents` | <a href="page=agents.png"><img src="page=agents.png" width="480" alt="page=agents.png"></a><br>[text](page=agents.txt)<br>Below the fold: [full length](page=agents.full.png), [its text](page=agents.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-General shot.png page=agents --clip window` |
| `shell=takeover` | <a href="shell=takeover.png"><img src="shell=takeover.png" width="480" alt="shell=takeover.png"></a><br>[text](shell=takeover.txt)<br>Below the fold: [full length](shell=takeover.full.png), [its text](shell=takeover.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-General shot.png shell=takeover --clip window` |
| `branches=true` | <a href="branches=true.png"><img src="branches=true.png" width="480" alt="branches=true.png"></a><br>[text](branches=true.txt)<br>Below the fold: [full length](branches=true.full.png), [its text](branches=true.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-General shot.png branches=true --clip window` |

