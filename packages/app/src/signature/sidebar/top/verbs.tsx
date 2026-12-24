// The six verbs (FRAME 3.2, B13): New session, Search, Automations, Artifacts, Vectorscope, More. A verb whose place is
// on screen is the selected row. Automations opens its place once a screen unit registers it; Vectorscope opens
// today's panel until then and keeps today's tour anchor. Artifacts stands where the boards draw On-call, which comes
// after the release. Counts come from data/sidebar-facts.ts and hide when empty.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsRow } from "@vectordevai/ui/signature/recipes/row"
import { sidebarFacts } from "../../data/sidebar-facts"
import { openDoor } from "../../frame/doors"
import { useFrameContext } from "../../frame/frame-context"
import { parsePlacePath } from "../../registry/places"
import { AutomationsGlyph, NewSessionGlyph, SearchGlyph, VectorscopeGlyph } from "../glyphs"
import { useShortcuts } from "../keys"
import { SidebarMoreMenu } from "../menus/more-menu"

export function SidebarVerbs() {
  const ctx = useFrameContext()
  const shortcuts = useShortcuts()
  const onPlace = (id: string) => parsePlacePath(ctx.pathname())?.id === id
  const automationsTip = () => {
    const time = sidebarFacts().automationsNext
    if (time) return ctx.t("vxs.sidebar.verb.automations.tip", { time })
    return ctx.t(
      sidebarFacts().automationsPaused ? "vxs.sidebar.verb.automations.pausedTip" : "vxs.sidebar.verb.automations",
    )
  }
  const open = () => sidebarFacts().vectorscopeOpen ?? 0

  return (
    <div data-vxs-part="sidebar-verbs">
      <VxsRow
        glyph={<NewSessionGlyph />}
        title={shortcuts.tip(ctx.t("vxs.sidebar.verb.newSession"), "newSession")}
        onClick={() => ctx.bridge.open.newSession()}
      >
        {ctx.t("vxs.sidebar.verb.newSession")}
      </VxsRow>
      <VxsRow
        glyph={<SearchGlyph />}
        title={shortcuts.tip(ctx.t("vxs.sidebar.verb.search"), "search")}
        selected={onPlace("search")}
        data-tour="tour-search"
        onClick={() => openDoor("search", {}, ctx.bridge.open.find)}
      >
        {ctx.t("vxs.sidebar.verb.search")}
      </VxsRow>
      <VxsRow
        glyph={<AutomationsGlyph />}
        title={automationsTip()}
        meta={
          sidebarFacts().automationsNext ??
          (sidebarFacts().automationsPaused ? ctx.t("vxs.sidebar.verb.automations.paused") : undefined)
        }
        selected={onPlace("automations")}
        onClick={() => openDoor("automations")}
      >
        {ctx.t("vxs.sidebar.verb.automations")}
      </VxsRow>
      <VxsRow
        glyph={<VxsIcon name="artifact" size={16} />}
        title={ctx.t("vxs.artifacts.title")}
        selected={onPlace("artifacts")}
        onClick={() => openDoor("artifacts")}
      >
        {ctx.t("vxs.artifacts.title")}
      </VxsRow>
      <VxsRow
        glyph={<VectorscopeGlyph />}
        title={
          open() > 1
            ? ctx.t("vxs.sidebar.verb.vectorscope.tip", { count: open() })
            : open() === 1
              ? ctx.t("vxs.sidebar.verb.vectorscope.tipOne")
              : ctx.t("vxs.sidebar.verb.vectorscope")
        }
        meta={open() > 0 ? String(open()) : undefined}
        selected={onPlace("vectorscope")}
        data-tour="nav-pull-requests"
        onClick={() => ctx.bridge.open.vectorscope()}
      >
        {ctx.t("vxs.sidebar.verb.vectorscope")}
      </VxsRow>
      <SidebarMoreMenu />
    </div>
  )
}
