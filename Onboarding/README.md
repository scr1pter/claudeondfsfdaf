# Onboarding: First run

[All boards](../README.md) | [Board source](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/canvas/Onboarding.dc.html) | [Build plan](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](https://github.com/scr1pter/claudeondfsfdaf/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)

**Built by:** U30 (welcome stage: U14)

**Size:** 1600 x 1000. Sidebar with no projects, signed-out account row.

**Tweaks:** `step` welcome | signin | connect | connect-key | connect-oauth | connect-custom | folder | clone | trust | ready | launch | error | unreachable | crash (welcome).

**Deploy:** `Onboarding.dc.html:140` (static More row; More there still lists Connected tools and Getting started).

**Status:** approved. The stage headline here is "What should we build?" while Chat view=new says "Give Vector one concrete outcome." (Q1).

Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.


| State | Picture | Command |
|---|---|---|
| `default` | <a href="default.png"><img src="default.png" width="480" alt="default.png"></a><br>[text](default.txt) | `bun e2e/tools/board-shot.ts Onboarding shot.png --clip window` |
| `step=signin` | <a href="step=signin.png"><img src="step=signin.png" width="480" alt="step=signin.png"></a><br>[text](step=signin.txt) | `bun e2e/tools/board-shot.ts Onboarding shot.png step=signin --clip window` |
| `step=connect` | <a href="step=connect.png"><img src="step=connect.png" width="480" alt="step=connect.png"></a><br>[text](step=connect.txt) | `bun e2e/tools/board-shot.ts Onboarding shot.png step=connect --clip window` |
| `step=connect-key` | <a href="step=connect-key.png"><img src="step=connect-key.png" width="480" alt="step=connect-key.png"></a><br>[text](step=connect-key.txt) | `bun e2e/tools/board-shot.ts Onboarding shot.png step=connect-key --clip window` |
| `step=connect-oauth` | <a href="step=connect-oauth.png"><img src="step=connect-oauth.png" width="480" alt="step=connect-oauth.png"></a><br>[text](step=connect-oauth.txt) | `bun e2e/tools/board-shot.ts Onboarding shot.png step=connect-oauth --clip window` |
| `step=connect-custom` | <a href="step=connect-custom.png"><img src="step=connect-custom.png" width="480" alt="step=connect-custom.png"></a><br>[text](step=connect-custom.txt)<br>Below the fold: [full length](step=connect-custom.full.png), [its text](step=connect-custom.full.txt) (add `--tall`) | `bun e2e/tools/board-shot.ts Onboarding shot.png step=connect-custom --clip window` |
| `step=folder` | <a href="step=folder.png"><img src="step=folder.png" width="480" alt="step=folder.png"></a><br>[text](step=folder.txt) | `bun e2e/tools/board-shot.ts Onboarding shot.png step=folder --clip window` |
| `step=clone` | <a href="step=clone.png"><img src="step=clone.png" width="480" alt="step=clone.png"></a><br>[text](step=clone.txt) | `bun e2e/tools/board-shot.ts Onboarding shot.png step=clone --clip window` |
| `step=trust` | <a href="step=trust.png"><img src="step=trust.png" width="480" alt="step=trust.png"></a><br>[text](step=trust.txt) | `bun e2e/tools/board-shot.ts Onboarding shot.png step=trust --clip window` |
| `step=ready` | <a href="step=ready.png"><img src="step=ready.png" width="480" alt="step=ready.png"></a><br>[text](step=ready.txt) | `bun e2e/tools/board-shot.ts Onboarding shot.png step=ready --clip window` |
| `step=launch` | <a href="step=launch.png"><img src="step=launch.png" width="480" alt="step=launch.png"></a><br>[text](step=launch.txt) | `bun e2e/tools/board-shot.ts Onboarding shot.png step=launch --clip window` |
| `step=error` | <a href="step=error.png"><img src="step=error.png" width="480" alt="step=error.png"></a><br>[text](step=error.txt) | `bun e2e/tools/board-shot.ts Onboarding shot.png step=error --clip window` |
| `step=unreachable` | <a href="step=unreachable.png"><img src="step=unreachable.png" width="480" alt="step=unreachable.png"></a><br>[text](step=unreachable.txt) | `bun e2e/tools/board-shot.ts Onboarding shot.png step=unreachable --clip window` |
| `step=crash` | <a href="step=crash.png"><img src="step=crash.png" width="480" alt="step=crash.png"></a><br>[text](step=crash.txt) | `bun e2e/tools/board-shot.ts Onboarding shot.png step=crash --clip window` |

