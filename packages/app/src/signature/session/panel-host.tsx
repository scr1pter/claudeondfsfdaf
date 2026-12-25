// The Signature side-panel host (SESSION 8.3: wrap, do not rewrite): the pane strip and the pane body, drawn over
// the panel registry (registry/panels.ts). Today's SessionSidePanel keeps the element, the state and the content of
// the panes it already has (session-side-panel.tsx); under the flag it draws its strip and body with the two
// components here.
//
// The boards draw two strips. Changes alone is today's panel, kept (Changes board; BLEND 5.2): the 2 px gradient
// line, today's glyphs, no "+". Any other pane in the strip makes it the Signature strip (Simulator, SessionTools,
// Plan): no gradient, the stage colour, a "+" that opens the Panels menu.
import { createSortable, SortableProvider } from "@thisbeyond/solid-dnd"
import { getFilename } from "@vectordevai/core/util/path"
import { VxsMenu, VxsMenuTrigger } from "@vectordevai/ui/signature/recipes/menu"
import { createMemo, For, Show, type JSX } from "solid-js"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { CLOUD_PANE } from "@/features/cloud/hosted/hosted-pane-model"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useFrameContext } from "../frame/frame-context"
import { AFTER_CLOSE, handFocus } from "../frame/hand-focus"
import { PaneBadge, PaneGlyph, PanelsMenuContent, usePanelsMenu, useSidePanelState } from "../header/panels-button"
import { changesReader } from "../panels/changes-reader"
import { PartBoundary } from "../places/part-boundary"
import type { PanelContext } from "../registry/context"
import { panels } from "../registry/load.glob"
import { LEGACY_PANEL_IDS, panelCommand, panelKeyCommand, type PanelDefinition } from "../registry/panels"
import { panelStripKind, type PanelStripKind } from "./panel-strip"

type Session = PanelContext["session"]

function usePanelContext(session: () => Session): PanelContext {
  const frame = useFrameContext()
  return {
    ...frame,
    get session() {
      return session()
    },
  }
}

// A chip's glyph is its pane's registry glyph, the one the Panels menus draw (header/panels-button.tsx). The one
// exception is the Changes board's strip, today's panel kept: its Changes chip keeps today's drawing (Changes 668).
const ChangesGlyph = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.3"
    aria-hidden="true"
  >
    <path d="M7 14.5H13M7 7.99512H10.0049M10.0049 7.99512H13M10.0049 7.99512V5M10.0049 7.99512V11M18 18V2L2 2L2 18H18Z" />
  </svg>
)
const FileGlyph = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M7 3.5h6.5L18 8v12.5H7zM13.5 3.5V8H18" />
  </svg>
)

