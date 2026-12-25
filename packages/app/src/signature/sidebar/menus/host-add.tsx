// A host's "+" (FRAME 3.7, 3.10; More 326-332): New session on the host, New workspace (the agent launcher; the board
// has no way into it), Open a folder, Clone from GitHub. All of them are for the host of the row, whichever one is in
// use or on screen. The session and the folder are the bridge's (NewLayout); cloning runs the way Home's does
// (components/dialog-clone-github.tsx).
import { VxsMenu, VxsMenuContent, VxsMenuItem, VxsMenuTrigger } from "@vectordevai/ui/signature/recipes/menu"
import { Show } from "solid-js"
import { useCloneFromGithub } from "@/components/dialog-clone-github"
import { ServerConnection, useServer } from "@/context/server"
import { showToast } from "@/utils/toast"
import { useFrameContext } from "../../frame/frame-context"
import { useShortcuts } from "../keys"
import { PlusGlyph } from "../tree/glyphs"
import type { TreeHost } from "../tree/use-tree"
import { useLauncherIn } from "./launcher-in"

export function HostAddMenu(props: { host: TreeHost; anchor: () => HTMLElement | undefined }) {
  const ctx = useFrameContext()
  const shortcuts = useShortcuts()
  const server = useServer()
  const clone = useCloneFromGithub()
  const launcherIn = useLauncherIn()
  const label = () => ctx.t("vxs.tree.host.add", { host: props.host.name })
  // The keys work where the task on screen is, so only the row of that host shows them.
  const here = () => {
    const elsewhere = ctx.bridge.elsewhere()
    return elsewhere ? elsewhere.server === props.host.key : props.host.current
  }
  // Agents work on one computer only, whichever server is open.
  const agents = () => {
    const conn = ctx.bridge.launcher.server()
    return conn && ServerConnection.key(conn) === props.host.key
  }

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
        label={ctx.t("vxs.tree.host.addMenu", { host: props.host.name })}
        data-vxs-sidebar-menu="host-add"
      >
        {/* A long name is cut off here; its tooltip has the whole of it. */}
        <VxsMenuItem
          title={label()}
          shortcut={(here() && shortcuts.keys("newSession")) || undefined}
          onSelect={() => ctx.bridge.open.sessionOn(props.host.key)}
        >
          {label()}
        </VxsMenuItem>
        <Show when={agents()}>
          <VxsMenuItem
            aria-haspopup="dialog"
            shortcut={(here() && shortcuts.keys("launcher")) || undefined}
            onSelect={() => {
              if (here()) return ctx.bridge.open.launcher()
              launcherIn(() => ctx.bridge.open.sessionOn(props.host.key))
            }}
          >
            {ctx.t("vxs.tree.add.workspace")}
          </VxsMenuItem>
        </Show>
        <VxsMenuItem aria-haspopup="dialog" onSelect={() => ctx.bridge.open.folder(props.host.key)}>
          {ctx.t("vxs.tree.add.open")}
        </VxsMenuItem>
        <VxsMenuItem
          aria-haspopup="dialog"
          onSelect={() => {
            const conn = server.list.find((item) => ServerConnection.key(item) === props.host.key)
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
