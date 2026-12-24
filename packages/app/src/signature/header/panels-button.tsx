// The Panels button and menu (FRAME 4.6, 13; PLACES 1.1): header row 1, right after Terminal. The rows come from the
// panels registry, so a pane appears here when its file is added. The strip's "+" opens the same menu
// (session/panel-host.tsx), so the rows, the glyphs and the list are drawn once, here.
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
import { createMemo, Match, Show, Switch, type ComponentProps } from "solid-js"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useFrameContext } from "../frame/frame-context"
import type { PanelContext } from "../registry/context"
import { panels } from "../registry/load.glob"
import { panelKey } from "../registry/panel-key"
import { panelKeyCommand, type PanelBadge, type PanelDefinition } from "../registry/panels"
import { LiveOrbit } from "./live-popover"
import { panelsActive, panelsMenu } from "./panels-menu"
import { Keyed } from "../sidebar/tree/keyed"

/** The command that shows or hides the side panel (⌥⌘0; Ctrl+Shift+0 off a Mac). */
export const PANELS_TOGGLE_KEYBIND = panelKey(0)

export type PanelsMenuRow =
  | {
      type: "panel"
      id: string
      label: string
      glyph: PanelDefinition["glyph"]
      shortcut?: string
      checked: boolean
      badge?: PanelBadge
    }
  | { type: "separator"; id: string }
  | { type: "toggle"; label: string; shortcut?: string }

/**
 * A pane's glyph at 14 px, from its registry entry. A name is drawn from the icon set (VxsIcon throws on a name it
 * does not know in a development build); a pane with its own drawing draws it.
 */
export function PaneGlyph(props: { glyph: PanelDefinition["glyph"] }) {
  const glyph = props.glyph
  if (typeof glyph === "string") return <VxsIcon name={glyph as ComponentProps<typeof VxsIcon>["name"]} size={14} />
  return glyph()
}

/** What a pane's chip and its menu row show beside its name: a count or a few words, a dot, an orbit. */
export function PaneBadge(props: { badge?: PanelBadge }) {
  return (
    <Show when={props.badge}>
      {(badge) => (
        <span data-vxs-part="pane-badge" role={badge().label ? "img" : undefined} aria-label={badge().label}>
          <Show when={badge().orbit}>
            <LiveOrbit size={10} spin />
          </Show>
          <Show when={badge().dot}>
            <span aria-hidden="true" data-slot="dot" />
          </Show>
          <Show when={badge().text}>
            <span data-slot="count">{badge().text}</span>
          </Show>
        </span>
      )}
    </Show>
  )
}

/** The side panel as the header reads it: open or not, and the registry pane on show (none for a file tab). */
export function useSidePanelState() {
  const layout = useSessionLayout()
  return () => ({
    open: layout.view().reviewPanel.opened(),
    active: panels.forTab(layout.tabs().active() ?? "review")?.id,
  })
}

/** The Panels menu's rows in the user's words and keys, for the panes the registry offers this session. */
export function usePanelsMenu(ctx: PanelContext, state: () => { open: boolean; active?: string }) {
  const language = useLanguage()
  const command = useCommand()
  const openable = createMemo(() => panels.openable(ctx))
  const rows = createMemo(() =>
    panelsMenu(openable(), state()).map((entry): PanelsMenuRow => {
      if (entry.type === "separator") return entry
      if (entry.type === "toggle")
        return {
          type: "toggle",
          label: language.t(entry.open ? "vxs.header.panels.hide" : "vxs.header.panels.show"),
          shortcut: command.keybind("panels.toggle"),
        }
      return {
        type: "panel",
        id: entry.panel.id,
        label: ctx.t(entry.panel.label),
        glyph: entry.panel.glyph,
        shortcut: command.keybind(panelKeyCommand(entry.panel.id)),
        checked: entry.checked,
        badge: entry.panel.badge?.(ctx, "menu"),
      }
    }),
  )
  return { openable, rows }
}

const rowOf = <T extends PanelsMenuRow["type"]>(row: PanelsMenuRow, type: T) =>
  row.type === type ? (row as Extract<PanelsMenuRow, { type: T }>) : undefined

