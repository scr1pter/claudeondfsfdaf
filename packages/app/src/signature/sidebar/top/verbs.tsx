// The six verbs (FRAME 3.2, B13): New session, Search, Automations, Artifacts, Vectorscope, More. A verb whose place is
// on screen is the selected row. Automations opens its place once a screen unit registers it; Vectorscope opens
// today's panel until then and keeps today's tour anchor. Artifacts stands where the boards draw On-call, which comes
// after the release. Counts come from data/sidebar-facts.ts and hide when empty.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsRow } from "@vectordevai/ui/signature/recipes/row"
import { sidebarFacts } from "../../data/sidebar-facts"
import { useFrameContext } from "../../frame/frame-context"
import { places } from "../../registry/load.glob"
import { parsePlacePath } from "../../registry/places"
import {
  AutomationsGlyph,
  NewSessionGlyph,
  SearchGlyph,
  VectorscopeGlyph,
} from "../glyphs"
import { shortcut } from "../keys"
import { SidebarMoreMenu } from "../menus/more-menu"

export function SidebarVerbs() {
  const ctx = useFrameContext()
  const onPlace = (id: string) => parsePlacePath(ctx.pathname())?.id === id
  const openPlace = (id: string, fallback?: () => void) => (places.get(id) ? ctx.openPlace(id) : fallback?.())
  const open = () => sidebarFacts().vectorscopeOpen ?? 0

  return (
    <div data-vxs-part="sidebar-verbs">
      <VxsRow
        glyph={<NewSessionGlyph />}
        title={`${ctx.t("vxs.sidebar.verb.newSession")}  ${shortcut(ctx, "⌘N", "Ctrl+N")}`}
        onClick={() => ctx.bridge.open.newSession()}
      >
        {ctx.t("vxs.sidebar.verb.newSession")}
      </VxsRow>
      <VxsRow
        glyph={<SearchGlyph />}
        title={`${ctx.t("vxs.sidebar.verb.search")}  ${shortcut(ctx, "⌘K", "Ctrl+K")}`}
        selected={onPlace("search")}
        onClick={() => openPlace("search", ctx.bridge.open.find)}
      >
        {ctx.t("vxs.sidebar.verb.search")}
      </VxsRow>
      <VxsRow
        glyph={<AutomationsGlyph />}
        title={
          sidebarFacts().automationsNext
            ? ctx.t("vxs.sidebar.verb.automations.tip", { time: sidebarFacts().automationsNext ?? "" })
            : ctx.t("vxs.sidebar.verb.automations")
        }
        meta={sidebarFacts().automationsNext}
        selected={onPlace("automations")}
        onClick={() => openPlace("automations")}
      >
        {ctx.t("vxs.sidebar.verb.automations")}
      </VxsRow>
      <VxsRow
        glyph={<VxsIcon name="artifact" size={16} />}
        title={ctx.t("vxs.artifacts.title")}
        selected={onPlace("artifacts")}
        onClick={() => openPlace("artifacts")}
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
        onClick={() => openPlace("vectorscope", ctx.bridge.open.vectorscope)}
      >
        {ctx.t("vxs.sidebar.verb.vectorscope")}
      </VxsRow>
      <SidebarMoreMenu />
    </div>
  )
}
