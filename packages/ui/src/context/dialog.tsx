import {
  type Accessor,
  createContext,
  createEffect,
  createMemo,
  createRoot,
  createSignal,
  getOwner,
  on,
  onCleanup,
  type Owner,
  type ParentProps,
  runWithOwner,
  useContext,
  type JSX,
  startTransition,
  For,
} from "solid-js"
import { Dialog as Kobalte } from "@kobalte/core/dialog"
import { makeEventListener } from "@solid-primitives/event-listener"

type DialogElement = () => JSX.Element

// Dialogs must stay above Vector's full-screen editor, browser, canvas, and
// workspace surfaces while remaining below toasts and tooltips.
const DIALOG_BASE_Z_INDEX = 300

type Active = {
  id: string
  node: JSX.Element
  dispose: () => void
  /** Where the dialog was opened. */
  owner: Owner
  /** The dialog's own root, under which everything in it lives. */
  root: Owner
  onClose?: () => void
  setClosing: (closing: boolean) => void
  /** What had focus in the dialog below when this one was pushed; it gets focus back on close. */
  restoreFocus?: HTMLElement
}

const Context = createContext<ReturnType<typeof init>>()

function init() {
  const [stack, setStack] = createSignal<Active[]>([])
  /** The modals drawn outside this stack, each as what makes it go. */
  const [held, setHeld] = createSignal<(() => void)[]>([])
  const timer = { current: undefined as ReturnType<typeof setTimeout> | undefined }
  const lock = { value: false }

  onCleanup(() => {
    if (timer.current === undefined) return
    clearTimeout(timer.current)
    timer.current = undefined
  })

  const close = (id?: string) => {
    const items = stack()
    const current = id ? items.find((item) => item.id === id) : items.at(-1)
    if (!current || lock.value) return
    lock.value = true
    current.onClose?.()
    current.setClosing(true)

    const closed = current.id
    if (timer.current !== undefined) {
      clearTimeout(timer.current)
      timer.current = undefined
    }

    timer.current = setTimeout(() => {
      timer.current = undefined
      current.dispose()
      setStack((items) => items.filter((item) => item.id !== closed))
      lock.value = false
      // Kobalte restores focus only to a trigger, and pushed dialogs are opened without one, so focus would be
      // left on the page body. Its own restore is a timer queued by dispose above; step in after it, and only if
      // nothing took focus.
      const restore = current.restoreFocus
      if (!restore) return
      // It can also be away for a moment: while something in a dialog still loads, the page behind it is taken out.
      const giveBack = (tries: number) => {
        const active = document.activeElement
        if (active && active !== document.body) return
        if (restore.isConnected) return restore.focus({ preventScroll: true })
        if (tries > 0) setTimeout(giveBack, 50, tries - 1)
      }
      setTimeout(giveBack, 0, 40)
    }, 100)
  }

  createEffect(() => {
    if (stack().length === 0) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      // A key recorder inside a dialog takes Escape as part of a shortcut, or as its own cancel. This listener runs
      // first (window, capture), so the recorder marks itself instead of stopping the event.
      if (event.target instanceof Element && event.target.closest("[data-dialog-keys='capture']")) return
      close()
      event.preventDefault()
      event.stopPropagation()
    }

    // A focused control can leave the page while its dialog stays, such as Disconnect with its provider's row. The
    // browser blurs it first, Kobalte's focus trap focuses it again in that same event, and Chromium then sends every
    // key to the removed control: nothing on the page hears Escape or Tab. The dialog takes the focus instead, after
    // the restore timers a closing menu queues, and only if nothing else took it. An option can leave an open list the
    // same way, and then the list takes it: with the focus inside, its close hands it back to the list's button.
    const onFocusOut = (event: FocusEvent) => {
      const left = event.target
      if (!(left instanceof Element)) return
      const dialog = left.closest<HTMLElement>("[data-dialog-layer] [role='dialog']")
      if (!dialog) return
      const list = left.closest<HTMLElement>("[role='listbox'], [role='menu']")
      setTimeout(() => {
        if (left.isConnected) return
        for (const next of [list, dialog]) {
          const active = document.activeElement
          if (active && active !== document.body) return
          if (next?.isConnected) next.focus({ preventScroll: true })
        }
      }, 0)
    }

    makeEventListener(window, "keydown", onKeyDown, { capture: true })
    makeEventListener(document, "focusout", onFocusOut)
  })

  const mount = (
    element: DialogElement,
    owner: Owner,
    onClose: (() => void) | undefined,
    layer: number,
    restoreFocus?: HTMLElement,
  ) => {
    const id = Math.random().toString(36).slice(2)
    const zIndex = DIALOG_BASE_Z_INDEX + layer * 10
    let dispose: (() => void) | undefined
    let root: Owner | null | undefined
    let setClosing: ((closing: boolean) => void) | undefined

    const node = runWithOwner(owner, () =>
      createRoot((d: () => void) => {
        dispose = d
        root = getOwner()
        const [closing, setClosingSignal] = createSignal(false)
        setClosing = setClosingSignal
        // A layer with a dialog pushed on top of it is inert until that dialog is gone. Its Kobalte focus trap is
        // not paused by the push (measured: Settings kept its trap listeners and sentinels under Add server), so it
        // kept pulling focus back and nothing in the top dialog could be typed into. Focus cannot land on an inert
        // element, so the covered trap's refocus becomes a no-op; single dialogs never have a layer above them.
        const covered = () => {
          const items = stack()
          const index = items.findIndex((item) => item.id === id)
          return index !== -1 && index < items.length - 1
        }
        return (
          <Kobalte
            modal
            open={!closing()}
            onOpenChange={(open: boolean) => {
              if (open) return
              close(id)
            }}
          >
            <Kobalte.Portal>
              <Kobalte.Overlay
                data-component="dialog-overlay"
                style={{ "z-index": String(zIndex) }}
                onClick={() => close(id)}
              />
              <div
                data-dialog-layer={layer}
                inert={covered() || undefined}
                style={{
                  position: "fixed",
                  inset: "0",
                  "z-index": String(zIndex),
                  display: "flex",
                  "align-items": "center",
                  "justify-content": "center",
                  "pointer-events": "none",
                }}
              >
                {element()}
              </div>
            </Kobalte.Portal>
          </Kobalte>
        )
      }),
    )

    if (!dispose || !root || !setClosing) return

    // Two modals at once would each hide the other from a screen reader and keep the keyboard from it.
    for (const giveWay of held()) giveWay()
    const active: Active = { id, node, dispose, owner, root, onClose, setClosing, restoreFocus }
    setStack((items) => [...items, active])
  }

  const push = (element: DialogElement, owner: Owner, onClose?: () => void) => {
    if (timer.current !== undefined) {
      clearTimeout(timer.current)
      timer.current = undefined
    }
    lock.value = false
    const focused = typeof document === "undefined" ? null : document.activeElement
    mount(element, owner, onClose, stack().length, focused instanceof HTMLElement ? focused : undefined)
  }

  const show = (element: DialogElement, owner: Owner, onClose?: () => void) => {
    for (const item of stack()) item.dispose()
    setStack([])
    if (timer.current !== undefined) {
      clearTimeout(timer.current)
      timer.current = undefined
    }
    lock.value = false
    mount(element, owner, onClose, 0)
  }

  const hold = (giveWay: () => void) => {
    setHeld((items) => [...items, giveWay])
    onCleanup(() => setHeld((items) => items.filter((item) => item !== giveWay)))
  }

  return {
    stack,
    held,
    hold,
    close,
    show,
    push,
  }
}

