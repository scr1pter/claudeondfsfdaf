// The six verbs (FRAME 3.2, B13): New session, Search, Automations, On-call, Vectorscope, More. A verb whose place is
// on screen takes the selected fill. Meta (next run, counts) comes from verb-meta.ts and hides when empty or 0.
import { Show, createMemo, type JSX } from "solid-js"
import { useFrameContext } from "../../frame/frame-context"
import { places } from "../../registry/load.glob"
import { AutomationsGlyph, DiamondGlyph, LensGlyph, NewSessionGlyph, OncallGlyph, SearchGlyph } from "../glyphs"
import { MoreVerb } from "../menus/more-menu"
import { verbMeta } from "./verb-meta"

function Verb(props: {
  glyph: JSX.Element
  label: string
  title: string
  aria?: string
  meta?: JSX.Element
  selected?: boolean
  onClick: () => void
  /** Today's tour anchor (data-tour), kept for the role this verb took over. */
  tour?: string
  /** Today's Home hook (data-vector-nav-home). */
  home?: boolean
}) {
  return (
    <button
      type="button"
      data-component="vxs-sb-verb"
      data-focus-ring="inset"
      data-selected={props.selected ? "" : undefined}
      data-tour={props.tour}
      data-vector-nav-home={props.home ? "" : undefined}
      aria-current={props.selected ? "page" : undefined}
      aria-label={props.aria}
      title={props.title}
      onClick={() => props.onClick()}
    >
      <span data-part="glyph">{props.glyph}</span>
      <span data-part="label">{props.label}</span>
      <Show when={props.meta}>
        <span data-part="meta">{props.meta}</span>
      </Show>
    </button>
  )
}

export function Verbs() {
  const ctx = useFrameContext()
  const t = ctx.t
  const current = createMemo(() => places.match(ctx.pathname())?.id)
  /** A verb opens its stage place once a screen unit registers it; until then, today's surface when there is one. */
  const open = (id: string, fallback?: () => void) => {
    if (places.get(id) || !fallback) ctx.openPlace(id)
    else fallback()
  }

  const automations = () => verbMeta("automations")
  const oncall = () => verbMeta("oncall")
  const scope = () => verbMeta("vectorscope")

  const oncallTip = () => {
    const value = oncall()
    if (!value) return t("vxs.sidebar.verb.oncall")
    const parts = [t("vxs.sidebar.verb.oncall.tip", { needs: value.needs, working: value.working })]
    if (value.until) parts.push(t("vxs.sidebar.verb.oncall.until", { time: value.until }))
    return parts.join(" · ")
  }

  return (
    <div data-vxs-sb="verbs">
      <Verb
        glyph={<NewSessionGlyph />}
        label={t("vxs.sidebar.verb.newSession")}
        title={`${t("vxs.sidebar.verb.newSession")}  ⌘N`}
        home
        onClick={() => ctx.bridge.open.newSession()}
      />
      <Verb
        glyph={<SearchGlyph />}
        label={t("vxs.sidebar.verb.search")}
        title={`${t("vxs.sidebar.verb.search")}  ⌘K`}
        selected={current() === "search"}
        onClick={() => open("search", () => ctx.bridge.open.find())}
      />
      <Verb
        glyph={<AutomationsGlyph />}
        label={t("vxs.sidebar.verb.automations")}
        title={automations() ? t("vxs.sidebar.verb.automations.tip", { time: automations()! }) : t("vxs.sidebar.verb.automations")}
        meta={automations()}
        selected={current() === "automations"}
        onClick={() => open("automations")}
      />
      <Verb
        glyph={<OncallGlyph />}
        label={t("vxs.sidebar.verb.oncall")}
        title={oncallTip()}
        aria={oncall() ? t("vxs.sidebar.verb.oncall.aria", { needs: oncall()!.needs, working: oncall()!.working }) : undefined}
        meta={
          oncall()?.needs ? (
            <span data-part="needs">
              <span data-part="diamond">
                <DiamondGlyph size={10} />
              </span>
              {oncall()!.needs}
            </span>
          ) : undefined
        }
        selected={current() === "oncall"}
        onClick={() => open("oncall")}
      />
      <Verb
        glyph={<LensGlyph />}
        label={t("vxs.sidebar.verb.vectorscope")}
        title={
          scope()
            ? scope() === 1
              ? t("vxs.sidebar.verb.vectorscope.tip.one")
              : t("vxs.sidebar.verb.vectorscope.tip.other", { count: scope()! })
            : t("vxs.sidebar.verb.vectorscope")
        }
        meta={scope() ? String(scope()) : undefined}
        selected={current() === "vectorscope"}
        tour="nav-pull-requests"
        onClick={() => open("vectorscope", () => ctx.bridge.open.vectorscope())}
      />
      <MoreVerb />
    </div>
  )
}
