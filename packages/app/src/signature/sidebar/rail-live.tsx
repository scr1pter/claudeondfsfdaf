// The rail's Live button and its popover (FRAME 3.12 item 2, 4.3; Chat 353 and 459-480): every live item, what needs
// you first. It is the popover the header's pill opens, anchored here 8 px into the stage under the header's row, and
// it hands the focus back to this button. The surface and its rows wear the hooks header.css styles for the pill's
// popover (header/live-popover.tsx), so one set of rules draws both; the items are the sidebar's own
// (data/live-items.ts), which also knows reviews and cloud runs.
import {
  VxsPopover,
  VxsPopoverCloseButton,
  VxsPopoverContent,
  VxsPopoverTrigger,
} from "@vectordevai/ui/signature/recipes/popover"
import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
import { showAsk } from "../composer/ask-on-screen"
import type { LiveItem } from "../data/live-items"
import { useFrameContext } from "../frame/frame-context"
import { liveRequests } from "../frame/nav-order"
import { DiamondGlyph } from "./glyphs"
import { passFocus } from "./tree/focus"
import { CloseGlyph, LiveGlyph, RunningMark } from "./tree/glyphs"
import { Keyed } from "./tree/keyed"
import type { Tree } from "./tree/use-tree"

export function RailLive(props: { tree: Tree }) {
  const ctx = useFrameContext()
  const [open, setOpen] = createSignal(false)
  const [button, setButton] = createSignal<HTMLElement>()
  const live = () => props.tree.live.summary()
  // Its session's ask takes the focus once the list has closed, or the list would give it back to its button.
  let picked: string | undefined
  // A dialog opens once the button has the focus back, so that it can return it there.
  let after: (() => void) | undefined
  const pick = (item: LiveItem) => {
    picked = item.review ? item.href : undefined
    after = item.open
    setOpen(false)
    if (item.href) ctx.navigate(item.href)
  }

  // It goes with the last item, also while its list is open: the keyboard goes on to the button beside it.
  onCleanup(() => {
    if (!open() && !button()?.contains(document.activeElement)) return
    const rail = button()?.closest("[data-vxs-sidebar]")
    passFocus(() => rail?.querySelector('[data-rail="search"]'))
  })

  // ⌘⇧L: the header's pill answers where there is one. Settings has no such header.
  createEffect(
    on(
      liveRequests,
      () => {
        if (!document.querySelector('[data-vxs-part="live-pill"]')) setOpen(true)
      },
      { defer: true },
    ),
  )

  return (
    <VxsPopover
      open={open()}
      onOpenChange={setOpen}
      placement="bottom-start"
      gutter={0}
      shift={0}
      flip={false}
      // 8 px right of the rail and 40 px down, where the board draws it over the stage.
      getAnchorRect={() => ({
        x: (button()?.closest("[data-vxs-sidebar]")?.getBoundingClientRect().right ?? 0) + 8,
        y: 40,
        width: 0,
        height: 0,
      })}
    >
      <VxsPopoverTrigger
        ref={setButton}
        data-component="vxs-rail-button"
        data-vxs-rail-button
        data-rail="live"
        aria-label={
          live().needs
            ? ctx.t("vxs.tree.rail.liveNeeds", { count: live().count, needs: live().needs })
            : ctx.t("vxs.tree.rail.live", { count: live().count })
        }
        title={ctx.t("vxs.sidebar.live")}
      >
        <LiveGlyph />
        <Show when={live().needs}>
          <span aria-hidden="true" data-slot="badge">
            <span data-slot="badge-mark" />
            <span data-slot="badge-count">{live().count}</span>
          </span>
        </Show>
      </VxsPopoverTrigger>
      <VxsPopoverContent
        width={320}
        aria-label={ctx.t("vxs.sidebar.live")}
        data-vxs-header-surface
        data-vxs-live-popover
        data-vxs-rail-live
        onCloseAutoFocus={(event: Event) => {
          if (showAsk(picked)) event.preventDefault()
          picked = undefined
          if (after) setTimeout(after)
          after = undefined
        }}
      >
        <div data-vxs-part="live-head">
          <span data-vxs-part="live-title">{ctx.t("vxs.sidebar.live")}</span>
          <span data-vxs-part="live-count">{live().count}</span>
          <span data-vxs-part="header-fill" />
          <VxsPopoverCloseButton
            data-component="vxs-header-control"
            data-vxs-part="live-close"
            aria-label={ctx.t("vxs.tree.rail.liveClose")}
          >
            <CloseGlyph />
          </VxsPopoverCloseButton>
        </div>
        <ul data-vxs-part="live-list">
          <Keyed each={props.tree.live.items()} by={(item) => item.key}>
            {(item) => (
              <li>
                <button
                  type="button"
                  data-component="vxs-header-control"
                  data-focus-ring="inset"
                  data-vxs-part="live-row"
                  data-state={item().state}
                  title={[
                    ctx.t(
                      item().state === "needs" ? "vxs.sidebar.live.status.needs" : "vxs.sidebar.live.status.running",
                    ),
                    item().title,
                    ...(item().time ? [item().time] : []),
                  ].join(" · ")}
                  onClick={() => pick(item())}
                >
                  <span data-vxs-part="live-row-glyph">
                    <Show when={item().state === "needs"} fallback={<RunningMark size={12} />}>
                      <DiamondGlyph />
                    </Show>
                  </span>
                  <span data-vxs-part="live-row-title">{item().title}</span>
                  <Show when={item().review} fallback={<span data-vxs-part="live-row-time">{item().time}</span>}>
                    <span data-vxs-part="live-row-review">{ctx.t("vxs.sidebar.live.review")}</span>
                  </Show>
                </button>
              </li>
            )}
          </Keyed>
        </ul>
      </VxsPopoverContent>
    </VxsPopover>
  )
}
