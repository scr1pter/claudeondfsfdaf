# Vectorscope-Home: Vectorscope: overview

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Vectorscope-Home.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U27

**Size:** 1600 x 1000 / 1520 x 900.

**Tweaks:** `state` idle | running | estimate | signedout | local (idle); `evidenceNotes` boolean (false); `glass`; `accent`.

**Deploy:** `Vectorscope-Home.dc.html:113`.

**Status:** approved.

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Home shot.png --clip window` |
| `state=running` | <a href="state=running.png"><img src="state=running.png" width="480" alt="state=running.png"></a><br>[text](state=running.txt)<br>Below the fold: [full length](state=running.full.png), [its text](state=running.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Home shot.png state=running --clip window` |
| `state=estimate` | <a href="state=estimate.png"><img src="state=estimate.png" width="480" alt="state=estimate.png"></a><br>[text](state=estimate.txt)<br>Below the fold: [full length](state=estimate.full.png), [its text](state=estimate.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Home shot.png state=estimate --clip window` |
| `state=signedout` | <a href="state=signedout.png"><img src="state=signedout.png" width="480" alt="state=signedout.png"></a><br>[text](state=signedout.txt)<br>Below the fold: [full length](state=signedout.full.png), [its text](state=signedout.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Home shot.png state=signedout --clip window` |
| `state=local` | <a href="state=local.png"><img src="state=local.png" width="480" alt="state=local.png"></a><br>[text](state=local.txt)<br>Below the fold: [full length](state=local.full.png), [its text](state=local.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Home shot.png state=local --clip window` |
| `evidenceNotes=true` | <a href="evidenceNotes=true.png"><img src="evidenceNotes=true.png" width="480" alt="evidenceNotes=true.png"></a><br>[text](evidenceNotes=true.txt)<br>Below the fold: [full length](evidenceNotes=true.full.png), [its text](evidenceNotes=true.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Vectorscope-Home shot.png evidenceNotes=true --clip window` |

