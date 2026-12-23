// A session row's hover actions and its menu (FRAME 3.8, 3.10; More 277-280 and 405-416): Archive, then "More" with
// Open in new window, Rename, Pin, Mark as unread, Move to Cloud computer, Copy session link and Archive; on an archived
// row Unarchive takes Archive's place and Mark as unread, which such a row does not show, is left out. The actions
// are the session's own (components/session/session-actions.ts), given the row's checkout through SDKProvider. Mounted
// once the pointer or the focus first reaches the row.
import { useDialog } from "@vectordevai/ui/context/dialog"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show } from "solid-js"
import { useSessionActions } from "@/components/session/session-actions"
import { SDKProvider } from "@/context/sdk"
import { DialogRunOnCloudComputer, useHostedComputer } from "@/features/cloud/hosted/hosted-composer"
import { useFrameContext } from "../../frame/frame-context"
import { ArchiveGlyph, DotsGlyph, UnarchiveGlyph } from "../tree/glyphs"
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

/** How long a row's button does nothing after its session went into or out of the archive, in ms. */
const SETTLE = 600

export function RowActions(props: Props) {
  return (
    <SDKProvider directory={() => props.directory}>
      <Actions {...props} />
    </SDKProvider>
  )
}

function Actions(props: Props) {
  const ctx = useFrameContext()
  const actions = useSessionActions()
  const computer = useHostedComputer(() => props.id)
  const dialog = useDialog()
  onMount(() => props.tree.know(props.id))
  const archived = () => props.tree.isArchived(props.id)
  // Another window can archive or unarchive the session while its menu is open here: the menu keeps the action it
  // opened with, so the row under the pointer never turns into its opposite. Doing either twice changes nothing.
  const offered = createMemo<boolean>((last) => (props.open && last !== undefined ? last : archived()))
  // The same for the button: right after the change a press was meant for the one that was there.
  const [settling, setSettling] = createSignal(false)
  createEffect(
    on(
      archived,
      () => {
        setSettling(true)
        const timer = setTimeout(() => setSettling(false), SETTLE)
        onCleanup(() => clearTimeout(timer))
      },
      { defer: true },
    ),
  )
  const press = (event: MouseEvent, action: () => void) => {
    // The second click of a double click lands on whatever took the row's place.
    if (event.detail > 1 || settling()) return
    action()
  }
  const unarchive = () => actions.unarchive(props.id, props.tree.restore)
  return (
    <>
      {/* Two buttons, not one that changes: a press that begins on one and ends on the other does nothing. */}
      <Show
        when={archived()}
        fallback={
          <button
            type="button"
            data-component="vxs-tree-action"
            aria-label={ctx.t("vxs.tree.row.archive", { title: props.title })}
            title={ctx.t("vxs.tree.row.archive", { title: props.title })}
            onClick={(event) => press(event, () => void actions.archive(props.id))}
          >
            <ArchiveGlyph />
          </button>
        }
      >
        <button
          type="button"
          data-component="vxs-tree-action"
          aria-label={ctx.t("vxs.tree.row.unarchive", { title: props.title })}
          title={ctx.t("vxs.tree.row.unarchive", { title: props.title })}
          onClick={(event) => press(event, () => void unarchive())}
        >
          <UnarchiveGlyph />
        </button>
      </Show>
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
          <Show when={!offered()}>
            <VxsMenuItem
              onSelect={() =>
                props.tree.isUnread(props.id) ? props.tree.markRead(props.id) : props.tree.markUnread(props.id)
              }
            >
              {ctx.t(props.tree.isUnread(props.id) ? "vxs.tree.row.markRead" : "vxs.tree.row.markUnread")}
            </VxsMenuItem>
          </Show>
          <VxsMenuItem
            aria-haspopup="dialog"
            title={ctx.t("vxs.tree.row.moveTitle")}
            onSelect={() => {
              // Without a cloud computer on the plan there is nothing to move to: the account page offers one.
              if (!computer.shown()) return ctx.bridge.open.account()
              dialog.show(() => <DialogRunOnCloudComputer computer={computer} prompt="" />)
            }}
          >
            {ctx.t("vxs.tree.row.move")}
          </VxsMenuItem>
          <VxsMenuItem onSelect={() => void actions.copyLink(props.id)}>{ctx.t("vxs.tree.row.copy")}</VxsMenuItem>
          <VxsMenuSeparator />
          <VxsMenuItem onSelect={() => void (offered() ? unarchive() : actions.archive(props.id))}>
            {ctx.t(offered() ? "vxs.tree.row.unarchiveItem" : "vxs.tree.row.archiveItem")}
          </VxsMenuItem>
        </VxsMenuContent>
      </VxsMenu>
    </>
  )
}
