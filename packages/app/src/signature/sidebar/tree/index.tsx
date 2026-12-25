// The sidebar's scroller (FRAME 3.5-3.8): Pinned, then one group per host with its repositories and their session
// rows. The rows and their rules are in model.ts, the data in use-tree.ts, the order previous and next follow in order.ts.
import { createSignal, Show } from "solid-js"
import { useFrameContext } from "../../frame/frame-context"
import { HostGroup } from "./host"
import { Keyed } from "./keyed"
import type { Tree } from "./use-tree"

export function SidebarTree(props: { tree: Tree }) {
  const ctx = useFrameContext()
  const tree = props.tree
  const [scrolled, setScrolled] = createSignal(false)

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
          <Keyed each={tree.pins()} by={(pin) => pin.id}>
            {(pin) => (
              <div data-vxs-part="tree-row" data-vxs-key={pin().id}>
                <button
                  type="button"
                  data-component="vxs-tree-row"
                  data-state="done"
                  data-lines="1"
                  aria-current={pin().selected ? "page" : undefined}
                  aria-label={pin().label}
                  title={pin().tip}
                  onClick={() => {
                    const href = pin().href
                    if (href) ctx.navigate(href)
                  }}
                >
                  <span data-slot="glyph" />
                  <span data-slot="body">
                    <span data-slot="line1">
                      <span data-slot="title">{pin().title}</span>
                      <span data-slot="meta">{pin().time}</span>
                    </span>
                  </span>
                </button>
              </div>
            )}
          </Keyed>
        </div>
      </Show>
      <Keyed each={tree.shown()} by={(host) => host.key}>
        {(host) => <HostGroup tree={tree} host={host()} />}
      </Keyed>
    </div>
  )
}
