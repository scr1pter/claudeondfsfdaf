# Workflows: New agents, coordinated runs, workflows and Race

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Workflows.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U26

**Size:** 1600 x 1000. Chat's session under a drawer or dialog; More row selected while the drawer is open.

**Tweaks:** `surface` drawer | launcher | workflow | race | merge | review (drawer); `drawer` running | failed | empty (running); `launcher` agent | together | run | installed (agent); `workflow` list | form | sent (form).

**Deploy:** `Workflows.dc.html:165` (Deploy row in its static More menu).

**Status:** approved. Open: the host `+` menu here has "New workspace… ⇧⌘W" and More's does not (MAP section 8, item 5).

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt) | `bun e2e/tools/board-shot.ts Workflows shot.png --clip window` |
| `surface=launcher` | <a href="surface=launcher.png"><img src="surface=launcher.png" width="480" alt="surface=launcher.png"></a><br>[text](surface=launcher.txt) | `bun e2e/tools/board-shot.ts Workflows shot.png surface=launcher --clip window` |
| `surface=workflow` | <a href="surface=workflow.png"><img src="surface=workflow.png" width="480" alt="surface=workflow.png"></a><br>[text](surface=workflow.txt) | `bun e2e/tools/board-shot.ts Workflows shot.png surface=workflow --clip window` |
| `surface=race` | <a href="surface=race.png"><img src="surface=race.png" width="480" alt="surface=race.png"></a><br>[text](surface=race.txt) | `bun e2e/tools/board-shot.ts Workflows shot.png surface=race --clip window` |
| `surface=merge` | <a href="surface=merge.png"><img src="surface=merge.png" width="480" alt="surface=merge.png"></a><br>[text](surface=merge.txt) | `bun e2e/tools/board-shot.ts Workflows shot.png surface=merge --clip window` |
| `surface=review` | <a href="surface=review.png"><img src="surface=review.png" width="480" alt="surface=review.png"></a><br>[text](surface=review.txt)<br>Below the fold: [full length](surface=review.full.png), [its text](surface=review.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Workflows shot.png surface=review --clip window` |
| `drawer=failed` | <a href="drawer=failed.png"><img src="drawer=failed.png" width="480" alt="drawer=failed.png"></a><br>[text](drawer=failed.txt) | `bun e2e/tools/board-shot.ts Workflows shot.png drawer=failed --clip window` |
| `drawer=empty` | <a href="drawer=empty.png"><img src="drawer=empty.png" width="480" alt="drawer=empty.png"></a><br>[text](drawer=empty.txt) | `bun e2e/tools/board-shot.ts Workflows shot.png drawer=empty --clip window` |
| `launcher=together,surface=launcher` | <a href="launcher=together,surface=launcher.png"><img src="launcher=together,surface=launcher.png" width="480" alt="launcher=together,surface=launcher.png"></a><br>[text](launcher=together,surface=launcher.txt) | `bun e2e/tools/board-shot.ts Workflows shot.png launcher=together surface=launcher --clip window` |
| `launcher=run,surface=launcher` | <a href="launcher=run,surface=launcher.png"><img src="launcher=run,surface=launcher.png" width="480" alt="launcher=run,surface=launcher.png"></a><br>[text](launcher=run,surface=launcher.txt) | `bun e2e/tools/board-shot.ts Workflows shot.png launcher=run surface=launcher --clip window` |
| `launcher=installed,surface=launcher` | <a href="launcher=installed,surface=launcher.png"><img src="launcher=installed,surface=launcher.png" width="480" alt="launcher=installed,surface=launcher.png"></a><br>[text](launcher=installed,surface=launcher.txt) | `bun e2e/tools/board-shot.ts Workflows shot.png launcher=installed surface=launcher --clip window` |
| `surface=workflow,workflow=list` | <a href="surface=workflow,workflow=list.png"><img src="surface=workflow,workflow=list.png" width="480" alt="surface=workflow,workflow=list.png"></a><br>[text](surface=workflow,workflow=list.txt) | `bun e2e/tools/board-shot.ts Workflows shot.png workflow=list surface=workflow --clip window` |
| `surface=workflow,workflow=sent` | <a href="surface=workflow,workflow=sent.png"><img src="surface=workflow,workflow=sent.png" width="480" alt="surface=workflow,workflow=sent.png"></a><br>[text](surface=workflow,workflow=sent.txt) | `bun e2e/tools/board-shot.ts Workflows shot.png workflow=sent surface=workflow --clip window` |

## Identical to the default

These draw the same picture and the same words as `default` (apart from the renderer's own jitter), so no file is stored:

- `launcher=together`
- `launcher=run`
- `launcher=installed`
- `workflow=list`
- `workflow=sent`

