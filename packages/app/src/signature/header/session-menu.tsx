// The session menu, "More options" at the end of row 2 (FRAME 5.4; not shown for child sessions). Rows as the Chat
// board draws them: Share publicly…, Rename, Pin, Copy link, Open in ▸, Transcript view ▸, | Archive, Delete….
// Every row calls components/session/session-actions.ts. Esc closes and returns focus to the trigger (Kobalte).
import { VxsIcon } from "@vectordevai/ui/signature/icon"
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
import { createSignal, For, Show } from "solid-js"
import type { SessionActions, TranscriptView } from "@/components/session/session-actions"
import type { SessionHeaderState } from "@/components/session/use-session-header-state"
import { useLanguage } from "@/context/language"

export function SessionMenu(props: { sessionID: string; actions: SessionActions; state: SessionHeaderState }) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  const apps = () => props.state.open

  return (
    <VxsMenu open={open()} onOpenChange={setOpen} placement="bottom-end" gutter={4}>
      <VxsMenuTrigger
        as="button"
        type="button"
        data-vxs-part="session-menu-trigger"
        aria-label={language.t("vxs.header.menu")}
        title={language.t("vxs.header.menu")}
      >
        <VxsIcon name="outline-dots" size={14} />
      </VxsMenuTrigger>
      <VxsMenuContent width={220} label={language.t("vxs.header.menu.label")}>
        <VxsMenuItem onSelect={() => void props.actions.share(props.sessionID)}>
          {language.t("vxs.header.menu.share")}
        </VxsMenuItem>
        <VxsMenuItem onSelect={() => props.actions.rename(props.sessionID)}>
          {language.t("vxs.header.menu.rename")}
        </VxsMenuItem>
        <VxsMenuItem onSelect={() => props.actions.pin.toggle(props.sessionID)}>
          {language.t(props.actions.pin.isPinned(props.sessionID) ? "vxs.header.menu.unpin" : "vxs.header.menu.pin")}
        </VxsMenuItem>
        <VxsMenuItem onSelect={() => void props.actions.copyLink(props.sessionID)}>
          {language.t("vxs.header.menu.copyLink")}
        </VxsMenuItem>
        <VxsMenuSub>
          <VxsMenuSubTrigger>{language.t("vxs.header.menu.openIn")}</VxsMenuSubTrigger>
          <VxsMenuSubContent width={220}>
            <Show when={apps().canOpen()}>
              <For each={apps().options()}>
                {(app) => (
                  <VxsMenuItem
                    disabled={apps().opening()}
                    onSelect={() => {
                      apps().selectApp(app.id)
                      apps().openDir(app.id)
                    }}
                  >
                    {app.label}
                  </VxsMenuItem>
                )}
              </For>
              <VxsMenuSeparator />
            </Show>
            <VxsMenuItem onSelect={() => apps().copyPath()}>{language.t("vxs.header.menu.copyPath")}</VxsMenuItem>
          </VxsMenuSubContent>
        </VxsMenuSub>
        <VxsMenuSub>
          <VxsMenuSubTrigger
            value={language.t(
              props.actions.transcriptView() === "verbose" ? "vxs.header.menu.verbose" : "vxs.header.menu.normal",
            )}
          >
            {language.t("vxs.header.menu.transcript")}
          </VxsMenuSubTrigger>
          <VxsMenuSubContent width={180}>
            <VxsMenuRadioGroup
              value={props.actions.transcriptView()}
              onChange={(value) => props.actions.setTranscriptView(value as TranscriptView)}
            >
              <VxsMenuRadioItem value="normal">{language.t("vxs.header.menu.normal")}</VxsMenuRadioItem>
              <VxsMenuRadioItem value="verbose">{language.t("vxs.header.menu.verbose")}</VxsMenuRadioItem>
            </VxsMenuRadioGroup>
          </VxsMenuSubContent>
        </VxsMenuSub>
        <VxsMenuSeparator />
        <VxsMenuItem onSelect={() => void props.actions.archive(props.sessionID)}>
          {language.t("vxs.header.menu.archive")}
        </VxsMenuItem>
        <VxsMenuItem danger onSelect={() => props.actions.remove(props.sessionID)}>
          {language.t("vxs.header.menu.delete")}
        </VxsMenuItem>
      </VxsMenuContent>
    </VxsMenu>
  )
}
