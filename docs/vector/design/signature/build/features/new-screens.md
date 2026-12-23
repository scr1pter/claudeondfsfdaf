# Screens no board draws

Every screen, notice and row that no design board shows, and how to merge the three pull requests that bring most of them. Written 2026-12-22. `build/OWNERS.md` decides who builds what; `plan.md` holds the rules. Short names: `S/` is `packages/app/src/signature/`, `A/` is `packages/app/src/`, `R/` is `packages/ui/src/signature/recipes/`.

**The three pull requests are stacked.** #191 (`combine-all`) is inside #192 (`zdr-all`), which is inside #193 (`accept-specs`). Files marked **PR** exist only on those branches until the merge (unit M2A). Read them with `git show origin/accept-specs:<path>`.

## 1. What the person sees and does

- **Two new Settings pages.** *Permissions*: what was answered "Allow always", with Remove, and each tool's rule. *Zero data retention*: only models whose providers agreed not to keep data.
- **Pages without a board** (Vector everywhere, Review, part of Usage) look like the drawn ones.
- **New rows** on General, Providers, Accessibility, Notifications and Repository trust.
- **Four notices:** engine stopped, model refused under zero data retention, sign-in to an MCP server on another computer, undo that restores messages only.
- **Every toast** gets the new look.

## 2. What exists today

| Thing | Where, with the exported name |
|---|---|
| Permissions | PR `A/components/settings-v2/permissions.tsx` `SettingsPermissionsV2`; `permissions-model.ts` `PERMISSION_TOOLS`, `permissionTitle`, `permissionAgent`, `toolDefaults` |
| Zero data retention | PR `settings-v2/zdr.tsx` `SettingsZdrV2`; `zdr-model.ts` (all copy and row logic); `A/features/zdr/use-zdr.ts` `useZdrStatus`, `zdrChange`, `outcomeOf`; `attest-dialog.tsx` `DialogZdrAgreement`, `DialogZdrConfirm`, `useZdrConfirm`; `zdr-chip.tsx` `ZdrChip`, `ZdrBanner` |
| Engine stopped | PR `A/components/engine-stopped.tsx` `EngineStoppedGate` |
| MCP sign-in | PR `A/components/dialog-mcp-sign-in.tsx` `askMcpSignIn`, `DialogMcpSignIn`; `A/context/global-sync/mcp.ts` `redirectCode` |
| Toasts | `A/utils/toast.tsx` `showToast`, `ToastRegion`; new look `R/toast.tsx` `showVxsToast`, `VxsToastRegion`. **The new region is mounted nowhere, so toasts keep the old look with the flag on** |
| Everywhere, Review, Usage, Subagents | `settings-v2/everywhere.tsx` `SettingsEverywhereV2`, `useEverywhereTab`; `vectorscope.tsx` `SettingsVectorScopeV2` with `vectorscope-model.ts`; `usage.tsx` `SettingsUsageV2`; `subagents.tsx` `SettingsSubagentsV2` |

`defineSettingsPage` (`S/registry/settings-pages.ts`) has no way to hide a page, and five places open the old Settings dialog directly: `budget-stop.tsx`, `prompt-input.tsx` (PR), `features/local/status-pill.tsx`, `features/memory/workflow-chip.tsx`, `S/composer/ring-chip.tsx`. Unit U17A fixes both, and puts `data-vxs-setting` on every settings row so tests can find it.

### Recipes, in numbers

All from `canvas/Settings-More.dc.html` unless named.