export function DialogProvider(props: ParentProps) {
  const ctx = init()
  return (
    <Context.Provider value={ctx}>
      {props.children}
      <div data-component="dialog-stack">
        <For each={ctx.stack()}>{(item) => item.node}</For>
      </div>
    </Context.Provider>
  )
}

/**
 * For a modal that is not a layer of this stack (a VxsDialog, a drawer of the new design). While a layer opened after
 * it lies above, the modal is inert, as a covered layer is: its focus trap would keep the keyboard from the layer.
 * When that layer is gone and nothing took the focus, it goes back to where it was. While it is open the app's shortcuts
 * wait, as they do for a layer (`hold`). Does nothing where there is no DialogProvider.
 */
export function useLayersAbove(input: { panel: Accessor<HTMLElement | undefined>; open?: Accessor<boolean> }) {
  const ctx = useContext(Context)
  if (!ctx) return
  const open = createMemo(() => input.open?.() ?? true)
  // It counts as an open dialog, so the app's shortcuts wait. A layer that opens over it leaves it as it is.
  createEffect(() => open() && ctx.hold(() => undefined))
  const before = createMemo(on(open, (value) => new Set(value ? ctx.stack().map((item) => item.id) : undefined)))
  const covered = createMemo(() => open() && ctx.stack().some((item) => !before().has(item.id)))
  let last: Element | null = null
  createEffect(
    on(
      covered,
      (value) => {
        const panel = input.panel()
        if (!panel) return
        if (value && panel.contains(document.activeElement)) last = document.activeElement
        panel.inert = value
        if (value) return
        // After the layer's own focus scope let go.
        setTimeout(() => {
          if (document.activeElement !== document.body) return
          const back = last instanceof HTMLElement && last.isConnected ? last : panel
          back.focus({ preventScroll: true })
        })
      },
      { defer: true },
    ),
  )
}

export function useDialog() {
  const ctx = useContext(Context)
  const owner = getOwner()

  if (!owner) {
    throw new Error("useDialog must be used within a DialogProvider")
  }
  if (!ctx) {
    throw new Error("useDialog must be used within a DialogProvider")
  }

  // What opens from inside a dialog belongs where that dialog was opened, because its own owner goes with it. Anything
  // else keeps its own owner, and the contexts there, also while a dialog it has nothing to do with is still closing.
  const base = () => ctx.stack().findLast((item) => within(owner, item.root))?.owner ?? owner

  return {
    /** A dialog is open: one of this stack, or a modal that holds (`hold`). The page behind takes no keys or drops. */
    get active() {
      return ctx.stack().at(-1) ?? (ctx.held().length > 0 || undefined)
    },
    /**
     * Counts the calling component as an open dialog while it lives: for a modal drawn outside this stack. `giveWay`
     * closes it: a dialog of the stack that opens takes its place, as it would take another dialog's.
     */
    hold(giveWay: () => void) {
      ctx.hold(giveWay)
    },
    show(element: DialogElement, onClose?: () => void) {
      const parent = base()
      return startTransition(() => ctx.show(element, parent, onClose))
    },
    push(element: DialogElement, onClose?: () => void) {
      const parent = base()
      return startTransition(() => ctx.push(element, parent, onClose))
    },
    close() {
      ctx.close()
    },
  }
}

function within(owner: Owner | null, root: Owner): boolean {
  if (!owner) return false
  return owner === root || within(owner.owner, root)
}
