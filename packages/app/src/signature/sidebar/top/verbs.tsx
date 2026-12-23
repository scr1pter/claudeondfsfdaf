// The six verbs (FRAME 3.2, B13): New session, Search, Automations, On-call, Vectorscope, More. A verb whose place is
// on screen is the selected row. Automations opens its place once a screen unit registers it; Vectorscope opens
// today's panel until then and keeps today's tour anchor. On-call comes after the release, so its row is not drawn
// until its place exists. Counts come from data/sidebar-facts.ts and hide when empty.
import { VxsRow } from "@vectordevai/ui/signature/recipes/row"
import { Show } from "solid-js"
import { sidebarFacts } from "../../data/sidebar-facts"
import { openDoor } from "../../frame/doors"
import { useFrameContext } from "../../frame/frame-context"
import { places } from "../../registry/load.glob"
import { parsePlacePath } from "../../registry/places"
import { AutomationsGlyph, DiamondGlyph, NewSessionGlyph, OncallGlyph, SearchGlyph, VectorscopeGlyph } from "../glyphs"
import { shortcut } from "../keys"
import { SidebarMoreMenu } from "../menus/more-menu"

export function SidebarVerbs() {
  const ctx = useFrameContext()
  const onPlace = (id: string) => parsePlacePath(ctx.pathname())?.id === id
  const oncall = () => sidebarFacts().oncall
  const oncallWords = () => {
    const state = oncall()
    if (!state) return []
    return [
      ...(state.needs > 0
        ? [
            ctx.t(state.needs === 1 ? "vxs.sidebar.verb.oncall.needs" : "vxs.sidebar.verb.oncall.needsMany", {
              count: state.needs,
            }),
          ]
        : []),
      ...(state.working > 0 ? [ctx.t("vxs.sidebar.verb.oncall.working", { count: state.working })] : []),
    ]
  }
  /** How the tooltip ends: on or off, and until when. */
  const oncallHours = () => {
    const state = oncall()
    if (state?.off)
      return ctx.t(state.off === "setup" ? "vxs.sidebar.verb.oncall.setup" : "vxs.sidebar.verb.oncall.off")
    if (state?.until) return ctx.t("vxs.sidebar.verb.oncall.until", { time: state.until })
    if (state?.next) return ctx.t("vxs.sidebar.verb.oncall.offUntil", { time: state.next })
  }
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
        data-tour="tour-search"
        onClick={() => openDoor("search", {}, ctx.bridge.open.find)}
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
        onClick={() => openDoor("automations")}
      >
        {ctx.t("vxs.sidebar.verb.automations")}
      </VxsRow>
      <Show when={places.get("oncall")}>
        <VxsRow
          glyph={<OncallGlyph />}
          aria-label={[ctx.t("vxs.sidebar.verb.oncall"), ...oncallWords()].join(", ")}
          title={[ctx.t("vxs.sidebar.verb.oncall"), ...oncallWords(), oncallHours()].filter(Boolean).join(" · ")}
          meta={
            <Show
              when={(oncall()?.needs ?? 0) > 0}
              fallback={oncall()?.working || oncall()?.next?.replace(/\s?[AP]M$/i, "") || undefined}
            >
              <span data-vxs-part="verb-needs">
                <span data-slot="mark">
                  <DiamondGlyph size={10} />
                </span>
                {oncall()?.needs}
              </span>
            </Show>
          }
          selected={onPlace("oncall")}
          onClick={() => openDoor("oncall")}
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
        data-tour="nav-pull-requests"
        onClick={() => ctx.bridge.open.vectorscope()}
      >
        {ctx.t("vxs.sidebar.verb.vectorscope")}
      </VxsRow>
      <SidebarMoreMenu />
    </div>
  )
}
