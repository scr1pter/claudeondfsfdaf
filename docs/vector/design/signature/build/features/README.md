# New features: plans

[PLAN.md](../../PLAN.md) is the plan and says who builds what. This page only orders the work inside the new features. Read [shared.md](shared.md), then the document of your unit. Claim whole units; steps ("U44.2") are for your own helpers.

## Units

Size: S up to 200 lines, M up to 500, L more. Paths are under `packages/app/src/signature/`.

| Unit | What | Document | Start | Model | Size | Owns |
|---|---|---|---|---|---|---|
| U07B.2 | Pane opener, badge, Live marks | [shared](shared.md) 2 | **now** | strong | M | `registry/panels.ts`, `data/live-marks.ts` |
| U43A | "/" menu, `/cloud`, ⌘K rows, ⌥⌘ keys | [commands](commands.md) | **now** (.1); ⌘K after U23 | strong | L | `commands/slash-*`, `commands/composer*` |
| U43B | `/computer`: first ask, running, overlay | commands | **now** (.1 to .3) | strong; .1 fast | L | `screens/commands/` |
| U44 | Plan pane | [plan-pane](plan-pane.md) | **now** (.1, .2) | strong | L | `screens/plan/`, two engine tools |
| U45 | Artifacts pane | [artifacts](artifacts.md) | **now** (.1, .2, .5) | strong | L | `screens/artifacts/` |
| U46A | iOS Simulator pane | [simulator](simulator.md) | **now** (.1) | strong and fast | L | `screens/simulator/`, `features/simulator/` |
| U46B | Its desktop side, runner | simulator | **now** (.1) | strong | L | `packages/desktop/src/main/simulator/` |
| U46C | Its engine tool | simulator | after U46B; code needs only U46A.1's types | strong | M | engine tool `simulator` |
| U33 | Research | [research](research.md) | **now** (.1, .2) | strong and fast | L | `features/research/` |
| U47A | On-call place | [oncall](oncall.md) | **now** (.1) | strong and fast | L | `screens/oncall/` |
| U47B | On-call on this computer | oncall | after U47A.1 | strong | L | `main/oncall-*`, duty file |
| U48 | Walkthrough | [walkthrough](walkthrough.md) | **now** | fast | M | `screens/walkthrough/` |
| U49 | Cloud computer pane | [cloud-computer](cloud-computer.md) | **now** (.1, .2, .4) | strong | L | `screens/cloud-computer/`, hosted bar |
| M2A | Merge pull requests #191 to #193 | [new-screens](new-screens.md) 6 | **now**, on a trial branch | strong, lead | S | nine merged files |
| U56 | Screens no board draws | new-screens; .15 to .17 in [feature-parity](feature-parity.md) | after U17; .2, .13 to .16 need nothing | fast; .1, .3, .4, .6 strong | L | one file set per step |
| U42A, U42B | Undrawn Usage cards; Everywhere, Review | new-screens | bodies now; after U56.1 | fast | M | their pages |
| U53B | Acceptance suite in both designs | feature-parity | .2 **now**; .1 after M2A, U17 | strong, lead | M | `e2e/acceptance/` |

## What waits for what

- U07B.2 before Plan's badge, Artifacts' opener, Simulator's `/simulator` start, Sources' orbit, On-call's Live mark. Each starts without it and adds the hook last.
- U33.4 (report body) before the report view in U45.3; U45.2 (opener) before the report's Open button.
- U49.2 before the host chip's cloud state in U43A.3.
- U17, then U56.1, before every new Settings page.
- M2A before U56.3 to U56.12 and U53B.1.
- Nothing here waits for U34C, U32 or U16.

## A working "/" menu first

1. U43A.1: grouped menu. Every row works or is left out.
2. U43A.2: what each row does, commands typed in full, and the ⌥⌘ keys on a Mac.
3. U43B.1: the first `/computer` ask. U43A.3: `/cloud`, named honestly.
4. U44.1, then U44.2 and U44.3: `/plan` gets its pane.
5. U07B.2 and U46A: `/simulator` appears by itself once its pane exists.
6. U43B.2, U43A.4, U43A.5: the running look, ⌘K rows, the full check.

## What ships on January 1

| Behind | What |
|---|---|
| `shell.signature` only | "/" menu, Plan, Artifacts for this session, Research, Walkthrough, Settings pages, toasts |
| and Vector Hands set up by the person | `/computer` |
| and a plan with a cloud computer | `/cloud`, cloud bar and pane |
| and a Mac with Xcode | iOS Simulator: build, picture and logs, without touch; hidden if U46B is cut |
| and `VECTOR_EVERYWHERE_ENABLED` (stays off) | On-call shows its setup view; no outside requests |

`MODEL_PLANS_ENABLED`, `VECTOR_EXPERIMENTAL_CONNECT`, `VECTOR_WORKSPACES_ENABLED` and native isolation also stay off. A feature that is late is hidden, never faked.

## Decisions for the owner

Work continues with the default until the owner says otherwise.

1. **Does Manual ask before edits and commands?** Today it does not, although the mode menu and the walkthrough board say so. Default: the walkthrough says something true; Manual stays as it is.
2. **`/cloud`:** default: call it a job on the cloud computer. Moving a whole session comes after v2 (U43C).
3. **#191 to #193:** they need a yes, because merging them updates the website. Default: if still open on December 24, the lead merges their branch into `redesign` only, which leaves `main` and the website alone.
4. **Simulator:** default: ship without touch if unproved by December 28. Someone must try it once on a Mac with Xcode.
5. **On-call:** default: the sidebar entry ships with the setup view. Slack is registered first; publishing from this computer waits for a security review.
6. **Cloud control ends after 30 minutes:** default: accept it and say so.
7. **Plan files:** default: git ignores them.
8. **Artifacts:** default: Delete removes the list entry, not the file; public links leave pictures out.
9. **Reset or delete a workspace:** default: left out, as today.
