// A host's "+" (FRAME 3.7, 3.10; More 326-332): New session on the host, Open a folder, Clone from GitHub. Opening a
// folder and cloning run the way Home's do (components/directory-picker.tsx, components/dialog-clone-github.tsx).
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { useCloneFromGithub } from "@/components/dialog-clone-github"
import { useDirectoryPicker } from "@/components/directory-picker"
import { useGlobal } from "@/context/global"
import { ServerConnection, useServer } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { showToast } from "@/utils/toast"
import { useFrameContext } from "../../frame/frame-context"
import { shortcut } from "../keys"
import { PlusGlyph } from "../tree/glyphs"

export function HostAddMenu(props: { host: string; anchor: () => HTMLElement | undefined }) {
  const ctx = useFrameContext()
  const global = useGlobal()
  const server = useServer()
  const tabs = useTabs()
  const pickDirectory = useDirectoryPicker()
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
        <VxsMenuItem shortcut={shortcut(ctx, "⌘N", "Ctrl+N")} onSelect={() => ctx.bridge.open.newSession()}>
          {label()}
        </VxsMenuItem>
        <VxsMenuItem
          aria-haspopup="dialog"
          onSelect={() => {
            const conn = server.current
            if (!conn) return
            pickDirectory({
              server: conn,
              title: ctx.t("vxs.tree.add.open"),
              multiple: true,
              onSelect: (result) => {
                const directories = [result].flat().filter((item): item is string => typeof item === "string")
                if (!directories[0]) return
                const projects = global.ensureServerCtx(conn).projects
                directories.forEach((directory) => projects.open(directory))
                projects.touch(directories[0])
                tabs.newDraft({ server: ServerConnection.key(conn), directory: directories[0] })
              },
            })
          }}
        >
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
