// The Signature side-panel host (SESSION 8.3: wrap, do not rewrite): the pane strip and the pane body, drawn over
// the panel registry (registry/panels.ts). Today's SessionSidePanel keeps the element, the state and the content of
// the panes it already has (session-side-panel.tsx); under the flag it draws its strip and body with the two
// components here.
//
// The boards draw two strips. Changes alone is today's panel, kept (Changes board; BLEND 5.2): the 2 px gradient
// line, today's glyphs, no "+". Any other pane in the strip makes it the Signature strip (Simulator, SessionTools,
// Plan): no gradient, the stage colour, a "+" that opens the Panels menu.
import { DropdownMenu } from "@kobalte/core/dropdown-menu"
import { createSortable, SortableProvider } from "@thisbeyond/solid-dnd"
import { getFilename } from "@vectordevai/core/util/path"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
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
import { createMemo, For, Match, Show, Switch, type ComponentProps, type JSX } from "solid-js"
import { formatKeybind, useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useFrameContext } from "../frame/frame-context"
import { PANELS_TOGGLE_KEYBIND } from "../header/panels-button"
import { panelsMenu } from "../header/panels-menu"
import type { PanelContext } from "../registry/context"
import { panels } from "../registry/load.glob"
import type { PanelDefinition } from "../registry/panels"

type Session = PanelContext["session"]

/** The strip the Changes board draws (Changes alone) or the one every other pane board draws. */
export type PanelStripKind = "changes" | "panes"

export function panelStripKind(panes: readonly string[]): PanelStripKind {
  return panes.every((id) => id === "review") ? "changes" : "panes"
}

function usePanelContext(session: () => Session): PanelContext {
  const frame = useFrameContext()
  return {
    ...frame,
    get session() {
      return session()
    },
  }
}

// The strip's glyphs as the boards draw them, 14 px. A pane with no drawing here takes its registry glyph.
const ChangesGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
    <path d="M7 14.5H13M7 7.99512H10.0049M10.0049 7.99512H13M10.0049 7.99512V5M10.0049 7.99512V11M18 18V2L2 2L2 18H18Z" />
  </svg>
)
const ContextGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
    <circle cx="7" cy="7" r="5.5" opacity="0.4" />
    <path d="M7 1.5a5.5 5.5 0 0 1 4.6 2.5" />
  </svg>
)
const BrowserGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
    <path d="M3.5 9.5h17" />
  </svg>
)
const FileGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M7 3.5h6.5L18 8v12.5H7zM13.5 3.5V8H18" />
  </svg>
)

function PaneGlyph(props: { panel: PanelDefinition; kind: PanelStripKind }) {
  return (
    <Switch fallback={<VxsIcon name={props.panel.glyph as ComponentProps<typeof VxsIcon>["name"]} size={14} />}>
      <Match when={props.panel.id === "review" && props.kind === "changes"}>
        <ChangesGlyph />
      </Match>
      <Match when={props.panel.id === "context"}>
        <ContextGlyph />
      </Match>
      <Match when={props.panel.id === "preview"}>
        <BrowserGlyph />
      </Match>
    </Switch>
  )
}

