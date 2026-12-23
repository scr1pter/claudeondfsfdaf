# Shared by the new features

One definition for everything two or more of these documents use. If a document here disagrees with this page, this page wins. [PLAN.md](../../PLAN.md) is the plan: who builds, when, and what is decided. [units.md](../units.md) has each unit's files, [contracts.md](../contracts.md) the merged code. Paths start at `packages/app/src/signature/` unless they name another folder.

## 1. Units and steps

- **A unit** has PLAN.md's number (U44). **Only whole units can be claimed**, as [HOW-TO.md](../../HOW-TO.md) says.
- **A step** (U44.2) is a part of a unit, for the builder to give to helpers. Each document lists its steps in order.
- **Parts these documents add to units in PLAN.md:** U07B.2 (section 2) and U53B.1 to U53B.4 (the acceptance suite). "M2A" is the lead's merge of pull requests #191 to #193 into `redesign`; nobody claims it.
- A path in these documents that is not on `redesign` yet is NEW: the step that lists it creates it. Files marked **PR** are on `origin/accept-specs` until M2A.
- The first commit of a step others wait for holds its types only, pushed within the first hour.
- **By Dec 28** in each document is what the freeze needs. The rest is **after Jan 1** and must be hidden, not faked.
- The first step that draws something creates the scenario and `signature-states/<Board>.ts`, so every step can run the pixel check. The last step adds the browser spec and the full sweep.

## 2. U07B.2, the hooks for new panes

Part of U07B, strong model, **start now**. It touches the lead's folders, so the lead reviews it the same day. Other units then only add files. U43A.2 builds item 2, the keys.

What exists: a pane file already gets its chip, menu row and a hidden command `panels.open.<id>` with its shortcut (`SignaturePanelShortcuts` in `session/panel-host.tsx`). Four things are missing.

```ts
// registry/panels.ts: optional fields on PanelDefinition
badge?(ctx: PanelContext): PanelBadge | undefined
/** Runs after the pane opens, from a key, the palette or "/". */
onCommand?(ctx: PanelContext, source?: "palette" | "keybind" | "slash"): void
export type PanelBadge = { text?: string; dot?: boolean; orbit?: boolean; label?: string }

// registry/panel-key.ts (U43A.2)
/** ⌥⌘N on macOS, Ctrl+Shift+N elsewhere (Ctrl+Alt types characters on many keyboards). */
export function panelKey(digit: 0 | 1 | 2 | 3 | 4 | 5): string

// on FrameContext, registry/context.ts
/** Opens a pane from anywhere in the session view. False when it cannot open (no session, under 768 px, canOpen false). */
openPanel(id: string): boolean // ctx.has, then ctx.trigger, on `panels.open.<id>`

// data/live-marks.ts: what a session's Live row and tree row add; the caller must be mounted
export type LiveMark = { kind?: "hands" | "oncall"; line2?: string }
export function provideLiveMarks(read: () => Record<string, LiveMark>): void // by session id

// data/sidebar-facts.ts: `oncall` gains `next?: string` (the next start, "9:00") and `off?: "switch" | "setup"`
```

1. **Commands.** Register `panels.open.<id>` for every pane that can open, with or without a shortcut. Panes without a command of their own today appear in ⌘K as "Toggle Plan", "Toggle Artifacts", "Toggle iOS Simulator". From a key or ⌘K, a pane already on show hides the side panel; from "/" or code it only opens.
2. **Keys.** On a Mac, Option changes the character (⌥⌘2 arrives as `™`), so no Option shortcut with a digit or bracket fires today; with Shift, `2` arrives as `@`. In `context/command.tsx`, both `matchKeybind` and `signatureFromEvent` look up `event.key` first, then the key `event.code` names (Digit, Key, Bracket). Only while `readSignatureMirror()` is true, so the old app does not change. Test with `{ key: "™", code: "Digit2", metaKey: true, altKey: true }`: a synthetic event that carries `key: "2"` hides the fault. `PANELS_TOGGLE_KEYBIND` and `preview.panel.tsx` move to `panelKey`.
3. **Badge.** Drawn by the strip and the Panels menu; Changes' count moves onto it.
4. **Marks.** The Live strip draws the kind's glyph and the tree draws `line2`. The On-call verb shows the needs count, else the working count, else `next`; its tooltip ends "on until 6:00 PM", "off until 9:00 AM", "off" or "not set up". Add `data-tour="tour-search"` to the Search row here too. Build this part after the lead's "one row per session" change.

## 3. Panes

| Pane, id | Order | Digit | Badge | Built by |
|---|---|---|---|---|
| Changes, `review` | 10 | 1 (⇧⌘R stays, and is the key shown) | count | merged |
| Browser, `preview` | 20 | 2 | orbit while Vector drives | U20 |
| Plan, `plan` | 30 | 3 | "2/5" running, dot when ready | U44 |
| Artifacts, `artifacts` | 40 | 4 | count | U45 |
| iOS Simulator, `simulator` | 50 | 5 | orbit while Vector drives | U46A |
| Cloud computer, `cloud-computer` | 60 | none | orbit while working | U49 |
| Context, Sources, Editor | 80, 90, 100 | none | Sources: orbit while a run is live | merged; U33 |

