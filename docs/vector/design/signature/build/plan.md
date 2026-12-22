> **New here? Read [START-HERE.md](START-HERE.md) first.** [lanes.md](lanes.md) replaces the schedule in section 9 and the order of units (2026-12-22). [OWNERS.md](OWNERS.md) says who builds what.

# Vector Signature build plan (Dec 9 to Dec 31, 2026)

Status: architect's plan, written 2026-12-09 on branch `redesign`. Inputs: the seven maps in `build/maps/` (short names below: SHELL, SESSION, COMPOSER, STYLING, TESTS, FRAME = `board-frame.md`, INDEX = `board-index.md`) and the specs (SIG, BLEND, SCREENS, PLACES, MAP = `specs/1..5`). Every path is relative to the repo root. Boards are `docs/vector/design/signature/canvas/<Board>.dc.html`.

Budget: about 25M agent tokens in all. This plan books 22.8M and keeps a 2.2M reserve (section 9). Every unit has a cap. When a unit reaches its cap it commits what works, writes its status file and stops.

---

## 0. Rules for every unit

1. **Worktree and branch.** Each unit works in its own worktree `~/.cache/vector-sig-<unit>` on branch `redesign-<unit>`, cut from `origin/redesign`. It commits (with the attribution lines) and pushes. Once the gate passes, the orchestrator merges it into `redesign` with `--no-ff`. Never rebase. Never push to `main` or the `codium` branch, and never touch tokenomics or benchmark files or branches.
2. **One writer per file.** A unit edits only its listed files. Signature code goes in new files. Shared legacy files have one owner at a time (1.6), and registries (1.5) take new files instead of edits.
3. **Flag off means unchanged.** With `shell.signature` off, the app must render and behave exactly as today. No edits to `packages/app/src/index.css`, `vector-premium.css`, `product-suite.css`, `packages/ui/src/components/**`, `packages/ui/src/v2/**` or `packages/ui/src/theme/**`. Run the STYLING 10.7 checks before committing.
4. **Reading budget.** Never open a whole `.dc.html` (90 to 350 KB). See a state with `board-shot`. For literal values, `grep -n` and read only the named line ranges. Read only the map sections your row names. Write each file in one pass and do not re-read it.
5. **No local suites.** Do not run local test suites or the Vector desktop app: they crashed the owner's running app. Write and update tests, but let CI run them (pushing runs `bun typecheck` in the pre-push hook, and the draft PR runs CI, see O5). Running one `bun test <single file>` for a pure-logic test you wrote is allowed.
6. **Copy rules.** Use short, plain, sentence-case copy. Never put an email address in a file. Never name the project Vector was forked from, and never name other AI coding products. The word "team" never appears in visible copy (D6). Codium is shown in percentages only. Hands is written as `Hands.NAME` or comes from i18n.
7. **Status file.** Each unit writes `docs/vector/design/signature/build/status/<unit>.md`, 15 lines at most: what was built, the gate result per state (pass, or fail plus the reason), tokens used, and what is left. It is the hand-off for the next computer.

---

## 1. Architecture

### 1.1 The flag

- **Name and storage.** `shell.signature` (boolean), a new `shell` group in `settings.v3` (`context/settings.tsx`, as SHELL 5.3 describes). It lives in `localStorage` on web and in `default.dat` (async) on desktop. The default is `false` until the Stage 6 flip. "Restore default settings" keeps the current value.
- **How it is read.** Only through `useSignature()` in `packages/app/src/signature/flag.ts` (`settings.ready() && settings.shell.signature()`).
- **First paint.** `SignatureRootAttribute` (mounted next to `VectorThemeSync`) sets `html[data-shell="signature"]` and mirrors the value to `localStorage["vector.signature.v1"]`. `public/vector-theme-preload.js` reads the mirror before first paint, so nothing flashes. Its existing behaviour is kept (`theme-preload.test.ts`).
- **Toggle.** There is no Settings row. A dev command "Signature: toggle (dev)" shows in ⌘K outside `prod`. Tools and specs set `settings.v3` = `{"shell":{"signature":true}}` (the merge keeps a partial object).

### 1.2 Folder layout

```
packages/ui/src/signature/            leaf package code; nothing in legacy imports it
  index.css  tokens.css  type.css  base-overrides.css  bridge.css
  icon.tsx  icons.ts  appearance.tsx (SignatureAppearance context, default false)
  recipes/<name>.tsx + <name>.css     icon-button button chip badge kbd tooltip switch segmented
                                      text-field row menu popover dialog toast card route-header empty
packages/session-ui/src/styles/signature.css   transcript skin (CSS first)
packages/app/src/signature/
  flag.ts
  registry/  places.ts panels.ts more.ts commands.ts settings-pages.ts overlays.ts (pure, tested)
             load.glob.ts            the ONLY file with import.meta.glob (not imported by tests)
  frame/     frame-root.tsx shell-bridge.tsx sidebar-store.ts pinned-store.ts overlays.tsx
  sidebar/   sidebar.tsx  top/*  tree/*  rail.tsx  menus/*
  header/    row1.tsx row2.tsx session-menu.tsx panels-button.tsx live-popover.tsx branch-popover.tsx
  composer/  chip-row.tsx chip-fit.ts *-chip.tsx where-chips.tsx box.tsx docks.css popover.tsx
  session/   new-session.tsx home.tsx panel-host.tsx
  places/    outlet.tsx  <id>.place.tsx          stage routes (Settings, Vectorscope, On-call, ...)
  panels/    <id>.panel.tsx                       side-panel panes
  more/      <id>.more.ts                         More menu rows
  commands/  <area>.command.ts                    commands, "/" rows, ⌘K rows, keybinds
  overlays/  <id>.overlay.tsx                     palette, walkthrough, drawers, toasts
  settings/  shell.tsx nav.tsx search-index.ts pages/<id>.page.tsx
  screens/<board>/                                one folder per Stage 3 to 5 unit
  data/      codium-ring.ts live-items.ts ...     shared read-only hooks over existing stores
  i18n/      index.ts <area>.ts                   Signature copy (spread once into en.ts)
packages/app/src/components/prompt-input/chip-state.ts   lifted composer logic (shared by both UIs)
packages/app/src/components/session/session-actions.ts   shared session actions
packages/app/src/components/session/use-session-header-state.ts
packages/app/e2e/tools/  board-shot.ts signature-shot.ts signature-compare.ts signature-run.ts
                         signature-states/<Board>.ts  signature-scenarios/<name>.ts
packages/app/e2e/signature/<area>.spec.ts         numeric checks, flag on (CI only)
packages/app/e2e/fixtures/signature-*.html/.tsx   recipe and part fixtures
```

### 1.3 The swap point

**Seam 3 (SHELL 8): a piecewise swap inside `NewLayout`, plus session seams 7 and 8.** `NewLayout` (`pages/layout-new.tsx`) stays mounted and keeps its controller work (SHELL 7.1). Under the flag, U07 makes these changes in that file:
- `<Titlebar/>` (about line 4050) renders nothing. `NativeWindowChrome` gets `variant="signature"`: a transparent drag region with height 0. The sidebar's top row carries the 78 px traffic-light inset (Seam 4b).
- `<WorkspaceNavigation/>` (about 6853) becomes `<SignatureSidebar/>` with the same props.
- The `<main>` padding (4060), `navUnlocked` (3270) and the floating toggle (7316) follow the sidebar store: 264 / 52 / 0, with the sidebar on every route.
- The root gets `data-vxs-shell` instead of `data-vector-shell` (4040), so the `[data-vector-shell]` `!important` rules never reach Signature.
- The SpotlightTour mount (4139) is replaced by `<SignatureOverlays/>`, and `useSignatureCommands()` is called.
- It provides `ShellBridge`: `parallelRecords`, `swarmRuns`, and the openers for the launcher, the Coordinated runs drawer, the review sheet, Agent Dashboard, Vectorscope, Help, Report bug and Getting started. So no later unit edits `layout-new.tsx`.

