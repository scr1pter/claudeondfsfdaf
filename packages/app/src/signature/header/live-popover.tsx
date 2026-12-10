// The header's Live pill and the Live popover (FRAME 4.2, 4.3). The pill shows while the sidebar is a rail or hidden
// and something is live; ⌘⇧L (liveRequests) opens the popover then. The rail's Live button (U09) can render
// <LivePopover anchor="rail"/> with the same list.
import { useNavigate, useParams } from "@solidjs/router"
import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { legacySessionHref, requireServerKey, sessionHref } from "@/utils/session-route"
import { liveRequests } from "../frame/nav-order"
import { useShellSidebar } from "../frame/stores"
import { CloseCross, NeedsDiamond, RunningRing } from "./glyphs"
import { liveAgo, liveCounts, livePillVisible, useHeaderLive, type LiveItem } from "./live"

export function LivePopover(props: {
  items: readonly LiveItem[]
  anchor: "pill" | "rail"
  onClose: (focusTrigger: boolean) => void
  onOpen: (item: LiveItem) => void
}) {
  const language = useLanguage()
  let root: HTMLDivElement | undefined
  const now = Date.now()

  const onDocument = (event: PointerEvent) => {
    const target = event.target as Element | null
    if (!root || root.contains(target)) return
    if (target?.closest?.("[data-vxs-live-trigger]")) return
    props.onClose(false)
  }
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return
    event.stopPropagation()
    props.onClose(true)
  }
  document.addEventListener("pointerdown", onDocument, true)
  document.addEventListener("keydown", onKey, true)
  onCleanup(() => {
    document.removeEventListener("pointerdown", onDocument, true)
    document.removeEventListener("keydown", onKey, true)
  })

  return (
    <div ref={root} role="dialog" aria-label={language.t("vxs.header.live")} data-vxs-part="live-pop" data-anchor={props.anchor}>
      <div data-vxs-part="live-pop-head">
        <span data-vxs-part="live-pop-title">{language.t("vxs.header.live")}</span>
        <span data-vxs-part="live-pop-count">{props.items.length}</span>
        <span data-vxs-part="flex" />
        <button
          type="button"
          data-vxs-part="live-pop-close"
          aria-label={language.t("vxs.header.live.close")}
          onClick={() => props.onClose(true)}
        >
          <CloseCross />
        </button>
      </div>
      <ul data-vxs-part="live-pop-list">
        <For each={props.items}>
          {(item) => (
            <li>
              <button
                type="button"
                data-vxs-part="live-pop-row"
                data-state={item.state}
                title={item.title}
                onClick={() => {
                  props.onClose(false)
                  props.onOpen(item)
                }}
              >
                <span data-vxs-part="live-pop-glyph">
                  <Show when={item.state === "needs"} fallback={<RunningRing size={12} />}>
                    <NeedsDiamond size={12} />
                  </Show>
                </span>
                <span data-vxs-part="live-pop-name">{item.title}</span>
                <Show
                  when={item.state === "needs"}
                  fallback={<span data-vxs-part="live-pop-time">{liveAgo(item.updated, now)}</span>}
                >
                  <span data-vxs-part="live-pop-review">{language.t("vxs.header.live.review")}</span>
                </Show>
              </button>
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}

/** Opens a live item's session (another project's sessions too). */
export function useOpenLiveItem() {
  const navigate = useNavigate()
  const params = useParams()
  return (item: LiveItem) => {
    if (params.serverKey) return navigate(sessionHref(requireServerKey(params.serverKey), item.id))
    if (item.directory) navigate(legacySessionHref(item.directory, item.id))
  }
}

export function LivePill() {
  const language = useLanguage()
  const sidebar = useShellSidebar()
  const items = useHeaderLive()
  const openItem = useOpenLiveItem()
  const [open, setOpen] = createSignal(false)
  let trigger: HTMLButtonElement | undefined
  const counts = () => liveCounts(items())
  const visible = () => livePillVisible(sidebar.mode(), counts().total)

  createEffect(
    on(
      liveRequests,
      (count) => {
        if (count > 0 && visible()) setOpen(true)
      },
      { defer: true },
    ),
  )
  createEffect(() => {
    if (!visible()) setOpen(false)
  })

  const aria = () =>
    language.t("vxs.header.live.aria", {
      needs: counts().needs,
      verb: language.t(counts().needs === 1 ? "vxs.header.live.needOne" : "vxs.header.live.needMany"),
      running: counts().running,
    })

  return (
    <Show when={visible()}>
      <button
        ref={trigger}
        type="button"
        data-vxs-part="live-pill"
        data-vxs-live-trigger
        aria-expanded={open()}
        aria-label={aria()}
        title={`${language.t("vxs.header.live")}  ⌘⇧L`}
        onClick={() => setOpen((value) => !value)}
      >
        <span data-vxs-part="live-pill-needs">
          <NeedsDiamond size={10} />
        </span>
        {counts().needs}
        <span data-vxs-part="live-pill-dot" aria-hidden="true">
          ·
        </span>
        <span data-vxs-part="live-pill-running">
          <RunningRing size={10} />
        </span>
        {counts().running}
      </button>
      <Show when={open()}>
        <LivePopover
          items={items()}
          anchor="pill"
          onOpen={openItem}
          onClose={(focus) => {
            setOpen(false)
            if (focus) trigger?.focus()
          }}
        />
      </Show>
    </Show>
  )
}
