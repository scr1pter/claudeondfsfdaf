// The sidebar's scroller (FRAME 3.5-3.8): Pinned, then one group per host with its repositories and their session
// rows. The rows and their rules are in model.ts, the data in use-tree.ts. The tree also gives its order to
// frame/nav-order.ts, so previous and next session or project follow what is drawn, the Live strip's rows first.
import { createSignal, For, Show } from "solid-js"
import { useFrameContext } from "../../frame/frame-context"
import { provideNavOrder } from "../../frame/nav-order"
import { HostGroup } from "./host"
import { Keyed } from "./keyed"
import { navRows } from "./live"
import type { Tree } from "./use-tree"

export function SidebarTree(props: { tree: Tree }) {
  const ctx = useFrameContext()
  const tree = props.tree
  const [scrolled, setScrolled] = createSignal(false)

  // A collapsed host's rows are not drawn.
  const hosts = () => tree.shown().filter((host) => host.open)
  provideNavOrder("session", () =>
    navRows(
      tree.strip.rows(),
      hosts().flatMap((host) =>
        tree.view().group === "project"
          ? host.groups.filter((group) => group.label || group.expanded).flatMap((group) => tree.list(group).rows)
          : tree.sections(host.groups.flatMap((group) => group.sessions)).flatMap((section) => section.rows),
      ),
    ),
  )
  provideNavOrder("project", () =>
    hosts().flatMap((host) => host.groups).flatMap((group) => {
      const href = tree.href(group)
      if (!href) return []
      return [{ key: group.key, href, active: ctx.pathname().startsWith(href.slice(0, -"session".length)) }]
    }),
  )

  return (
    <div
      data-vxs-part="sidebar-scroller"
      data-density={tree.view().density}
      data-scrolled={scrolled() ? "" : undefined}
      onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 2)}
    >
      <Show when={tree.pins().length}>
        <div role="group" data-vxs-part="tree-pinned" aria-label={ctx.t("vxs.tree.pinned")}>
          <div data-vxs-part="tree-heading">{ctx.t("vxs.tree.pinned")}</div>
          <For each={tree.pins()}>
            {(pin) => (
              <div data-vxs-part="tree-row" data-vxs-key={pin.id}>
                <button
                  type="button"
                  data-component="vxs-tree-row"
                  data-state="done"
                  data-lines="1"
                  aria-current={pin.selected ? "page" : undefined}
                  aria-label={pin.label}
                  title={pin.tip}
                  onClick={() => {
                    if (pin.href) ctx.navigate(pin.href)
                  }}
                >
                  <span data-slot="glyph" />
                  <span data-slot="body">
                    <span data-slot="line1">
                      <span data-slot="title">{pin.title}</span>
                      <span data-slot="meta">{pin.time}</span>
                    </span>
                  </span>
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Keyed each={tree.shown()} by={(host) => host.key}>
        {(host) => <HostGroup tree={tree} host={host()} />}
      </Keyed>
    </div>
  )
}
