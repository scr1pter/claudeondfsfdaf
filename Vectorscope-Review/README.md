# Vectorscope-Review: Vectorscope: one review run

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Vectorscope-Review.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U28

**Size:** 1600 x 1000 / 1520 x 900.

**Tweaks:** `state` done | running | posted (done); `filter` all | blocking | concerns | nits (all); `evidence` any | checked | missing | stale (any); `peek` boolean (true: blocking card's code peek open); `menu` none | dismiss | runs (none); `glass`; `accent`.

**Deploy:** `Vectorscope-Review.dc.html:119`.

**Status:** approved.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Review shot.png --clip window` |
| `state=running` | <a href="state=running.png"><img src="state=running.png" width="480" alt="state=running.png"></a><br>[text](state=running.txt)<br>Below the fold: [full length](state=running.full.png), [its text](state=running.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Review shot.png state=running --clip window` |
| `state=posted` | <a href="state=posted.png"><img src="state=posted.png" width="480" alt="state=posted.png"></a><br>[text](state=posted.txt)<br>Below the fold: [full length](state=posted.full.png), [its text](state=posted.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Review shot.png state=posted --clip window` |
| `filter=blocking` | <a href="filter=blocking.png"><img src="filter=blocking.png" width="480" alt="filter=blocking.png"></a><br>[text](filter=blocking.txt)<br>Below the fold: [full length](filter=blocking.full.png), [its text](filter=blocking.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Review shot.png filter=blocking --clip window` |
| `filter=concerns` | <a href="filter=concerns.png"><img src="filter=concerns.png" width="480" alt="filter=concerns.png"></a><br>[text](filter=concerns.txt)<br>Below the fold: [full length](filter=concerns.full.png), [its text](filter=concerns.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Review shot.png filter=concerns --clip window` |
| `filter=nits` | <a href="filter=nits.png"><img src="filter=nits.png" width="480" alt="filter=nits.png"></a><br>[text](filter=nits.txt)<br>Below the fold: [full length](filter=nits.full.png), [its text](filter=nits.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Review shot.png filter=nits --clip window` |
| `evidence=checked` | <a href="evidence=checked.png"><img src="evidence=checked.png" width="480" alt="evidence=checked.png"></a><br>[text](evidence=checked.txt)<br>Below the fold: [full length](evidence=checked.full.png), [its text](evidence=checked.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Review shot.png evidence=checked --clip window` |
| `evidence=missing` | <a href="evidence=missing.png"><img src="evidence=missing.png" width="480" alt="evidence=missing.png"></a><br>[text](evidence=missing.txt)<br>Below the fold: [full length](evidence=missing.full.png), [its text](evidence=missing.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Review shot.png evidence=missing --clip window` |
| `evidence=stale` | <a href="evidence=stale.png"><img src="evidence=stale.png" width="480" alt="evidence=stale.png"></a><br>[text](evidence=stale.txt)<br>Below the fold: [full length](evidence=stale.full.png), [its text](evidence=stale.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Review shot.png evidence=stale --clip window` |
| `peek=false` | <a href="peek=false.png"><img src="peek=false.png" width="480" alt="peek=false.png"></a><br>[text](peek=false.txt)<br>Below the fold: [full length](peek=false.full.png), [its text](peek=false.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Review shot.png peek=false --clip window` |
| `menu=dismiss` | <a href="menu=dismiss.png"><img src="menu=dismiss.png" width="480" alt="menu=dismiss.png"></a><br>[text](menu=dismiss.txt) | `bun e2e/tools/board-shot.ts Vectorscope-Review shot.png menu=dismiss --clip window` |
| `menu=runs` | <a href="menu=runs.png"><img src="menu=runs.png" width="480" alt="menu=runs.png"></a><br>[text](menu=runs.txt) | `bun e2e/tools/board-shot.ts Vectorscope-Review shot.png menu=runs --clip window` |

