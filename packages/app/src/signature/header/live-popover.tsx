// The header's Live pill and its popover (FRAME 4.2, 4.3). The pill shows only while the sidebar is not expanded and
// something is live; ⌘⇧L (requestLive) opens the popover from it. Every item is listed, needs-you rows first.
import { Popover } from "@kobalte/core/popover"
import {
  VxsPopover,
  VxsPopoverCloseButton,
  VxsPopoverContent,
  VxsPopoverTrigger,
} from "@vectordevai/ui/signature/recipes/popover"
import { createEffect, createMemo, For, on, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { liveRequests } from "../frame/nav-order"
import { useShellSidebar } from "../frame/stores"
import { useHeaderLive } from "./live"
import { liveCounts, liveTip } from "./live-model"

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

export function LivePill(props: { anchor: () => HTMLElement | undefined }) {
  const language = useLanguage()
  const sidebar = useShellSidebar()
  const live = useHeaderLive()
  const [state, setState] = createStore({ open: false, pointer: false })
  const counts = createMemo(() => liveCounts(live.items()))
  const show = () => sidebar.mode() !== "expanded" && live.items().length > 0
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
        if (show()) setState({ open: true, pointer: false })
      },
      { defer: true },
    ),
  )

  return (
    <Show when={show()}>
      <VxsPopover
        open={state.open}
        onOpenChange={(open) => setState("open", open)}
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
          title={`${language.t("vxs.header.live")}  ⌘⇧L`}
          onPointerDown={() => setState("pointer", true)}
          onKeyDown={() => setState("pointer", false)}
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
        {/* The content is built inside the portal, so it is in the page when the popover moves focus into it. */}
        <Popover.Portal>
          <VxsPopoverContent
            portal={false}
            width={320}
            aria-label={language.t("vxs.header.live")}
            data-vxs-header-surface
            data-vxs-live-popover
            // Opened with the pointer, the dialog itself takes focus: no ring shows on Close until Tab is pressed.
            onOpenAutoFocus={(event: Event) => {
              if (!state.pointer) return
              event.preventDefault()
              if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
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
              <For each={live.items()}>
                {(item) => (
                  <li>
                    <button
                      type="button"
                      data-component="vxs-header-control"
                      data-focus-ring="inset"
                      data-vxs-part="live-row"
                      data-state={item.state}
                      title={liveTip(
                        item,
                        language.t(
                          item.state === "needs" ? "vxs.header.live.status.needs" : "vxs.header.live.status.running",
                        ),
                      )}
                      onClick={() => {
                        setState("open", false)
                        live.open(item)
                      }}
                    >
                      <span data-vxs-part="live-row-glyph">
                        <Show when={item.state === "needs"} fallback={<LiveOrbit size={12} />}>
                          <LiveDiamond size={12} />
                        </Show>
                      </span>
                      <span data-vxs-part="live-row-title">{item.title}</span>
                      <Show
                        when={item.state === "needs"}
                        fallback={<span data-vxs-part="live-row-time">{item.age}</span>}
                      >
                        <span data-vxs-part="live-row-review">{language.t("vxs.header.live.review")}</span>
                      </Show>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </VxsPopoverContent>
        </Popover.Portal>
      </VxsPopover>
    </Show>
  )
}
