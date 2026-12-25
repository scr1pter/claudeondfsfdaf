// The Live strip (FRAME 3.4): what is running or needs you, at most four items and then "+N more". Not there while
// nothing is live. ⌘⇧L opens it and puts focus on its first row. A session it draws is drawn here only, with its
// helpers beneath it: which rows those are is the tree's to say (tree/live.ts, `tree.strip`).
import { createEffect, on, onCleanup, Show } from "solid-js"
import { openDoor } from "../../frame/doors"
import { useFrameContext } from "../../frame/frame-context"
import { liveRequests } from "../../frame/nav-order"
import { ChevronDownGlyph, DiamondGlyph } from "../glyphs"
import { passFocus } from "../tree/focus"
import { Keyed } from "../tree/keyed"
import { SessionRow } from "../tree/row"
import type { Tree } from "../tree/use-tree"

export function SidebarLiveStrip(props: { tree: Tree }) {
  const ctx = useFrameContext()
  const live = () => props.tree.live
  const strip = () => props.tree.strip
  let list: HTMLUListElement | undefined

  // The gradient line is the one bright thing in the sidebar; where the stage shows the brand gradient itself (New
  // session) the line goes plain.
  const plainEdge = () => /(^|\/)(new-session|session)\/?$/.test(ctx.pathname())

  createEffect(
    on(
      liveRequests,
      () => {
        strip().setOpen(true)
        queueMicrotask(() => list?.querySelector<HTMLElement>("button")?.focus())
      },
      { defer: true },
    ),
  )

  return (
    <Show when={strip().shown()}>
      <section
        aria-label={ctx.t("vxs.sidebar.live")}
        data-vxs-part="live"
        ref={(section) =>
          onCleanup(() => {
            if (!section.contains(document.activeElement)) return
            const sidebar = section.closest("[data-vxs-sidebar]")
            passFocus(() => sidebar?.querySelector('[data-vxs-part="sidebar-scroller"] button'))
          })
        }
      >
        <span data-slot="edge" data-plain={plainEdge() ? "" : undefined} aria-hidden="true" />
        <div data-slot="head">
          <span data-slot="title">{ctx.t("vxs.sidebar.live")}</span>
          <span data-slot="count">{live().summary().count}</span>
          <Show when={!strip().open() && live().summary().needs > 0}>
            <span
              data-slot="needs"
              title={
                live().summary().needs === 1
                  ? ctx.t("vxs.sidebar.live.needsOne")
                  : ctx.t("vxs.sidebar.live.needsMany", { count: live().summary().needs })
              }
            >
              <span data-slot="mark">
                <DiamondGlyph size={10} />
              </span>
              {live().summary().needs}
            </span>
          </Show>
          <button
            type="button"
            data-component="vxs-live-toggle"
            aria-label={ctx.t(strip().open() ? "vxs.sidebar.live.collapse" : "vxs.sidebar.live.expand")}
            aria-expanded={strip().open()}
            onClick={() => strip().setOpen((value) => !value)}
          >
            <span data-slot="chevron">
              <ChevronDownGlyph />
            </span>
          </button>
        </div>
        <Show when={strip().open()}>
          <ul ref={list} aria-label={ctx.t("vxs.sidebar.live.items")}>
            <Keyed each={strip().rows()} by={(item) => item.key}>
              {(item) => (
                <li>
                  <SessionRow tree={props.tree} row={item().row} strip />
                  <Show when={item().helpers.length}>
                    <ul aria-label={ctx.t("vxs.sidebar.live.helpers", { title: item().row.title })}>
                      <Keyed each={item().helpers} by={(row) => row.id}>
                        {(row) => (
                          <li>
                            <SessionRow tree={props.tree} row={row()} strip />
                          </li>
                        )}
                      </Keyed>
                      <Show when={item().more}>
                        <li>
                          <button
                            type="button"
                            data-component="vxs-live-more"
                            data-focus-ring="inset"
                            data-level="1"
                            title={ctx.t("vxs.sidebar.live.helpersTip", { title: item().row.title })}
                            onClick={() => {
                              const href = item().row.href
                              if (href) ctx.navigate(href)
                            }}
                          >
                            {ctx.t("vxs.sidebar.live.more", { count: item().more })}
                          </button>
                        </li>
                      </Show>
                    </ul>
                  </Show>
                </li>
              )}
            </Keyed>
          </ul>
          <Show when={strip().more()}>
            <button
              type="button"
              data-component="vxs-live-more"
              data-focus-ring="inset"
              title={ctx.t("vxs.sidebar.live.moreTip")}
              onClick={() => openDoor("palette", { scope: "live" }, ctx.bridge.open.find)}
            >
              {ctx.t("vxs.sidebar.live.more", { count: strip().more() })}
            </button>
          </Show>
        </Show>
      </section>
    </Show>
  )
}
