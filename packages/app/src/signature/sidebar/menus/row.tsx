// A session row's hover actions and its menu (FRAME 3.8, 3.10; More 277-280 and 405-416): Archive, then "More" with
// Open in new window, Rename, Pin, Mark as unread, Copy session link and Archive. The boards also draw "Move to Cloud
// computer…": it stays out until a session can really move (build/features/commands.md 9, U43C). The actions
// are the session's own (components/session/session-actions.ts), given the row's checkout through SDKProvider. Mounted
// once the pointer or the focus first reaches the row.
import { useParams } from "@solidjs/router"
import { base64Encode } from "@vectordevai/core/util/encode"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { useSessionActions } from "@/components/session/session-actions"
import { SDKProvider } from "@/context/sdk"
import { useFrameContext } from "../../frame/frame-context"
import { ArchiveGlyph, DotsGlyph } from "../tree/glyphs"
import type { Tree } from "../tree/use-tree"

type Props = {
  tree: Tree
  id: string
  title: string
  directory: string
  href?: string
  anchor: () => HTMLElement | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function RowActions(props: Props) {
  return (
    <SDKProvider directory={() => props.directory}>
      <Actions {...props} />
    </SDKProvider>
  )
}

function Actions(props: Props) {
  const ctx = useFrameContext()
  const params = useParams<{ serverKey?: string }>()
  // The row is of the server the app is connected to, whichever server's session is on screen.
  const actions = useSessionActions({
    serverKey: () => (params.serverKey ? base64Encode(props.tree.serverKey()) : undefined),
  })
  return (
    <>
      <button
        type="button"
        data-component="vxs-tree-action"
        aria-label={ctx.t("vxs.tree.row.archive", { title: props.title })}
        title={ctx.t("vxs.tree.row.archive", { title: props.title })}
        onClick={() => void actions.archive(props.id)}
      >
        <ArchiveGlyph />
      </button>
      <VxsMenu
        placement="right-start"
        gutter={-4}
        shift={0}
        flip={false}
        getAnchorRect={() => props.anchor()?.getBoundingClientRect()}
        open={props.open}
        onOpenChange={props.onOpenChange}
      >
        <VxsMenuTrigger
          data-component="vxs-tree-action"
          aria-label={ctx.t("vxs.tree.moreFor", { name: props.title })}
          title={ctx.t("vxs.tree.more")}
        >
          <DotsGlyph />
        </VxsMenuTrigger>
        <VxsMenuContent
          width={240}
          label={ctx.t("vxs.tree.row.options", { title: props.title })}
          data-vxs-sidebar-menu="row"
        >
          <VxsMenuItem
            onSelect={() => {
              if (props.href) window.open(new URL(props.href, location.origin), "_blank", "popup")
            }}
          >
            {ctx.t("vxs.tree.row.window")}
          </VxsMenuItem>
          <VxsMenuItem onSelect={() => actions.rename(props.id)}>{ctx.t("vxs.tree.row.rename")}</VxsMenuItem>
          {/* Pinned is what the tree lists: a session pinned on another route of this server reads Unpin here too. */}
          <VxsMenuItem
            onSelect={() => (props.tree.isPinned(props.id) ? props.tree.unpin(props.id) : actions.togglePin(props.id))}
          >
            {ctx.t(props.tree.isPinned(props.id) ? "vxs.tree.row.unpin" : "vxs.tree.row.pin")}
          </VxsMenuItem>
          <VxsMenuItem
            onSelect={() => (props.tree.isUnread(props.id) ? props.tree.markRead(props.id) : props.tree.markUnread(props.id))}
          >
            {ctx.t(props.tree.isUnread(props.id) ? "vxs.tree.row.markRead" : "vxs.tree.row.markUnread")}
          </VxsMenuItem>
          <VxsMenuItem onSelect={() => void actions.copyLink(props.id)}>{ctx.t("vxs.tree.row.copy")}</VxsMenuItem>
          <VxsMenuSeparator />
          <VxsMenuItem onSelect={() => void actions.archive(props.id)}>{ctx.t("vxs.tree.row.archiveItem")}</VxsMenuItem>
        </VxsMenuContent>
      </VxsMenu>
    </>
  )
}
