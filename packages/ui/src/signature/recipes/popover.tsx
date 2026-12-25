import { Popover, usePopoverContext } from "@kobalte/core/popover"
import {
  createEffect,
  createMemo,
  mergeProps,
  onCleanup,
  Show,
  splitProps,
  untrack,
  type ComponentProps,
  type ParentProps,
} from "solid-js"
import { dismissWhile, leaveOnClose } from "./closing"
import { overDialog } from "./over-dialog"

/**
 * Signature popover recipe (BLEND 2.5: menus and popovers share one surface). Kobalte Popover
 * underneath; the surface CSS lives in recipes/menu.css (data-vxs="popover") and the padding
 * variants in recipes/popover.css. Gutter 6, opens upward when there is no room below.
 *
 * Keyboard: opening moves focus in, Tab stays inside, and Escape or a close hands focus back to the trigger. Opened
 * by a click with the pointer the surface itself takes the focus, so nothing in it draws a ring until a key is used.
 * Closed by one, the trigger has the focus without a ring.
 */

export type VxsPopoverProps = ComponentProps<typeof Popover>

export function VxsPopover(props: VxsPopoverProps) {
  const merged = mergeProps({ gutter: 6, flip: true }, props)
  return <Popover {...merged} />
}

export const VxsPopoverTrigger = Popover.Trigger
export const VxsPopoverAnchor = Popover.Anchor
export const VxsPopoverTitle = Popover.Title
export const VxsPopoverDescription = Popover.Description
export const VxsPopoverCloseButton = Popover.CloseButton

export type VxsPopoverContentProps = ParentProps<
  Omit<ComponentProps<typeof Popover.Content>, "children"> & {
    /** Width in px. Omit to size to content. */
    width?: number
    /** Padding 0 instead of the menu's 4, for popovers that draw their own sections. */
    flush?: boolean
    /** Render in a portal (default true). Turn off only when the caller mounts the surface itself. */
    portal?: boolean
  }
>

/** The browser's own option, which TypeScript does not know yet. */
const NO_RING: FocusOptions & { focusVisible: boolean } = { preventScroll: true, focusVisible: false }

/** The stops Tab makes inside a surface, in page order. */
const stops = (surface: HTMLElement) =>
  [...surface.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, [tabindex], [contenteditable]")].filter(
    (el) => el.tabIndex >= 0 && !el.hasAttribute("disabled") && el.getClientRects().length > 0,
  )

export function VxsPopoverContent(props: VxsPopoverContentProps) {
  const [local, rest] = splitProps(props, ["width", "flush", "portal", "style", "children", "onOpenAutoFocus", "onCloseAutoFocus", "onEscapeKeyDown", "onKeyDown", "ref"])
  const context = usePopoverContext()
  // True from a click on the trigger made with the pointer until the popover closes. A click made by a key has no
  // click count; a popover opened from code has no click at all.
  let pointer = false
  // The same for the click on the trigger that closed it. Kobalte keeps the press from the browser, which then takes the
  // focus coming back for a key's and draws a ring.
  let pressed = false
  createEffect(() => {
    const trigger = context.triggerRef()
    if (!trigger) return
    const note = (event: MouseEvent) => {
      pointer = event.detail > 0
      pressed = pointer && context.isOpen()
    }
    trigger.addEventListener("click", note, true)
    onCleanup(() => trigger.removeEventListener("click", note, true))
  })
  createEffect(() => {
    if (!context.isOpen()) pointer = false
  })
  let surface: HTMLElement | undefined
  leaveOnClose(
    context.isOpen,
    () => {
      const at = document.activeElement
      return at instanceof HTMLElement && surface?.contains(at) ? at : undefined
    },
    () => {
      const ring = pressed ? NO_RING : { preventScroll: true }
      return () => context.triggerRef()?.focus(ring)
    },
  )
  const drawn = () => (
    <Popover.Content
      {...mergeProps(rest, dismissWhile(context.isOpen))}
      ref={(el: HTMLDivElement) => {
        surface = el
        if (typeof local.ref === "function") local.ref(el)
      }}
      // On its way out it takes no press: a second Enter would press the same button again.
      inert={!context.isOpen() || undefined}
      data-vxs="popover"
      data-over-dialog={overDialog()}
      data-flush={local.flush ? "" : undefined}
      style={{ ...(typeof local.style === "object" ? local.style : {}), ...(local.width ? { width: `${local.width}px` } : {}) }}
      // Kobalte asks inside an effect of its own, which must not run again for what is read here: it would give the
      // focus back to the trigger.
      onOpenAutoFocus={(event: Event) => {
        untrack(() => local.onOpenAutoFocus?.(event))
        if (event.defaultPrevented || !pointer || !(event.currentTarget instanceof HTMLElement)) return
        // A text field takes the focus either way: it shows a caret, not a ring.
        if (stops(event.currentTarget)[0]?.matches("input, textarea, [contenteditable]")) return
        event.preventDefault()
        const surface = event.currentTarget
        untrack(() => surface.focus({ preventScroll: true }))
      }}
      onCloseAutoFocus={(event: Event) => {
        local.onCloseAutoFocus?.(event)
        const back = pressed
        pressed = false
        if (event.defaultPrevented || !back) return
        event.preventDefault()
        context.triggerRef()?.focus(NO_RING)
      }}
      // The Escape that takes back a word being written with an input method is not the popover's.
      onEscapeKeyDown={(event: KeyboardEvent) => {
        local.onEscapeKeyDown?.(event)
        if (event.isComposing) event.preventDefault()
      }}
      onKeyDown={(event: KeyboardEvent & { currentTarget: HTMLDivElement; target: Element }) => {
        if (typeof local.onKeyDown === "function") local.onKeyDown(event)
        if (event.key !== "Tab" || event.defaultPrevented) return
        // Tab stays in the open popover, as it does in a menu. The surface is drawn at the end of the page: the stop
        // after its last one is the page itself, with the popover still open.
        const list = stops(event.currentTarget)
        const edge = event.shiftKey ? list[0] : list.at(-1)
        if (edge && document.activeElement !== edge && !(event.shiftKey && document.activeElement === event.currentTarget)) return
        event.preventDefault()
        ;(event.shiftKey ? list.at(-1) : list[0])?.focus({ preventScroll: true })
      }}
    >
      {local.children}
    </Popover.Content>
  )
  // Opened again before it was gone it is drawn anew: Kobalte gives a surface its first focus only when it is made.
  const times = createMemo<number>((count) => (context.isOpen() ? count + 1 : count), 0)
  // A function, so the surface is created where it is rendered, once the popover is open. Built earlier, Kobalte's
  // focus scope has no element and focus neither moves in nor comes back.
  const body = () => (
    <Show when={times()} keyed>
      {(_) => drawn()}
    </Show>
  )
  return (
    <Show when={local.portal !== false} fallback={<Show when={context.contentPresent()}>{body()}</Show>}>
      <Popover.Portal>{body()}</Popover.Portal>
    </Show>
  )
}
