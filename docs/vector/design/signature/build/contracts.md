# Contracts: what you plug into

Read from the merged code on `redesign` (commit `aebf41635`, 2026-12-22). Paths are relative to `packages/app/src/signature` unless they start with `packages/`. If this page and the code disagree, the code wins: fix this page in your pull request.

Examples marked **merged** are copied from the code. Examples marked **checked** have no merged twin yet; they were written into the app, passed the typecheck, ran in Chrome where they draw something, and were taken out again.

## 1. The registries

You add a file. `registry/load.glob.ts` finds it by name; you never edit that file. The default export is one definition or a list of them.

| To add | File | Function |
|---|---|---|
| a full-stage screen | `places/<id>.place.tsx` | `definePlace` |
| a side-panel pane | `panels/<id>.panel.tsx` | `definePanel` |
| a More menu row | `more/<id>.more.ts` | `defineMoreRow` |
| commands, shortcuts, "/" rows | `commands/<area>.command.ts` | `defineCommand` |
| a Settings page | `settings/pages/<id>.page.tsx` | `defineSettingsPage` |
| a dialog, drawer or palette | `overlays/<id>.overlay.tsx` | `defineOverlay` |

Rules for all: ids are lower case with `-` or `.`; the same id twice, a shortcut used twice, or a file with no default export **stops the app at start**. Registry tests do not load the real files, so start the app once in Chrome. Labels are copy keys (`VxsKey`), never plain text.

### definePlace (`registry/places.ts`)

```ts
definePlace({ id, title: VxsKey, glyph: string, subtitle?: VxsKey, component: Component<PlaceProps>,
  sidebarSelect: "verb" | "more" | "none", header: "route" | "none", order?: number })
type PlaceProps = { id: string; rest: string }   // rest = what follows /place/<id>/
```

```tsx
// checked: places/example.place.tsx
import { definePlace } from "../registry/places"
import { ExampleScreen } from "../screens/example/example-screen"

export default definePlace({
  id: "example",
  title: "vxs.example.title",
  glyph: "automation",
  component: ExampleScreen,
  sidebarSelect: "verb",
  header: "route",
})
```

- Open it with `ctx.openPlace("example", "rest")`. The address is `/place/example/rest`.
- The sidebar verbs already look for the ids `automations`, `vectorscope` and `search`; the Artifacts row comes with U45, and `openDoor("artifacts")` reaches its place once it is registered. A More row is selected when the place has the same id as the row.
- `header: "route"` draws only glyph, title and subtitle. If the board has a Close button, actions or a hairline on scroll, use `header: "none"` and draw `VxsRouteHeader` yourself. The room beside a rail or over a hidden sidebar, and the Live pill, come with it (`VxsRouteHeaderFrame`, provided once by the outlet): add neither yourself.
- A place opens by its address and on reload too: `places/outlet.tsx` waits for the settings before it sends an unknown place to Home.

### definePanel (`registry/panels.ts`)

```ts
definePanel({ id, label: VxsKey, glyph: string | (() => JSX.Element), shortcut?: string, order: number,
  canOpen(ctx: PanelContext): boolean, render(ctx: PanelContext): JSX.Element })
type PanelContext = FrameContext & { session?: { id: string; directory: string; server?: string } }
```

```tsx
// merged: panels/sources.panel.tsx
export default definePanel({
  id: "sources",
  label: "vxs.panels.sources",
  glyph: "globe",
  order: 90,
  canOpen: (ctx) => !!ctx.session && panelFacts.research,
  render: () => <PanelSlot id="sources" />,
})
```

- `PanelSlot` is only for the five panes today's side panel already has: `review`, `preview`, `context`, `sources`, `codespace`. Never rename those ids. A new pane renders its own component and gets its chip, "+" row, Panels row and shortcut with no other edit.
- Orders in use: 10 Changes, 20 Browser, 80 Context, 90 Sources, 100 Editor. New panes: 30 Plan, 40 Artifacts, 50 iOS Simulator, 60 Cloud computer.
- `width` is how wide the side panel opens when yours is the first pane in it (default 656, Changes 537). It keeps that width while tabs change; once a person drags the handle, theirs wins.
- `badge(ctx)` returns `{ text, dot, orbit, label }` for the chip and the menu row; give a `label` when a screen reader needs words.
- Every pane that can open has the command `panels.open.<id>` (`panelCommand(id)`). `ctx.openPanel(id)` runs it from anywhere and returns false when it cannot open. ⌘K lists a new pane as "Toggle <name>".
- `onCommand(ctx, source)` runs after such a command opened the pane (`source` is undefined from code).

