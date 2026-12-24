import { Toast, toaster } from "@kobalte/core/toast"
import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
  untrack,
  useContext,
  type JSX,
} from "solid-js"
import { Portal } from "solid-js/web"

/**
 * Signature toast recipe (APP MAP shell rows: bottom of the stage, menu recipe; SCREENS 7 pill).
 * Kobalte Toast underneath, looks from recipes/toast.css (data-vxs hooks). Everything visible is
 * a prop, so the caller translates. Region z-index 60 (SIG 6).
 *
 * One toast shows at a time, as the boards draw it. One that goes by itself comes before one that stays, which steps
 * back for it and returns, but never from under the pointer or the keyboard. A line that only says something is done
 * makes way for the next toast at once, and any other without a button after ten seconds: what waits can be a question,
 * and how long a tool's words stand is the tool's choice.
 */

export type VxsToastAction = {
  label: string
  onClick: () => void
}

export type VxsToastOptions = {
  title: JSX.Element
  description?: JSX.Element
  /** "line" (the boards' one line with its check), "card" (words and buttons) or "pill" (24 tall, SCREENS 7). */
  variant?: "line" | "card" | "pill"
  /** Drawn before the words. A line without one has the check. */
  icon?: JSX.Element
  actions?: VxsToastAction[]
  /** aria-label of the dismiss button. A card takes the region's; a line and a pill have none unless given. */
  dismissLabel?: string
  /** ms before it goes; 5000 unless given, and never under 10000 with a button in it. */
  duration?: number
  /** Stays until it is closed: give it a dismissLabel or an action. */
  persistent?: boolean
}

const WITH_BUTTON = 10_000

type Waiting = { id: number; stays: boolean; brief: boolean; says: boolean }

const RegionContext = createContext<{
  front: () => number | undefined
  others: () => number
  dismissLabel: () => string | undefined
  add: (item: Waiting) => void
  remove: (id: number) => void
}>()

function VxsToastBody(props: VxsToastOptions & { toastId: number }) {
  const region = useContext(RegionContext)
  const variant = () => props.variant ?? "card"
  // A card can always be closed; the other two say one thing and go.
  const close = () => props.dismissLabel ?? (variant() === "card" ? region?.dismissLabel() : undefined)
  const buttons = () => props.actions?.length ?? 0
  onMount(() =>
    region?.add({
      id: props.toastId,
      stays: !!props.persistent,
      brief: variant() !== "card" && !props.persistent && !buttons(),
      says: !props.persistent && !buttons(),
    }),
  )
  onCleanup(() => region?.remove(props.toastId))
  const front = () => !region || region.front() === props.toastId
  // One that returns is a new live region to the browser, which would read its words out again.
  const [read, setRead] = createSignal(false)
  createEffect((before) => {
    if (before && !front()) setRead(true)
    return front()
  }, false)
  const toast = () => (
    <Toast
      toastId={props.toastId}
      duration={buttons() ? Math.max(props.duration ?? 0, WITH_BUTTON) : props.duration}
      persistent={props.persistent}
      hidden={!front()}
      aria-live={read() ? "off" : undefined}
      data-vxs="toast"
      data-variant={variant()}
      data-stacked={buttons() > 1 || (buttons() && props.description) ? "" : undefined}
      data-others={region?.others() ? "" : undefined}
    >
      <Show when={props.icon ?? variant() === "line"}>
        <span data-part="icon" aria-hidden="true">
          {props.icon ?? (
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />
            </svg>
          )}
        </span>
      </Show>
      <div data-part="content">
        <Toast.Title data-part="title">{props.title}</Toast.Title>
        <Show when={props.description}>
          <Toast.Description data-part="description">{props.description}</Toast.Description>
        </Show>
      </div>
      <Show when={buttons()}>
        <div data-part="actions">
          <For each={props.actions}>
            {(a) => (
              <button
                type="button"
                data-vxs="toast-action"
                onClick={() => {
                  a.onClick()
                  toaster.dismiss(props.toastId)
                }}
              >
                {a.label}
              </button>
            )}
          </For>
        </div>
      </Show>
      <Show when={close()}>
        {(label) => (
          <Toast.CloseButton data-vxs="toast-close" aria-label={label()}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
            </svg>
          </Toast.CloseButton>
        )}
      </Show>
    </Toast>
  )
  // One that goes by itself is drawn when its turn comes, so its time starts then. One that stays is only hidden.
  return <Show when={props.persistent || front()}>{toast()}</Show>
}

const shown: { id: number; key: string }[] = []