- **Page.** Content column 720 max, padding 40 32 64. Title 20/28 weight 600, subtitle 13/20 `--vxs-text-2`, 640 max, 24 below.
- **Section** (`page=notify`). Head padding 16 0 10, title 13/18 600, description 12/16 `--vxs-text-2` 2 below. Body has a 1 px hairline on top; 16 between sections.
- **Row.** Grid `minmax(0,1fr) auto`, gap 16, min height 56, padding 12 0, hairline below. Title 13/18 500, description 12/16. Switch 32x18 in a 36x24 button. Select: min 140 wide, 24 tall, radius 6.
- **Boxed list** (`page=local`, model servers). Radius 10, hairline. Rows min 52, padding 8 8 8 14, gap 12. Name 13/18, mono 11/14 `--vxs-text-3`, tag 18 tall, ghost button 24. Empty line 12/16 `--vxs-text-3`, padding 12 0.
- **Card** (`page=trust`). Padding 12 14, radius 10, hairline, text 12/16, buttons 28 tall, 12 above.
- **Dialog** (`page=env dialog=add-server`). `VxsDialog` 480 wide; body gap 16; label 12/16 500 with 6 below; input 28; footer buttons 28. Confirm: `dialog=stop-work`, 440 wide.
- **Notice card** (`Models.dc.html` `isNotice`). Flex, gap 8, padding 8 10, radius 8, hairline, fill `rgba(255,255,255,0.03)`, 10 px amber diamond, text 12/16.
- **Full window** (`Onboarding.dc.html` `step=error`). Tile 28x28 radius 8; line 13/18; button 28; 16 between them.

## 3. States

"Copy from" means import the exported string; do not retype it. Strings in quotes are exact.

| Screen | Where and board part | Data | States and copy |
|---|---|---|---|
| **Permissions** (U40A) | `/place/settings/permissions`; group Workspace, after trust; label "Permissions", shield glyph. Two sections: boxed list, then rows with the rule word on the right, no control | `client.permission.approved.list` and `.forget({permission,pattern})`, `client.app.agents` | Subtitle "Each tool's rule for the {{agent}} agent in this folder, from your settings and Vector's defaults. To change a rule, edit permission in your settings file." Section "Allowed always" / "What you answered Allow always for in this folder. It stays allowed until Vector quits. Remove one to be asked again." Empty "Nothing is allowed always in this folder yet." No folder "Open a repository to see its permissions." Error "Could not read the permissions for this folder." Remove failed "Could not remove it. Try again." Narrower rules sit under the row after "Exceptions:" |
| **Zero data retention** (U38A) | `/place/settings/zdr`; group Agents & environment, after providers; shield. Order: held card, main switch, web switch, "Providers" boxed list, not-covered line | `useZdrStatus()` | Copy from `zdr-model.ts`: `TITLE`, `DESCRIPTION`, `SWITCH`, `preview`, `WEB`, `NOT_COVERED`, `HELD` (Confirm change, Discard), `LOCKED`, `TURN_OFF`, `legacyText`, `TAG`. Loading "Reading zero data retention…". Guest: switches off with "Zero data retention is the server owner's setting. Ask them to change it." Unsupported engine: page hidden; a direct link shows "This engine does not support zero data retention." Error "Vector could not read or change zero data retention. Try again." |
| **Agreement and confirm dialogs** (U38A) | Dialog recipe 480; confirm 440 | `agreementForm`, `agreementEntry` | Title "Add your agreement with {name}". Field "Who processes the data". Buttons Cancel and `ADD`. Empty field "Say who processes the data." |
| **ZDR in the composer** (U12A) | A 24x24 shield icon button in the box's `tools` slot, beside `LocalStatusPill`; notice card under the box, 8 above | `useZdrStatus`, `refusalOf`, `readyNow` | Button title from `CHIP.title`, or `STICKY.title` after it is turned off; opens the page. Card: the refusal, up to three "Use {model}", then "Settings". Send is disabled; Stop is not |
| **"Not zero data retention (n)"** (U24A) | Bottom group of the model picker; copy the "Off in Vector Local" group and its lock head | `pickerRows`, `pickerGroupLabel` | Closed by default. A row needing an agreement opens the dialog |
| **Engine stopped** (U30A) | Full window, no sidebar | `platform.onEngineExited` | "Vector's engine stopped." and Restart. Only when the active server is the built-in one. Never restarts by itself |
| **MCP sign-in** (U31A) | Overlay `mcp-sign-in`, dialog 480, body text 12/16, one field | `askMcpSignIn` input | "Sign in to {{name}}" and the `mcp.signIn.*` keys. Problems show under the field in 12/16. Closing means cancelled |
| **Background** (U37A) | Last section on General | `platform.getBackgroundMode` | Keys `settings.general.background.*`. Hidden when it answers undefined (no tray) or on the web |
| **Provider disconnect** (U37A) | Text under the provider row | `disconnectProvider` (takes `source`) | "{{provider}} is set up on this computer", or its environment-variable form |
| **Pinch to zoom, Advanced alerts** (U41A) | A row on Accessibility; a section on Notifications using the quiet-hours sub-row (min 48, padding 8 0 8 16) | `platform.getPinchZoomEnabled`; `SOUND_OPTIONS`, `previewSound` | Pinch is desktop only. With Sound effects off: the PR's "Sound effects is off…" line |
| **Stop trusting** (U40A) | Secondary button in the trust card | `trust.revoke` | "Stop trusting", "Stopping…", then badge "Not trusted". Error "Vector could not stop trusting {name}. Try again in a moment." |
| **Undo note** (U34A) | One 12/16 line, padding 0 12 8, under the head of the revert dock (`SessionTools` `view=docks2`) | `note` prop | "Undo restores messages only: file undo needs a git folder" |
| **Git offer** (U18A) | Centred empty state of the Changes pane, `R/empty.tsx` | `nogit()` in `session.tsx` | Keys `session.review.noVcs.createGit.*`; the button shows its loading key while it runs |
| **Unarchive** (U09A) | The row menu says "Unarchive session" in place of Archive when the row is archived; fills View › Show archived | `session.unarchive` command; `sync().session.remember` | Today a failure is silent: show "Could not unarchive this session. Try again." |
| **Everywhere** (U42A) | After Remote; rows and cards | `everywhere-model.ts` | Hidden unless `useEverywhereTab` says so |
| **Review** (U42B) | Group Agents & environment, after models | `readVectorScope`, `vectorScopePatch` | Enable reviews, Review model, Model variant, Save; locked shows `vectorScopeOwner` |
| **Usage** undrawn cards (U42C) | Under the drawn heatmap: Favorite models, Effort profile, Vector helpers, Refresh | `usage.tsx` | "Calculating local usage..." and "Usage data is unavailable" |
| **Toasts** (U35A) | Toast recipe, bottom centre over the stage, three at most | `showToast` options | Copy unchanged. This covers asks from another session, helpers still working, queue paused, message not sent, agent editing a file, blocked by Vector Local, Hands refusals, update failed. Persistent ones stay until closed |
| **Terminal tab menu, image preview** (U35B) | Menu recipe; the preview keeps its layout on the scrim | `session-sortable-terminal-tab.tsx`, `packages/ui/src/components/image-preview.tsx` | Rename, Close |
| **Second opinion, Verified completion; WSL servers** (U37; U40) | Rows on General; rows in the server list, Windows only | `second-opinion-model.ts`, `features/judge/verified-completion.ts`; `servers.tsx` | Today's copy |
| **No work** | Hands banner, tray, native menus | `features/computer/main-copy.ts`, `desktop-menu.ts` | Unchanged. Presence and dictation are already in the new header and composer |

