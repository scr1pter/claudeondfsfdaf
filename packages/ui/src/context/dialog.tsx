import {
  createContext,
  createEffect,
  createRoot,
  createSignal,
  getOwner,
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
  owner: Owner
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
      setTimeout(() => {
        if (!restore.isConnected) return
        const active = document.activeElement
        if (active && active !== document.body) return
        restore.focus({ preventScroll: true })
      }, 0)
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

    makeEventListener(window, "keydown", onKeyDown, { capture: true })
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
    let setClosing: ((closing: boolean) => void) | undefined

    const node = runWithOwner(owner, () =>
      createRoot((d: () => void) => {
        dispose = d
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

    if (!dispose || !setClosing) return

    // Two modals at once would each hide the other from a screen reader and keep the keyboard from it.
    for (const giveWay of held()) giveWay()
    const active: Active = { id, node, dispose, owner, onClose, setClosing, restoreFocus }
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
 * Counts the calling component as an open dialog while it lives, as `useDialog().hold` does. For a part that is also
 * drawn where there is no DialogProvider: there it does nothing. A dialog of the stack that opens leaves it as it is.
 */
export function holdDialog() {
  useContext(Context)?.hold(() => undefined)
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
      const base = ctx.stack().at(-1)?.owner ?? owner
      return startTransition(() => ctx.show(element, base, onClose))
    },
    push(element: DialogElement, onClose?: () => void) {
      const base = ctx.stack().at(-1)?.owner ?? owner
      return startTransition(() => ctx.push(element, base, onClose))
    },
    close() {
      ctx.close()
    },
  }
}