/** Shows a toast and returns its id. Needs a VxsToastRegion mounted somewhere. */
export function showVxsToast(options: VxsToastOptions) {
  // The same words again, while they still wait or show, are one toast.
  const key =
    typeof options.title === "string" &&
    typeof (options.description ?? "") === "string" &&
    !options.actions?.length &&
    !options.persistent
      ? `${options.variant ?? "card"}\n${options.title}\n${options.description ?? ""}`
      : undefined
  const same = key === undefined ? undefined : shown.find((item) => item.key === key)
  if (same) return same.id
  const id = toaster.show((p) => {
    onCleanup(() => {
      const at = shown.findIndex((item) => item.id === p.toastId)
      if (at >= 0) shown.splice(at, 1)
    })
    return <VxsToastBody {...options} toastId={p.toastId} />
  })
  if (key !== undefined) shown.push({ id, key })
  return id
}

export const dismissVxsToast = (id: number) => toaster.dismiss(id)

/** Mount once. Sits at the bottom of the stage; the frame sets --vxs-toast-left to the sidebar width. */
export function VxsToastRegion(props: {
  label?: string
  /** aria-label of the × on every card. */
  dismissLabel?: string
  ref?: (region: HTMLDivElement) => void
  /** What takes the keyboard after a × when nothing had it before. */
  rest?: () => HTMLElement | null | undefined
  /** Whether a toast is on show. */
  onShown?: (shown: boolean) => void
}) {
  let list: HTMLElement | undefined
  let from: HTMLElement | undefined
  // The toast that has the keyboard.
  let focused: number | undefined
  const waiting: Waiting[] = []
  // The toasts that were there when the one on show came: a done line makes way only for one that came later.
  let known = new Set<number>()
  let settling = false
  let closed = false
  const [front, setFront] = createSignal<number>()
  const [others, setOthers] = createSignal(0)

  const held = () => !!list && (list.matches(":hover") || list.contains(document.activeElement))
  const pick = () => {
    const now = waiting.find((item) => item.id === untrack(front))
    const yields = now?.brief ? waiting.some((item) => !known.has(item.id)) : now?.stays && waiting.some((item) => !item.stays)
    const keep = now && (held() || !yields)
    const next = keep ? now : (waiting.find((item) => !item.stays && item !== now) ?? waiting.find((item) => item.stays))
    // A done line that has made way is not shown again.
    if (now?.brief && next && next !== now) toaster.dismiss(now.id)
    if (next !== now) known = new Set(waiting.map((item) => item.id))
    setOthers(waiting.length - (next ? 1 : 0))
    setFront(next?.id)
    props.onShown?.(!!next)
  }
  const crowded = createMemo(() => others() > 0)
  createEffect(() => {
    const id = front()
    if (!crowded() || !waiting.some((item) => item.id === id && item.says)) return
    const timer = setInterval(() => !held() && document.hasFocus() && toaster.dismiss(id!), WITH_BUTTON)
    onCleanup(() => clearInterval(timer))
  })
  // A toast that is taken away under the pointer or the focus sends no leaving event, and its region would hold the
  // time of every later toast. The keyboard goes back to where it was.
  const settle = () =>
    requestAnimationFrame(() => {
      if (!list) return
      const back = from?.isConnected ? from : closed ? props.rest?.() : undefined
      closed = false
      if (document.activeElement === document.body) back?.focus({ preventScroll: true })
      if (document.activeElement === document.body || !list.contains(document.activeElement)) from = undefined
      // Away from the window the time stands still, until the person is back.
      if (held() || !document.hasFocus()) return
      settling = true
      list.dispatchEvent(new PointerEvent("pointerleave"))
      settling = false
    })

  return (
    <RegionContext.Provider
      value={{
        front,
        others,
        dismissLabel: () => props.dismissLabel,
        add: (item) => {
          waiting.push(item)
          pick()
        },
        remove: (id) => {
          const at = waiting.findIndex((item) => item.id === id)
          if (at < 0) return
          waiting.splice(at, 1)
          pick()
          settle()
        },
      }}
    >
      <Portal>
        <Toast.Region ref={props.ref} data-vxs="toast-region" limit={100} aria-label={props.label}>
          <Toast.List<"ol">
            ref={(el) => (list = el)}
            data-part="list"
            onFocusIn={(event: FocusEvent) => {
              const before = event.relatedTarget
              if (before instanceof HTMLElement && !list?.contains(before)) from = before
              focused = front()
            }}
            onFocusOut={(event) => {
              const to = event.relatedTarget
              // From one button to the next: the focus has not left.
              if (to instanceof Node && list?.contains(to)) return
              // Left before the toast went, by the person or by a button that hands the keyboard on: nothing to give
              // back later. One that goes is off the list before its buttons let go of the focus.
              if (waiting.some((item) => item.id === focused)) from = undefined
              queueMicrotask(pick)
            }}
            onClick={(event: MouseEvent) => {
              if (event.target instanceof Element && event.target.closest('[data-vxs="toast-close"]')) closed = true
            }}
            onPointerLeave={() => {
              if (!settling) queueMicrotask(pick)
            }}
          />
        </Toast.Region>
      </Portal>
    </RegionContext.Provider>
  )
}
