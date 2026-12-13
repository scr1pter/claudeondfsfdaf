// The More verb and its menu (FRAME 3.3, B11). Rows come from the More registry (signature/more/*.more.ts); the
// menu opens beside the row, 4 px under its right end, and the row stays pressed while it is open. A More place on
// screen selects the row. Each row keeps today's tour anchor (`data-tour="nav-<id>"`: agent-dashboard, mcp, plugins).
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsRow } from "@vectordevai/ui/signature/recipes/row"
import { createSignal, For, Match, Switch, type JSX } from "solid-js"
import { useFrameContext } from "../../frame/frame-context"
import { moreRows, places } from "../../registry/load.glob"
import type { MoreRowDefinition } from "../../registry/more"
import {
  ConnectedGlyph,
  DashboardGlyph,
  McpGlyph,
  MoreGlyph,
  PluginGlyph,
  ProgressRingGlyph,
  RunsGlyph,
} from "../glyphs"

// The board's own 16 px drawings, by the row's glyph name. A row with a progress share draws the ring instead.
const glyphs: Record<string, () => JSX.Element> = {
  dashboard: DashboardGlyph,
  runs: RunsGlyph,
  mcp: McpGlyph,
  plugin: PluginGlyph,
  connected: ConnectedGlyph,
}

export function SidebarMoreMenu() {
  const ctx = useFrameContext()
  const [open, setOpen] = createSignal(false)
  const onMorePlace = () => places.match(ctx.pathname())?.sidebarSelect === "more"
  const glyph = (row: MoreRowDefinition) => {
    const share = row.progress?.(ctx)
    if (share !== undefined) return <ProgressRingGlyph share={share} />
    return glyphs[row.glyph]?.()
  }

  return (
    <VxsMenu placement="right-start" gutter={-4} shift={0} flip={false} open={open()} onOpenChange={setOpen}>
      <VxsMenuTrigger
        as={VxsRow}
        glyph={<MoreGlyph />}
        title={ctx.t("vxs.sidebar.verb.more")}
        selected={!open() && onMorePlace()}
      >
        {ctx.t("vxs.sidebar.verb.more")}
      </VxsMenuTrigger>
      <VxsMenuContent width={240} label={ctx.t("vxs.sidebar.verb.more")} data-vxs-sidebar-menu="more">
        <For each={moreRows.menu(ctx)}>
          {(entry) => (
            <Switch>
              <Match when={entry.type === "separator"}>
                <VxsMenuSeparator />
              </Match>
              <Match when={entry.type === "row" && entry.row}>
                {(row) => (
                  <VxsMenuItem
                    icon={glyph(row())}
                    meta={row().meta?.(ctx)}
                    title={row().tip?.(ctx) ?? ctx.t(row().label)}
                    selected={places.match(ctx.pathname())?.id === row().id}
                    data-tour={`nav-${row().id}`}
                    onSelect={() => row().open(ctx)}
                  >
                    {ctx.t(row().label)}
                  </VxsMenuItem>
                )}
              </Match>
            </Switch>
          )}
        </For>
      </VxsMenuContent>
    </VxsMenu>
  )
}