**Everywhere.** *Loading:* one 12/16 line, "Loading…" unless given above. *Offline:* keep the last answer, disable controls, show the error line. *Signed out:* only Usage and Everywhere care; they show today's sentence. *Feature off or wrong OS:* the page or row is absent, not greyed. *Vector Local on:* no change. *Guest:* only zero data retention differs. *Remote engine:* pages describe the engine's computer; Background and Pinch stay, because they belong to this app. *Narrow:* under a 1000 px stage the nav becomes the 40 px rail.

## 4. Architecture

All of this runs in the renderer; the pull requests bring every engine and desktop change.

```ts
// S/registry/settings-pages.ts (U17A)
export type SettingsPageDefinition = { /* as today */ visible?(ctx: FrameContext): boolean }
export function visibleSettingsPages(pages: readonly SettingsPageDefinition[], ctx: FrameContext): SettingsPageDefinition[]

// S/settings/open.ts (U17A): the place with the flag on, today's dialog with it off
export function useOpenSettings(): (page: string, props?: { repositoryPath?: string }) => void

// S/settings/facts.ts (U17A): what `visible` needs beyond FrameContext
export type SettingsFacts = { zeroDataRetention: boolean; everywhere: boolean }
export const settingsFacts: () => SettingsFacts

// S/overlays/mcp-sign-in.overlay.tsx (U31A), exclusive: false so the MCP dialog under it stays
export type McpSignInProps = { name: string; url: string; state: string; onCode(code: string): void; onCancel(): void }

// R/toast.tsx (U35A)
export type VxsToastOptions = { /* as today */ persistent?: boolean }
// A/utils/toast.tsx (U35A)
export function signatureToast(options: ToastOptions | string): VxsToastOptions
```

