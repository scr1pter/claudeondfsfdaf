// The Panels button and menu after Terminal (FRAME 4.6, Simulator 299-328, More board). Rows come from the panels
// registry (registry/panels.ts, files in signature/panels/): the "beside the chat" panes first, a separator before
// the panes ordered 100 and up (Context), then Hide or Show side panel. The button shows only when the registry
// offers a pane besides the three direct buttons (Tasks, Changes, Terminal): the Chat board draws no Panels button,
// the Simulator and More boards draw it once there are more panes (owner items 4 and 5, FRAME 14).
import { VxsIcon, type VxsIconProps } from "@vectordevai/ui/signature/icon"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuHeading,
  VxsMenuItem,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { createMemo, createSignal, For, Show } from "solid-js"
import { formatKeybind } from "@/context/command"
import { useLanguage } from "@/context/language"
import type { SessionHeaderState } from "@/components/session/use-session-header-state"
import { useFrameContext } from "../frame/frame-context"
import { panels } from "../registry/load.glob"
import type { PanelDefinition } from "../registry/panels"

/** Ids the toolbar already has a direct button for. */
export const DIRECT_PANEL_IDS = new Set(["review", "terminal", "tasks"])
/** Panes ordered at or above this sit under the separator (Context). */
export const PANEL_LOWER_ORDER = 100

export function panelGroups(list: readonly PanelDefinition[]) {
  return {
    upper: list.filter((def) => def.order < PANEL_LOWER_ORDER),
    lower: list.filter((def) => def.order >= PANEL_LOWER_ORDER),
    extra: list.some((def) => !DIRECT_PANEL_IDS.has(def.id)),
  }
}

export function PanelsButton(props: { state: SessionHeaderState }) {
  const language = useLanguage()
  const frame = useFrameContext()
  const [open, setOpen] = createSignal(false)
  const ctx = () => ({
    ...frame,
    session: props.state.params.id
      ? { id: props.state.params.id, directory: props.state.directory() }
      : undefined,
  })
  const groups = createMemo(() => panelGroups(panels.openable(ctx())))
  const opened = () => props.state.view().reviewPanel.opened()
  const current = () => (opened() ? (props.state.tabs().active() ?? "review") : "")

  const choose = (id: string) => {
    const view = props.state.view()
    const tabs = props.state.tabs()
    if (id === "review") tabs.setActive(undefined)
    else {
      void tabs.open(id)
      tabs.setActive(id)
    }
    if (!view.reviewPanel.opened()) view.reviewPanel.open()
  }

  const row = (def: PanelDefinition) => (
    <VxsMenuRadioItem
      value={def.id}
      icon={<VxsIcon name={def.glyph as VxsIconProps["name"]} size={14} />}
      meta={def.shortcut ? <span data-vxs-part="panels-key">{formatKeybind(def.shortcut)}</span> : undefined}
    >
      {language.t(def.label)}
    </VxsMenuRadioItem>
  )

  return (
    <Show when={groups().extra}>
      <VxsMenu open={open()} onOpenChange={setOpen} placement="bottom-end" gutter={6}>
        <VxsMenuTrigger
          as="button"
          type="button"
          data-vxs-part="panels-button"
          data-pressed={opened() ? "" : undefined}
          aria-label={language.t("vxs.header.panels")}
          title={`${language.t("vxs.header.panels")}  ⌥⌘0`}
        >
          <VxsIcon name="panel-right" size={14} />
          <span data-vxs-part="panels-chevron">
            <VxsIcon name="chevron-down" size={12} />
          </span>
        </VxsMenuTrigger>
        <VxsMenuContent width={252} label={language.t("vxs.header.panels")}>
          <VxsMenuHeading>{language.t("vxs.header.panels.heading")}</VxsMenuHeading>
          <VxsMenuRadioGroup value={current()} onChange={choose}>
            <For each={groups().upper}>{row}</For>
            <Show when={groups().lower.length}>
              <VxsMenuSeparator />
              <For each={groups().lower}>{row}</For>
            </Show>
          </VxsMenuRadioGroup>
          <VxsMenuSeparator />
          <VxsMenuItem
            icon={<VxsIcon name="panel-right" size={14} />}
            shortcut="⌥⌘0"
            onSelect={() => props.state.view().reviewPanel.toggle()}
          >
            {language.t(opened() ? "vxs.header.panels.hide" : "vxs.header.panels.show")}
          </VxsMenuItem>
        </VxsMenuContent>
      </VxsMenu>
    </Show>
  )
}
