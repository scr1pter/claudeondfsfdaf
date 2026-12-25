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
 * back for it and returns, but never from under the pointer or the keyboard. One that stays without a button says what
 * is being done now: it comes before what was there, and steps back only for what comes later. A line that only says
 * something is done makes way for the next toast at once, and any other without a button that goes by itself after ten
 * seconds: what waits can be a question, and how long a tool's words stand is the tool's choice.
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
  /** A card that says something was done: without an icon it has the boards' green check. */
  done?: boolean
  actions?: VxsToastAction[]
  /** aria-label of the dismiss button. A card takes the region's; a line and a pill have none unless given. */
  dismissLabel?: string
  /** ms before it goes; 5000 unless given, and never under 10000 with a button in it. */
  duration?: number
  /** Stays until it is closed: give it a dismissLabel or an action. */
  persistent?: boolean
}

const WITH_BUTTON = 10_000
/** Time to have read a toast without a button. After it, one that came later does not wait for the rest of its time. */
const READ = 4_000

/** `doing` stays and has no button: it says what Vector does right now ("Checking…"), so it is on show at once. */
type Waiting = { id: number; stays: boolean; brief: boolean; doing: boolean; button: boolean }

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
      doing: !!props.persistent && !buttons(),
      button: buttons() > 0,
      brief: variant() !== "card" && !props.persistent && !buttons(),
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
      data-described={variant() === "card" && props.description ? "" : undefined}
      data-done={props.done && !props.icon ? "" : undefined}
      data-others={region?.others() ? "" : undefined}
    >
      <Show when={props.icon ?? (props.done || variant() === "line")}>
        <span data-part="icon" aria-hidden="true">
          {props.icon ?? (
            <Show
              when={variant() === "line"}
              fallback={
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.25"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <circle cx="8" cy="8" r="6.1" />
                  <path d="M5.6 8.2l1.7 1.7 3.1-3.3" />
                </svg>
              }
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />
              </svg>
            </Show>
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
            <svg
              data-part="glyph"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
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

/** Where the keyboard was before it came to a toast; it goes back there when that toast is taken away. */
let from: HTMLElement | undefined

/** For a button that hands the keyboard to what it opens. */
export const forgetToastFocus = () => {
  from = undefined
}

export const dismissVxsToast = (id: number) => toaster.dismiss(id)

/** Mount once. Sits at the bottom of the stage; the frame sets --vxs-stage-left on it to the sidebar width. */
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
  const waiting: Waiting[] = []
  // The toasts that were there when the one on show came: a done line makes way only for one that came later.
  let known = new Set<number>()
  let settling = false
  let closed = false
  let since = 0
  let later: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(later))
  const [front, setFront] = createSignal<number>()
  const [others, setOthers] = createSignal(0)

  // A toast that comes up under a pointer that rests there is not held by it: only one the person moves onto is.
  const pointer = { x: NaN, y: NaN, over: false }
  const onMove = (event: PointerEvent) => {
    const on = event.target instanceof Node && !!list?.contains(event.target)
    // The browser reports a move too when the page changes under a pointer that rests.
    if (event.clientX === pointer.x && event.clientY === pointer.y)
      return void (on && !pointer.over && event.stopPropagation())
    Object.assign(pointer, { x: event.clientX, y: event.clientY, over: on })
  }
  window.addEventListener("pointermove", onMove, true)
  onCleanup(() => window.removeEventListener("pointermove", onMove, true))
  const held = () => !!list && ((pointer.over && list.matches(":hover")) || list.contains(document.activeElement))
  const pick = () => {
    const now = waiting.find((item) => item.id === untrack(front))
    const late = (item: Waiting) => !known.has(item.id)
    const doing = now && waiting.find((item) => item.doing && late(item))
    const read = !!now && !now.stays && !now.button && document.hasFocus() && performance.now() - since >= READ
    const yields =
      now?.brief || read
        ? waiting.some(late)
        : now?.stays
          ? waiting.some((item) => (now.doing ? late(item) : !item.stays || (item.doing && late(item))))
          : !!doing
    const keep = now && (held() || !yields)
    const next = keep
      ? now
      : doing ||
        (waiting.find((item) => !item.stays && item !== now) ??
          (now?.doing ? waiting.find(late) : undefined) ??
          // The newest of those that stay, or a question would hide what is being done now.
          waiting.findLast((item) => item.stays))
    // What has been read, or only said that something is done, is not shown again.
    if (now && (now.brief || read) && next && next !== now) toaster.dismiss(now.id)
    clearTimeout(later)
    // While it is held, the pointer or the keyboard that leaves it looks again.
    if (next && !next.stays && !next.button && !read && document.hasFocus())
      later = setTimeout(pick, READ - (next === now ? performance.now() - since : 0))
    if (next !== now) {
      known = new Set(waiting.map((item) => item.id))
      since = performance.now()
      pointer.over = false
    }
    setOthers(waiting.length - (next ? 1 : 0))
    setFront(next?.id)
    props.onShown?.(!!next)
  }
  const crowded = createMemo(() => others() > 0)
  createEffect(() => {
    const id = front()
    if (!crowded() || !waiting.some((item) => item.id === id && !item.stays && !item.button)) return
    const timer = setInterval(() => !held() && document.hasFocus() && toaster.dismiss(id!), WITH_BUTTON)
    onCleanup(() => clearInterval(timer))
  })
  // Away from the window nothing is read: the time starts again when the person is back.
  const onBack = () => {
    since = performance.now()
    pick()
  }
  window.addEventListener("focus", onBack)
  onCleanup(() => window.removeEventListener("focus", onBack))
  // A toast that is taken away under the pointer or the focus sends no leaving event, and its region would hold the
  // time of every later toast. The keyboard goes back to where it was.
  const settle = () =>
    requestAnimationFrame(() => {
      if (!list) return
      // What had the keyboard can be gone, or switched off since (Stop, once everything is stopped).
      const places = [from, closed ? props.rest : undefined]
      closed = false
      // A button of the toast may have a place of its own for the keyboard, which it gives two frames after the press.
      if (document.activeElement === document.body)
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            for (const place of places) {
              if (document.activeElement !== document.body) return
              const target = typeof place === "function" ? place() : place
              target?.focus({ preventScroll: true })
            }
          }),
        )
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
            }}
            onFocusOut={(event) => {
              const left = event.target
              const to = event.relatedTarget
              // From one button to the next: the focus has not left.
              if (to instanceof Node && list?.contains(to)) return
              queueMicrotask(() => {
                // Left by the person, not because the toast went: nothing to give back later.
                if (left.isConnected) from = undefined
                pick()
              })
            }}
            onClick={(event: MouseEvent) => {
              if (event.target instanceof Element && event.target.closest('[data-vxs="toast"] button')) closed = true
            }}
            // Heard after the toast itself, which Escape has closed: the key does not close the page under it too.
            onKeyDown={(event: KeyboardEvent) => {
              if (event.key !== "Escape" || !(event.target instanceof Element)) return
              if (!event.target.closest('[data-vxs="toast"]')) return
              closed = true
              event.preventDefault()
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
