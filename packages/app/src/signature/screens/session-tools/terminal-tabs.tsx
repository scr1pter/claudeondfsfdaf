// The terminals' tab bar (U34B; SessionTools board, view=terminal): one tab per terminal, New terminal, Hide terminal.
// pages/session/terminal-panel.tsx keeps the terminals, their order and the drag and drop around this bar.

import { For, Show, createSignal } from "solid-js"
import { createSortable, SortableProvider } from "@thisbeyond/solid-dnd"
import { VxsMenu, VxsMenuContent, VxsMenuItem } from "@vectordevai/ui/signature/recipes/menu"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useTerminal, type LocalPTY } from "@/context/terminal"
import { focusTerminalById } from "@/pages/session/helpers"
import { terminalTabLabel } from "@/pages/session/terminal-label"
import { focusNext } from "./editor"
import { Glyph } from "./glyphs"

export function SignatureTerminalBar(props: { hide: () => void }) {
  const terminal = useTerminal()
  const command = useCommand()
  const language = useLanguage()
  let list: HTMLDivElement | undefined

  const tip = (label: string, id: string) => [label, command.keybind(id)].filter(Boolean).join("  ")
  const label = (pty: LocalPTY) =>
    terminalTabLabel({
      title: pty.title,
      titleNumber: pty.titleNumber,
      t: language.t as (key: string, vars?: Record<string, string | number | boolean>) => string,
    })
  const hide = () => {
    props.hide()
    // The browser's full view hides the message box while its card is on Steps or small.
    focusNext(() => {
      const box = document.querySelector<HTMLElement>('[data-component="prompt-input"]')
      if (box?.checkVisibility({ visibilityProperty: true })) return box
      return document.querySelector<HTMLElement>('[data-vxs-tool="terminal"]')
    })
  }
  const close = (id: string) => {
    const index = terminal.all().findIndex((pty) => pty.id === id)
    const last = terminal.all().length === 1
    void terminal.close(id)
    if (last) return hide()
    focusNext(() => {
      const tabs = list?.querySelectorAll<HTMLElement>('[role="tab"]')
      return tabs?.[Math.min(index, tabs.length - 1)] ?? null
    })
  }
  // The arrows move between tabs without opening them: an opened terminal takes the focus.
  const move = (event: KeyboardEvent) => {
    const tabs = [...(list?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])]
    const index = tabs.findIndex((tab) => tab === event.target)
    if (index === -1) return
    const next = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    tabs[next]?.focus()
  }

  return (
    <div data-vxs-part="terminal-bar">
      <div ref={list} role="tablist" aria-label={language.t("vxs.terminal.tabs")} onKeyDown={move}>
        <SortableProvider ids={terminal.all().map((pty) => pty.id)}>
          <For each={terminal.all()}>
            {(pty) => (
              <TerminalTab
                pty={pty}
                label={label(pty)}
                selected={terminal.active() === pty.id}
                onClose={() => close(pty.id)}
              />
            )}
          </For>
        </SortableProvider>
      </div>
      <button
        type="button"
        data-component="vxs-editor-control"
        data-slot="icon"
        aria-label={language.t("command.terminal.new")}
        title={tip(language.t("command.terminal.new"), "terminal.new")}
        onClick={() => terminal.new()}
      >
        <Glyph name="plus" />
      </button>
      <span data-slot="space" />
      <button
        type="button"
        data-component="vxs-editor-control"
        data-slot="icon"
        aria-label={language.t("vxs.terminal.hide")}
        title={tip(language.t("vxs.terminal.hide"), "terminal.toggle")}
        onClick={hide}
      >
        <Glyph name="chevron" />
      </button>
    </div>
  )
}

/** The panel moves the focus into a terminal for this long after its tab is picked. */
const FOCUS_SETTLES = 400