// The two close drawings: today's (Changes board, 20 px view box, square caps) and the Signature one.
function CloseGlyph(props: { kind: PanelStripKind; size: 14 | 16 }) {
  return (
    <Show
      when={props.kind === "changes"}
      fallback={
        <svg
          width={props.size}
          height={props.size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d={props.size === 14 ? "M8 8l8 8M16 8l-8 8" : "M6.5 6.5l11 11M17.5 6.5l-11 11"} />
        </svg>
      }
    >
      <svg
        width={props.size}
        height={props.size}
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="square"
        aria-hidden="true"
      >
        <path d={props.size === 14 ? "M6 6L14 14M14 6L6 14" : "M4.5 4.5L15.5 15.5M15.5 4.5L4.5 15.5"} />
      </svg>
    </Show>
  )
}

function Chip(props: {
  kind: PanelStripKind
  selected: boolean
  title: string
  /** Its close button's name. A chip without one is closed with the panel's own button, or by a middle click. */
  closeLabel?: string
  file?: boolean
  /** The chip of what is on screen beside the selected pane: the Changes reader's file. */
  current?: boolean
  /** Its pane draws its own tabs in this strip's place. */
  ownStrip?: boolean
  onPick(): void
  onClose(): void
  children: JSX.Element
}) {
  return (
    <span
      data-vxs-part="panel-chip"
      data-selected={props.selected ? "" : undefined}
      data-file={props.file ? "" : undefined}
    >
      <button
        type="button"
        role="tab"
        aria-selected={props.selected}
        aria-current={props.current ? "page" : undefined}
        tabIndex={props.selected ? 0 : -1}
        title={props.title}
        data-slot="tab"
        data-own-strip={props.ownStrip ? "" : undefined}
        onClick={props.onPick}
        onAuxClick={(event) => {
          if (event.button !== 1) return
          event.preventDefault()
          props.onClose()
        }}
      >
        {props.children}
      </button>
      <Show when={props.closeLabel}>
        <button
          type="button"
          data-slot="close"
          aria-label={props.closeLabel}
          title={props.closeLabel}
          onClick={() => handFocus(props.onClose, AFTER_CLOSE)}
        >
          <CloseGlyph kind={props.kind} size={14} />
        </button>
      </Show>
      <Show when={props.selected}>
        <span aria-hidden="true" data-slot="underline" />
      </Show>
    </span>
  )
}

function FileChip(props: {
  tab: string
  path: string
  kind: PanelStripKind
  selected: boolean
  onPick(): void
  onClose(): void
}) {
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
  const menu = usePanelsMenu(ctx, () => ({ open: true, active: panels.forTab(props.active)?.id }))
  return (
    <span data-vxs-part="panel-add">
      <VxsMenu placement="bottom-start" gutter={6}>
        <VxsMenuTrigger
          as="button"
          type="button"
          aria-label={language.t("vxs.panels.open")}
          title={language.t("vxs.panels.open")}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M12 5.5v13M5.5 12h13" />
          </svg>
        </VxsMenuTrigger>
        <PanelsMenuContent
          label={language.t("vxs.panels.open")}
          rows={menu.rows()}
          surface="panel"
          onPick={props.onPick}
          onToggle={props.onToggle}
        />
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
  session: () => Session
  /** The scrolling tab list, for the side panel's own scroll sync (a new file tab scrolls into view, as today). */
  ref?(el: HTMLDivElement): void
  filePath(tab: string): string | undefined
  onPick(tab: string): void
  onClose(tab: string): void
  onClosePanel(): void
  onTogglePanel(): void
}) {
  const language = useLanguage()
  const command = useCommand()
  const ctx = usePanelContext(props.session)
  const kind = createMemo(() => panelStripKind(props.panes))
  // Chips stand in the registry's order, the order the Panels menu lists the panes in.
  const defs = createMemo(() => props.panes.flatMap((id) => panels.get(id) ?? []).toSorted((a, b) => a.order - b.order))
  // Beside no other pane, closing the Changes tab is closing the panel (chipClosesPanel). The board draws a × for each,
  // next to each other. The panel's stays: it is in reach however far the file tabs scroll, and it names its key.
  const closeLabel = (panel: PanelDefinition) =>
    kind() === "changes" ? undefined : language.t("vxs.panels.closeTab", { label: ctx.t(panel.label) })
  // The Changes board's chip names the pane alone; the Signature strip adds the pane's shortcut.
  const title = (panel: PanelDefinition) =>
    kind() === "changes"
      ? ctx.t(panel.label)
      : [ctx.t(panel.label), command.keybind(panelKeyCommand(panel.id))].filter(Boolean).join("  ")

  // Arrow keys walk the tabs and pick as they go, as a tab list does. Walking onto Changes is not a click on it.
  let roving = false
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
    // The Browser pane draws its own tabs in this strip's place, so walking onto it would take the strip away from
    // under the keyboard. Enter or Space picks it.
    if (next.dataset.ownStrip !== undefined) return
    roving = true
    next.click()
    roving = false
  }

  return (
    <div data-vxs-part="panel-strip" data-kind={kind()}>
      <div
        ref={props.ref}
        role="tablist"
        aria-label={language.t("vxs.panels.strip")}
        data-vxs-part="panel-tabs"
        onKeyDown={rove}
      >
        <For each={defs()}>
          {(panel) => (
            <Chip
              kind={kind()}
              selected={props.active === panel.id}
              title={title(panel)}
              ownStrip={panel.id === "preview"}
              closeLabel={closeLabel(panel)}
              onPick={() => {
                // A click on Changes while its reader is open goes back to the list.
                if (panel.id === "review" && props.active === panel.id && !roving) changesReader()?.close()
                props.onPick(panel.id)
              }}
              onClose={() => props.onClose(panel.id)}
            >
              <span data-slot="glyph" data-pane={panel.id}>
                <Show when={panel.id === "review" && kind() === "changes"} fallback={<PaneGlyph glyph={panel.glyph} />}>
                  <ChangesGlyph />
                </Show>
              </span>
              {ctx.t(panel.label)}
              <PaneBadge badge={panel.badge?.(ctx, "chip")} />
            </Chip>
          )}
        </For>
        <Show when={props.panes.includes("review") && changesReader()} keyed>
          {(reader) => (
            <span data-vxs-part="panel-file">
              <Chip
                file
                kind={kind()}
                selected={false}
                current
                title={reader.file}
                closeLabel={language.t("vxs.panels.closeTab", { label: getFilename(reader.file) })}
                onPick={() => props.onPick("review")}
                onClose={reader.close}
              >
                <span data-slot="glyph">
                  <FileGlyph />
                </span>
                <span data-slot="name">{getFilename(reader.file)}</span>
              </Chip>
            </span>
          )}
        </Show>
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
          <AddMenu
            active={props.active}
            session={props.session}
            onPick={props.onPick}
            onToggle={() => handFocus(props.onTogglePanel, AFTER_CLOSE, true)}
          />
        </Show>
        <span data-vxs-part="panel-close">
          <button
            type="button"
            aria-label={language.t("vxs.panels.close")}
            title={`${language.t("vxs.panels.close")}  Esc`}
            onClick={() => handFocus(props.onClosePanel, AFTER_CLOSE)}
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
          <PartBoundary kind="pane" name={props.session()?.id}>
            {panel.render(ctx)}
          </PartBoundary>
        </div>
      )}
    </Show>
  )
}

