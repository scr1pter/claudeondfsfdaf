# Browser-A: Browser A: Beside (docked panel)

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Browser-A.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U20

**Size:** 1600 x 1000 / 1520 x 900, chat 600, panel 655.

**Tweaks:** `state` empty | idle | driving | control | waiting (driving); `steps` boolean (true: steps drawer open); `tabs` boolean (true: two tabs); `glass`; `accent`.

**Deploy:** `Browser-A.dc.html:137`.

**Status:** approved; A is the default, B and C are modes (owner choice pending on shape).

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Browser-A shot.png --clip window` |
| `state=empty` | <a href="state=empty.png"><img src="state=empty.png" width="480" alt="state=empty.png"></a><br>[text](state=empty.txt) | `bun e2e/tools/board-shot.ts Browser-A shot.png state=empty --clip window` |
| `state=idle` | <a href="state=idle.png"><img src="state=idle.png" width="480" alt="state=idle.png"></a><br>[text](state=idle.txt)<br>Below the fold: [full length](state=idle.full.png), [its text](state=idle.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Browser-A shot.png state=idle --clip window` |
| `state=control` | <a href="state=control.png"><img src="state=control.png" width="480" alt="state=control.png"></a><br>[text](state=control.txt)<br>Below the fold: [full length](state=control.full.png), [its text](state=control.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Browser-A shot.png state=control --clip window` |
| `state=waiting` | <a href="state=waiting.png"><img src="state=waiting.png" width="480" alt="state=waiting.png"></a><br>[text](state=waiting.txt) | `bun e2e/tools/board-shot.ts Browser-A shot.png state=waiting --clip window` |
| `steps=false` | <a href="steps=false.png"><img src="steps=false.png" width="480" alt="steps=false.png"></a><br>[text](steps=false.txt) | `bun e2e/tools/board-shot.ts Browser-A shot.png steps=false --clip window` |
| `tabs=false` | <a href="tabs=false.png"><img src="tabs=false.png" width="480" alt="tabs=false.png"></a><br>[text](tabs=false.txt)<br>Below the fold: [full length](tabs=false.full.png), [its text](tabs=false.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Browser-A shot.png tabs=false --clip window` |
| `open-dev-servers-menu` | <a href="open-dev-servers-menu.png"><img src="open-dev-servers-menu.png" width="480" alt="open-dev-servers-menu.png"></a><br>[text](open-dev-servers-menu.txt) | `bun e2e/tools/board-shot.ts Browser-A shot.png --clip window --click '[aria-label="Dev servers"], [title="Dev servers"]'` |
| `open-browser-menu` | <a href="open-browser-menu.png"><img src="open-browser-menu.png" width="480" alt="open-browser-menu.png"></a><br>[text](open-browser-menu.txt) | `bun e2e/tools/board-shot.ts Browser-A shot.png --clip window --click '[aria-label="More"][aria-haspopup="menu"]:not(nav *)'` |
| `open-browsing-data-popover` | <a href="open-browsing-data-popover.png"><img src="open-browsing-data-popover.png" width="480" alt="open-browsing-data-popover.png"></a><br>[text](open-browsing-data-popover.txt) | `bun e2e/tools/board-shot.ts Browser-A shot.png --clip window --click '[aria-label="More"][aria-haspopup="menu"]:not(nav *)' --click '[role="menuitem"]:has-text("Clear site data")'` |
| `open-element-picker` | <a href="open-element-picker.png"><img src="open-element-picker.png" width="480" alt="open-element-picker.png"></a><br>[text](open-element-picker.txt) | `bun e2e/tools/board-shot.ts Browser-A shot.png --clip window --click '[aria-label="Pick an element"]'` |
| `open-other-tab` | <a href="open-other-tab.png"><img src="open-other-tab.png" width="480" alt="open-other-tab.png"></a><br>[text](open-other-tab.txt)<br>Below the fold: [full length](open-other-tab.full.png), [its text](open-other-tab.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Browser-A shot.png --clip window --click '[role="tablist"] [role="tab"][aria-selected="false"]:not(nav *)'` |