### defineMoreRow (`registry/more.ts`)

```ts
defineMoreRow({ id, label: VxsKey, glyph: string, order: number, sepBefore?: boolean,
  visible(ctx: FrameContext): boolean, open(ctx: FrameContext): void })
```

```ts
// merged: more/plugins.more.ts
export default defineMoreRow({
  id: "plugins",
  label: "vxs.sidebar.more.plugins",
  glyph: "plugin",
  order: 40,
  visible: () => true,
  open: (ctx) => ctx.bridge.open.plugins(),
})
```

All six rows exist. Your screen unit takes its row's file over and changes `open`. The right-hand text, tooltip and progress ring come from `sidebar/menus/more-details.ts`, by row id.

### defineCommand (`registry/commands.ts`)

```ts
defineCommand({ id, title: VxsKey, group: VxsKey, keybind?: string, slash?: { name?: string; group: VxsKey; hint: VxsKey },
  palette?: boolean, when?(ctx): boolean, override?: boolean, run(ctx, source?: "palette" | "keybind" | "slash"): void })
```

```ts
// merged: commands/frame.command.ts (one entry of its list)
defineCommand({
  id: "live.open",
  title: "vxs.frame.command.live",
  group: navigation,
  keybind: "mod+shift+l",
  override: true, // the person's own shortcut (Settings › Shortcuts) still wins
  run: (ctx) => ctx.requestLive(),
}),
```

- `override: true` is needed when an old command uses the same keys. If an old command has the same **id**, the first one registered wins and yours is dropped with a console warning: choose a new id.
- A command with `slash` works in today's "/" list as a plain row. The grouped menu (`commands.slash(ctx)`) is drawn by nothing yet: U43A.

### defineSettingsPage (`registry/settings-pages.ts`)

```tsx
// checked: settings/pages/example.page.tsx
export default defineSettingsPage({
  id: "example",
  label: "vxs.example.title",
  group: "vxs.example.group",
  order: 10,
  glyph: "gear",
  component: ExamplePage,          // Component, no props
  search: [{ section: "vxs.example.title", keywords: ["sample", "demo"] }],
})
```

Nothing draws pages until U17 merges. U17 also supplies the shared parts (title, section, card, row): do not write your own. List every section in `search`; the palette reads it.

### defineOverlay (`registry/overlays.ts`)

```tsx
// checked: overlays/example-dialog.overlay.tsx
import { VxsDialog, VxsDialogBody, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { useFrameContext } from "../frame/frame-context"
import { defineOverlay, type OverlayProps } from "../registry/overlays"

function ExampleDialog(props: OverlayProps<{ name?: string }>) {
  const ctx = useFrameContext()
  return (
    <VxsDialog open onOpenChange={(open) => !open && props.close()} width={520}>
      <VxsDialogHeader title={ctx.t("vxs.example.title")} closeLabel={ctx.t("vxs.example.close")} />
      <VxsDialogBody>{props.name}</VxsDialogBody>
    </VxsDialog>
  )
}

export default defineOverlay({ id: "example-dialog", component: ExampleDialog })
```

Open it with `ctx.overlays.open("example-dialog", { name: "one" })`, close it with `props.close()`. Overlays are exclusive by default: opening one closes the others (`exclusive: false` to stack). A wrong id does nothing except a warning in development.

## 2. The frame: context and bridge

`useFrameContext(): FrameContext` (`frame/frame-context.ts`, type in `registry/context.ts`) works anywhere inside the router. Registry callbacks receive the same object.

```ts
navigate(href)   openPlace(id, rest?)   trigger(commandId)   has(commandId)   pathname()   t(key, params?)
sidebar: { mode(), setMode("expanded" | "rail" | "hidden"), toggle() }
overlays: { open(id, props?), close(id) }
bridge: ShellBridge
platform: { desktop: boolean, os?: "macos" | "windows" | "linux", channel: string }
signature: { on(), set(on) }   requestLive()   cycle("session" | "project", 1 | -1)
```

`useShellBridge(): ShellBridge` (`frame/shell-bridge.tsx`) is what `pages/layout-new.tsx` hands over. You read it; you never edit that page.

