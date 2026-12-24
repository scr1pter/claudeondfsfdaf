// A host's "+" (FRAME 3.7, 3.10; More 326-332): New session on the host, New workspace (the agent launcher; the board
// has no way into it), Open a folder, Clone from GitHub. Opening a
// folder is the bridge's (NewLayout); cloning runs the way Home's does (components/dialog-clone-github.tsx).
import { VxsMenu, VxsMenuContent, VxsMenuItem, VxsMenuTrigger } from "@vectordevai/ui/signature/recipes/menu"
import { useCloneFromGithub } from "@/components/dialog-clone-github"
import { useServer } from "@/context/server"
import { showToast } from "@/utils/toast"
import { useFrameContext } from "../../frame/frame-context"
import { useShortcuts } from "../keys"
import { PlusGlyph } from "../tree/glyphs"

export function HostAddMenu(props: { host: string; anchor: () => HTMLElement | undefined }) {
  const ctx = useFrameContext()
  const shortcuts = useShortcuts()
  const server = useServer()
  const clone = useCloneFromGithub()
  const label = () => ctx.t("vxs.tree.host.add", { host: props.host })

  return (
    <VxsMenu
      placement="right-start"
      gutter={-4}
      shift={0}
      flip={false}
      getAnchorRect={() => props.anchor()?.getBoundingClientRect()}
    >
      <VxsMenuTrigger data-component="vxs-tree-action" aria-label={label()} title={label()}>
        <PlusGlyph />
      </VxsMenuTrigger>
      <VxsMenuContent
        width={240}
        label={ctx.t("vxs.tree.host.addMenu", { host: props.host })}
        data-vxs-sidebar-menu="host-add"
      >
        {/* A long name is cut off here; its tooltip has the whole of it. */}
        <VxsMenuItem
          title={label()}
          shortcut={shortcuts.keys("newSession") || undefined}
          onSelect={() => ctx.bridge.open.newSession()}
        >
          {label()}
        </VxsMenuItem>
        <VxsMenuItem
          aria-haspopup="dialog"
          shortcut={shortcuts.keys("launcher") || undefined}
          onSelect={() => ctx.bridge.open.launcher()}
        >
          {ctx.t("vxs.tree.add.workspace")}
        </VxsMenuItem>
        <VxsMenuItem aria-haspopup="dialog" onSelect={() => ctx.bridge.open.folder()}>
          {ctx.t("vxs.tree.add.open")}
        </VxsMenuItem>
        <VxsMenuItem
          aria-haspopup="dialog"
          onSelect={() => {
            const conn = server.current
            // Cloning runs on this computer, so it needs the desktop app and a local server; anywhere else the row
            // says so instead of opening a dialog that cannot finish.
            if (conn && clone.available(conn)) return clone.open(conn)
            showToast({ title: ctx.t("vxs.tree.add.clone"), description: ctx.t("vxs.tree.add.cloneUnavailable") })
          }}
        >
          {ctx.t("vxs.tree.add.clone")}
        </VxsMenuItem>
      </VxsMenuContent>
    </VxsMenu>
  )
}
