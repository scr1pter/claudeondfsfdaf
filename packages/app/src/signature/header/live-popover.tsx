// The header's Live pill and its popover (FRAME 4.2, 4.3). The pill shows only while the sidebar is not expanded and
// something is live; ⌘⇧L (requestLive) opens the popover from it. Every item is listed, needs-you rows first.
// The list is the sidebar's (data/live-items.ts), so the strip, the rail's Live button and this pill show one list.
import {
  VxsPopover,
  VxsPopoverCloseButton,
  VxsPopoverContent,
  VxsPopoverTrigger,
} from "@vectordevai/ui/signature/recipes/popover"
import { useNavigate } from "@solidjs/router"
import { createEffect, createSignal, on, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { showAsk } from "../composer/ask-on-screen"
import { useLiveItems } from "../data/live-items"
import { useFrameContext } from "../frame/frame-context"
import { handToPage } from "../frame/hand-focus"
import { liveRequests } from "../frame/nav-order"
import { useShellSidebar } from "../frame/stores"
import { windowCovered } from "../frame/window-cover"
import { useShortcuts } from "../sidebar/keys"
import { Keyed } from "../sidebar/tree/keyed"
import { liveTip } from "./live-model"

/** The needs-you diamond (FRAME 3.2). */
export function LiveDiamond(props: { size: number }) {
  return (
    <svg width={props.size} height={props.size} viewBox="0 0 12 12" aria-hidden="true">
      <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
    </svg>
  )
}

/** The running ring and dot. `spin` turns the dot (the status chip); the Live rows draw it still. */
export function LiveOrbit(props: { size: number; spin?: boolean }) {
  return (
    <svg width={props.size} height={props.size} viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
      <g
        class={props.spin ? "vxs-orbit" : undefined}
        style={props.spin ? { "transform-origin": "6px 6px", animation: "vxs-orbit 1.6s linear infinite" } : undefined}
      >
        <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
      </g>
    </svg>
  )
}

/** The pill's place in row 1. The Live list is read only while the sidebar is not expanded: its own strip reads it then. */
export function LivePill(props: { anchor: () => HTMLElement | undefined }) {
  const sidebar = useShellSidebar()
  return (
    <Show when={sidebar.mode() !== "expanded" || windowCovered()}>
      <LivePillButton anchor={props.anchor} />
    </Show>
  )
}

function LivePillButton(props: { anchor: () => HTMLElement | undefined }) {
  const ctx = useFrameContext()
  const shortcuts = useShortcuts()
  const language = useLanguage()
  const navigate = useNavigate()
  const live = useLiveItems()
  const [open, setOpen] = createSignal(false)
  // The ask of a session that is on screen takes the focus once the list has closed, or the pill would get it back.
  let picked: string | undefined
  // A dialog opens once the pill has the focus back, so that it can return it there.
  let after: (() => void) | undefined
  const counts = () => live.summary()
  const show = () => live.items().length > 0
  const aria = () =>
    `${language.t("vxs.header.live")}: ${language.t(
      counts().needs === 1 ? "vxs.header.live.needsOne" : "vxs.header.live.needsMany",
      { count: counts().needs },
    )}, ${language.t("vxs.header.live.running", { count: counts().running })}`

  // ⌘⇧L: the sidebar's strip answers while it is expanded; here the pill does.
  createEffect(
    on(
      liveRequests,
      () => {
        if (show()) setOpen(true)
      },
      { defer: true },
    ),
  )

  // The last item took the list with it: the next one must not bring it back by itself.
  createEffect(() => {
    if (!show()) setOpen(false)
  })

  return (
    <Show when={show()}>
      <VxsPopover
        open={open()}
        onOpenChange={setOpen}
        getAnchorRect={() => props.anchor()?.getBoundingClientRect()}
        placement="bottom-end"
        gutter={-4}
        shift={12}
        flip={false}
      >
        <VxsPopoverTrigger
          data-component="vxs-header-control"
          data-vxs-part="live-pill"
          aria-label={aria()}
          title={shortcuts.tip(language.t("vxs.header.live"), "live")}
        >
          <span data-vxs-part="live-glyph" data-state="needs">
            <LiveDiamond size={10} />
          </span>
          {counts().needs}
          <span data-vxs-part="live-dot" aria-hidden="true">
            ·
          </span>
          <span data-vxs-part="live-glyph" data-state="running">
            <LiveOrbit size={10} />
          </span>
          {counts().running}
        </VxsPopoverTrigger>
        <VxsPopoverContent
          width={320}
          aria-label={language.t("vxs.header.live")}
          data-vxs-header-surface
          data-vxs-live-popover
          onCloseAutoFocus={(event: Event) => {
            if (showAsk(picked)) event.preventDefault()
            picked = undefined
            if (after) setTimeout(after)
            after = undefined
          }}
        >
          <div data-vxs-part="live-head">
            <span data-vxs-part="live-title">{language.t("vxs.header.live")}</span>
            <span data-vxs-part="live-count">{live.items().length}</span>
            <span data-vxs-part="header-fill" />
            <VxsPopoverCloseButton
              data-component="vxs-header-control"
              data-vxs-part="live-close"
              aria-label={language.t("vxs.header.live.close")}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
              </svg>
            </VxsPopoverCloseButton>
          </div>
          <ul data-vxs-part="live-list">
            <Keyed each={live.items()} by={(item) => item.key}>
              {(item) => (
                <li>
                  <button
                    type="button"
                    data-component="vxs-header-control"
                    data-focus-ring="inset"
                    data-vxs-part="live-row"
                    data-state={item().state}
                    title={liveTip(
                      { title: item().title, state: item().state, age: item().time },
                      language.t(
                        item().state === "needs" ? "vxs.header.live.status.needs" : "vxs.header.live.status.running",
                      ),
                    )}
                    onClick={() => {
                      const href = item().href
                      picked = item().state === "needs" ? href : undefined
                      after = item().open
                      setOpen(false)
                      if (!href) return
                      // An ask takes the focus by itself (above).
                      if (picked) return navigate(href)
                      // From Settings this list goes with the page it was on.
                      handToPage(() => navigate(href))
                    }}
                  >
                    <span data-vxs-part="live-row-glyph">
                      <Show when={item().state === "needs"} fallback={<LiveOrbit size={12} />}>
                        <LiveDiamond size={12} />
                      </Show>
                    </span>
                    <span data-vxs-part="live-row-title">{item().title}</span>
                    <Show
                      when={item().state === "needs"}
                      fallback={<span data-vxs-part="live-row-time">{item().time}</span>}
                    >
                      <span data-vxs-part="live-row-review">{language.t("vxs.header.live.review")}</span>
                    </Show>
                  </button>
                </li>
              )}
            </Keyed>
          </ul>
        </VxsPopoverContent>
      </VxsPopover>
    </Show>
  )
}
