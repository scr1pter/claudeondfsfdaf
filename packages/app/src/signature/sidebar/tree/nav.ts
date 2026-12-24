// The order previous and next session or project follow (frame/nav-order.ts): the tree's rows from top to bottom, the
// Live strip's first. The tree gives it while it is drawn. With the sidebar narrowed or hidden, `HiddenNavOrder` does.
import { useFrameContext } from "../../frame/frame-context"
import { provideNavOrder } from "../../frame/nav-order"
import { navRows } from "./live"
import { useTree, type Tree } from "./use-tree"

export function provideTreeOrder(tree: Tree) {
  const ctx = useFrameContext()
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
    hosts()
      .flatMap((host) => host.groups)
      .flatMap((group) => {
        const href = tree.href(group)
        if (!href) return []
        return [{ key: group.key, href, active: ctx.pathname().startsWith(href.slice(0, -"session".length)) }]
      }),
  )
}

/** Draws nothing: the keys work the same without the tree on the screen. */
export function HiddenNavOrder() {
  provideTreeOrder(useTree({ archived: false }))
  return null
}