- **Hiding pages.** The nav, Search and the route all call `visibleSettingsPages`.
- **Overlay bridge.** `askMcpSignIn` checks `readSignatureMirror()`; when on, it opens the overlay and resolves from `onCode` or `onCancel`. Any other close must resolve with `undefined` (in `onCleanup`), or the sign-in hangs.
- **Toasts.** Both looks share one Kobalte `toaster`, so mount exactly one region. `ToastRegion` picks `VxsToastRegion` when `useSignature()` is true; `showToast` picks the matching body. `layout-new.tsx` does not change. An action of `"dismiss"` becomes the close button.
- **Engine stopped.** `useSignature()` works in `EngineStoppedGate`. Add a `<Show>` around its fallback; keep `<LaunchYield reason="unreachable" />` in both looks.
- **Saved data, restart.** Nothing new is saved. Pages re-read on mount. A zero data retention write that conflicts reloads and shows "Zero data retention changed meanwhile. Look at it again."

## 5. Safety

- Turning zero data retention off, and letting the agent use the web, always ask first (`useZdrConfirm`). Turning it on does not.
- Never fill in an agreement's field or tick its box for the person.
- Send must stay off while a model is refused. `submit.ts` refuses too, so nothing leaks, but the button must not look ready.
- The pasted sign-in address goes only to `redirectCode`, which checks `state`. Never log it, toast it or save it.
- Tool names, patterns, server names and engine errors are text, never HTML. Nothing here sends new data off the computer.

## 6. The merge, and the work split

### Files both sides change

From `git merge-tree` against `origin/redesign` on 2026-12-22: nine files, three conflicts.

| File | Git | What to do |
|---|---|---|
| `packages/app/e2e/tsconfig.json` | conflict | Keep both lists: `signature`, `tools`, `signature-tools.test.ts` and all `acceptance` entries |
| `A/pages/session/session-side-panel.tsx` | conflict in imports only | Take main's `OPEN_SOURCES, researched, type OpenSources` import. Drop main's four `register*` imports: the redesign moved those calls to `session-registrations.ts`. Sources then works, since `setPanelFacts` reads the merged `hasResearch()` |
| `A/components/prompt-input.tsx` | conflict on the two old Send buttons | Use `disabled={(!working() && send.blank()) \|\| (!send.stopping() && !!zdrHeld())}`. Then search for bare `blank()` and `stopping()`: the redesign moved them into `send` |
| **The same file, new composer branch** | **merges cleanly and is wrong** | The `send` object passed to `SignatureComposerBox` has `disabled: !working() && send.blank()`. Add the same `zdrHeld()` half, or Send looks ready while refused |
| `A/components/dialog-select-model.tsx` | clean | Main adds the picker group; the redesign's controlled open stays |
| `A/app.tsx`, `A/pages/layout-new.tsx`, `A/pages/session.tsx` | clean | Main adds the engine gate, the usage watcher and `note`; check they sit beside the redesign's `<Show>` |
| `A/pages/session/composer/session-composer-region.tsx` | clean | `note={revert.note}` must be on both `SessionRevertDock` uses |
| `A/i18n/en.ts` | clean | Keep the one Signature spread line |

**Who wins:** main on behaviour and every old-shell file; the redesign on where code lives and its switch points. Main removed `DisplayBackend` and the pull-request auto-review bridge, so nothing in `S/` may use them.

**Best moment:** land all three in `main`, then merge `main` into `redesign` as M2, right after U14 and before U24, U34 or a Settings page. If they are not in by December 24, merge `origin/accept-specs` straight in; it holds all three. The `backend-fixes` branch #193 names is not pushed; it comes with M3 or M4.

**After it:** typecheck `app`, `ui` and `e2e`, push, let CI run, and compare the three flag-off shots.

### Units