// The two close drawings: today's (Changes board, 20 px view box, square caps) and the Signature one.
function CloseGlyph(props: { kind: PanelStripKind; size: 14 | 16 }) {
  return (
    <Show
      when={props.kind === "changes"}
      fallback={
        <svg width={props.size} height={props.size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
          <path d={props.size === 14 ? "M8 8l8 8M16 8l-8 8" : "M6.5 6.5l11 11M17.5 6.5l-11 11"} />
        </svg>
      }
    >
      <svg width={props.size} height={props.size} viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="square" aria-hidden="true">
        <path d={props.size === 14 ? "M6 6L14 14M14 6L6 14" : "M4.5 4.5L15.5 15.5M15.5 4.5L4.5 15.5"} />
      </svg>
    </Show>
  )
}

function Chip(props: {
  kind: PanelStripKind
  selected: boolean
  title: string
  closeLabel?: string
  file?: boolean
  onPick(): void
  onClose?(): void
  children: JSX.Element
}) {
  return (
    <span data-vxs-part="panel-chip" data-selected={props.selected ? "" : undefined} data-file={props.file ? "" : undefined}>
      <button
        type="button"
        role="tab"
        aria-selected={props.selected}
        tabIndex={props.selected ? 0 : -1}
        title={props.title}
        data-slot="tab"
        onClick={props.onPick}
        onAuxClick={(event) => {
          if (event.button !== 1 || !props.onClose) return
          event.preventDefault()
          props.onClose()
        }}
      >
        {props.children}
      </button>
      <Show when={props.closeLabel}>
        {(label) => (
          <button type="button" data-slot="close" aria-label={label()} title={label()} onClick={props.onClose}>
            <CloseGlyph kind={props.kind} size={14} />
          </button>
        )}
      </Show>
      <Show when={props.selected}>
        <span aria-hidden="true" data-slot="underline" />
      </Show>
    </span>
  )
}

function FileChip(props: { tab: string; path: string; kind: PanelStripKind; selected: boolean; onPick(): void; onClose(): void }) {
  const language = useLanguage()
  const sortable = createSortable(props.tab)
  const name = () => getFilename(props.path)
  return (
    <span use:sortable data-vxs-part="panel-file" classList={{ "opacity-0": sortable.isActiveDraggable }}>
      <Chip
        file
        kind={props.kind}
        selected={props.selected}
        title={props.path}
        closeLabel={language.t("vxs.panels.closeTab", { label: name() })}
        onPick={props.onPick}
        onClose={props.onClose}
      >
        <span data-slot="glyph">
          <FileGlyph />
        </span>
        <span data-slot="name">{name()}</span>
      </Chip>
    </span>
  )
}

/** The "+" at the end of the tabs: the Panels menu, opened from the strip. */
function AddMenu(props: { active: string; session: () => Session; onPick(id: string): void; onToggle(): void }) {
  const language = useLanguage()
  const ctx = usePanelContext(props.session)
  const key = (shortcut?: string) => (shortcut ? formatKeybind(shortcut, language.t) : undefined)
  const rows = createMemo(() => panelsMenu(panels.openable(ctx), { open: true, active: panels.forTab(props.active)?.id }))
  return (
    <span data-vxs-part="panel-add">
      <VxsMenu placement="bottom-start" gutter={6}>
        <VxsMenuTrigger as="button" type="button" aria-label={language.t("vxs.panels.open")} title={language.t("vxs.panels.open")}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
            <path d="M12 5.5v13M5.5 12h13" />
          </svg>
        </VxsMenuTrigger>
        {/* Built inside the portal, so the menu is in the page when focus moves into it (keyboard use). */}
        <DropdownMenu.Portal>
          <VxsMenuContent portal={false} width={252} label={language.t("vxs.panels.open")} data-vxs-panel-surface data-vxs-panels-menu>
            <VxsMenuRadioGroup
              value={rows().flatMap((row) => (row.type === "panel" && row.checked ? [row.panel.id] : []))[0] ?? ""}
              onChange={(id) => props.onPick(id)}
            >
              <VxsMenuHeading>{language.t("vxs.header.panels.heading")}</VxsMenuHeading>
              <For each={rows()}>
                {(row) => (
                  <Switch>
                    <Match when={row.type === "panel" && row}>
                      {(entry) => (
                        <VxsMenuRadioItem
                          value={entry().panel.id}
                          closeOnSelect
                          icon={<VxsIcon name={entry().panel.glyph as ComponentProps<typeof VxsIcon>["name"]} size={14} />}
                          meta={entry().panel.shortcut ? <span data-part="key">{key(entry().panel.shortcut)}</span> : undefined}
                        >
                          {ctx.t(entry().panel.label)}
                        </VxsMenuRadioItem>
                      )}
                    </Match>
                    <Match when={row.type === "separator"}>
                      <VxsMenuSeparator />
                    </Match>
                    <Match when={row.type === "toggle"}>
                      <VxsMenuItem
                        icon={<VxsIcon name="panel-right" size={14} />}
                        shortcut={key(PANELS_TOGGLE_KEYBIND)}
                        onSelect={() => props.onToggle()}
                      >
                        {language.t("vxs.header.panels.hide")}
                      </VxsMenuItem>
                    </Match>
                  </Switch>
                )}
              </For>
            </VxsMenuRadioGroup>
          </VxsMenuContent>
        </DropdownMenu.Portal>
      </VxsMenu>
    </span>
  )
}

export function SignaturePanelStrip(props: {
  /** Panes with a chip, in strip order (the side panel decides which are open, as today). */
  panes: string[]
  /** File tabs, after the panes. */
  files: string[]
  active: string
  /** The Changes badge; undefined draws none. */
  count?: number
  /** Panes whose chip cannot be closed (Sources while it is only offered). */
  fixed?: string[]
  session: () => Session
  filePath(tab: string): string | undefined
  onPick(tab: string): void
  onClose(tab: string): void
  onClosePanel(): void
  onTogglePanel(): void
}) {
  const language = useLanguage()
  const ctx = usePanelContext(props.session)
  const kind = createMemo(() => panelStripKind(props.panes))
  // Chips stand in the registry's order, the order the Panels menu lists the panes in.
  const defs = createMemo(() =>
    props.panes.flatMap((id) => panels.get(id) ?? []).toSorted((a, b) => a.order - b.order),
  )
  const closeLabel = (panel: PanelDefinition) =>
    panel.id === "review" && kind() === "changes"
      ? language.t("vxs.panels.closeChanges")
      : language.t("vxs.panels.closeTab", { label: ctx.t(panel.label) })
  // The Changes board's chip names the pane alone; the Signature strip adds the pane's shortcut.
  const title = (panel: PanelDefinition) =>
    kind() === "changes" || !panel.shortcut
      ? ctx.t(panel.label)
      : `${ctx.t(panel.label)}  ${formatKeybind(panel.shortcut, language.t)}`

  // Arrow keys walk the tabs and pick as they go, as a tab list does.
  const rove = (event: KeyboardEvent & { currentTarget: HTMLDivElement }) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
    if (!(event.target instanceof HTMLElement) || event.target.getAttribute("role") !== "tab") return
    const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
    const at = tabs.indexOf(event.target)
    const next =
      event.key === "Home"
        ? tabs[0]
        : event.key === "End"
          ? tabs.at(-1)
          : tabs[(at + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length]
    if (!next) return
    event.preventDefault()
    next.focus()
    next.click()
  }

  return (
    <div data-vxs-part="panel-strip" data-kind={kind()}>
      <div role="tablist" aria-label={language.t("vxs.panels.strip")} data-vxs-part="panel-tabs" onKeyDown={rove}>
        <For each={defs()}>
          {(panel) => (
            <Chip
              kind={kind()}
              selected={props.active === panel.id}
              title={title(panel)}
              closeLabel={props.fixed?.includes(panel.id) ? undefined : closeLabel(panel)}
              onPick={() => props.onPick(panel.id)}
              onClose={() => props.onClose(panel.id)}
            >
              <span data-slot="glyph" data-pane={panel.id}>
                <PaneGlyph panel={panel} kind={kind()} />
              </span>
              {ctx.t(panel.label)}
              <Show when={panel.id === "review" && props.count !== undefined}>
                <span data-slot="count">{props.count}</span>
              </Show>
            </Chip>
          )}
        </For>
        <SortableProvider ids={props.files}>
          <For each={props.files}>
            {(tab) => (
              <Show when={props.filePath(tab)}>
                {(path) => (
                  <FileChip
                    tab={tab}
                    path={path()}
                    kind={kind()}
                    selected={props.active === tab}
                    onPick={() => props.onPick(tab)}
                    onClose={() => props.onClose(tab)}
                  />
                )}
              </Show>
            )}
          </For>
        </SortableProvider>
        <Show when={kind() === "panes"}>
          <AddMenu active={props.active} session={props.session} onPick={props.onPick} onToggle={props.onTogglePanel} />
        </Show>
        <span data-vxs-part="panel-close">
          <button
            type="button"
            aria-label={language.t("vxs.panels.close")}
            title={`${language.t("vxs.panels.close")}  Esc`}
            onClick={props.onClosePanel}
          >
            <CloseGlyph kind={kind()} size={16} />
          </button>
        </span>
      </div>
      <div aria-hidden="true" data-vxs-part="panel-strip-rest" />
    </div>
  )
}

/** The pane under the strip: whatever the registry's pane for the active tab renders. */
export function SignaturePanelBody(props: { active: string; session: () => Session }) {
  const ctx = usePanelContext(props.session)
  return (
    <Show when={panels.forTab(props.active)} keyed>
      {(panel) => (
        <div role="tabpanel" aria-label={ctx.t(panel.label)} data-vxs-part="panel-body" data-pane={panel.id}>
          {panel.render(ctx)}
        </div>
      )}
    </Show>
  )
}

/**
 * The panes' shortcuts (⌥⌘2 opens Browser), registered while the session's side panel is mounted. Changes keeps
 * today's `review.toggle`, so it is left out. The commands stay out of the palette: the Panels menu and today's
 * commands already list the panes.
 */
export function SignaturePanelShortcuts(props: { session: () => Session; open(id: string): void }) {
  const command = useCommand()
  const language = useLanguage()
  const ctx = usePanelContext(props.session)
  command.register("vector-signature-panes", () =>
    panels
      .openable(ctx)
      .filter((panel) => panel.shortcut && panel.id !== "review")
      .map((panel) => ({
        id: `panels.open.${panel.id}`,
        title: ctx.t(panel.label),
        category: language.t("vxs.frame.group.navigation"),
        keybind: panel.shortcut,
        hidden: true,
        onSelect: () => props.open(panel.id),
      })),
  )
  return null
}
