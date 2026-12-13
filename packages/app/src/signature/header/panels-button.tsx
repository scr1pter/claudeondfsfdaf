// The Panels button and menu (FRAME 13; PLACES 1.1): header row 1, right after Terminal. The rows come from the
// panels registry, so a pane appears here when its file is added. PanelsMenuButton only draws; PanelsButton wires it
// to the session's side panel (today's persisted tabs carry the panel id).
import { DropdownMenu } from "@kobalte/core/dropdown-menu"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsChip } from "@vectordevai/ui/signature/recipes/chip"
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
import { createMemo, For, Match, Show, Switch, type ComponentProps } from "solid-js"
import { formatKeybind, useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useFrameContext } from "../frame/frame-context"
import type { PanelContext } from "../registry/context"
import { panels } from "../registry/load.glob"
import { panelsActive, panelsMenu } from "./panels-menu"

/** The command that shows or hides the side panel (⌥⌘0). */
export const PANELS_TOGGLE_KEYBIND = "mod+alt+0"

export type PanelsMenuRow =
  | { type: "panel"; id: string; label: string; glyph: string; shortcut?: string; checked: boolean }
  | { type: "separator"; id: string }
  | { type: "toggle"; label: string; shortcut?: string }

// Registry glyphs are icon names (registry/common.ts). VxsIcon throws on a name it does not know in a development
// build and draws nothing in production.
const Glyph = (props: { name: string }) => (
  <VxsIcon name={props.name as ComponentProps<typeof VxsIcon>["name"]} size={14} />
)

export function PanelsMenuButton(props: {
  label: string
  heading: string
  shortcut?: string
  rows: PanelsMenuRow[]
  active?: boolean
  defaultOpen?: boolean
  onPick(id: string): void
  onToggle(): void
}) {
  const checked = () => props.rows.find((row) => row.type === "panel" && row.checked)
  return (
    <VxsMenu placement="bottom-end" gutter={6} defaultOpen={props.defaultOpen}>
      <VxsMenuTrigger
        as={VxsChip}
        kind="tool"
        icon="panel-right"
        chevron
        active={props.active}
        data-vector-session-tool
        data-vxs-tool="panels"
        aria-label={props.label}
        title={[props.label, props.shortcut].filter(Boolean).join("  ")}
      />
      {/* Built inside the portal, so the menu is in the page when focus moves into it (keyboard use). */}
      <DropdownMenu.Portal>
        <VxsMenuContent portal={false} width={252} label={props.label} data-vxs-header-surface data-vxs-panels-menu>
          <VxsMenuRadioGroup
            value={(() => {
              const row = checked()
              return row?.type === "panel" ? row.id : ""
            })()}
            onChange={(id) => props.onPick(id)}
          >
            <VxsMenuHeading>{props.heading}</VxsMenuHeading>
            <For each={props.rows}>
              {(row) => (
                <Switch>
                  <Match when={row.type === "panel" && row}>
                    {(panel) => (
                      <VxsMenuRadioItem
                        value={panel().id}
                        closeOnSelect
                        icon={<Glyph name={panel().glyph} />}
                        meta={panel().shortcut ? <span data-part="key">{panel().shortcut}</span> : undefined}
                      >
                        {panel().label}
                      </VxsMenuRadioItem>
                    )}
                  </Match>
                  <Match when={row.type === "separator"}>
                    <VxsMenuSeparator />
                  </Match>
                  <Match when={row.type === "toggle" && row}>
                    {(toggle) => (
                      <VxsMenuItem
                        icon={<VxsIcon name="panel-right" size={14} />}
                        shortcut={toggle().shortcut}
                        onSelect={() => props.onToggle()}
                      >
                        {toggle().label}
                      </VxsMenuItem>
                    )}
                  </Match>
                </Switch>
              )}
            </For>
          </VxsMenuRadioGroup>
        </VxsMenuContent>
      </DropdownMenu.Portal>
    </VxsMenu>
  )
}

export function PanelsButton() {
  const frame = useFrameContext()
  const language = useLanguage()
  const command = useCommand()
  const sdk = useSDK()
  const { params, view, tabs } = useSessionLayout()
  const ctx: PanelContext = {
    ...frame,
    get session() {
      return params.id ? { id: params.id, directory: sdk().directory, server: params.serverKey } : undefined
    },
  }
  const key = (shortcut?: string) => (shortcut ? formatKeybind(shortcut, language.t) : undefined)
  const state = () => ({
    open: view().reviewPanel.opened(),
    active: panels.forTab(tabs().active() ?? "review")?.id,
  })
  const openable = createMemo(() => panels.openable(ctx))
  const rows = createMemo(() =>
    panelsMenu(openable(), state()).map((entry): PanelsMenuRow => {
      if (entry.type === "separator") return entry
      if (entry.type === "toggle")
        return {
          type: "toggle",
          label: language.t(entry.open ? "vxs.header.panels.hide" : "vxs.header.panels.show"),
          shortcut: key(PANELS_TOGGLE_KEYBIND),
        }
      return {
        type: "panel",
        id: entry.panel.id,
        label: frame.t(entry.panel.label),
        glyph: entry.panel.glyph,
        shortcut: key(entry.panel.shortcut),
        checked: entry.checked,
      }
    }),
  )

  const pick = (id: string) => {
    view().reviewPanel.open("other")
    if (id !== "review") void tabs().open(id)
    tabs().setActive(id)
  }

  // ⌥⌘0 shows or hides the side panel with whatever pane it last held. Registered here, not in commands/, because
  // the command needs this session's layout; it exists only while the button does.
  command.register("vector-signature-panels", () =>
    openable().length > 0
      ? [
          {
            id: "panels.toggle",
            title: language.t("vxs.header.panels.toggle"),
            category: language.t("vxs.frame.group.navigation"),
            keybind: PANELS_TOGGLE_KEYBIND,
            onSelect: () => view().reviewPanel.toggle(),
          },
        ]
      : [],
  )

  // Until a pane file exists the registry is empty and there is nothing to list, so the button stays out.
  return (
    <Show when={openable().length > 0}>
      <PanelsMenuButton
        label={language.t("vxs.header.panels")}
        heading={language.t("vxs.header.panels.heading")}
        shortcut={key(PANELS_TOGGLE_KEYBIND)}
        rows={rows()}
        active={panelsActive(state())}
        onPick={pick}
        onToggle={() => view().reviewPanel.toggle()}
      />
    </Show>
  )
}
