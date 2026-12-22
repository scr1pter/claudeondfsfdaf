# Settings-More: Settings: the remaining pages

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Settings-More.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U39, U40, U41

**Size:** 1600 x 1000 / 1520 x 900. Route shell from Settings-General, route variant only, full nav (with Roadmap vote, Remote, Production, Vector Hands, and a new GitHub row).

**Tweaks:** `page` hands | local | github | playbooks | remote | production | env | trust | spend | keys | notify | a11y | roadmap | updates (hands); `dialog` none | hands-setup | hands-try | local-setup | local-allow | network-log | github-run | pair | add-server | edit-server | stop-work (none); `state` none | github-signin | github-bind | github-workflow | github-preview | updates-downloading | updates-ready | updates-failed | keys-recording | keys-conflict | local-check | hands-record (none). A dialog opens on its own page whatever `page` says; a `state` applies only on the page its prefix names.

**Deploy:** `Settings-More.dc.html:144, 2492, 2503` (static More row); `:328, 2550` have "deploy" only as a search keyword on the Production row (keep).

**Status:** approved; the biggest Settings board (44 distinct renders).

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt)<br>Below the fold: [full length](default.full.png), [its text](default.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-More shot.png --clip window` |
| `page=local` | <a href="page=local.png"><img src="page=local.png" width="480" alt="page=local.png"></a><br>[text](page=local.txt)<br>Below the fold: [full length](page=local.full.png), [its text](page=local.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-More shot.png page=local --clip window` |
| `page=github` | <a href="page=github.png"><img src="page=github.png" width="480" alt="page=github.png"></a><br>[text](page=github.txt)<br>Below the fold: [full length](page=github.full.png), [its text](page=github.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-More shot.png page=github --clip window` |
| `page=playbooks` | <a href="page=playbooks.png"><img src="page=playbooks.png" width="480" alt="page=playbooks.png"></a><br>[text](page=playbooks.txt)<br>Below the fold: [full length](page=playbooks.full.png), [its text](page=playbooks.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-More shot.png page=playbooks --clip window` |
| `page=remote` | <a href="page=remote.png"><img src="page=remote.png" width="480" alt="page=remote.png"></a><br>[text](page=remote.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png page=remote --clip window` |
| `page=production` | <a href="page=production.png"><img src="page=production.png" width="480" alt="page=production.png"></a><br>[text](page=production.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png page=production --clip window` |
| `page=env` | <a href="page=env.png"><img src="page=env.png" width="480" alt="page=env.png"></a><br>[text](page=env.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png page=env --clip window` |
| `page=trust` | <a href="page=trust.png"><img src="page=trust.png" width="480" alt="page=trust.png"></a><br>[text](page=trust.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png page=trust --clip window` |
| `page=spend` | <a href="page=spend.png"><img src="page=spend.png" width="480" alt="page=spend.png"></a><br>[text](page=spend.txt)<br>Below the fold: [full length](page=spend.full.png), [its text](page=spend.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-More shot.png page=spend --clip window` |
| `page=keys` | <a href="page=keys.png"><img src="page=keys.png" width="480" alt="page=keys.png"></a><br>[text](page=keys.txt)<br>Below the fold: [full length](page=keys.full.png), [its text](page=keys.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-More shot.png page=keys --clip window` |
| `page=notify` | <a href="page=notify.png"><img src="page=notify.png" width="480" alt="page=notify.png"></a><br>[text](page=notify.txt)<br>Below the fold: [full length](page=notify.full.png), [its text](page=notify.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-More shot.png page=notify --clip window` |
| `page=a11y` | <a href="page=a11y.png"><img src="page=a11y.png" width="480" alt="page=a11y.png"></a><br>[text](page=a11y.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png page=a11y --clip window` |
| `page=roadmap` | <a href="page=roadmap.png"><img src="page=roadmap.png" width="480" alt="page=roadmap.png"></a><br>[text](page=roadmap.txt)<br>Below the fold: [full length](page=roadmap.full.png), [its text](page=roadmap.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-More shot.png page=roadmap --clip window` |
| `page=updates` | <a href="page=updates.png"><img src="page=updates.png" width="480" alt="page=updates.png"></a><br>[text](page=updates.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png page=updates --clip window` |
| `dialog=hands-setup` | <a href="dialog=hands-setup.png"><img src="dialog=hands-setup.png" width="480" alt="dialog=hands-setup.png"></a><br>[text](dialog=hands-setup.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png dialog=hands-setup --clip window` |
| `dialog=hands-try` | <a href="dialog=hands-try.png"><img src="dialog=hands-try.png" width="480" alt="dialog=hands-try.png"></a><br>[text](dialog=hands-try.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png dialog=hands-try --clip window` |
| `dialog=local-setup` | <a href="dialog=local-setup.png"><img src="dialog=local-setup.png" width="480" alt="dialog=local-setup.png"></a><br>[text](dialog=local-setup.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png dialog=local-setup --clip window` |
| `dialog=local-allow` | <a href="dialog=local-allow.png"><img src="dialog=local-allow.png" width="480" alt="dialog=local-allow.png"></a><br>[text](dialog=local-allow.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png dialog=local-allow --clip window` |
| `dialog=network-log` | <a href="dialog=network-log.png"><img src="dialog=network-log.png" width="480" alt="dialog=network-log.png"></a><br>[text](dialog=network-log.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png dialog=network-log --clip window` |
| `dialog=github-run` | <a href="dialog=github-run.png"><img src="dialog=github-run.png" width="480" alt="dialog=github-run.png"></a><br>[text](dialog=github-run.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png dialog=github-run --clip window` |
| `dialog=pair` | <a href="dialog=pair.png"><img src="dialog=pair.png" width="480" alt="dialog=pair.png"></a><br>[text](dialog=pair.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png dialog=pair --clip window` |
| `dialog=add-server` | <a href="dialog=add-server.png"><img src="dialog=add-server.png" width="480" alt="dialog=add-server.png"></a><br>[text](dialog=add-server.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png dialog=add-server --clip window` |
| `dialog=edit-server` | <a href="dialog=edit-server.png"><img src="dialog=edit-server.png" width="480" alt="dialog=edit-server.png"></a><br>[text](dialog=edit-server.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png dialog=edit-server --clip window` |
| `dialog=stop-work` | <a href="dialog=stop-work.png"><img src="dialog=stop-work.png" width="480" alt="dialog=stop-work.png"></a><br>[text](dialog=stop-work.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png dialog=stop-work --clip window` |
| `state=hands-record` | <a href="state=hands-record.png"><img src="state=hands-record.png" width="480" alt="state=hands-record.png"></a><br>[text](state=hands-record.txt)<br>Below the fold: [full length](state=hands-record.full.png), [its text](state=hands-record.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=hands-record --clip window` |
| `page=github,state=github-signin` | <a href="page=github,state=github-signin.png"><img src="page=github,state=github-signin.png" width="480" alt="page=github,state=github-signin.png"></a><br>[text](page=github,state=github-signin.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=github-signin page=github --clip window` |
| `dialog=github-run,state=github-signin` | <a href="dialog=github-run,state=github-signin.png"><img src="dialog=github-run,state=github-signin.png" width="480" alt="dialog=github-run,state=github-signin.png"></a><br>[text](dialog=github-run,state=github-signin.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=github-signin dialog=github-run --clip window` |
| `page=github,state=github-bind` | <a href="page=github,state=github-bind.png"><img src="page=github,state=github-bind.png" width="480" alt="page=github,state=github-bind.png"></a><br>[text](page=github,state=github-bind.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=github-bind page=github --clip window` |
| `dialog=github-run,state=github-bind` | <a href="dialog=github-run,state=github-bind.png"><img src="dialog=github-run,state=github-bind.png" width="480" alt="dialog=github-run,state=github-bind.png"></a><br>[text](dialog=github-run,state=github-bind.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=github-bind dialog=github-run --clip window` |
| `page=github,state=github-workflow` | <a href="page=github,state=github-workflow.png"><img src="page=github,state=github-workflow.png" width="480" alt="page=github,state=github-workflow.png"></a><br>[text](page=github,state=github-workflow.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=github-workflow page=github --clip window` |
| `dialog=github-run,state=github-workflow` | <a href="dialog=github-run,state=github-workflow.png"><img src="dialog=github-run,state=github-workflow.png" width="480" alt="dialog=github-run,state=github-workflow.png"></a><br>[text](dialog=github-run,state=github-workflow.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=github-workflow dialog=github-run --clip window` |
| `page=github,state=github-preview` | <a href="page=github,state=github-preview.png"><img src="page=github,state=github-preview.png" width="480" alt="page=github,state=github-preview.png"></a><br>[text](page=github,state=github-preview.txt)<br>Below the fold: [full length](page=github,state=github-preview.full.png), [its text](page=github,state=github-preview.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=github-preview page=github --clip window` |
| `dialog=github-run,state=github-preview` | <a href="dialog=github-run,state=github-preview.png"><img src="dialog=github-run,state=github-preview.png" width="480" alt="dialog=github-run,state=github-preview.png"></a><br>[text](dialog=github-run,state=github-preview.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=github-preview dialog=github-run --clip window` |
| `page=updates,state=updates-downloading` | <a href="page=updates,state=updates-downloading.png"><img src="page=updates,state=updates-downloading.png" width="480" alt="page=updates,state=updates-downloading.png"></a><br>[text](page=updates,state=updates-downloading.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=updates-downloading page=updates --clip window` |
| `page=updates,state=updates-ready` | <a href="page=updates,state=updates-ready.png"><img src="page=updates,state=updates-ready.png" width="480" alt="page=updates,state=updates-ready.png"></a><br>[text](page=updates,state=updates-ready.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=updates-ready page=updates --clip window` |
| `page=updates,state=updates-failed` | <a href="page=updates,state=updates-failed.png"><img src="page=updates,state=updates-failed.png" width="480" alt="page=updates,state=updates-failed.png"></a><br>[text](page=updates,state=updates-failed.txt) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=updates-failed page=updates --clip window` |
| `page=keys,state=keys-recording` | <a href="page=keys,state=keys-recording.png"><img src="page=keys,state=keys-recording.png" width="480" alt="page=keys,state=keys-recording.png"></a><br>[text](page=keys,state=keys-recording.txt)<br>Below the fold: [full length](page=keys,state=keys-recording.full.png), [its text](page=keys,state=keys-recording.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=keys-recording page=keys --clip window` |
| `page=keys,state=keys-conflict` | <a href="page=keys,state=keys-conflict.png"><img src="page=keys,state=keys-conflict.png" width="480" alt="page=keys,state=keys-conflict.png"></a><br>[text](page=keys,state=keys-conflict.txt)<br>Below the fold: [full length](page=keys,state=keys-conflict.full.png), [its text](page=keys,state=keys-conflict.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=keys-conflict page=keys --clip window` |
| `page=local,state=local-check` | <a href="page=local,state=local-check.png"><img src="page=local,state=local-check.png" width="480" alt="page=local,state=local-check.png"></a><br>[text](page=local,state=local-check.txt)<br>Below the fold: [full length](page=local,state=local-check.full.png), [its text](page=local,state=local-check.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Settings-More shot.png state=local-check page=local --clip window` |

## Identical to the default

These draw the same picture and the same words as `default` (apart from the renderer's own jitter), so no file is stored:

- `state=github-signin`
- `state=github-bind`
- `state=github-workflow`
- `state=github-preview`
- `state=updates-downloading`
- `state=updates-ready`
- `state=updates-failed`
- `state=keys-recording`
- `state=keys-conflict`
- `state=local-check`

