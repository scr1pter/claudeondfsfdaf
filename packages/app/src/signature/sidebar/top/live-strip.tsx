// The Live strip (FRAME 3.4, Chat 154-213): what is running or needs you, needs-you first, at most four rows then
// "+N more". Hidden while no repository is open. Collapsing keeps the needs count in the header; ⌘⇧L opens it.
import { For, Show, createEffect, createMemo, createSignal, on } from "solid-js"
import { useFrameContext } from "../../frame/frame-context"
import { liveRequests } from "../../frame/nav-order"
import { places } from "../../registry/load.glob"
import { liveStrip, shortAgo, type LiveItem } from "../../data/live-items"
import { useHasRepository, useLiveItems } from "../../data/use-live-items"
import { ChevronDownGlyph, CloudGlyph, DiamondGlyph, LensGlyph, OrbitGlyph } from "../glyphs"

const OPEN_KEY = "vector.signature.live-open.v1"
const [open, setOpenSignal] = createSignal(globalThis.localStorage?.getItem(OPEN_KEY) !== "0")
const setOpen = (value: boolean) => {
  setOpenSignal(value)
  try {
    globalThis.localStorage?.setItem(OPEN_KEY, value ? "1" : "0")
  } catch {
    // Remembering the collapse is a convenience.
  }
}

/** The New session route draws the gradient tile, so the strip's top edge turns quiet accent there (Chat only). */
const newSessionRoute = (pathname: string) => /\/session\/?$/.test(pathname) || pathname.startsWith("/new-session")

export function LiveStrip() {
  const ctx = useFrameContext()
  const t = ctx.t
  const hasRepository = useHasRepository()
  const items = useLiveItems()
  const strip = createMemo(() => liveStrip(items()))
  let section: HTMLElement | undefined

  createEffect(
    on(liveRequests, (count) => {
      if (!count) return
      setOpen(true)
      queueMicrotask(() => section?.querySelector<HTMLElement>("li button")?.focus())
    }),
  )

  const pick = (item: LiveItem) => {
    if (item.href) ctx.navigate(item.href)
  }
  const status = (item: LiveItem) => (item.state === "needs" ? t("vxs.sidebar.live.needsYou") : t("vxs.sidebar.live.running"))
  const tip = (item: LiveItem) =>
    [status(item), item.title, item.state === "running" ? shortAgo(Date.now() - item.updated) : undefined]
      .filter(Boolean)
      .join(" · ")
  const needsTip = () =>
    strip().needs === 1 ? t("vxs.sidebar.live.needs.one") : t("vxs.sidebar.live.needs.other", { count: strip().needs })

  return (
    <Show when={hasRepository()}>
      <section ref={section} data-vxs-sb="live" aria-label={t("vxs.sidebar.live")}>
        <span data-part="edge" data-accent={newSessionRoute(ctx.pathname()) ? "" : undefined} aria-hidden="true" />
        <div data-part="head">
          <span data-part="title">{t("vxs.sidebar.live")}</span>
          <span data-part="count">{strip().total}</span>
          <Show when={!open() && strip().needs > 0}>
            <span data-part="needs" title={needsTip()}>
              <span data-part="diamond">
                <DiamondGlyph size={10} />
              </span>
              {strip().needs}
            </span>
          </Show>
          <button
            type="button"
            data-component="vxs-sb-live-toggle"
            aria-label={open() ? t("vxs.sidebar.live.collapse") : t("vxs.sidebar.live.expand")}
            aria-expanded={open()}
            data-open={open() ? "" : undefined}
            onClick={() => setOpen(!open())}
          >
            <span data-part="chevron">
              <ChevronDownGlyph />
            </span>
          </button>
        </div>
        <Show when={open()}>
          <ul aria-label={t("vxs.sidebar.live.items")}>
            <For each={strip().rows}>
              {(item) => (
                <li>
                  <button
                    type="button"
                    data-component="vxs-sb-live-row"
                    data-focus-ring="inset"
                    data-state={item.state}
                    data-review={item.state === "needs" ? "" : undefined}
                    title={tip(item)}
                    onClick={() => pick(item)}
                  >
                    <span data-part="glyph">
                      <Show when={item.state === "needs"} fallback={<OrbitGlyph />}>
                        <DiamondGlyph size={12} />
                      </Show>
                    </span>
                    <span data-part="title">{item.title}</span>
                    <Show when={item.state === "running"}>
                      <span data-part="meta">
                        <Show when={item.kind === "scope"}>
                          <LensGlyph size={12} />
                        </Show>
                        <Show when={item.kind === "cloud"}>
                          <CloudGlyph size={12} />
                        </Show>
                        <span>{shortAgo(Date.now() - item.updated)}</span>
                      </span>
                    </Show>
                  </button>
                  <Show when={item.state === "needs"}>
                    <button
                      type="button"
                      data-component="vxs-sb-live-review"
                      aria-label={t("vxs.sidebar.live.review.aria", { title: item.title })}
                      title={t("vxs.sidebar.live.review.tip")}
                      onClick={() => pick(item)}
                    >
                      <span data-part="pill">{t("vxs.sidebar.live.review")}</span>
                    </button>
                  </Show>
                </li>
              )}
            </For>
          </ul>
          <Show when={strip().more > 0}>
            <button
              type="button"
              data-component="vxs-sb-live-more"
              data-focus-ring="inset"
              title={t("vxs.sidebar.live.more.tip")}
              onClick={() => (places.get("search") ? ctx.openPlace("search") : ctx.bridge.open.find())}
            >
              {t("vxs.sidebar.live.more", { count: strip().more })}
            </button>
          </Show>
        </Show>
      </section>
    </Show>
  )
}
