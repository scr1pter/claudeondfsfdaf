import { For, Show, createEffect, createMemo, on, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { makeEventListener } from "@solid-primitives/event-listener"
import { Tabs } from "@vectordevai/ui/tabs"
import { ResizeHandle } from "@vectordevai/ui/resize-handle"
import { IconButton } from "@vectordevai/ui/icon-button"
import { TooltipKeybind } from "@vectordevai/ui/tooltip"
import { DragDropProvider, DragDropSensors, DragOverlay, SortableProvider, closestCenter } from "@thisbeyond/solid-dnd"
import type { DragEvent } from "@thisbeyond/solid-dnd"
import { ConstrainDragYAxis, getDraggableId } from "@/utils/solid-dnd"

import { SortableTerminalTab } from "@/components/session"
import { Terminal } from "@/components/terminal"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useSettings } from "@/context/settings"
import { useTerminal } from "@/context/terminal"
import { useSDK } from "@/context/sdk"
import { TerminalFailureBar } from "@/features/terminal-failure/terminal-failure-bar"
import { terminalTabLabel } from "@/pages/session/terminal-label"
import { createSizing, createTerminalReveal, focusTerminalById, renamingTerminal } from "@/pages/session/helpers"
import { getTerminalHandoff, setTerminalHandoff } from "@/pages/session/handoff"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useSignature } from "@/signature/flag"
import { terminalLook } from "@/signature/screens/session-tools/terminal-look"
import { SignatureTerminalBar } from "@/signature/screens/session-tools/terminal-tabs"