Session seams: `pages/session.tsx` about 2321 renders `SignatureHeader` (Seam 7); `pages/new-session.tsx` renders `SignatureNewSession` (Seam 8); `/` renders `SignatureHome` through a wrapper, so the route table stays static.

**Why not Seam 2** (swap all of `NewLayout` in `app.tsx`)? It would first need the controller and overlays pulled out of a 7,623-line file that PR #189 also edits: a big, risky diff costing about 1M extra tokens. Seam 3 keeps every provider and route mounted, and flipping the flag remounts only the swapped pieces. **Never** put the flag in the keyed `Show` at `app.tsx:840`: that remounts the router, tabs and the follow-up queue.

### 1.4 Tokens, type, icons and recipes, and how they are scoped

All of this follows STYLING 10.
- **Tokens:** `--vxs-*`, dark only, literal values from BLEND 2.2 and FRAME 1.2-1.3. The accent is fixed at `#9274EC`. Two glass sets: Translucent on (glass 50: alpha 0.86, `blur(20px) saturate(1.15)`) and off (solid `#201F24`).
- **Type:** `font`-shorthand role tokens `--vxs-type-*`; each recipe root sets its own family.
- **Icons:** a new inline-SVG `VxsIcon` (round caps, stroke per icon, no sprite). An unknown name throws in development. No `deploy` glyph, no brand marks.
- **Recipes:** Kobalte underneath, variants by `data-*`, text passed as props. Their CSS is imported by `signature/index.css`, not by the `.tsx`.
- **Scoping:** every selector starts with `html[data-shell="signature"]`, always with `html` (a `<pre data-shell="powershell">` exists, STYLING risk 11). Names use `vxs-`. Fights with legacy CSS happen only in the one `@layer base` block (`base-overrides.css`). The legacy-token bridge sits on the `vxs-stage` container, never on `html`. The CSS is imported statically, once, in `app.tsx`. Larger click targets are honoured; the rem UI scale is ignored.

### 1.5 Registries (created by U07; later units only add files)

Each registry has a pure module in `signature/registry/` (types, `define*`, sort and filter, unit-tested). All of them are loaded by `registry/load.glob.ts` (`import.meta.glob(..., { eager: true })`, the same pattern as `utils/sound.ts`), which only the frame imports.

| Registry | File pattern | Shape | Consumers |
|---|---|---|---|
| Places (stage routes) | `places/<id>.place.tsx` | `definePlace({ id, title, glyph, subtitle?, component, sidebarSelect: verb\|more\|none, header: route\|none })` | one route `/place/:id/*rest` in `app.tsx`, rendered by `places/outlet.tsx` inside the stage with the ROUTE header; sidebar verbs and More rows call `openPlace(id)` |
| Panels | `panels/<id>.panel.tsx` | `definePanel({ id, label, glyph, shortcut, order, canOpen(ctx), render(ctx) })`; existing ids (`context`, `review`, `codespace`, `preview`, `sources`) keep their names, new ids are added and never renamed | Panels menu, pane strip, `createSessionTabs` adapter (persisted `sessionTabs` keep working) |
| More rows | `more/<id>.more.ts` | `defineMoreRow({ id, label, glyph, order, sepBefore?, visible(ctx), open(ctx) })` | sidebar More menu. A row file starts out opening today's surface; the screen unit for that row takes the file over |
| Commands | `commands/<area>.command.ts` | `defineCommand({ id, title, group, keybind?, slash?: { group, hint }, palette?: boolean, when?, run })` | one `command.register("vector-signature", ...)`, the grouped "/" menu, ⌘K rows, Settings › Shortcuts |
| Settings pages | `settings/pages/<id>.page.tsx` | `defineSettingsPage({ id, label, group, order, glyph, component, search: [{ section, keywords }] })` | Settings place nav, Search's Settings group ("Settings › page › section") |
| Overlays | `overlays/<id>.overlay.tsx` | `defineOverlay({ id, component })` with an `open(id, props)` store | `SignatureOverlays` (palette, walkthrough, drawers, Getting started, Help drawer, toasts) |
| Copy | `i18n/<area>.ts` | `export const <area> = { "vxs.<area>.<key>": "..." }` | `i18n/index.ts` spreads them, and `en.ts` spreads `index.ts` once (U07). Adding an area means appending one import line to `index.ts`: that file is append-only, and a merge keeps both lines |
| Board states | `e2e/tools/signature-states/<Board>.ts` | per tweak value: `{ route, scenario, storage, actions, masks }` | `signature-shot`, `signature-run`, the Stage 6 sweep |

The fixed parts stay owned by the frame, with no registry: the six verbs, the header toolbar and the chips.

### 1.6 Owners of shared legacy files (one at a time, in this order)

| File | Owners in order |
|---|---|
| `context/settings.tsx`, `public/vector-theme-preload.js` | U01; U55 (flip) |
| `app.tsx`, `pages/layout-new.tsx`, `components/native-window-chrome*.tsx`, `i18n/en.ts` | U07 only; U55 (flip, cleanup) |
| `pages/session.tsx` | U07 → U15 |
| `pages/new-session.tsx` | U07 → U14 |
| `pages/session/timeline/message-timeline.tsx`, session-ui `message-part.tsx`, `basic-tool*` call site, `session-ui/src/styles/index.css` | U13 → U10 (row 2 block only) |
| `components/session/session-header.tsx`, `session-actions.ts` | U10 → U35 (dialog swap) |
| `components/prompt-input.tsx`, `prompt-input/slash-popover.tsx` | U11 → U12 → U43 |
| `pages/session/composer/session-composer-region.tsx`, `ui/src/components/dock-surface.tsx` (one `data-vxs` passthrough) | U12 |
| `pages/session/session-side-panel.tsx`, `pages/session/helpers.ts`, `context/layout.tsx` constants | U15 → U20 |
| `dialog-select-model.tsx`, the model popover, `model-picker-state.ts` | U11 (controlled open only) → U24 |
| `dialog-select-file.tsx`, `context/command.tsx` | U23 (if the palette needs a hook) |
| `packages/ui/package.json` | U02 |
| `e2e/tools/board-shot.ts`, `e2e/tsconfig.json` (adds `signature/**`) | U04 |
| Existing e2e specs and CSS-pinning unit tests | U53 only (Stage 6) |
| Feature model files (`*-model.ts`, `features/<x>/*`) | the screen unit of that feature, small exports only |

`settings-v2/*.tsx` pages are not edited. Signature pages are new files that reuse the `*-model.ts` files.

### 1.7 Verification loop (built by U04)