function TerminalTab(props: { pty: LocalPTY; label: string; selected: boolean; onClose: () => void }) {
  const terminal = useTerminal()
  const language = useLanguage()
  const sortable = createSortable(props.pty.id)
  const [renaming, setRenaming] = createSignal(false)
  const [menu, setMenu] = createSignal<{ x: number; y: number }>()
  let tab: HTMLButtonElement | undefined
  let renamedAt = 0

  const ended = () => {
    if (props.pty.exitCode !== undefined) return language.t("terminal.exited", { code: String(props.pty.exitCode) })
    return props.pty.gone ? language.t("terminal.ended") : undefined
  }
  const pick = () => {
    if (!props.selected) return terminal.open(props.pty.id)
    focusTerminalById(props.pty.id)
  }
  const rename = (value: string) => {
    if (!renaming()) return
    setRenaming(false)
    const title = value.trim()
    if (title && title !== props.pty.title) terminal.update({ id: props.pty.id, title })
  }

  return (
    <div
      use:sortable
      role="presentation"
      data-vxs-part="terminal-tab"
      data-dragging={sortable.isActiveDraggable ? "" : undefined}
      onContextMenu={(event) => {
        event.preventDefault()
        // Its own menu is drawn elsewhere in the page, but Solid hands the presses in it on to here.
        if (!event.currentTarget.contains(event.target)) return
        setMenu({ x: event.clientX, y: event.clientY })
      }}
    >
      <button
        ref={tab}
        type="button"
        role="tab"
        data-component="vxs-editor-control"
        data-slot="tab"
        id={`terminal-tab-${props.pty.id}`}
        aria-selected={props.selected}
        aria-controls={props.selected ? `terminal-wrapper-${props.pty.id}` : undefined}
        tabIndex={props.selected ? 0 : -1}
        title={[props.pty.agent ? language.t("terminal.agent") : props.label, ended()].filter(Boolean).join(" · ")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={pick}
        onDblClick={() => setRenaming(true)}
        onKeyDown={(event) => {
          if (event.key === "F2") setRenaming(true)
          if (event.key === "Delete") props.onClose()
        }}
      >
        <Show when={props.pty.agent}>
          <span role="img" data-slot="agent" aria-label={language.t("terminal.agent")}>
            <Glyph name="task" />
          </span>
        </Show>
        <span>{props.label}</span>
        <Show when={ended()}>{(text) => <span data-slot="ended">{text()}</span>}</Show>
      </button>
      <button
        type="button"
        data-component="vxs-editor-control"
        data-slot="close"
        tabIndex={props.selected ? 0 : -1}
        aria-label={language.t("vxs.terminal.close", { label: props.label })}
        title={language.t("vxs.editor.close")}
        onClick={() => props.onClose()}
      >
        <Glyph name="close" />
      </button>
      <Show when={renaming()}>
        <input
          data-slot="rename"
          aria-label={language.t("common.rename")}
          value={props.pty.title}
          ref={(input) => {
            renamedAt = performance.now()
            queueMicrotask(() => {
              input.focus()
              input.select()
            })
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onBlur={(event) => {
            // A tab picked a moment ago (the first half of a double click) still hands its terminal the focus.
            const input = event.currentTarget
            if (performance.now() - renamedAt < FOCUS_SETTLES) return queueMicrotask(() => input.focus())
            rename(input.value)
          }}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.isComposing) return
            if (event.key === "Enter") rename(event.currentTarget.value)
            if (event.key === "Escape") setRenaming(false)
            if (event.key === "Enter" || event.key === "Escape") tab?.focus()
          }}
        />
      </Show>
      <VxsMenu
        open={menu() !== undefined}
        onOpenChange={(open) => !open && setMenu(undefined)}
        placement="bottom-start"
        gutter={0}
        getAnchorRect={() => menu()}
      >
        <VxsMenuContent
          label={props.label}
          onCloseAutoFocus={(event: Event) => {
            event.preventDefault()
            // Rename was picked: its field has the focus by now.
            if (!renaming()) tab?.focus()
          }}
        >
          <VxsMenuItem shortcut="F2" onSelect={() => setRenaming(true)}>
            {language.t("common.rename")}
          </VxsMenuItem>
          <VxsMenuItem onSelect={() => props.onClose()}>{language.t("common.close")}</VxsMenuItem>
        </VxsMenuContent>
      </VxsMenu>
    </div>
  )
}