/**
 * A command per pane this session can open (`panels.open.<id>`), registered while the session's side panel is mounted;
 * `ctx.openPanel(id)` runs it from anywhere. A key or ⌘K hides the side panel when the pane is already on show; "/" and
 * code only open it. Today's panes stay out of ⌘K, which has their own commands, and Changes keeps its key on
 * `review.toggle`.
 * `covers`: the panel lies over the chat, in a narrow window. What the chat opens by itself then goes where the browser
 * and the cloud computer have a place of their own; a person still picks both in the Panels menu.
 */
export function SignaturePanelShortcuts(props: { session: () => Session; open(id: string): void; covers: boolean }) {
  const command = useCommand()
  const language = useLanguage()
  const layout = useSessionLayout()
  const state = useSidePanelState()
  const ctx = usePanelContext(props.session)
  panels.list().forEach((panel) => panel.hold?.(ctx))
  const apart = (id: string) => props.covers && (id === "preview" || id === CLOUD_PANE)
  command.register("vector-signature-panes", () =>
    panels
      .openable(ctx)
      .filter((panel) => !apart(panel.id))
      .map((panel) => ({
        id: panelCommand(panel.id),
        title: language.t("vxs.panels.toggle", { pane: ctx.t(panel.label) }),
        category: language.t("vxs.frame.group.navigation"),
        keybind: panel.id === "review" ? undefined : panel.shortcut,
        hidden: LEGACY_PANEL_IDS.some((id) => id === panel.id),
        shell: true,
        onSelect: (source) => {
          const now = state()
          if ((source === "keybind" || source === "palette") && now.open && now.active === panel.id)
            return layout.view().reviewPanel.close()
          props.open(panel.id)
          panel.onCommand?.(ctx, source)
        },
      })),
  )
  return null
}
