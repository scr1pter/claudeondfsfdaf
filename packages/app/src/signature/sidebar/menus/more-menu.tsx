// The More verb and its menu (FRAME 3.3, MAP 1, More board 129-150). The rows come from the More registry
// (signature/more/*.more.ts); this file draws them: 240 wide, its top on the More row's top and its left edge 252 px
// from the sidebar's (4 px over the row), separators only between visible rows. The More row shows the pressed fill
// while the menu is open and the selected fill while a More place is on screen. Esc closes and returns focus to it.
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { For, Match, Switch, createMemo, createSignal, type JSX } from "solid-js"
import { useFrameContext } from "../../frame/frame-context"
import { moreRows, places } from "../../registry/load.glob"
import type { MoreRowDefinition } from "../../registry/more"
import { MoreGlyph, ProgressRing, moreGlyph } from "../glyphs"
import { moreData, useMoreData, type MoreContext, type MoreRowExtras } from "./more-data"

/** Where the menu sits: its left edge 252 px from the sidebar's left (the row starts at 8), its top on the row's. */
const MENU_LEFT_FROM_ROW = 244

export function MoreVerb() {
  const frame = useFrameContext()
  const data = useMoreData()
  const [open, setOpen] = createSignal(false)
  const ctx = createMemo((): MoreContext => Object.assign(Object.create(frame) as FrameContext, { more: data() }))
  const entries = createMemo(() => moreRows.menu(ctx()))
  const current = createMemo(() => places.match(frame.pathname()))
  const selected = () => current()?.sidebarSelect === "more"
  const label = () => frame.t("vxs.sidebar.verb.more")

  const glyph = (row: MoreRowDefinition): JSX.Element => {
    if (row.glyph === "progress") {
      const setup = moreData(ctx()).setup
      return <ProgressRing percent={(setup.done / Math.max(1, setup.total)) * 100} />
    }
    return moreGlyph(row.glyph)
  }

  return (
    <VxsMenu
      open={open()}
      onOpenChange={setOpen}
      placement="right-start"
      gutter={0}
      flip={false}
      getAnchorRect={(anchor) => {
        const rect = anchor?.getBoundingClientRect()
        if (!rect) return
        return { x: rect.left + MENU_LEFT_FROM_ROW, y: rect.top, width: 0, height: rect.height }
      }}
    >
      <VxsMenuTrigger
        as="button"
        type="button"
        data-component="vxs-sb-verb"
        data-focus-ring="inset"
        data-open={open() ? "" : undefined}
        data-selected={selected() && !open() ? "" : undefined}
        aria-current={selected() ? "page" : undefined}
        title={label()}
      >
        <span data-part="glyph">
          <MoreGlyph />
        </span>
        <span data-part="label">{label()}</span>
      </VxsMenuTrigger>
      <VxsMenuContent width={240} label={label()} data-vxs-sb-menu="more">
        <For each={entries()}>
          {(entry) => (
            <Switch>
              <Match when={entry.type === "separator"}>
                <VxsMenuSeparator />
              </Match>
              <Match when={entry.type === "row" && entry.row}>
                {(row) => {
                  const extras = row() as MoreRowDefinition & MoreRowExtras
                  return (
                    <VxsMenuItem
                      icon={glyph(row())}
                      meta={extras.meta?.(ctx())}
                      selected={current()?.id === row().id}
                      title={extras.tip?.(ctx()) ?? frame.t(row().label)}
                      data-tour={TOUR[row().id]}
                      data-vector-nav-coordinated-runs={row().id === "coordinated-runs" ? "" : undefined}
                      onSelect={() => row().open(ctx())}
                    >
                      {frame.t(row().label)}
                    </VxsMenuItem>
                  )
                }}
              </Match>
            </Switch>
          )}
        </For>
      </VxsMenuContent>
    </VxsMenu>
  )
}

/** Today's tour anchors, kept on the rows that took over their roles (TESTS 2.9). */
const TOUR: Record<string, string | undefined> = {
  "agent-dashboard": "nav-agent-dashboard",
  mcp: "nav-mcp",
  plugins: "nav-plugins",
}

type FrameContext = ReturnType<typeof useFrameContext>