Digit 0 shows or hides the side panel. Only Plan (when drafting starts) and iOS Simulator (when Vector starts using it) open by themselves: once per run, in the visible session, at 1,100 px or wider, and never again in that run after the person closes them.

## 4. Permissions

**The engine's default is "allow".** `bash` and file edits do not ask unless the person's settings say so. Every new permission id therefore needs an explicit `ask` in the defaults of `packages/engine/src/agent/agent.ts`, a `deny` in plan mode, and a test that runs under the default settings.

| Id | Used by | Default | Pattern |
|---|---|---|---|
| `simulator` | driving the simulator | ask, once a session | `use` |
| `simulator_build` | the agent building the project | ask | the exact `xcodebuild` line, also for "Allow always" |
| `browser_external`, `network_command` | as today | ask | as today |

`plan_write` and `plan_step` need no permission: one writes a single plan file, the other nothing. A new tool also goes in the right list in `packages/engine/src/session/memory.ts`: `plan_write` and `plan_step` in `LOCAL_TOOLS`, `simulator` in `WEB_TOOLS`. Unlisted tools count as outside servers and put a hold on what the session learns.

## 5. Shared types and functions

| Name | Defined in | Used by |
|---|---|---|
| `Plan`, `View`, `Op` | `plan-pane.md` | U44, U43A |
| `openArtifact(ctx, id)` | `artifacts.md`, U45.2 | U45.6, U33.4 |
| `ResearchReportArticle` | `research.md`, U33.4 | U45.3 |
| `composerActions()`, the "/" rows | `commands.md` | U44, U46A, U49 |
| `runFor`, `linkHostedRun` | `cloud-computer.md`, U49.2 | U43A.3 |
| `isLocalBrowserUrl` | moved to `packages/schema` by U45.1, re-exported from today's file | U45, U20 |

## 6. Files with several writers

The order says who goes first when both are open. **It is not a wait:** each step changes only its own lines, and whoever merges second keeps both sides.

| File | Order |
|---|---|
| `packages/app/src/components/prompt-input.tsx` | U43A.1, U43A.2, M2A, U56.3, U43A.3, U33.2 |
| `packages/app/src/components/prompt-input/submit.ts` | U44.5, U43A.2 |
| `packages/app/src/pages/session/composer/session-composer-region.tsx`, `composer/docks.tsx` | U34C rewrites the docks; U44, U33, U46A, U29B, U56.12 add their own lines at any time |
| `packages/app/src/pages/session/session-side-panel.tsx` | U34B only. Nobody here edits it, except the merge M2A |
| `packages/app/src/features/cloud/hosted/hosted-composer.tsx` | U49.2, U49.4, U43A.3, then U32 |
| `composer/where-chips.tsx`, `sidebar/menus/row.tsx` | U43A.3 (the lead reviews) |
| `context/command.tsx` | U43A.2, U23 |
| `registry/panels.ts`, `session/panel-host.tsx`, `header/panels-button.tsx` | U07B.2 only |
| `packages/desktop/src/main/ipc.ts`, `packages/desktop/src/preload/{index,types}.ts` | append only, one merge at a time: U22B, U43B, U49, U46B, U45.5, U47B |
| `packages/engine/src/tool/registry.ts`, `packages/engine/src/agent/agent.ts` | append only: U44.3, U44.4, U46C |
| `packages/app/src/features/research/report-card.tsx` | U33.4 only |

## 7. Where these documents say more than units.md

These documents read the code later than units.md did. For their own units, their file lists and tips are the ones to build from; the lead updates units.md.

- **U44:** the plan comes from two small engine tools, not from the todo list, which has no ids, files or details.
- **U45:** the project list needs one engine route (U45.4). Without it, only "This session" is offered.
- **U46:** driving uses its own ordinary ask, not the Hands gate. Touch needs a Swift runner (U46B.1, U46B.5).
- **U47B:** a journal in desktop main, not an engine endpoint.
- **U43B:** the first-run dialog is a normal dialog, not an overlay file.
- **Shared order:** `hosted-composer.tsx` takes U49 and U43A before U32, because U32 waits for U19 and U38B.
- **Size:** these units hold more work than PLAN.md's sizes. Give their steps to several helpers.

## 8. The owner's decisions of Dec 22

The sidebar starts at 383 px, every screen must work from 228 to 460, and a running session shows once. Boards that still draw 264 are being changed, so **the `--region` numbers in these documents were measured at 264**: read the pane's position again after a board changes. Nothing here builds sidebar parts.
