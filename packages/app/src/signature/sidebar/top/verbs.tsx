// The six verbs (FRAME 3.2, B13): New session, Search, Automations, On-call, Vectorscope, More. A verb whose place is
// on screen is the selected row. Automations and On-call open their place once a screen unit registers it;
// Vectorscope opens today's panel until then. Counts come from data/sidebar-facts.ts and hide when empty.
import { VxsRow } from "@vectordevai/ui/signature/recipes/row"
import { Show } from "solid-js"
import { sidebarFacts } from "../../data/sidebar-facts"
import { signatureSample } from "../../data/sample"
import { useFrameContext } from "../../frame/frame-context"
import { places } from "../../registry/load.glob"
import { parsePlacePath } from "../../registry/places"
import {
  AutomationsGlyph,
  DiamondGlyph,
  NewSessionGlyph,
  OncallGlyph,
  SearchGlyph,
  VectorscopeGlyph,
} from "../glyphs"
import { SidebarMoreMenu } from "../menus/more-menu"

export function SidebarVerbs() {
  const ctx = useFrameContext()
  const keys = (mac: string, other: string) => (ctx.platform.os === "macos" || !ctx.platform.os ? mac : other)
  const onPlace = (id: string) => parsePlacePath(ctx.pathname())?.id === id
  const openPlace = (id: string, fallback?: () => void) => (places.get(id) ? ctx.openPlace(id) : fallback?.())
  const oncall = () => sidebarFacts().oncall
  const oncallWords = () => {
    const state = oncall()
    if (!state) return []
    return [
      ...(state.needs > 0
        ? [ctx.t(state.needs === 1 ? "vxs.sidebar.verb.oncall.needs" : "vxs.sidebar.verb.oncall.needsMany", { count: state.needs })]
        : []),
      ...(state.working > 0 ? [ctx.t("vxs.sidebar.verb.oncall.working", { count: state.working })] : []),
    ]
  }
  const open = () => sidebarFacts().vectorscopeOpen ?? 0

  return (
    <div data-vxs-part="sidebar-verbs">
      <VxsRow
        glyph={<NewSessionGlyph />}
        title={`${ctx.t("vxs.sidebar.verb.newSession")}  ${keys("⌘N", "Ctrl+N")}`}
        onClick={() => ctx.bridge.open.newSession()}
      >
        {ctx.t("vxs.sidebar.verb.newSession")}
      </VxsRow>
      <VxsRow
        glyph={<SearchGlyph />}
        title={`${ctx.t("vxs.sidebar.verb.search")}  ${keys("⌘K", "Ctrl+K")}`}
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
      <Show when={!signatureSample().verbs?.five}>
        <VxsRow
          glyph={<OncallGlyph />}
          aria-label={[ctx.t("vxs.sidebar.verb.oncall"), ...oncallWords()].join(", ")}
          title={[
            ctx.t("vxs.sidebar.verb.oncall"),
            ...oncallWords(),
            ...(oncall()?.until ? [ctx.t("vxs.sidebar.verb.oncall.until", { time: oncall()?.until ?? "" })] : []),
          ].join(" · ")}
          meta={
            <Show when={(oncall()?.needs ?? 0) > 0}>
              <span data-vxs-part="verb-needs">
                <span data-slot="mark">
                  <DiamondGlyph size={10} />
                </span>
                {oncall()?.needs}
              </span>
            </Show>
          }
          selected={onPlace("oncall")}
          onClick={() => openPlace("oncall")}
        >
          {ctx.t("vxs.sidebar.verb.oncall")}
        </VxsRow>
      </Show>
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
        onClick={() => openPlace("vectorscope", ctx.bridge.open.vectorscope)}
      >
        {ctx.t("vxs.sidebar.verb.vectorscope")}
      </VxsRow>
      <SidebarMoreMenu />
    </div>
  )
}
