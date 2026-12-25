// A session row's hover actions and its menu (FRAME 3.8, 3.10; More 277-280 and 405-416): Archive, then "More" with
// Open in new window, Rename, Pin, Mark as unread, Copy session link and Archive. On an archived row Unarchive takes
// Archive's place and Mark as unread, which such a row does not show, is left out. A helper's row has no Archive:
// archived helpers are listed nowhere, so it could not be found again. The boards also draw "Move to Cloud computer…":
// it stays out until a session can really move (build/features/commands.md 9, U43C). The actions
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
import { createMemo, onMount, Show } from "solid-js"
import { useSessionActions } from "@/components/session/session-actions"
import { SDKProvider } from "@/context/sdk"
import { showToast } from "@/utils/toast"
import { agentOfSession } from "../../data/agent-records"
import { useFrameContext } from "../../frame/frame-context"
import type { VxsKey } from "../../i18n"
import { ArchiveGlyph, DotsGlyph, UnarchiveGlyph } from "../tree/glyphs"
import type { Tree } from "../tree/use-tree"

type Props = {
  tree: Tree
  id: string
  title: string
  directory: string
  href?: string
  /** In the Live strip, whose rows end 5 px before the list's. */
  strip?: boolean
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
  onMount(() => props.tree.know(props.id))
  const agent = () => agentOfSession(props.tree.serverKey(), props.id)
  const archived = createMemo(() => props.tree.isArchived(props.id))
  const busy = () => props.tree.busy(props.id)
  // Another window can archive or unarchive the session while its menu is open here: the menu keeps the action it
  // opened with, so the row under the pointer never turns into its opposite. Doing either twice changes nothing.
  const offered = createMemo<boolean>((last) => (props.open && last !== undefined ? last : archived()))
  const say = (key: VxsKey) => (done: boolean) => {
    if (done) showToast({ variant: "success", title: ctx.t(key) })
  }
  const archive = () =>
    void props.tree.run(props.id, () => actions.archive(props.id).then(say("vxs.tree.row.archived")))
  const unarchive = () =>
    void props.tree.run(props.id, () =>
      actions.unarchive(props.id, props.tree.restorer()).then(say("vxs.tree.row.unarchived")),
    )
  const press = (event: MouseEvent, action: () => void) => {
    if (props.tree.pointed.allows(props.id, event.detail)) action()
  }
  return (
    <>
      {/* Two buttons, not one that changes: a press that begins on one and ends on the other does nothing. */}
      <Show
        when={archived()}
        fallback={
          <Show when={!props.tree.isHelper(props.id)}>
            <button
              type="button"
              data-component="vxs-tree-action"
              aria-disabled={busy() || undefined}
              aria-label={ctx.t("vxs.tree.row.archive", { title: props.title })}
              title={ctx.t("vxs.tree.row.archive", { title: props.title })}
              onClick={(event) => press(event, archive)}
            >
              <ArchiveGlyph />
            </button>
          </Show>
        }
      >
        <button
          type="button"
          data-component="vxs-tree-action"
          aria-disabled={busy() || undefined}
          aria-label={ctx.t("vxs.tree.row.unarchive", { title: props.title })}
          title={ctx.t("vxs.tree.row.unarchive", { title: props.title })}
          onClick={(event) => press(event, unarchive)}
        >
          <UnarchiveGlyph />
        </button>
      </Show>
      <VxsMenu
        placement="right-start"
        gutter={props.strip ? 1 : -4}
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
          <Show when={agent()?.state === "review" && agent()}>
            {(ready) => (
              <>
                <VxsMenuItem aria-haspopup="dialog" onSelect={() => ctx.bridge.open.review(ready().record.id)}>
                  {ctx.t("vxs.header.menu.review")}
                </VxsMenuItem>
                <VxsMenuSeparator />
              </>
            )}
          </Show>
          <VxsMenuItem
            onSelect={() => {
              if (props.href) window.open(new URL(props.href, location.origin), "_blank", "popup")
            }}
          >
            {ctx.t("vxs.tree.row.window")}
          </VxsMenuItem>
          <VxsMenuItem onSelect={() => actions.rename(props.id)}>{ctx.t("vxs.tree.row.rename")}</VxsMenuItem>
          <VxsMenuItem onSelect={() => actions.togglePin(props.id)}>
            {ctx.t(actions.pinned(props.id) ? "vxs.tree.row.unpin" : "vxs.tree.row.pin")}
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
          <VxsMenuItem onSelect={() => void actions.copyLink(props.id, ctx.t("vxs.tree.row.copied"))}>
            {ctx.t("vxs.tree.row.copy")}
          </VxsMenuItem>
          <Show when={offered() || !props.tree.isHelper(props.id)}>
            <VxsMenuSeparator />
            {/* Two rows: one acts once the menu is closed, when `offered` follows the session again. */}
            <Show
              when={offered()}
              fallback={<VxsMenuItem onSelect={archive}>{ctx.t("vxs.tree.row.archiveItem")}</VxsMenuItem>}
            >
              <VxsMenuItem onSelect={unarchive}>{ctx.t("vxs.tree.row.unarchiveItem")}</VxsMenuItem>
            </Show>
          </Show>
        </VxsMenuContent>
      </VxsMenu>
    </>
  )
}