```ts
// data (accessors)
parallelRecords  swarmRuns  coordinatedRuns -> { total, running }  workspaceItems  workspaceMode  projectName  macDesktop
update: { pending(), install(), runningAgents() }
repository()  sessionDirectory()  // the task in front, or the one a place covers
workspaces  runs  launcher  conversations  review  gettingStarted  // data and actions; read the types in frame/shell-bridge.tsx
// openers of today's surfaces, all () => void except where noted
open: { home newSession(input?) folder run(id) find launcher coordinatedRuns review(workspaceID) workspace(workspaceID) mainAgent agentMode codeEditor
        agentDashboard vectorscope browser mcp plugins help reportBug gettingStarted tour settings(page?) account }
```

**Doors** (`frame/doors.ts`). One opener for every place and overlay: a registered place wins, then an overlay, else today's surface. The openers in `pages/layout-new.tsx`, Home, the session commands and the Settings callers already ask it (what still does not is listed in [status/u07b.md](status/u07b.md)), so adding your place or overlay file under one of its ids (`PlaceDoor`, `OverlayDoor`) is all it takes to be opened.

```tsx
openDoor("vectorscope", { rest: "pr/2184" }, () => openTodaysPanel()) // a place gets `rest`, an overlay every prop
openDoor("settings", { rest: "usage" }, () => openTodaysDialog()) // today's dialog until settings/pages/usage.page.tsx exists
hasDoor("search")   // would it open something new?
doorOpen("launcher") // is that on screen?
```

- MCP and Plugins open the place `connections` with `rest` `mcp` or `plugins`.
- `walkthrough` gets `{ source: "replay" }` from Help › Take the tour.
- An overlay gets `close()` and what the opener passed; the rest is on `ctx.bridge`.

## 3. Stores and shared data

| Use | From | Gives |
|---|---|---|
| `useSignature()` | `flag.ts` | `() => boolean`. The only way to read the flag |
| `useShellSidebar()` | `frame/stores.tsx` | `mode() width() column() setMode() setWidth() toggle() ready()`; default width 300 |
| `useShellPinned()` | `frame/stores.tsx` | `keys() isPinned(server, session) pin() unpin() move()` |
| `useShellAppearance()` | `frame/stores.tsx` | `translucent() setTranslucent(boolean)` |
| `provideNavOrder(kind, list)`, `liveRequests()` | `frame/nav-order.ts` | previous and next session; the ⌘⇧L request |
| `useLiveItems()` | `data/live-items.ts` | `items() summary() show()` |
| `provideLiveSource(read)` | `data/live-items.ts` | adds rows to Live |
| `sidebarFacts()`, `provideSidebarFacts(read)` | `data/sidebar-facts.ts` | `automationsNext oncall vectorscopeOpen connected runs` |
| `useCodiumRing()` | `data/codium-ring.ts` | `left()` from 0 to 1, or undefined: draw nothing |
| `provideLiveMarks(read)` | `data/live-marks.ts` | by session id: a glyph in Live (`kind`: `hands`) and a second line in Live and the tree (`line2`) |
| `panelFacts` | `session/panel-slots.tsx` | `review`, `research` for `canOpen`; `changes` for the count |
| `useSessionActions()` | `packages/app/src/components/session/session-actions.ts` | share, rename, delete, pin, fork, push |

```ts
// checked
provideSidebarFacts(() => ({ vectorscopeOpen: open() }))
provideLiveSource(() => [{ key: "review-1", title: "Example review", state: "running", kind: "scope", created, updated, href }])
```

A `provide...` call lasts while its component is mounted. A count the sidebar must show while your screen is closed needs a feed: `feeds/<id>.feed.ts`, run once per window while the switch is on.

```ts
export default defineFeed({ id: "automations", run: (ctx) => provideSidebarFacts(() => ({ automationsNext: read() })) })
```

A new saved setting: `persisted(Persist.global("shell.<name>"), createStore(...))`, as in `frame/stores.tsx`. In the web build it is `localStorage["vector.global.dat:shell.<name>"]`.

## 4. Recipes (`@vectordevai/ui/signature/recipes/<name>`)

Use these; do not restyle them from outside. All text is passed in.

