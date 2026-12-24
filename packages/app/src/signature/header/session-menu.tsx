// The session "…" menu on header row 2 (BLEND 4.2 item 3, SessionTools board): today's Share, Rename and Delete plus
// Fork, Push to GitHub, Pin, Copy link, Open in, Transcript view and Archive, or Unarchive while it is archived, and
// Review & merge in an isolated agent's own session. Every row calls the shared actions
// (components/session/session-actions.ts).
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuSeparator,
  VxsMenuSub,
  VxsMenuSubContent,
  VxsMenuSubTrigger,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { useOpenIn } from "@/components/session/session-header"
import type { useSessionActions } from "@/components/session/session-actions"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"
import { useFrameContext } from "../frame/frame-context"
import { returnFocus } from "../places/return-focus"
import { usePushCommands } from "../screens/session-dialogs/push-commands"

export function SessionMenu(props: { sessionID: string; actions: ReturnType<typeof useSessionActions> }) {
  const language = useLanguage()
  const sdk = useSDK()
  const sync = useSync()
  const serverSync = useServerSync()
  const [open, setOpen] = createSignal(false)
  // Kept while the menu is open, as in the sidebar's row menu: another window can change it meanwhile.
  const archived = createMemo<boolean>((last) =>
    open() && last !== undefined ? last : !!sync().session.get(props.sessionID)?.time.archived,
  )
  const openIn = useOpenIn(() => sdk().directory)
  const frame = useFrameContext()
  // The isolated agent this session belongs to, until its work is merged or discarded.
  const workspace = () =>
    frame.bridge
      .parallelRecords()
      .find((record) => record.agentSessionId === props.sessionID && record.mergeState === "none")
  const view = () => props.actions.transcriptView()
  usePushCommands(() => props.actions)
  // Archive and Delete close this session's page, and this menu's button with it: the next page's message box has the
  // keyboard then. Not when the engine refused, or Delete's question was answered with no.
  const leaving = { archived: false, deleted: undefined as string | undefined }
  onCleanup(() => {
    if (leaving.archived || (leaving.deleted && serverSync().session.deleted(leaving.deleted))) returnFocus(null)
  })
  const archive = async () => {
    leaving.archived = true
    leaving.archived = await props.actions.archive(props.sessionID)
  }
  const remove = () => {
    leaving.deleted = props.sessionID
    void props.actions.remove(props.sessionID)
  }

  return (
    <VxsMenu placement="bottom-end" gutter={4} open={open()} onOpenChange={setOpen}>
      <VxsMenuTrigger
        as={VxsIconButton}
        name="outline-dots"
        label={language.t("common.moreOptions")}
        title={language.t("common.moreOptions")}
        data-vxs-part="session-menu-trigger"
      />
      <VxsMenuContent width={220} label={language.t("vxs.header.menu.label")} data-vxs-header-surface>
        <Show when={workspace()}>
          {(record) => (
            <>
              <VxsMenuItem aria-haspopup="dialog" onSelect={() => frame.bridge.open.review(record().id)}>
                {language.t("vxs.header.menu.review")}
              </VxsMenuItem>
              <VxsMenuSeparator />
            </>
          )}
        </Show>
        <VxsMenuItem onSelect={() => void props.actions.share(props.sessionID)}>
          {language.t("vxs.header.menu.share")}
        </VxsMenuItem>
        <VxsMenuItem onSelect={() => void props.actions.fork()}>{language.t("vxs.dialogs.fork.menu")}</VxsMenuItem>
        <Show when={props.actions.canPush()}>
          <VxsMenuItem onSelect={() => void props.actions.pushToGitHub()}>
            {language.t("vxs.dialogs.push.menu")}
          </VxsMenuItem>
        </Show>
        <VxsMenuItem onSelect={() => props.actions.rename(props.sessionID)}>
          {language.t("vxs.header.rename")}
        </VxsMenuItem>
        <VxsMenuItem onSelect={() => props.actions.togglePin(props.sessionID)}>
          {language.t(props.actions.pinned(props.sessionID) ? "vxs.header.menu.unpin" : "vxs.header.menu.pin")}
        </VxsMenuItem>
        <VxsMenuItem
          onSelect={() => void props.actions.copyLink(props.sessionID, language.t("vxs.header.menu.linkCopied"))}
        >
          {language.t("vxs.header.menu.copyLink")}
        </VxsMenuItem>
        <VxsMenuSub>
          <VxsMenuSubTrigger>{language.t("vxs.header.menu.openIn")}</VxsMenuSubTrigger>
          <VxsMenuSubContent width={200} label={language.t("vxs.header.menu.openIn")} data-vxs-header-surface>
            <Show when={openIn.canOpen()}>
              <For each={openIn.options()}>
                {(option) => (
                  <VxsMenuItem
                    selected={openIn.current().id === option.id}
                    disabled={openIn.opening()}
                    onSelect={() => {
                      openIn.selectApp(option.id)
                      openIn.openDir(option.id)
                    }}
                  >
                    {option.label}
                  </VxsMenuItem>
                )}
              </For>
              <VxsMenuSeparator />
            </Show>
            <VxsMenuItem onSelect={() => openIn.copyPath()}>{language.t("session.header.open.copyPath")}</VxsMenuItem>
          </VxsMenuSubContent>
        </VxsMenuSub>
        <VxsMenuSub>
          <VxsMenuSubTrigger value={language.t(`vxs.header.menu.transcript.${view()}`)}>
            {language.t("vxs.header.menu.transcript")}
          </VxsMenuSubTrigger>
          <VxsMenuSubContent width={160} label={language.t("vxs.header.menu.transcript")} data-vxs-header-surface>
            <VxsMenuRadioGroup
              value={view()}
              onChange={(next) => props.actions.setTranscriptView(next === "verbose" ? "verbose" : "normal")}
            >
              {/* The Chat board's lighter check: every mark that board draws is this one. */}
              <VxsMenuRadioItem value="normal" mark="fine">
                {language.t("vxs.header.menu.transcript.normal")}
              </VxsMenuRadioItem>
              <VxsMenuRadioItem value="verbose" mark="fine">
                {language.t("vxs.header.menu.transcript.verbose")}
              </VxsMenuRadioItem>
            </VxsMenuRadioGroup>
          </VxsMenuSubContent>
        </VxsMenuSub>
        <VxsMenuSeparator />
        {/* Two rows: one acts once the menu is closed, when `archived` follows the session again. */}
        <Show
          when={archived()}
          fallback={<VxsMenuItem onSelect={() => void archive()}>{language.t("vxs.header.menu.archive")}</VxsMenuItem>}
        >
          <VxsMenuItem onSelect={() => void props.actions.unarchive(props.sessionID)}>
            {language.t("vxs.tree.row.unarchiveItem")}
          </VxsMenuItem>
        </Show>
        <VxsMenuItem danger onSelect={remove}>
          {language.t("vxs.header.menu.delete")}
        </VxsMenuItem>
      </VxsMenuContent>
    </VxsMenu>
  )
}