- `board-shot.ts <Board> <out.png> [k=v ...] --clip window`: the board cropped to its window (1520 x 900, or 1360 x 860 on 1440 boards). It needs `~/.cache/vector-canvas-runtime/support.js` (present on this Mac; elsewhere fetch it from the canvas artifact; never commit it).
- `signature-shot.ts --state <Board>:<tweak>=<value>`: the app with the flag on, using the dev server, `mockVectorServer` and the scenario from `signature-states/<Board>.ts`. Frozen clock, reduced motion, DPR 1, dark (TESTS 6.3).
- `signature-compare.ts`: a pixel diff in headless Chrome writing `report.json` (difference ratio and cluster boxes per state, minus masks such as the version string or the old More lists). It writes a board | app | difference composite for failing states only. `signature-run.ts <Board>` runs all states in one browser.
- **Gate.** Every tweak value in the row passes, one at a time with the others at default, plus the dependent pairs the board defines (for example `pick` is off while driving, and `state` applies only on its own `page`). A state passes at ≤ 0.5% differing pixels, no cluster over 24 x 24 px, and exact copy. Composites are viewed only on failure. Glass is compared at 0 and 50, accent at `#9274EC` only (B2). After U16, Stage 3 units mask the sidebar. The owner checks desktop-only effects by hand in Stage 6.
- **Sample data.** `signature-scenarios/base.ts` (U04's) reproduces the boards' data from Simulator lines 921-1019 (hosts, projects, sessions, Live items, models). Units add their own scenario files.

---

## 2. Unit brief template

Every row below fills this template. The orchestrator launches a unit with: "You are unit `<ID>` of `build/plan.md`. Read section 0, section 1, your row, and only the map and spec sections it names."

```
ID / name            U<NN> <name>
Goal                 one sentence: what exists and matches when done
Model, effort, cap   Sonnet medium|high or Opus high; token estimate = cap (stop at 1.25x)
Depends on           unit ids that must be merged into redesign first; parallel group
Creates              new files (folders in 1.2)
Edits                legacy files, only those this unit owns per 1.6
Boards and tweaks    Board: tweak=value list to pass (each value once; defaults otherwise)
Read                 map sections, spec sections, board line ranges (grep, never whole boards)
Reuse                existing code to call, not copy
Tests                unit tests and an e2e/signature spec to add; existing specs it must not break
Gate                 signature-run report: all listed states pass (1.7), STYLING 10.7 checks, flag-off unchanged
Hand-off             status file; what the next unit needs to know
```

---

## 3. Stage 1 (foundation) and Stage 2 (frame)

Parallel groups: **1A** = U01, U02, U03, U04 together, then U13 as soon as U02 merges. **1B** = U05 and U06 together. **2A** = U07 alone. **2B** = U08, U10, U11 together (U10 after U13). **2C** = U09, U12, U15 together. **2D** = U14. **2E** = U16. M1 (merge `origin/main`, see 7) runs right before U07.

**U01 Flag.** Sonnet medium, 150k. Depends on nothing (1A).
- Creates: `signature/flag.ts` (`useSignature`, `SignatureRootAttribute`, the mirror read and write).
- Edits: `context/settings.tsx` (the `shell` group, accessor and setter, `restoredSettings` keeps the value), `public/vector-theme-preload.js` (sets the attribute from the mirror), `context/settings.test.ts` (default and reset cases).
- Read: SHELL 5.1-5.3; STYLING 10.6. Reuse: `withFallback`, the `LaunchSettingsMirror` pattern.
- Gate: flag off leaves the DOM identical; the flag on sets `html[data-shell]` before first paint in a web build.

**U02 Tokens, type, base, bridge.** Sonnet medium, 300k. 1A.
- Creates: `ui/src/signature/{index,tokens,type,base-overrides,bridge}.css` and `ui/src/signature/signature-css.test.ts`. The test reads the CSS as text and checks: every top-level selector starts with `html[data-shell="signature"]`; no `rem`; no bare element selectors.
- Edits: `packages/ui/package.json` (three export patterns, STYLING 10.3).
- Read: BLEND 2.2-2.3; SIG 5.1-5.12 (tables only); FRAME 1.2-1.4; STYLING 8 (risks 2, 3, 5, 11), 10.0-10.4.
- Gate: a token table check against FRAME 1.2 values (numeric).

**U03 Icons.** Sonnet medium, 300k. 1A.
- Creates: `ui/src/signature/{icon.tsx, icons.ts}` and `icons.test.ts`. Names come from STYLING 10.2: BLEND 2.4 plus SIG 5.9, the status glyphs, `dashboard`, `runs`, and the PLACES 5.3 glyphs. No `deploy`.
- Read: BLEND 2.4; SIG 5.9; PLACES 5.3; STYLING 6, 10.2. Copy paths by grepping `d="` in Simulator lines 75-267 and Main 213-217.
- Gate: a fixture of all icons at their sizes, checked against glyphs cropped from the boards.

**U04 Verification tooling.** Sonnet high, 450k. 1A.
- Creates: `e2e/tools/{signature-shot,signature-compare,signature-run}.ts`, `signature-states/{types,Chat}.ts`, `signature-scenarios/base.ts`, and the `e2e/signature/flag.ts` helper.
- Also records flag-off baselines of Home, a session and new-session in `build/status/baseline/` as PNGs.
- Edits: `e2e/tools/board-shot.ts` (`--clip window`, batch mode), `e2e/tsconfig.json`.
- Read: TESTS 3, 6 (all); FRAME 2; MAP 4.1 table; `e2e/utils/mock-server.ts`.
- Gate: the Chat board in four views renders and compares (against the unbuilt app); thresholds tuned on Chat so that two renders of the same board diff at 0%.

**U05 Recipes A.** Sonnet high, 400k. 1B. Depends on U02 and U03.
- Creates: recipes icon-button, button, chip, badge, kbd, tooltip, switch, segmented, text-field, row (`.tsx` + `.css`); fixture `e2e/fixtures/signature-recipes.{html,tsx}`.
- Read: BLEND 2.5; SIG 5.10-5.12; FRAME 1.4 (`.vxs-ih`, `.vxs-gh`, `.vxs-mi`, `.vxs-tool`, `.vxs-hchip`); STYLING 7, 10.3.
- Reuse: Kobalte through the v2 primitives' behaviour, not their CSS.
- Gate: numeric checks on the fixture (sizes, radii, colours, focus rings per SIG 5.11).

**U06 Recipes B.** Sonnet high, 400k. 1B. Depends on U02 and U03.
- Creates: recipes menu (submenus, separators, kbd column, checked rows), popover, dialog plus scrim, toast, card (outline, raised), route-header, empty; fixture `e2e/fixtures/signature-overlays.{html,tsx}`.
- Read: BLEND 2.5, 7.5; SCREENS 1.2, 1.7, 1.8; FRAME 3.10 (menu values, More lines 327-417).
- Gate: the More board `menu=view` menu box matches when the fixture is drawn at the same spot (numeric).

**U13 Transcript skin.** Sonnet high, 450k. 1A (after U02).
- Creates: `session-ui/src/styles/signature.css`; `ui/src/signature/appearance.tsx`; `pages/session/timeline/diff-summary-row.tsx` (extracted `TimelineDiffSummaryRow`); a `TurnErrorCard`.
- Edits: `message-timeline.tsx` (the extraction, row dispatch, one width custom property of 720), `message-part.tsx` (`appearance="vxs"` hover row for user messages, reply actions), the `BasicTool` to `BasicToolV2` switch under appearance, and `session-ui/src/styles/index.css` (one import).
- Boards: Chat view=session, view=running (transcript region only: FRAME 6.1-6.7, thinking row, snapshot card).
- Read: FRAME 6; SESSION 4, 8.4; BLEND 4.7.
- Tests: keep every hook in SESSION 8.4's selector inventory.
- Gate: transcript-region masks pass.

**M1 Merge main.** Sonnet medium, 100k, before U07. Merge `origin/main` into `redesign` (with PR #189 if it has merged). Resolve conflicts, then confirm the baselines still match with the flag off.

**U07 Frame skeleton and registries.** Opus high, 600k. 2A. Depends on U01-U06 and M1.
- Creates:
  - `signature/frame/*` (frame root, `shell-bridge.tsx`, `sidebar-store.ts` = `Persist.global("shell.sidebar")` `{ mode, width }` with a one-time migration of `vector.navigation-width.v1`, `pinned-store.ts`, `overlays.tsx`)
  - `signature/sidebar/sidebar.tsx` (264 / 52 / 0 container with Top, Tree and Footer slots that point to placeholder `top/index.tsx` and `tree/index.tsx`)
  - placeholders `header/index.tsx`, `session/{new-session,home,panel-host}.tsx`
  - all of `signature/registry/*` and its tests
  - `places/outlet.tsx`
  - `commands/frame.command.ts` (`sidebar.toggle`, `session.new`, previous and next session and project, the dev toggle, ⌘⇧E and ⌘⇧L per B12)
  - `i18n/{index,frame}.ts`
- Edits: `app.tsx`, `layout-new.tsx`, `native-window-chrome*.tsx`, `pages/session.tsx` (header swap, stage background and radius), `pages/new-session.tsx` (view swap), `i18n/en.ts`. All of these are listed in 1.3 and 1.6.
- Boards: Chat sidebar=expanded, rail and hidden (geometry only: column widths, stage left edge, header padding 20 / 26 / 78).
- Read: SHELL 0, 2.3, 4, 5, 7, 8; FRAME 2, 3.11, 3.12 (geometry lines); SESSION 1.3, 8.1; STYLING 10.6.
- Tests: registry unit tests. `e2e/signature/frame.spec.ts`: with the flag on, widths are 264, 52 and 0; with the flag off, `data-vxs-shell` is absent and `[data-vector-navigation]` is present.
- Gate: geometry passes; the flag-off baselines are identical.

**U08 Sidebar top, footer, More menu.** Opus high, 550k. 2B. Depends on U07.
- Creates:
  - `sidebar/top/*` (chrome row, six verbs with On-call fourth, Live strip)
  - `sidebar/footer/*` (account row "You · Codium Max" with the Founding pill, Help menu with "Take the tour", Update only while an update is waiting, using the real version)
  - `sidebar/menus/more-menu.tsx`
  - `data/{codium-ring,live-items}.ts`
  - More rows `more/{agent-dashboard,coordinated-runs,mcp,plugins,connected-tools,getting-started}.more.ts`. These open today's surfaces through `ShellBridge` until their screen units take them over. A separator goes before Getting started.
  - `i18n/sidebar.ts`
- Boards: Chat view=session, running and permission (Live strip states), founding=true and false; More open=more, runs=true and false, connect=true and false, setup=true and false, menu=help.
- Read: FRAME 3.1-3.4, 3.9, 3.10 (help), 12.3, 14 (items 1-3, 6-9); SHELL 3.1 (prop contract), 8 Seam 6; MAP 1.
- Reuse: the `WorkspaceNavigation` callbacks, `useSessionTabAvatarState`, `useUpdateAction`, `platform.vectorAccount`, `useBackgroundTasks`.
- Tests: keep `data-tour` attributes and the accessible names `Settings` and `Help` (TESTS 2.9).

**U10 Header rows and session menu.** Opus high, 600k. 2B. Depends on U07 and U13.
- Creates: `header/*`; `components/session/use-session-header-state.ts`; `session-actions.ts` (shared actions: share, rename, delete, title, plus Pin, Copy link, Archive, Fork, Push to GitHub, Transcript view, Open in); `panels-button.tsx` reading the panels registry; Live pill and popover; branch chip (180) and popover; status chip; toolbar toggles.
- Edits: `session-header.tsx` (imports the extracted state; the legacy look is unchanged), and the row 2 block of `message-timeline.tsx` (SESSION 8.2 option a: 32 px row, offset constants changed together).
- Boards: Chat view=session, running and permission (header parts), sidebar=rail and hidden (padding, Live pill); the Panels menu as drawn on the Simulator and More boards (FRAME 13).
- Read: FRAME 4, 5, 13, 14 (items 4, 5, 11-14); SESSION 2, 8.2; TESTS 2.2.
- Reuse: `BranchPicker`, `StatusPopover`, `BackgroundTasksButton`, `SessionCostReadout`, `SessionContextUsage`, `dialog-fork.tsx`, `session-github-push.tsx`.
- Tests: keep `[data-vector-session-header]`, `[data-vector-session-tool]`, `aria-controls` and the panel ids.

**U11 Composer chips row.** Opus high, 600k. 2B. Depends on U07.
- Creates: `prompt-input/chip-state.ts` (`createComposerMode`, `createEffort` mapped by label in board order Light, Default, Balanced, Extra, Max; `createSpeed`; `createSendState`); `composer/{chip-row,chip-fit}.ts(x)`; the mode, effort (a radiogroup named "Model effort"), speed, model (the popover with a controlled open, so `model.choose` opens it), ring and where chips (host menu with "Move to Cloud computer…", project, branch and workspace on new sessions).
- Edits: `prompt-input.tsx` (both UIs use `chip-state`; under the flag the Signature row renders; adds the `where` and `compact` props), the model popover (controlled open).
- Boards: Chat view=session (default row), effort=true and false. Also `chip-fit.test.ts`, which reproduces FRAME 8.4's steps table.
- Read: COMPOSER 4, 10-13; FRAME 7.3, 8 (all), 14 (items 20-22, 24).
- Reuse: COMPOSER 12.3 table, call for call.
- Tests: `chip-state.test.ts`, `chip-fit.test.ts`; keep every `data-action` in COMPOSER 12.7.

**U09 Sidebar tree, rail, hidden, sidebar menus.** Opus high, 600k. 2C. Depends on U08 and U10.
- Creates: `sidebar/tree/*` (Pinned, host groups including the Cloud computer group, project rows, session rows with glyphs, meta, child connectors and "Show N more"), `rail.tsx` (the board's rail: New session, Search, Live, Vectorscope), `menus/{host-add,hosts,view,project,edit-project,row}.tsx` (the edit dialog has no Icon or Color fields).
- Boards: Chat sidebar=rail and hidden; More menu=hostadd, hosts, view, project, edit, row.
- Read: FRAME 3.5-3.8, 3.10-3.12; SHELL 3.4, 8 Seams 5-6; MAP 4.2.
- Reuse: the project tree data and actions in `home.tsx`, `sortedRootSessions`, `projectForSession`, `session-actions.ts`, `dialog-edit-project.tsx`.

**U12 Composer box, send, docks, popover.** Opus high, 500k. 2C. Depends on U11.
- Creates: `composer/{box.tsx, docks.css, popover.tsx}`; the work line; the stop menu; the child-session notice.
- Edits: `prompt-input.tsx` (box under the flag: inline layout on sessions, stacked on new session, attach on the left through `pick()`), `slash-popover.tsx` (skin), `session-composer-region.tsx` (dock order per BLEND 4.6, width variable), `dock-surface.tsx` (`data-vxs` passthrough).
- Boards: Chat view=session (idle, Send disabled), running (work line, Stop, stop menu), permission (dock; the box stays as drawn); the "/" popover (states action: type "/").
- Read: FRAME 7, 9, 14 (items 15-19, 23, 25); COMPOSER 3, 5, 6, 7, 12.5-12.7; SESSION 4.3.

**U15 Session view and panel host.** Opus high, 550k. 2C. Depends on U10 and M1 (needs #189's `preview-panel.tsx` split if it has landed).
- Creates: `session/panel-host.tsx` (strip chips, "+", close, frame); `panels/{context,changes,preview,sources,codespace}.panel.tsx`; a module that takes over the three `ToolRegistry` registrations (`session-side-panel.tsx` about 3870).
- Edits: `pages/session.tsx` (widths: chat 600, panel 655; the Terminal under the chat column if SessionTools view=terminal shows it there), `session-side-panel.tsx` (minimal exports, registry adapter), `pages/session/helpers.ts` (`createSessionTabs` from the registry), `context/layout.tsx` constants if needed.
- Boards: Changes view=list (frame only: strip, widths), Chat view=session (no panel); the Simulator board's frame effects (FRAME 12.2, 13, sidebar masked).
- Read: SESSION 1.3-1.4, 3, 8.3; FRAME 10, 12.2, 13.
- Tests: keep `#review-panel`, `#terminal-panel`, `#file-tree-panel` and the `OPEN_PREVIEW` and `OPEN_SOURCES` events.

**U14 New session and Home.** Opus high, 400k. 2D. Depends on U12 and U15.
- Creates: `session/{new-session,home}.tsx`: brand tile, headline "What should we build?" (B1), 720 column, stacked composer (min-height 112), the "Get set up" card on first run only, a thin "New session" header. Home at `/` renders the same screen with no Vector Cloud button.
- Boards: Chat view=new with sidebar=expanded, rail and hidden; Onboarding step=welcome (stage only).
- Read: FRAME 11, 14 (items 10, 16, 27); SESSION 5, 8.5; SHELL 3.5, Seam 8; INDEX Onboarding entry.

**U16 Frame conformance pass.** Opus high, 400k. 2E. Depends on all of Stage 2.
- Runs `signature-run` on Chat (all tweak values in scope, B2), More (open=more, every `menu` value except feedback, notes and update, which belong to U36) and Simulator (frame only). Fixes misses in any Stage 2 file; it holds every Stage 2 file while it runs.
- Re-checks the flag-off baselines and the STYLING 10.7 checks.
- Writes `build/status/frame.md`: the frame is frozen, and later changes to frame files go through the U16 status file's owner list.

**Stage 1 total: 2.45M (U01-U06 plus U13). Stage 2 total: 4.90M (M1, U07-U12, U14-U16).**

---

## 4. Stage 3: every existing screen (one row per board)

Every row uses the template defaults: it creates `screens/<board>/*` plus its own `*.place.tsx`, `*.panel.tsx`, `*.more.ts`, `*.command.ts`, `*.page.tsx` or `*.overlay.tsx`, `signature-states/<Board>.ts`, `signature-scenarios/<board>*.ts`, `i18n/<board>.ts` (with one appended line in `i18n/index.ts`) and `e2e/signature/<board>.spec.ts` (3 to 6 numeric checks). Read always includes the board's INDEX section 4 entry, plus the spec sections named. All Stage 3 rows depend on U16 and M2.

Parallel groups (at most four at once): **3A** U17, U18, U23, U19 · **3B** U20, U24, U37, U38 · **3C** U27, U25, U21, U22 · **3D** U26, U28, U29, U30 · **3E** U31, U32, U34, U36 · **3F** U35, U39, U40, U41, then U42 (after U39).

| ID | Board (states to pass) | Model, cap | Depends | What to build, and what to reuse | Read |
|---|---|---|---|---|---|
| U17 | Settings route shell: Settings-General shell=route, page=general (frame and nav only), branches=true and false | Sonnet high, 350k | U16 | `places/settings.place.tsx`, `settings/{shell,nav,search-index}.tsx`. Under the flag, `settings.open` navigates to the place. The nav comes from the pages registry and adds GitHub and Playbooks rows (B20). Reuse `settings-registry.ts` ids. The `takeover` value is a comparison view only and is not built | SCREENS 3.0-3.1; INDEX 2, 6.1 |
| U18 | Changes: view=list, expanded, reader, empty; mode=git, branch, turn | Sonnet medium, 200k | U15 | Only the shell around today's panel (strip, close, frame; BLEND 5.1-5.2). The panel itself stays as it is today. Reuse `ReviewPanelV2` | BLEND 5.1-5.3; SESSION 3.2 |
| U19 | Tasks: mode=docked, floating, expanded; hands=working, needs, paused, off; cloud=working, control, needs, off; scroll=top, lower; empty=true | Opus high, 500k | U15 | Signature Tasks pane over `useBackgroundTasks`, the computer card and the Hands states; keep the placement couplings (SESSION 3.4); `panels/tasks.panel.tsx` if the board puts it in the host | SCREENS 4; SESSION 3.4; BLEND 4.9 |
| U23 | Search: query=empty, model; scope=all, files | Sonnet high, 300k | U17 | `overlays/palette.overlay.tsx` wrapping `dialog-select-file.tsx` logic (mode, presentation): the Settings group from `search-index`, session rows with host glyph and "Archived", match highlight | SCREENS 5; BLEND 7.4 |
| U20 | Browser-A: state=empty, idle, driving, control, waiting; steps=true and false; tabs=true and false | Opus high, 500k | U15 | `panels/browser.panel.tsx` (replaces the legacy preview pane under the flag), page tab strip, steps drawer with filmstrip, pick button, Shared chip, the "Browsing data…" popover, the other-tab bar. Creates stub `screens/browser/{run-view,inspect-view}.tsx` for U21 and U22. Reuse `browser-activity.tsx`, `activity.ts`, `utils/browser-address.ts`, `syncBrowserBounds` (never draw DOM over the native view) | BLEND 6.0, 6.A, 6.E; SESSION 3.3 |
| U24 | Models: view=picker, search, training, manage, sent; account=codium, free, keys; local=true; limit=true | Opus high, 400k | U11 | The picker content in the chip popover (360 wide, max 520, opens upward); manage dialog; training consent. Reuse `dialog-select-model.tsx` sections, `model-picker-state.ts`, `free-models-limit.tsx`, `egress-popover.tsx` | MAP 3.4; COMPOSER 4.4 |
| U37 | Settings-General: page=general, appearance, browser, providers (usage and agents are U42's) | Sonnet high, 350k | U17 | `settings/pages/{general,appearance,browser,providers}.page.tsx`. Appearance holds Frame, Density, Translucent sidebar (= glass), When hidden, Open sessions as tabs. Second opinion and Verified completion rows built from code. Reuse `general.tsx` models, `providers.tsx`, `second-opinion-model.ts` | SCREENS 3.2; BLEND 6.E |
| U38 | Settings-Models (menu=none, review-model; local=true and false) and Settings-Account (signedIn=true and false; plans=true and false; change=none, downgrade; payment=none, update-card, confirm; codium=plan, soon; founding=true; delete=true) | Sonnet high, 400k | U17 | `pages/{models,account}.page.tsx`. Billing opens today's billing window (status lines as today). Reuse `models.tsx` logic, `account-model.ts`, `codium-purchase.tsx`, `codium-billing.ts` | SCREENS 3.3-3.4; MAP 6 D7 |
| U27 | Vectorscope-Home: state=idle, running, estimate, signedout, local; evidenceNotes=true | Opus high, 400k | U16 | `places/vectorscope.place.tsx`; the sidebar verb opens it. Overview cards over `pull-requests.tsx` and `local-review-panel.tsx` data; list column | SCREENS 2.1-2.3, 2.5 |
| U25 | AgentDashboard: view=board, list, empty, agent, opening; card=review; conflict=true and false; messages=true and false; picker=true (on agent); failed=true (on opening) | Opus high, 450k | U16, U24 | `places/agent-dashboard.place.tsx`; takes over `more/agent-dashboard.more.ts`. Reuse `agent-dashboard-model.ts`, `external-agent-*`, `directory-review.tsx`; the installed-agent session reuses the frame (MAP 3.2) | MAP 3.2; BLEND 7.3 |
| U21 | Browser-B: state=driving, control, waiting, idle, empty; card=chat, steps, minimized | Opus high, 350k | U20 | `screens/browser/run-view.tsx`: full stage, floating corner-snapping chat card, run pill | BLEND 6.B |
| U22 | Browser-C: state=empty, idle, driving, control, waiting; device=phone, tablet, desktop, fit; drawer=console, network, server, closed; pick=true and false | Opus high, 550k | U20 | `screens/browser/inspect-view.tsx`: device frame, viewport bar, console, network and server drawers, pick overlay, "Send to chat". Backend: expose the per-tab console and network logs the desktop browser agent already keeps (`desktop/src/main/browser-agent.ts` 53-71, 188-191) through the existing browser bridge (one new IPC read) | BLEND 6.C |
| U26 | Workflows: surface=drawer, launcher, workflow, race, merge, review; drawer=running, failed, empty; launcher=agent, together, run, installed; workflow=list, form, sent | Opus high, 550k | U19, U25 | `overlays/{coordinated-runs,launcher,review-sheet,race}.overlay.tsx` over `ShellBridge` state; takes over `more/coordinated-runs.more.ts`. Reuse `workflow-dialog.tsx`, `workflow-model.ts`, `race/dialog.tsx`, `parallel-diff-review.tsx`, `dialog-host-locally.tsx`. Copy per D5 and D6 | MAP 3.3; BLEND 7.7-7.9 |
| U28 | Vectorscope-Review: state=done, running, posted; filter=all, blocking, concerns, nits; evidence=any, checked, missing, stale; peek=true and false; menu=none, dismiss, runs | Opus high, 450k | U27 | Run switcher, destination strip, evidence filter and chips. Reuse the PR detail pane, `core/src/review/model-evidence.ts` results | SCREENS 2.4 |
| U29 | Brain: tab=skills, memory, insights, documents, document, backup, chat, consent; guard=true | Sonnet high, 400k | U17, U12 | `pages/memory.page.tsx` with five tabs (D9); `chat` and `consent` are in-session docks and chips. Reuse every `memory-*-model.ts`, `features/memory/*`, `prompt-trust-banner.tsx` | MAP 3.6 |
| U30 | Onboarding: step=welcome, signin, connect, connect-key, connect-oauth, connect-custom, folder, clone, trust, ready, launch, error, unreachable, crash | Sonnet high, 400k | U14 | First-run flow over `onboarding.tsx`, the provider dialogs, `dialog-clone-github.tsx`, `project-trust-prompt.tsx`; launch, error and unreachable restyle `features/launch/*`, `pages/error.tsx` and the ConnectionGate through new components, leaving the launch HTML untouched; the native folder chooser stays (D17) | MAP 3.7 |
| U31 | Connections (filter=all, computer, actions, vectorcloud, remote; selected=vectorscope, hands, cloud, none; local=true; dialog=none, mcp, plugins) and Automations (view=list, create, created, empty) | Sonnet high, 400k | U16 | `places/{connections,automations}.place.tsx`; takes over `more/{mcp,plugins,connected-tools}.more.ts`; the Automations verb. Reuse `connected-tools.tsx`, `connect-model.ts`, `dialog-select-mcp.tsx`, `dialog-select-plugins.tsx`, `automations.tsx`, `schedule-model.ts` | SCREENS 6, 7; BLEND 7.5-7.6 |
| U32 | Codium: view=morning, jobs, alert, limit (watch and control are U49's) | Sonnet high, 300k | U19, U38 | Done by Morning form (palette door, PLACES 3.2), jobs dialog, 80% in-session toast (D16), limit card. Reuse `hosted-composer.tsx` logic, `hosted-model.ts`, `codium-error.tsx`, `codium-usage-alert.ts` | MAP 3.5 |
| U34 | SessionTools views: view=context, editor, terminal, docks, docks2, notfound, child | Opus high, 450k | U15, U12 | Context pane, editor (Codespace), agent terminals, extra docks, not-found, child notice. Reuse `session-context-tab.tsx`, `CodespaceWorkbench`, `terminal-panel.tsx`, `followup-queue.tsx`, `budget-stop.tsx` | MAP 3.8 |
| U35 | SessionTools overlays: overlay=find, status, share, fork, push, push-new, delete, watch | Sonnet high, 350k | U34 | Signature dialogs swapped into `session-actions.ts` under the flag. Reuse `dialog-fork.tsx`, `session-github-push.tsx`, `session-gitlab-push.tsx`, `status-popover*.tsx`, the share dialog | MAP 3.8 |
| U36 | More routes: open=getting; menu=feedback, notes, update | Sonnet high, 300k | U16 | `overlays/{getting-started,help-drawer,feedback,release-notes}.overlay.tsx`; takes over `more/getting-started.more.ts` (2/3 progress, with no Deploy row); Help › Docs opens the drawer (D12). Reuse `onboarding-progress.ts`, `help-panel.tsx`, `dialog-report-bug.tsx`, `dialog-release-notes.tsx`, `updater-action.ts` | MAP 3.1; INDEX 5 (what to drop) |
| U39 | Settings-More A: page=hands, local, github, playbooks; dialog=hands-setup, hands-try, local-setup, local-allow, network-log, github-run, stop-work; state=github-signin, github-bind, github-workflow, github-preview, local-check, hands-record | Sonnet high, 400k | U17 | `pages/{hands,local,github,playbooks}.page.tsx`. Reuse `computer-model.ts`, `features/computer/input-setup.tsx`, `features/local/*`, `features/github-agents/*`, `workflow-settings-model.ts` | MAP 3.10 |
| U40 | Settings-More B: page=remote, production, env, trust, spend; dialog=pair, add-server, edit-server | Sonnet high, 350k | U17 | `pages/{remote,production,servers,trust,spend}.page.tsx`. The `env` page is the Servers page (B21), with WSL rows in the same recipe on Windows. Status chip › Manage servers opens it (D15). Reuse `remote-model.ts`, `ops-settings.tsx` logic, `servers.tsx`, `dialog-server-v2.tsx`, `project-trust-model.ts`, `spend-limits-model.ts` | MAP 3.10 |
| U41 | Settings-More C: page=keys, notify, a11y, roadmap, updates; state=keys-recording, keys-conflict, updates-downloading, updates-ready, updates-failed | Sonnet high, 300k | U17 | `pages/{shortcuts,notifications,accessibility,roadmap,about}.page.tsx`. The `updates` page is About (B21). Shortcuts lists the commands registry | MAP 3.10 |
| U42 | The board-less pages: Vector everywhere, VectorScope settings, Usage, Subagents (Settings-General page=usage and agents for the drawn parts) | Sonnet high, 350k | U17, U39 | `pages/{everywhere,review,usage,subagents}.page.tsx`, built in Settings-More's layout and recipes exactly (owner ruling 4). Usage: the drawn streak, heatmap and 80% notify match the board, and the undrawn cards (Favorite models, Effort profile, helpers, loading and unavailable states) use the same card recipe. Subagents: the drawn specialists, limits and workflows match; Connected tools becomes a link row to the Connections place. Review page: Enable reviews, Review model, Variant, reached from the Settings-Models review-model row. Everywhere: nav placement per O2. Gate: drawn states pass; undrawn parts pass a recipe audit (values from Settings-More's card, row and switch) | INDEX 6.1; Settings-More `page=hands` lines for the card recipe |

**Stage 3 total: 9.75M across U17-U32 and U34-U42 (25 rows covering 22 boards plus the board-less pages). Research (U33) runs in Stage 5, after Artifacts.**

---

## 5. Stage 4 (Commands) and Stage 5 (new features)

Each row names the backend work and what already exists. Depends on U16 and M3 unless stated otherwise.

| ID | Board (states) | Model, cap | Backend beyond the front end | What exists to build on | Read |
|---|---|---|---|---|---|
| U43 | Commands: state=menu, palette, firstrun, running, cloud; mode=screen, alongside (with running) | Opus high, 500k | **Alongside mode:** a desktop IPC that narrows the Vector window to 1180 and docks it beside the controlled app, then restores it (`desktop/src/main/windows.ts`). The first-run Hands ask is stored once. Grouped "/" menu from the commands registry (no `/agent`, no `/workspace`); ⌘K command rows; `/cloud` and the host chip replace the composer cloud button (`HostedRunButton` hidden under the flag) | Hands (`features/computer/*`, `overlay-page.ts`), `slash-popover.tsx`, `use-composer-commands.tsx`, `DialogRunOnCloudComputer` | PLACES 3; COMPOSER 6 |
| U44 | Plan: state=ready, drafting, running, done, stopped, empty; edit=true (ready) | Opus high, 450k | **Client-side plan model:** plan cards and sub-steps come from plan mode and the todo tool parts. Comments are sent as a follow-up message. "Approve and run" leaves plan mode and sends; "Keep planning" stays. No engine change unless the todo part lacks sub-steps; if so, add an optional `steps` field to the todo tool schema in `packages/engine` (one file plus a test) | `context/plan-mode.tsx`, `session-todo-dock.tsx`, the panels registry | PLACES 1.1-1.2 |
| U45 | Artifacts: view=list, preview, empty; scope=session, project | Opus high, 450k | **Artifact index:** derived on the client from session parts (browser screenshots and pages, research reports, documents and diagrams the agent wrote), with project scope persisted via `Persist.workspace("artifacts")`. Preview uses the existing file viewer and markdown renderer. No engine change | `features/browser-agent/*`, `report-download.ts`, `FileTabContent` | PLACES 1.3 |
| U46 | Simulator: state=driving, control, permission, building, idle, failed, off, noapp; logs=true | Opus high, 650k | **New desktop bridge** `desktop/src/main/simulator.ts`: `xcrun simctl` list, boot, install, launch and screenshot stream; taps and typing through the existing Hands input path mapped into the device rect; build through `xcodebuild` with log streaming; permission gate like Hands. **New engine tool** "simulator" (driving, a new tool-row kind) in `packages/engine`, calling the bridge through the desktop API. The pane shows only on macOS (B16). Verification uses a fake bridge in the scenario; a real-device check is done by the owner | Only strings exist today (INDEX Simulator entry); the Hands permission and overlay patterns | PLACES 1.4; FRAME 12.2-13 |
| U47 | Oncall: view=inbox, rules, sources, setup, empty; request=working, pr, needs, declined; duty=on, off | Opus high, 600k | **Inbox API:** if `core/src/v1/config/everywhere.ts` and the github-agents runs do not already list requests with status, add one read endpoint in the engine's everywhere module that returns requests and runs, plus a `duty` boolean in the everywhere config. Rules and sources reuse the existing config writers | `settings-v2/everywhere.tsx`, `everywhere-model.ts`, `core/test/everywhere/*`, `features/github-agents/*`, `features/cloud/ops/*`; `places/oncall.place.tsx`, the On-call verb | PLACES 2, 5.1 |
| U48 | Walkthrough: step=welcome, 1, 2, 3, 4, replay | Sonnet high, 300k | none. `overlays/walkthrough.overlay.tsx` replaces the spotlight tour under the flag; Help › "Take the tour" first; progress stored in the onboarding store | `spotlight-geometry.ts` (reuse geometry only), `onboarding-progress.ts` | PLACES 4 |
| U49 | Cloud computer pane: Codium view=watch, control | Opus high, 400k | **Embedded live view:** today Watch opens its own window. Expose the watch stream (the URL or view the hosted window loads) to the renderer and render it as `panels/cloud-computer.panel.tsx`, shown only while a cloud run is watchable (D11). Keep the separate window as a fallback | `features/cloud/hosted/*`, `computer-card.tsx`, the desktop hosted window code | MAP 3.5, 6 D11 |
| U33 | Research: view=plan, running, report | Sonnet high, 300k | none (the report opens in the Artifacts pane from U45) | `features/research/*` (`plan-card`, `report-card`, `sources-tab`, `source-viewer`, `research-model.ts`) | MAP 3.9 |

Anything else a board shows that the code lacks is assigned to the unit that owns that board:
- Browser-A's page tabs and filmstrip: U20
- AgentDashboard's messages between agents: U25
- the Codium toast: U32
- the Getting started 2/3 guide: U36
- the Settings Appearance and Browser pages: U37

**Stage 4 and 5 total: 3.65M.**

---

## 6. Stage 6: finishing, tests, flip, PR

| ID | Unit | Model, cap | Depends |
|---|---|---|---|
| U50 | **Sweep.** Run `signature-run` for all 30 boards (about 330 states) and write `build/status/sweep.md`: failing states grouped into at most two fix tickets by area | Sonnet medium, 150k | all of Stages 3-5 |
| U51, U52 | **Fix units.** One for frame, session and panels (Opus high), one for Settings and recipe screens (Sonnet high). Each holds the files of the units it fixes | 300k each | U50 |
| U53 | **Tests.** With the flag defaulted on in the branch: rewrite the specs TESTS 2.9 names (`workspace-global-tabs`, `navigation-update`, `smoke`, `home-update`, `settings-workspace`, `cloud-home-only`, `native-window-chrome`, `prompt-thinking-level`, `branch-chip-style.test`, `computer-dot-style.test`); update the tour targets; keep the hooks, which leaves most of the 52 frame specs as they are; read CI failures with `gh run view --log-failed`, without running anything locally | Sonnet high, 450k | U51, U52 |
| U54 | **Code review.** Opus reviews the `redesign` diff against main by area: the flag-off guarantee (STYLING 10.7, baselines), the one-writer rule, no copy violations, and the safety of the simulator and window IPC | Opus high, 400k | U53 |
| U55 | **Flip, merge, PR.** M4 (merge `origin/main`); set the default of `shell.signature` to true; keep or hide the dev toggle per O4; remove the console doors per O3; update the stale notes in `specs/5-app-map.md` (lines 6, 64, 374, 503); open the PR `redesign` → `main` (or mark the draft ready) with the attribution footer; get CI green | Sonnet high, 250k | U54 |

**Stage 6 total: 1.85M.** The owner does the desktop-only checks by hand on Dec 30 or 31: vibrancy, traffic-light inset, billing window, a real simulator, and Hands alongside.

---

## 7. Collisions and staying mergeable

**PR #189 "Audit bug fixes"** (`origin/audit-bug-fixes`, 119 files, +4,203 / −747 in app, ui and session-ui) overlaps the redesign in these places:
- `pages/session/session-side-panel.tsx` (−370: the browser and preview code moves to a new `pages/session/preview-panel.tsx`, +407)
- `pages/layout-new.tsx` (28 lines), `pages/layout.tsx`, `pages/layout/deep-links.ts`
- `vector-premium.css` (+114), `index.css` (−6), all 18 locale files including `en.ts`
- `settings-v2/` (computer, general, local, memory, providers, usage, vectorscope, project-trust, notifications, everywhere, plus their models)
- `session-permission-dock.tsx`, `terminal-permission-scope.ts`, `project-trust-prompt.tsx`, `prompt-input/submit.ts` (4 lines)
- `context/{terminal,server-sync,mcp,platform,notification}`, `desktop-menu.ts`, `cloud-console.tsx` (85)

How the redesign stays mergeable:
1. **Merge `main` in at stage boundaries, never rebase.**
   - M1: right before U07, so U07 and U15 start from the post-#189 `session-side-panel.tsx` and `layout-new.tsx`. Recommendation to the owner: land #189 by Dec 12.
   - M2: Stage 2 → 3, about Dec 17.
   - M3: Stage 3 → 4/5, about Dec 26.
   - M4: inside U55.

   Each merge is a Sonnet medium unit (100k): resolve conflicts keeping main's legacy changes and the redesign's switch points, then re-check the flag-off baselines. If #189 has not landed by M1, U07 starts anyway: its edits to `layout-new.tsx` are a few `<Show>` blocks, and U15 waits for #189 or builds against today's file and absorbs the split at M2.
2. **Legacy CSS is never edited** (rule 0.3), so `vector-premium.css` and `index.css` cannot conflict.
3. **Legacy files get only small switch points** (1.3, 1.6). The two big files, `layout-new.tsx` and `session-side-panel.tsx`, each have a single owner.
4. **Settings pages are new files.** #189's fixes to `settings-v2/*.tsx` and `*-model.ts` arrive through the models the Signature pages import. U37-U42 read the models after M2.
5. **`en.ts` gets one spread line**, and all Signature copy lives in `signature/i18n/*`.
6. **Other agents' branches:** the codium branch belongs to another agent (never push there), and the tokenomics and benchmark files are never touched. Before M2 and M3, the merge unit lists open PRs (`gh pr list`) and notes any new overlap in its status file.

---

## 8. Decisions

### 8.1 Build defaults (the build takes these; the board wins where it speaks)

- **B1.** The headline is "What should we build?" (owner ruling 1); everything else comes from Chat view=new. The "Get set up" card shows on first run only.
- **B2.** Glass is the Translucent sidebar switch (0 and 50). The accent is fixed at `#9274EC`. `pickers`, `attach` and `active` stay at their defaults until O1 is answered.
- **B3.** Settings is a stage place; `shell=takeover` is not built.
- **B4.** `VxsIcon` is a separate component; CSS is imported statically.
- **B5.** Effort is a five-segment radiogroup in board order, mapped by label and named "Model effort". Its e2e is updated at the flip.
- **B6.** The model picker is a chip popover with a controlled open (⌘', `/model`); the dialog is kept for narrow windows.
- **B7.** The branch and workspace chip ships in prod.
- **B8.** The composer stays visible during permission (Chat view=permission). Shift+Tab is unchanged.
- **B9.** The Codium ring shows only on the Codium provider (`status.plan.left`, one `useCodiumRing`).
- **B10.** "Move to Cloud computer…" uses `DialogRunOnCloudComputer`; the composer cloud button is hidden.
- **B11.** The More list is Agent Dashboard, Coordinated runs\*, MCP, Plugins, Connected tools\*, then a separator and Getting started (\* = conditional). Old lists on older boards are masked (D13).
- **B12.** ⌘⇧E and ⌘⇧L go to the redesign (D14); the old actions become unassigned.
- **B13.** Six verbs, On-call fourth; the rail has the board's four buttons.
- **B14.** Help has "Take the tour". Update shows only while waiting, with the real version (masked).
- **B15.** The header hairline shows after scroll; title max 52%; branch chip 180.
- **B16.** Panels menu: Browser kept; iOS Simulator on macOS only; Cloud computer only while watchable; Sources only after research.
- **B17.** Child sessions show the subagent notice. Compaction step 5 is as drawn, with no sideways scroll.
- **B18.** MAP D2, D3, D5, D6, D7, D9, D11, D12, D15, D16 and D17 stand; D1 is retired.
- **B19.** Terminal position follows SessionTools view=terminal.
- **B20.** The shared Settings nav gains GitHub and Playbooks rows.
- **B21.** Servers = Settings-More `env`, About = `updates` (undrawn parts use the same recipes). Usage and Subagents match their drawn parts. Everywhere and VectorScope settings are built in code.
- **B22.** `/:dir` routes and `pages/layout.tsx` stay as they are until after v2.

### 8.2 For the owner (five; each has a default so no unit waits)

- **O1. Design alternates.** Should `pickers=inside`, `attach=right` and `active=neutral` ship as user choices? **Recommendation: no.** Ship the defaults only ("fewer controls"), which saves about 0.3M tokens and three settings. If yes, U12 and U10 add them behind Settings › Appearance (+0.3M from the reserve).
- **O2. Where Vector everywhere lives.** **Recommendation:** a Settings nav row "Vector everywhere" right after Remote, and On-call `view=sources` links to it. Default: the same.
- **O3. Deploy console code.** **Recommendation:** delete `features/cloud/{cloud-console,cloud-home,cloud-api,cloud-overview,cloud-environment,cloud-handoff,cloud-provider-token}`, `vercel/*`, `supabase/*`, the `/cloud` route and the desktop `cloud-*` console files in a separate commit in U55, keeping `features/cloud/hosted/*` and `ops/*`. This also confirms that hosting and database connections disappear with it (INDEX Q6). Note that #189 still edits `cloud-console.tsx`. Default: Signature has no door to the console, and the code stays until you say so.
- **O4. After the flip.** **Recommendation:** keep `shell.signature` for 2.0.x as the hidden dev command only, so a broken screen can fall back, then remove the legacy frame in 2.0.x. Default: the same.
- **O5. Draft PR for CI.** **Recommendation:** open `redesign` → `main` as a draft at the end of Stage 2 (about Dec 17), so every push runs CI unit and e2e at no token cost. Default: no draft until U55, with CI on push to the branch only.

---

## 9. Schedule, budget and risks

### 9.1 Schedule and weekly totals

| Week (allowance) | Dates | Units | Booked |
|---|---|---|---|
| W1 (about 4.9M left this week) | Dec 9-14 | U01, U02, U03, U04, U13 (1A); U05, U06 (1B); M1; U07; U08 | **3.70M** |
| W2 (10M, resets Dec 15) | Dec 15-21 | U10, U11 (2B); U09, U12, U15 (2C); U14; U16; M2; Stage 3: U17, U18, U23, U19, U20, U24, U37, U38, U27, U25 | **7.60M** |
| W3 (10M, resets Dec 22) | Dec 22-28 | U21, U22, U26, U28, U29, U30, U31, U32, U34, U35, U36, U39, U40, U41, U42; M3; U45, U46, U47, U44 | **8.15M** |
| W4 (10M, resets Dec 29; 3 days) | Dec 29-31 | U43, U48, U49, U33 (Dec 29); U50, U51, U52 (Dec 30); U53, U54, U55 (Dec 30-31) | **3.35M** |
| **Booked** | | 58 units, including 3 merges | **22.80M** |
| **Reserve** | | overruns, O1 = yes, retries | **2.20M** |

Running totals: 3.70M by Dec 14, 11.30M by Dec 21, 19.45M by Dec 28, 22.80M by Dec 31.

By stage: Stage 1 2.45M, Stage 2 4.90M, Stage 3 9.75M, Stages 4-5 3.65M, Stage 6 1.85M, merges M2 and M3 0.20M.

Mix: Opus high 13.15M over 27 units; Sonnet 9.65M over 31 units. No unit runs at xhigh: the pixel gate catches what extra effort would. A unit that fails its gate twice gets one retry at Opus high with the failing composites, never xhigh.

The orchestrator keeps the running total in `build/status/budget.md` (one line per unit: estimate, actual, cumulative).

### 9.2 Risks and mitigations

1. **Overruns** (likeliest: U07, U11, U12, U22, U46). Hard stop at 1.25 times the cap, paid from the reserve. If the cumulative total passes 105% of booked at a week's end, apply 9.3.
2. **Pixel noise.** Same Chrome, same machine, DPR 1. Thresholds are tuned on Chat (U04), with masks for the version and old More lists.
3. **Flag-off regressions.** Legacy CSS is never edited. Baselines are re-checked at U16, at each merge and at U54.
4. **#189 and shared files.** Stage-boundary merges (section 7), the owner chains (1.6), registries, and an append-only `i18n/index.ts`.
5. **Desktop-only behaviour.** Fake bridges for the simulator, hosted watch and Hands alongside; the owner checks by hand in Stage 6.
6. **Local tests crash the owner's app.** CI runs through pushes and the draft PR (O5).
7. **New backend slips** (Simulator, On-call inbox). Both start in W3, and screens pass on fake bridges first.
8. **Settings-More on Sonnet** (44 renders). It is split over U39-U42, and U54 reviews it.
9. **Late owner answers.** Every O-item has a default.

### 9.3 What to cut if the budget runs out (no board is dropped)

Cut in this order, first to last:
1. Shrink U51 and U52 to the states the sweep marks as visibly wrong.
2. Replace U54 with a Sonnet high review (saves about 0.15M).
3. Have Stage 3 Sonnet units self-verify only the default and `state`/`view` values, leaving the other tweak values to the U50 sweep plus one shared fix unit.
4. Reduce the Simulator and Commands backend to what renders every board state (bridge read-only, alongside resize, agent driving through the existing Hands tool), with the full agent tool in 2.0.x.
5. Merge U40 and U41, and U37 and U38 (saves about 0.25M).

Cut last, and never below the gate: the frame (U07-U16) and the Chat, Changes and new-session states. Those are what every user sees first.