| Recipe | Exports and main props |
|---|---|
| button | `VxsButton` `kind: primary accent secondary ghost danger tint`, `size: 28 24 22 20`, `icon` |
| icon-button | `VxsIconButton` `label` (required), `name`, `size: 24 28`, `iconSize`, `tone: default quiet`, `open` |
| chip | `VxsChip` `kind: blend header tool`, `icon`, `chevron`, `open`, `active`, `ui`, `trailing` |
| badge, kbd | `VxsBadge` `tone: neutral accent needs`; `VxsKbd` |
| row | `VxsRow` `glyph`, `meta`, `line2`, `selected`, `emphasis`, `open`, `density: compact default comfortable`, `fade` |
| switch | `VxsSwitch` `label` or `ariaLabel`, plus `checked`, `onChange` |
| segmented | `VxsSegmented` `value`, `onChange`, `aria-label` (required); `VxsSegmentedItem` `value`, `icon` |
| text-field | `VxsTextField` `aria-label` (required), `icon`, `invalid`, `trailing` |
| card | `VxsCard` `variant: outline raised`, `radius: 10 12`, `strong`, `interactive`, `as` |
| menu | `VxsMenu`, `VxsMenuTrigger`, `VxsMenuContent` (`width`, `label`), `VxsMenuItem` (`icon meta shortcut selected inset danger`), `VxsMenuCheckboxItem`, `VxsMenuRadioGroup`, `VxsMenuRadioItem`, `VxsMenuSub`, `VxsMenuSubTrigger` (`value`), `VxsMenuSubContent`, `VxsMenuSeparator`, `VxsMenuHeading` |
| popover | `VxsPopover`, `VxsPopoverTrigger`, `VxsPopoverContent` (`width`, `flush`) |
| dialog | `VxsDialog` (`width`, default 560), `VxsDialogHeader` (`title description closeLabel closeTitle`), `VxsDialogBody`, `VxsDialogFooter`, `VxsScrim` |
| route-header | `VxsRouteHeader` `glyph title subtitle scrolled closeLabel closeTitle onClose windows`; `createScrolledHairline()` |
| empty | `VxsEmpty` `variant: center line dashed`, `glyph title description height` |
| tooltip | `VxsTooltip` `label`, `keys` |
| are-you-sure question | `<VxsDialog alert>` with `VxsDialogHeader` (no `closeLabel`) and the safe button marked `data-vxs-safe`: it has the focus, and Escape must mean the same |
| toast | `showVxsToast({ title, description, variant: card pill, actions, dismissLabel, duration, persistent })`. The frame mounts the one region; today's `showToast` lands in it too, in the same look |

```tsx
// merged: sidebar/footer/help-menu.tsx (shortened)
<VxsMenu placement="top-start" gutter={4}>
  <VxsMenuTrigger as={VxsIconButton} size={28} tone="quiet" label={ctx.t("vxs.sidebar.help")}>
    <HelpGlyph />
  </VxsMenuTrigger>
  <VxsMenuContent width={220} label={ctx.t("vxs.sidebar.help")}>
    <VxsMenuItem onSelect={() => ctx.bridge.open.tour()}>{ctx.t("vxs.sidebar.help.tour")}</VxsMenuItem>
  </VxsMenuContent>
</VxsMenu>
```

Menus and popovers bring their own portal and take the keyboard. Add no `Portal`, and never pass `portal={false}`.

## 5. Look: CSS, tokens, icons

- One CSS file per screen, next to it, with one `@import` line added at the end of `styles.css`. Every selector starts with `html[data-shell="signature"]`. Use `px`, never `rem`.
- **Tokens** are in `packages/ui/src/signature/tokens.css` and `type.css`. The ones you need most: `--vxs-main` stage, `--vxs-raised`, `--vxs-menu`, `--vxs-card`, `--vxs-hairline`, `--vxs-hairline-strong`, `--vxs-text`, `--vxs-text-2`, `--vxs-text-3`, `--vxs-icon`, `--vxs-accent`, `--vxs-accent-text`, `--vxs-running`, `--vxs-needs`, `--vxs-ready`, `--vxs-failed`. Text styles are whole `font` values: `--vxs-type-row`, `-title`, `-body`, `-line2`, `-meta`, `-section`, `-heading`, `-menu`.

```css
html[data-shell="signature"] [data-vxs-screen="example"] [data-part="title"] {
  font: var(--vxs-type-title);
  color: var(--vxs-text);
}
```