/**
 * The menu itself, inside a VxsMenu: the heading, a radio row per pane, then the row that hides or shows the side
 * panel. `surface` names the sheet that sets the menu's text rendering (header.css or panel-host.css).
 */
export function PanelsMenuContent(props: {
  label: string
  rows: PanelsMenuRow[]
  surface: "header" | "panel"
  onPick(id: string): void
  onToggle(): void
}) {
  const language = useLanguage()
  return (
    <VxsMenuContent
      width={252}
      label={props.label}
      data-vxs-panels-menu
      data-vxs-header-surface={props.surface === "header" ? "" : undefined}
      data-vxs-panel-surface={props.surface === "panel" ? "" : undefined}
    >
      <VxsMenuRadioGroup
        value={props.rows.flatMap((row) => (row.type === "panel" && row.checked ? [row.id] : []))[0] ?? ""}
        onChange={(id) => props.onPick(id)}
      >
        <VxsMenuHeading>{language.t("vxs.header.panels.heading")}</VxsMenuHeading>
        <Keyed each={props.rows} by={(row) => (row.type === "toggle" ? row.type : `${row.type} ${row.id}`)}>
          {(row) => (
            <Switch>
              <Match when={rowOf(row(), "panel")}>
                {(panel) => (
                  <VxsMenuRadioItem
                    value={panel().id}
                    icon={<PaneGlyph glyph={panel().glyph} />}
                    meta={
                      panel().shortcut || panel().badge ? (
                        <>
                          <PaneBadge badge={panel().badge} />
                          <Show when={panel().shortcut}>
                            <span data-part="key">{panel().shortcut}</span>
                          </Show>
                        </>
                      ) : undefined
                    }
                  >
                    {panel().label}
                  </VxsMenuRadioItem>
                )}
              </Match>
              <Match when={row().type === "separator"}>
                <VxsMenuSeparator />
              </Match>
              <Match when={rowOf(row(), "toggle")}>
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
        </Keyed>
      </VxsMenuRadioGroup>
    </VxsMenuContent>
  )
}

export function PanelsButton() {
  const frame = useFrameContext()
  const language = useLanguage()
  const command = useCommand()
  const sdk = useSDK()
  const layout = useSessionLayout()
  const ctx: PanelContext = {
    ...frame,
    get session() {
      return layout.params.id
        ? { id: layout.params.id, directory: sdk().directory, server: layout.params.serverKey }
        : undefined
    },
  }
  const state = useSidePanelState()
  const menu = usePanelsMenu(ctx, state)
  const label = () => language.t("vxs.header.panels")

  const pick = (id: string) => {
    layout.view().reviewPanel.open("other")
    if (id !== "review") void layout.tabs().open(id)
    layout.tabs().setActive(id)
  }

  // ⌥⌘0 shows or hides the side panel with whatever pane it last held. Registered here, not in commands/, because
  // the command needs this session's layout; it exists only while the button does.
  command.register("vector-signature-panels", () =>
    menu.openable().length > 0
      ? [
          {
            id: "panels.toggle",
            title: language.t("vxs.header.panels.toggle"),
            category: language.t("vxs.frame.group.navigation"),
            keybind: PANELS_TOGGLE_KEYBIND,
            shell: true,
            onSelect: () => layout.view().reviewPanel.toggle(),
          },
        ]
      : [],
  )

  // Until a pane file exists the registry is empty and there is nothing to list, so the button stays out.
  return (
    <Show when={menu.openable().length > 0}>
      <VxsMenu placement="bottom-end" gutter={6}>
        <VxsMenuTrigger
          as={VxsChip}
          kind="tool"
          icon="panel-right"
          chevron
          active={panelsActive(state())}
          data-vector-session-tool
          data-vxs-tool="panels"
          aria-label={label()}
          aria-pressed={panelsActive(state())}
          title={[label(), command.keybind("panels.toggle")].filter(Boolean).join("  ")}
        />
        <PanelsMenuContent
          label={label()}
          rows={menu.rows()}
          surface="header"
          onPick={pick}
          onToggle={() => layout.view().reviewPanel.toggle()}
        />
      </VxsMenu>
    </Show>
  )
}
