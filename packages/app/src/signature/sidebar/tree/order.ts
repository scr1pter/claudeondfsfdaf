// The order previous and next session and repository go through (frame/nav-order.ts): the rows as the wide sidebar
// draws them, the Live strip's first. sidebar.tsx provides it, which is there in every mode: these keys matter most
// while the list is a rail or hidden.
import { pathKey } from "@/utils/path-key"
import { projectFolders } from "../../data/live-items"
import { useFrameContext } from "../../frame/frame-context"
import { provideNavOrder } from "../../frame/nav-order"
import { navRows } from "./live"
import type { Tree } from "./use-tree"

export function provideTreeOrder(tree: Tree) {
  const ctx = useFrameContext()
  // A collapsed host's rows are not drawn.
  const hosts = () => tree.shown().filter((host) => host.open)
  provideNavOrder("session", () =>
    navRows(
      tree.strip.rows(),
      hosts().flatMap((host) =>
        tree.view().group === "project"
          ? host.groups
              .filter((group) => group.label || group.expanded)
              .flatMap((group) => tree.list(group, "keys").rows)
          : tree.sections(host.groups.flatMap((group) => group.sessions)).flatMap((section) => section.rows),
      ),
    ),
  )
  // The open repository is the one whose folder or worktree the session works in; no address names it. An agent's own
  // copy is in no list of worktrees, so for that the frame says which repository it came from, also while it does not
  // know that copy's folder.
  const open = () =>
    [ctx.bridge.sessionDirectory(), ctx.bridge.repository()].flatMap((folder) => (folder ? [pathKey(folder)] : []))
  provideNavOrder("project", () => {
    const folders = open()
    return hosts()
      .flatMap((host) => host.groups)
      .flatMap((group) => {
        const href = tree.href(group)
        if (!href || !group.project) return []
        const active = projectFolders(group.project).some((folder) => folders.includes(pathKey(folder)))
        return [{ key: group.key, href, active }]
      })
  })
}