- If the board uses a colour that has no token, write the board's literal value once in your own file and say so in the status file.
- **Text 1 px too high?** Old CSS sets `* { text-rendering: geometricPrecision }`. Set `text-rendering: auto` on your screen's root and everything in it, as `header/header.css` does.
- **Icons:** `<VxsIcon name="gear" size={14} />` from `@vectordevai/ui/signature/icon`; names in `icons.ts`. A wrong name throws in development. If the board draws a shape the set lacks, copy its `<svg>` into your own file. No brand marks.
- Dark only. The accent is fixed.

## 6. Copy

```ts
// i18n/example.ts
export const example = {
  "vxs.example.title": "Example",
  "vxs.example.count": "{{count}} open",
}
```

Add one import and one spread line at the end of the lists in `i18n/index.ts`. Read it with `ctx.t("vxs.example.count", { count: 3 })` or `useLanguage().t(...)`. Areas so far: `frame sidebar tree header composer panels`. Use the board's words exactly, except where a rule in HOW-TO.md forbids them.

## 7. Hosts in the session view

- **Header:** nothing to do. Your pane appears by itself.
- **Docks above the composer:** `packages/app/src/pages/session/composer/session-composer-region.tsx`; Signature docks carry `data-vxs-dock=""` and live in `composer/`. Several units add a dock: see the order in units.md.
- **Cards and tool rows in the transcript:** register once from `packages/app/src/pages/session/session-registrations.ts`, one line of your own.
- **Useful hooks:** `[data-vxs-place]`, `[data-vxs-tool="changes"]`, `[data-vxs-part="panel-strip"]`, `[data-vxs-panels-menu]`, `[data-vxs-composer]`, `#review-panel`, `#terminal-panel`. Keep every existing `data-` hook and `id`.

## 8. Gate states and scenarios

A board's states are in `packages/app/e2e/tools/signature-states/<Board>.ts`; the fake data is in `signature-scenarios/<name>.ts`.

```ts
type StatePatch = { route?: "home" | "session" | "new-session" | "/any/path"; scenario?: string; scenarioOptions?: object;
  storage?: Record<string, string>; settings?: object; actions?: Action[]; masks?: Mask[] }
type Action = { do: "click" | "hover" | "wait"; selector } | { do: "press"; key } | { do: "type"; selector; text }
type BoardStates = { board; viewport; defaults; base: StatePatch; tweaks: Record<tweak, Record<value, StatePatch>>; pairs? }
```

```ts
// checked shape: signature-states/Automations.ts
import { SIDEBAR_KEY, type BoardStates } from "./types"

const states: BoardStates = {
  board: "Automations",
  viewport: { width: 1520, height: 900 },
  defaults: { view: "list", glass: "50", accent: "#9274EC" },
  base: {
    route: "session",
    scenario: "automations",
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }) },
    actions: [
      { do: "click", selector: '[data-vxs-part="sidebar-verbs"] button:has-text("Automations")' },
      { do: "wait", selector: '[data-vxs-place="automations"]' },
    ],
  },
  tweaks: { view: { list: {}, create: {}, created: {}, empty: { scenarioOptions: { empty: true } } } },
}
export default states
```

- The window is 1520 x 900, except on Chat and the three Settings-General, -Models and -Account boards: 1360 x 860.
- `defaults` must list every tweak of the board, with the board's own default (from its `data-props`).
- A tweak value that needs a click gets `actions`; they run after those of `base`.

A scenario wraps the base one. It never edits `base.ts`:

```ts
// signature-scenarios/automations.ts
import baseScenario, { type Scenario, type ScenarioOptions } from "./base"

export default function scenario(options: ScenarioOptions & { empty?: boolean } = {}): Scenario {
  const inner = baseScenario(options)
  return {
    ...inner,
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.route(/\/your-endpoint(?:\?|$)/, (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(options.empty ? [] : [{ id: "one" }]) }),
      )
    },
  }
}
```

- The clock is frozen at `NOW` in `base.ts`; write times as `minutes(12)`.
- Facts a web build cannot know (account, verb counts, updates) are seeded through `localStorage["vector.signature.sample.v1"]` (`data/sample.ts`, development builds only). You may add an optional field.
- Desktop features have no bridge in the browser. Put a fake behind your own types file and choose it in the scenario; never call the desktop from a gate.
- Mask only what is not yours and say why in `note`. A mask over your own part is a failed gate.
- In a very small region one icon can exceed 0.5%. Report it, and also report the region of the whole row.