| Unit | Does | Files | Needs | Can fake | Model | Lines | Now |
|---|---|---|---|---|---|---|---|
| M2A | The merge above | the nine files | pull requests | none | strong, lead | 40 | yes, as a trial branch |
| U17A | Hide pages, open Settings, five callers | `settings-pages.ts`, `S/settings/*`, the callers | U17 | facts | strong, lead | 160 | with U17 |
| U12A | ZDR in the composer | `prompt-input.tsx`, `S/composer/zdr.tsx`, `zdr.css` | M2A | status | strong, lead | 150 | no |
| U09A | Archived rows, Unarchive | `S/sidebar/tree/use-tree.ts`, `menus/row.tsx` | M2A | sessions | strong, lead | 150 | no |
| U35A | Toasts | `utils/toast.tsx`, `R/toast.tsx` | none | all | fast | 120 | **yes** |
| U42A, B, C | Everywhere, Review, Usage cards | `S/settings/pages/{everywhere,review,usage}.page.tsx` | U17A | server | fast | 300, 220, 250 | bodies now |
| U40A | Permissions; Stop trusting | `permissions.page.tsx`, `trust.page.tsx` | M2A, U17A, U40 | server | fast | 280 | no |
| U38A | ZDR page and dialogs | `zdr.page.tsx`, `S/overlays/zdr-*.overlay.tsx` | M2A, U17A | status | strong | 400 | no |
| U24A | Skin `NotZdrGroup` | `dialog-select-model.tsx` | M2A, U24 | status | fast | 90 | no |
| U37A, U41A | Rows on drawn pages | `general`, `providers`; `notifications`, `accessibility` pages | M2A, U37, U41 | platform | fast | 170, 170 | no |
| U30A, U31A | Engine stopped; MCP sign-in | `engine-stopped.tsx`, `dialog-mcp-sign-in.tsx`, overlay | M2A | platform | fast | 70, 150 | no |
| U34A, U18A | Undo note; git offer | the revert dock; Changes empty state | M2A, U34; U18 | git state | fast | 40, 80 | U18A yes |
| U35B | Tab menu, image preview | the two files above | U34 | all | fast | 90 | no |

## 7. Shared files and order

- `prompt-input.tsx`: M2A, then U12A, then U43. `dialog-select-model.tsx`: M2A, then U24, then U24A.
- `session-side-panel.tsx`: M2A, then U20.
- `S/composer`, `S/sidebar` and `S/registry` are the lead's (OWNERS rule 5), so U12A, U09A and U17A are too.
- `utils/toast.tsx` had no owner; U35A takes it. `S/i18n/index.ts` is append-only.
- Order: M2A, U17 with U17A, then pages in any order. U35A and U18A go at any time.

## 8. Tests

- **Unit:** `settings-pages.test.ts` (hidden page absent), `toast.test.ts` (dismiss, persistent, plain string).
- **Browser, in `packages/app/e2e/signature/`, faked server:** `settings-permissions.spec.ts` (list, remove, failure), `settings-zdr.spec.ts` (guest, held, confirm, conflict), `composer-zdr.spec.ts` (Send off, Stop works, "Use {model}" frees Send), `toasts.spec.ts` (one region), `mcp-sign-in.spec.ts` (wrong address; close resolves).
- **Gate:** no board to compare, so shoot each page beside its recipe's board state and check section 2's numbers with `getBoundingClientRect`. Flag off: 0 px change on home, session and new session.
- **Owner only:** the engine stopping in a packaged build; the tray on Windows and Linux; a real MCP sign-in on another computer.

## 9. Decisions

| Question | Default | Why |
|---|---|---|
| Chip or icon for zero data retention | A quiet shield icon, only while on | The chips row must stay one line; the box already holds the Vector Local pill |
| Change rules on the Permissions page | No | Today's page is read-only |
| Confirm "Stop trusting" | No | It only reduces access |
| **Owner: finish #191 to #193 first?** | Yes, by December 24; else merge the branch | Ten units wait for it |

## 10. If time runs short

Keep, in this order: M2A, U12A (a refused model must not look sendable), U17A, U38A, U40A, U35A, U30A. Then cut:

1. Review and Everywhere: today's page body inside the new Settings frame.
2. Usage's three undrawn cards: leave them out.
3. MCP sign-in, the picker group and the agreement dialog: keep today's look.
4. Archived rows: hide "Show archived" instead of leaving a switch that does nothing.
