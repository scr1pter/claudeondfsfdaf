# More: More menu, Getting started, Deploy and the sidebar's menus

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/More.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U08, U09 (menus), U36 (Getting started, feedback, notes, update)

**Size:** 1600 x 1000. Chat's session at 1600 wide; the sidebar gets a third host "build-box" only for `menu=hosts`.

**Tweaks:** `open` more | getting | deploy | deploy-deployments | deploy-connections | deploy-env | deploy-empty (more); `runs` boolean (true); `connect` boolean (true); `setup` boolean (true); `menu` none | hostadd | hosts | view | project | edit | row | help | feedback | notes | update (none).

**Deploy:** the largest set: section 5.

**Status:** approved except Deploy. The Phase A "menus only" part (the six menus and More itself) goes with the frame; Getting started dialog and the Help drawer are Phase B.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default`<br>**Do not copy:** a Deploy row | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt) | `bun e2e/tools/board-shot.ts More shot.png --clip window` |
| `open=getting`<br>**Do not copy:** a Deploy row | <a href="open=getting.png"><img src="open=getting.png" width="480" alt="open=getting.png"></a><br>[text](open=getting.txt)<br>Below the fold: [full length](open=getting.full.png), [its text](open=getting.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts More shot.png open=getting --clip window` |
| `open=deploy`<br>**Do not copy:** the Vector Cloud deploy console | <a href="open=deploy.png"><img src="open=deploy.png" width="480" alt="open=deploy.png"></a><br>[text](open=deploy.txt) | `bun e2e/tools/board-shot.ts More shot.png open=deploy --clip window` |
| `open=deploy-deployments`<br>**Do not copy:** the Vector Cloud deploy console | <a href="open=deploy-deployments.png"><img src="open=deploy-deployments.png" width="480" alt="open=deploy-deployments.png"></a><br>[text](open=deploy-deployments.txt) | `bun e2e/tools/board-shot.ts More shot.png open=deploy-deployments --clip window` |
| `open=deploy-connections`<br>**Do not copy:** the Vector Cloud deploy console | <a href="open=deploy-connections.png"><img src="open=deploy-connections.png" width="480" alt="open=deploy-connections.png"></a><br>[text](open=deploy-connections.txt) | `bun e2e/tools/board-shot.ts More shot.png open=deploy-connections --clip window` |
| `open=deploy-env`<br>**Do not copy:** the Vector Cloud deploy console | <a href="open=deploy-env.png"><img src="open=deploy-env.png" width="480" alt="open=deploy-env.png"></a><br>[text](open=deploy-env.txt)<br>Below the fold: [full length](open=deploy-env.full.png), [its text](open=deploy-env.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts More shot.png open=deploy-env --clip window` |
| `open=deploy-empty`<br>**Do not copy:** the Vector Cloud deploy console | <a href="open=deploy-empty.png"><img src="open=deploy-empty.png" width="480" alt="open=deploy-empty.png"></a><br>[text](open=deploy-empty.txt) | `bun e2e/tools/board-shot.ts More shot.png open=deploy-empty --clip window` |
| `runs=false`<br>**Do not copy:** a Deploy row | <a href="runs=false.png"><img src="runs=false.png" width="480" alt="runs=false.png"></a><br>[text](runs=false.txt) | `bun e2e/tools/board-shot.ts More shot.png runs=false --clip window` |
| `connect=false`<br>**Do not copy:** a Deploy row | <a href="connect=false.png"><img src="connect=false.png" width="480" alt="connect=false.png"></a><br>[text](connect=false.txt) | `bun e2e/tools/board-shot.ts More shot.png connect=false --clip window` |
| `setup=false`<br>**Do not copy:** a Deploy row | <a href="setup=false.png"><img src="setup=false.png" width="480" alt="setup=false.png"></a><br>[text](setup=false.txt) | `bun e2e/tools/board-shot.ts More shot.png setup=false --clip window` |
| `menu=hostadd` | <a href="menu=hostadd.png"><img src="menu=hostadd.png" width="480" alt="menu=hostadd.png"></a><br>[text](menu=hostadd.txt) | `bun e2e/tools/board-shot.ts More shot.png menu=hostadd --clip window` |
| `menu=hosts` | <a href="menu=hosts.png"><img src="menu=hosts.png" width="480" alt="menu=hosts.png"></a><br>[text](menu=hosts.txt) | `bun e2e/tools/board-shot.ts More shot.png menu=hosts --clip window` |
| `menu=view` | <a href="menu=view.png"><img src="menu=view.png" width="480" alt="menu=view.png"></a><br>[text](menu=view.txt) | `bun e2e/tools/board-shot.ts More shot.png menu=view --clip window` |
| `menu=project` | <a href="menu=project.png"><img src="menu=project.png" width="480" alt="menu=project.png"></a><br>[text](menu=project.txt) | `bun e2e/tools/board-shot.ts More shot.png menu=project --clip window` |
| `menu=edit` | <a href="menu=edit.png"><img src="menu=edit.png" width="480" alt="menu=edit.png"></a><br>[text](menu=edit.txt) | `bun e2e/tools/board-shot.ts More shot.png menu=edit --clip window` |
| `menu=row` | <a href="menu=row.png"><img src="menu=row.png" width="480" alt="menu=row.png"></a><br>[text](menu=row.txt) | `bun e2e/tools/board-shot.ts More shot.png menu=row --clip window` |
| `menu=help` | <a href="menu=help.png"><img src="menu=help.png" width="480" alt="menu=help.png"></a><br>[text](menu=help.txt) | `bun e2e/tools/board-shot.ts More shot.png menu=help --clip window` |
| `menu=feedback` | <a href="menu=feedback.png"><img src="menu=feedback.png" width="480" alt="menu=feedback.png"></a><br>[text](menu=feedback.txt) | `bun e2e/tools/board-shot.ts More shot.png menu=feedback --clip window` |
| `menu=notes` | <a href="menu=notes.png"><img src="menu=notes.png" width="480" alt="menu=notes.png"></a><br>[text](menu=notes.txt) | `bun e2e/tools/board-shot.ts More shot.png menu=notes --clip window` |
| `menu=update` | <a href="menu=update.png"><img src="menu=update.png" width="480" alt="menu=update.png"></a><br>[text](menu=update.txt) | `bun e2e/tools/board-shot.ts More shot.png menu=update --clip window` |
| `open-panels-menu` | <a href="open-panels-menu.png"><img src="open-panels-menu.png" width="480" alt="open-panels-menu.png"></a><br>[text](open-panels-menu.txt) | `bun e2e/tools/board-shot.ts More shot.png --clip window --click '[aria-label="Panels"]'` |