export function TerminalPanel() {
  const delays = [120, 240]
  const layout = useLayout()
  const terminal = useTerminal()
  const sdk = useSDK()
  const language = useLanguage()
  const command = useCommand()
  const settings = useSettings()
  const { workspaceKey, view } = useSessionLayout()

  const opened = createMemo(() => view().terminal.opened())
  const size = createSizing()
  const signature = useSignature()
  const offset = () => (signature() ? terminalLook.heightOffset : 0)
  const height = createMemo(() =>
    signature() ? Math.max(100, layout.terminal.height() - offset()) : layout.terminal.height(),
  )
  const close = () => view().terminal.close()
  let root: HTMLDivElement | undefined
  // The page has two places for the terminals, so another panel can still be there while this one is made. The one that
  // takes its place leaves the focus with whatever has it. A terminal that had it is gone by now, and nothing has it.
  const before = document.getElementById("terminal-panel")
  const focused = document.activeElement
  let resting =
    signature() && before && opened() && focused && focused !== document.body && !before.contains(focused)
      ? terminal.active()
      : undefined

  const [store, setStore] = createStore({
    autoCreated: false,
    activeDraggable: undefined as string | undefined,
    recovered: {} as Record<string, boolean>,
    view: typeof window === "undefined" ? 1000 : (window.visualViewport?.height ?? window.innerHeight),
  })

  const max = () => store.view * 0.6
  const pane = () => Math.min(height(), max())

  onMount(() => {
    if (typeof window === "undefined") return

    const sync = () => setStore("view", window.visualViewport?.height ?? window.innerHeight)
    const port = window.visualViewport

    sync()
    makeEventListener(window, "resize", sync)
    if (port) makeEventListener(port, "resize", sync)
  })

  createEffect(() => {
    if (!opened()) {
      setStore("autoCreated", false)
      return
    }

    if (!terminal.ready() || terminal.all().length !== 0 || store.autoCreated) return
    terminal.new()
    setStore("autoCreated", true)
  })

  createEffect(
    on(
      () => terminal.all().length,
      (count, prevCount) => {
        if (prevCount === undefined || prevCount <= 0 || count !== 0) return
        if (!opened()) return
        close()
      },
    ),
  )

  const focus = (id: string) => {
    focusTerminalById(id)

    const frame = requestAnimationFrame(() => {
      if (!opened()) return
      if (terminal.active() !== id) return
      focusTerminalById(id)
    })

    const timers = delays.map((ms) =>
      window.setTimeout(() => {
        if (!opened()) return
        if (terminal.active() !== id) return
        focusTerminalById(id)
      }, ms),
    )

    return () => {
      cancelAnimationFrame(frame)
      for (const timer of timers) clearTimeout(timer)
    }
  }

  const quiet = createTerminalReveal({
    revealed: terminal.revealed,
    active: terminal.active,
    opened,
    open: (revealed) => {
      view().terminal.open()
      if (revealed.focus) onCleanup(focus(revealed.id))
    },
  })

  createEffect(
    on(
      () => [opened(), terminal.active()] as const,
      ([next, id], previous) => {
        if (previous) resting = undefined
        if (!next || !id || quiet() === id || resting === id) return
        const stop = focus(id)
        onCleanup(stop)
      },
    ),
  )

  createEffect(() => {
    if (opened()) return
    const active = document.activeElement
    if (!(active instanceof HTMLElement)) return
    if (!root?.contains(active)) return
    active.blur()
  })

  createEffect(() => {
    const dir = sdk().directory
    if (!dir) return
    if (!terminal.ready()) return
    language.locale()

    setTerminalHandoff(
      workspaceKey(),
      terminal.all().map((pty) =>
        terminalTabLabel({
          title: pty.title,
          titleNumber: pty.titleNumber,
          t: language.t as (key: string, vars?: Record<string, string | number | boolean>) => string,
        }),
      ),
    )
  })

  const handoff = createMemo(() => {
    const dir = sdk().directory
    if (!dir) return []
    return getTerminalHandoff(workspaceKey()) ?? []
  })

  const all = terminal.all
  const ids = createMemo(() => all().map((pty) => pty.id))

  const recoverTerminal = (key: string, id: string, clone: (id: string) => Promise<void>) => {
    if (store.recovered[key]) return
    setStore("recovered", key, true)
    void clone(id)
  }

  const terminalRecoveryKey = (pty: { id: string; title: string; titleNumber: number }) => {
    return String(pty.titleNumber || pty.title || pty.id)
  }

  const markTerminalConnected = (key: string, id: string, trim: (id: string) => void) => {
    setStore("recovered", key, false)
    trim(id)
  }

  const handleTerminalDragStart = (event: unknown) => {
    const id = getDraggableId(event)
    if (!id) return
    setStore("activeDraggable", id)
  }

  const handleTerminalDragOver = (event: DragEvent) => {
    const { draggable, droppable } = event
    if (!draggable || !droppable) return

    const terminals = terminal.all()
    const fromIndex = terminals.findIndex((t) => t.id === draggable.id.toString())
    const toIndex = terminals.findIndex((t) => t.id === droppable.id.toString())
    if (fromIndex !== -1 && toIndex !== -1 && fromIndex !== toIndex) {
      terminal.move(draggable.id.toString(), toIndex)
    }
  }

  const handleTerminalDragEnd = () => {
    setStore("activeDraggable", undefined)

    const activeId = terminal.active()
    if (!activeId) return
    requestAnimationFrame(() => {
      if (terminal.active() !== activeId) return
      focusTerminalById(activeId)
    })
  }

  return (
    <div
      ref={root}
      id="terminal-panel"
      role="region"
      aria-label={language.t("terminal.title")}
      aria-hidden={!opened()}
      inert={!opened()}
      class="relative w-full shrink-0 bg-background-stronger"
      classList={{
        "transition-[height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[height] motion-reduce:transition-none":
          !size.active(),
      }}
      style={{ height: opened() ? `${pane()}px` : "0px" }}
    >
      <div class="hidden md:block" onPointerDown={() => size.start()}>
        <ResizeHandle
          classList={{
            "-top-1": settings.general.newLayoutDesigns(),
          }}
          direction="vertical"
          size={pane()}
          min={100}
          max={max()}
          collapseThreshold={50}
          onResize={(next) => {
            size.touch()
            layout.terminal.resize(next + offset())
          }}
          onCollapse={close}
        />
      </div>
      <div
        class="absolute inset-x-0 top-0 flex flex-col overflow-hidden"
        data-vxs-part={signature() ? "terminal" : undefined}
        classList={{
          "border-t border-border-weak-base": opened() && !signature(),
          "pointer-events-none": !opened(),
        }}
        style={{ height: `${pane()}px` }}
      >
        <Show
          when={terminal.ready()}
          fallback={
            <div class="flex flex-col h-full pointer-events-none">
              <div
                data-vxs-part={signature() ? "terminal-bar" : undefined}
                class="h-10 flex items-center gap-2 px-2 border-b border-border-weaker-base bg-background-stronger overflow-hidden"
              >
                <For each={handoff()}>
                  {(title) => (
                    <div class="px-2 py-1 rounded-md bg-surface-base text-14-regular text-text-weak truncate max-w-40">
                      {title}
                    </div>
                  )}
                </For>
                <div class="flex-1" />
                <div class="text-text-weak pr-2">
                  {language.t("common.loading")}
                  {language.t("common.loading.ellipsis")}
                </div>
              </div>
              <div class="flex-1 flex items-center justify-center text-text-weak">{language.t("terminal.loading")}</div>
            </div>
          }
        >
          <DragDropProvider
            onDragStart={handleTerminalDragStart}
            onDragEnd={handleTerminalDragEnd}
            onDragOver={handleTerminalDragOver}
            collisionDetector={closestCenter}
          >
            <DragDropSensors />
            <ConstrainDragYAxis />
            <div class="flex flex-col h-full">
              <Show when={signature()}>
                <SignatureTerminalBar hide={close} />
              </Show>
              <Show when={!signature()}>
                <Tabs
                  variant="alt"
                  value={terminal.active()}
                  onChange={(id) => terminal.open(id)}
                  class="!h-auto !flex-none"
                >
                  <Tabs.List class="h-10 border-b border-border-weaker-base">
                    <SortableProvider ids={ids()}>
                      <For each={all()}>{(pty) => <SortableTerminalTab terminal={pty} onClose={close} />}</For>
                    </SortableProvider>
                    <div class="h-full flex items-center justify-center">
                      <TooltipKeybind
                        title={language.t("command.terminal.new")}
                        keybind={command.keybind("terminal.new")}
                        class="flex items-center"
                      >
                        <IconButton
                          icon="plus-small"
                          variant="ghost"
                          iconSize="large"
                          onClick={terminal.new}
                          aria-label={language.t("command.terminal.new")}
                        />
                      </TooltipKeybind>
                    </div>
                  </Tabs.List>
                </Tabs>
              </Show>
              <div class="flex-1 min-h-0 relative" data-vxs-part={signature() ? "terminal-body" : undefined}>
                <Show when={opened() && terminal.active()} keyed>
                  {(id) => {
                    const ops = terminal.bind()
                    return (
                      <Show when={all().find((pty) => pty.id === id)}>
                        {(pty) => (
                          <div
                            id={`terminal-wrapper-${id}`}
                            class="absolute inset-0"
                            role={signature() ? "tabpanel" : undefined}
                            aria-labelledby={signature() ? `terminal-tab-${id}` : undefined}
                          >
                            <Terminal
                              pty={pty()}
                              autoFocus={opened() && quiet() !== id && id !== resting && !renamingTerminal()}
                              readOnly={pty().exitCode !== undefined || pty().gone === true}
                              onConnect={() => {
                                // A finished agent tab replays and closes. Its stored screen stays, since its PTY
                                // may be gone the next time it shows.
                                if (pty().exitCode !== undefined || pty().gone) return
                                markTerminalConnected(terminalRecoveryKey(pty()), id, ops.trim)
                              }}
                              onCleanup={ops.update}
                              onConnectError={() => {
                                // An agent's process cannot be started again, and a plain shell in its place would
                                // pass for it, so its tab keeps what it showed until the user closes it, marked as
                                // ended once the server says its PTY is gone.
                                if (pty().agent !== undefined) return void ops.reconcile()
                                recoverTerminal(terminalRecoveryKey(pty()), id, ops.clone)
                              }}
                            />
                          </div>
                        )}
                      </Show>
                    )
                  }}
                </Show>
              </div>
              <TerminalFailureBar />
            </div>
            <DragOverlay>
              <Show when={store.activeDraggable} keyed>
                {(id) => (
                  <Show when={all().find((pty) => pty.id === id)}>
                    {(t) => (
                      <div
                        data-vxs-part={signature() ? "terminal-drag" : undefined}
                        class="relative p-1 h-10 flex items-center bg-background-stronger text-14-regular"
                      >
                        {terminalTabLabel({
                          title: t().title,
                          titleNumber: t().titleNumber,
                          t: language.t as (key: string, vars?: Record<string, string | number | boolean>) => string,
                        })}
                      </div>
                    )}
                  </Show>
                )}
              </Show>
            </DragOverlay>
          </DragDropProvider>
        </Show>
      </div>
    </div>
  )
}
