// The Live strip (FRAME 3.4): what is running or needs you, at most four rows and then "+N more". Hidden while no
// repository is open. ⌘⇧L opens it and puts focus on its first row.
import { useNavigate } from "@solidjs/router"
import { createEffect, createSignal, For, Match, on, Show, Switch } from "solid-js"
import { useLiveItems, type LiveItem } from "../../data/live-items"
import { useFrameContext } from "../../frame/frame-context"
import { liveRequests } from "../../frame/nav-order"
import { ChevronDownGlyph, CloudGlyph, DiamondGlyph, OrbitGlyph, VectorscopeGlyph } from "../glyphs"

// Kept across the sidebar's own remounts (expanded, rail, hidden).
const [open, setOpen] = createSignal(true)

export function SidebarLiveStrip() {
  const ctx = useFrameContext()
  const navigate = useNavigate()
  const live = useLiveItems()
  let list: HTMLUListElement | undefined

  // The gradient line is the one bright thing in the sidebar; where the stage shows the brand gradient itself (New
  // session) the line goes plain.
  const plainEdge = () => /(^|\/)(new-session|session)\/?$/.test(ctx.pathname())
  const status = (item: LiveItem) =>
    ctx.t(item.state === "needs" ? "vxs.sidebar.live.status.needs" : "vxs.sidebar.live.status.running")
  const pick = (item: LiveItem) => {
    if (item.href) navigate(item.href)
  }

  createEffect(
    on(
      liveRequests,
      () => {
        setOpen(true)
        queueMicrotask(() => list?.querySelector<HTMLElement>("button")?.focus())
      },
      { defer: true },
    ),
  )

  return (
    <Show when={live.show()}>
      <section aria-label={ctx.t("vxs.sidebar.live")} data-vxs-part="live">
        <span data-slot="edge" data-plain={plainEdge() ? "" : undefined} aria-hidden="true" />
        <div data-slot="head">
          <span data-slot="title">{ctx.t("vxs.sidebar.live")}</span>
          <span data-slot="count">{live.summary().count}</span>
          <Show when={!open() && live.summary().needs > 0}>
            <span
              data-slot="needs"
              title={
                live.summary().needs === 1
                  ? ctx.t("vxs.sidebar.live.needsOne")
                  : ctx.t("vxs.sidebar.live.needsMany", { count: live.summary().needs })
              }
            >
              <span data-slot="mark">
                <DiamondGlyph size={10} />
              </span>
              {live.summary().needs}
            </span>
          </Show>
          <button
            type="button"
            data-component="vxs-live-toggle"
            aria-label={ctx.t(open() ? "vxs.sidebar.live.collapse" : "vxs.sidebar.live.expand")}
            aria-expanded={open()}
            onClick={() => setOpen((value) => !value)}
          >
            <span data-slot="chevron">
              <ChevronDownGlyph />
            </span>
          </button>
        </div>
        <Show when={open()}>
          <ul ref={list} aria-label={ctx.t("vxs.sidebar.live.items")}>
            <For each={live.summary().shown}>
              {(item) => (
                <li>
                  <button
                    type="button"
                    data-component="vxs-live-row"
                    data-focus-ring="inset"
                    data-state={item.state}
                    data-review={item.review ? "" : undefined}
                    title={[status(item), item.title, ...(item.time ? [item.time] : [])].join(" · ")}
                    onClick={() => pick(item)}
                  >
                    <span data-slot="glyph">
                      <Switch>
                        <Match when={item.state === "needs"}>
                          <DiamondGlyph />
                        </Match>
                        <Match when={item.state === "running"}>
                          <OrbitGlyph />
                        </Match>
                      </Switch>
                    </span>
                    <span data-slot="label">{item.title}</span>
                    <Show when={!item.review}>
                      <span data-slot="meta">
                        <Switch>
                          <Match when={item.kind === "scope"}>
                            <VectorscopeGlyph size={12} />
                          </Match>
                          <Match when={item.kind === "cloud"}>
                            <CloudGlyph />
                          </Match>
                        </Switch>
                        <span>{item.time}</span>
                      </span>
                    </Show>
                  </button>
                  <Show when={item.review}>
                    <button
                      type="button"
                      data-component="vxs-live-review"
                      aria-label={ctx.t("vxs.sidebar.live.reviewItem", { title: item.title })}
                      title={ctx.t("vxs.sidebar.live.reviewTip")}
                      onClick={() => pick(item)}
                    >
                      <span data-slot="pill">{ctx.t("vxs.sidebar.live.review")}</span>
                    </button>
                  </Show>
                </li>
              )}
            </For>
          </ul>
          <Show when={live.summary().more > 0}>
            <button
              type="button"
              data-component="vxs-live-more"
              data-focus-ring="inset"
              title={ctx.t("vxs.sidebar.live.moreTip")}
              onClick={() => ctx.bridge.open.find()}
            >
              {ctx.t("vxs.sidebar.live.more", { count: live.summary().more })}
            </button>
          </Show>
        </Show>
      </section>
    </Show>
  )
}
