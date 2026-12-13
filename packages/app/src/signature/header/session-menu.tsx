// The session "…" menu on header row 2 (BLEND 4.2 item 3): today's Share, Rename and Delete plus Pin, Copy link,
// Open in, Transcript view and Archive. Every row calls the shared actions (components/session/session-actions.ts).
import { DropdownMenu } from "@kobalte/core/dropdown-menu"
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
import { For, Show } from "solid-js"
import { useOpenIn } from "@/components/session/session-header"
import type { useSessionActions } from "@/components/session/session-actions"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"

export function SessionMenu(props: { sessionID: string; actions: ReturnType<typeof useSessionActions> }) {
  const language = useLanguage()
  const sdk = useSDK()
  const openIn = useOpenIn(() => sdk().directory)
  const view = () => props.actions.transcriptView()

  return (
    <VxsMenu placement="bottom-end" gutter={4}>
      <VxsMenuTrigger
        as={VxsIconButton}
        name="outline-dots"
        label={language.t("common.moreOptions")}
        title={language.t("common.moreOptions")}
        data-vxs-part="session-menu-trigger"
      />
      {/*
        Each surface is built inside its portal, so it is in the page when the menu moves focus into it: opened by
        key, the first row takes focus and the arrow keys, End and the submenus work.
      */}
      <DropdownMenu.Portal>
        <VxsMenuContent portal={false} width={220} label={language.t("vxs.header.menu.label")} data-vxs-header-surface>
          <VxsMenuItem onSelect={() => void props.actions.share(props.sessionID)}>
            {language.t("vxs.header.menu.share")}
          </VxsMenuItem>
          <VxsMenuItem onSelect={() => props.actions.rename(props.sessionID)}>
            {language.t("vxs.header.rename")}
          </VxsMenuItem>
          <VxsMenuItem onSelect={() => props.actions.togglePin(props.sessionID)}>
            {language.t(props.actions.pinned(props.sessionID) ? "vxs.header.menu.unpin" : "vxs.header.menu.pin")}
          </VxsMenuItem>
          <VxsMenuItem onSelect={() => void props.actions.copyLink(props.sessionID)}>
            {language.t("vxs.header.menu.copyLink")}
          </VxsMenuItem>
          <VxsMenuSub>
            <VxsMenuSubTrigger>{language.t("vxs.header.menu.openIn")}</VxsMenuSubTrigger>
            <DropdownMenu.Portal>
              <VxsMenuSubContent
                portal={false}
                width={200}
                label={language.t("vxs.header.menu.openIn")}
                data-vxs-header-surface
              >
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
                <VxsMenuItem onSelect={() => openIn.copyPath()}>
                  {language.t("session.header.open.copyPath")}
                </VxsMenuItem>
              </VxsMenuSubContent>
            </DropdownMenu.Portal>
          </VxsMenuSub>
          <VxsMenuSub>
            <VxsMenuSubTrigger value={language.t(`vxs.header.menu.transcript.${view()}`)}>
              {language.t("vxs.header.menu.transcript")}
            </VxsMenuSubTrigger>
            <DropdownMenu.Portal>
              <VxsMenuSubContent
                portal={false}
                width={160}
                label={language.t("vxs.header.menu.transcript")}
                data-vxs-header-surface
              >
                <VxsMenuRadioGroup
                  value={view()}
                  onChange={(next) => props.actions.setTranscriptView(next === "verbose" ? "verbose" : "normal")}
                >
                  <VxsMenuRadioItem value="normal">{language.t("vxs.header.menu.transcript.normal")}</VxsMenuRadioItem>
                  <VxsMenuRadioItem value="verbose">
                    {language.t("vxs.header.menu.transcript.verbose")}
                  </VxsMenuRadioItem>
                </VxsMenuRadioGroup>
              </VxsMenuSubContent>
            </DropdownMenu.Portal>
          </VxsMenuSub>
          <VxsMenuSeparator />
          <VxsMenuItem onSelect={() => void props.actions.archive(props.sessionID)}>
            {language.t("vxs.header.menu.archive")}
          </VxsMenuItem>
          <VxsMenuItem danger onSelect={() => props.actions.remove(props.sessionID)}>
            {language.t("vxs.header.menu.delete")}
          </VxsMenuItem>
        </VxsMenuContent>
      </DropdownMenu.Portal>
    </VxsMenu>
  )
}
