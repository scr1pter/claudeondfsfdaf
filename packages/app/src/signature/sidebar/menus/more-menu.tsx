// The More verb and its menu (FRAME 3.3, B11). Rows come from the More registry (signature/more/*.more.ts) and their
// meta, tooltip and progress ring from more-details.ts; the menu opens beside the row, 4 px under its right end, and
// the row stays pressed while it is open. A More place on screen selects the row.
import { VxsMenu, VxsMenuItem, VxsMenuSeparator, VxsMenuTrigger } from "@vectordevai/ui/signature/recipes/menu"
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
import { SidebarMenuContent } from "./menu-content"
import { moreDetails } from "./more-details"

// The board's own 16 px drawings, by the row's glyph name. A row with a progress share draws the ring instead.
const glyphs: Record<string, () => JSX.Element> = {
  dashboard: DashboardGlyph,
  runs: RunsGlyph,
  mcp: McpGlyph,
  plugin: PluginGlyph,
  connected: ConnectedGlyph,
}

// Today's hooks, kept on the row that plays the same part (TESTS 2.9): the tour's anchors and the coordinated runs
// entry. Getting started has none here: its anchor stays on the Help button, where today's sidebar has it.
const hooks: Record<string, Record<string, string> | undefined> = {
  "agent-dashboard": { "data-tour": "nav-agent-dashboard" },
  "coordinated-runs": { "data-vector-nav-coordinated-runs": "" },
  mcp: { "data-tour": "nav-mcp" },
  plugins: { "data-tour": "nav-plugins" },
}

export function SidebarMoreMenu() {
  const ctx = useFrameContext()
  const [open, setOpen] = createSignal(false)
  const onMorePlace = () => places.match(ctx.pathname())?.sidebarSelect === "more"
  const glyph = (row: MoreRowDefinition) => {
    const share = moreDetails[row.id]?.progress?.(ctx)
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
      <SidebarMenuContent width={240} label={ctx.t("vxs.sidebar.verb.more")} data-vxs-sidebar-menu="more">
        <For each={moreRows.menu(ctx)}>
          {(entry) => (
            <Switch>
              <Match when={entry.type === "separator"}>
                <VxsMenuSeparator />
              </Match>
              <Match when={entry.type === "row" && entry.row}>
                {(row) => (
                  <VxsMenuItem
                    {...hooks[row().id]}
                    icon={glyph(row())}
                    meta={moreDetails[row().id]?.meta?.(ctx)}
                    title={moreDetails[row().id]?.tip?.(ctx) ?? ctx.t(row().label)}
                    selected={places.match(ctx.pathname())?.id === row().id}
                    onSelect={() => row().open(ctx)}
                  >
                    {ctx.t(row().label)}
                  </VxsMenuItem>
                )}
              </Match>
            </Switch>
          )}
        </For>
      </SidebarMenuContent>
    </VxsMenu>
  )
}
