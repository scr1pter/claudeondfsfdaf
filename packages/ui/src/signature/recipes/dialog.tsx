import { Dialog, useDialogContext } from "@kobalte/core/dialog"
import { createMemo, onCleanup, Show, splitProps, type ComponentProps, type JSX, type ParentProps } from "solid-js"
import { useLayersAbove } from "../../context/dialog"
import { dismissWhile, leaveOnClose } from "./closing"
import { firstFocus, stops } from "./first-focus"
import { menuButton } from "./menu-button"

/**
 * Signature dialog recipe with its scrim (BLEND 7.5, SCREENS 1.7, FRAME 3.10). Kobalte Dialog
 * underneath; looks come from recipes/dialog.css (data-vxs hooks). The scrim covers the whole
 * window (sidebar included): fixed, inset 0, `--vxs-scrim`. Titles, descriptions and the close
 * label are props: the caller translates.
 *
 * Keyboard: Kobalte hands the focus back to a trigger only, and most dialogs are opened without one. When nothing has
 * taken it as the dialog goes, it returns to where it was: from a menu's row, to the button of that menu.
 *
 * Closed by a key or a click it hands the focus back at once and takes nothing more while it fades out: a second Enter
 * would save again. The scrim still takes a press until it is gone, so a double click hits nothing under the dialog.
 *
 * It has the keyboard from the moment it opens. The control marked `data-vxs-focus` gets it, else the first one does.
 * `data-vxs-focus="select"` also selects the text of a field, for a name that is typed anew.
 */

export type VxsDialogProps = ParentProps<
  Omit<ComponentProps<typeof Dialog>, "children"> & {
    /** Panel width in px (BLEND 7.5: 480, 520, 560, 760). Default 560. */
    width?: number
    /** Render in a portal (default true). */
    portal?: boolean
    class?: string
    /**
     * A question that must be answered ("Restart now?"): role alertdialog. The focus starts on the safe answer, the
     * button marked `data-vxs-safe`, and always goes back to where it was. Escape and a press outside call
     * `onOpenChange(false)`, which must be the safe answer too. The header needs no close button.
     */
    alert?: boolean
    /** Closing would lose what was typed: Escape and a press outside leave it open. Its own buttons still close it. */
    held?: boolean
  }
>

/** Where each dialog gives the focus back. */
const openers = new WeakMap<Element, () => Element | null>()

/** Where the dialog that closes at this moment gives it, for the next one that opens in its place. */
let leaving: Element | null = null

/** What had the focus before. In a dialog that opened the next one and closed, it is what that one was opened from. */
function opener(at: Element | null): Element | null {
  const dialog = at?.closest('[data-vxs="dialog"]')
  if (!dialog || (dialog.isConnected && !dialog.hasAttribute("inert"))) return at
  return opener(openers.get(dialog)?.() ?? null)
}

export function VxsDialog(props: VxsDialogProps) {
  const [local, root] = splitProps(props, ["width", "portal", "class", "children", "alert", "held"])
  let content: HTMLElement | undefined
  let before: Element | null = null
  /** It has given the focus back as it closed; the person may have gone on from there. */
  let left = false
  const trigger = (event: FocusEvent) => {
    const to = event.type === "focusin" ? event.target : event.relatedTarget
    if (!(to instanceof Element) || !to.matches("[aria-haspopup]") || content?.contains(to)) return
    before = to
    listen("removeEventListener")
  }
  // Its trigger can get the focus from the trap, which takes it back before anyone else hears, or from nothing, when
  // the menu went without an animation.
  const listen = (how: "addEventListener" | "removeEventListener") => {
    document[how]("focusout", trigger as EventListener)
    document[how]("focusin", trigger as EventListener)
  }
  onCleanup(() => listen("removeEventListener"))
  const giveBack = () => {
    const to = opener(before)
    if (to instanceof HTMLElement && to.isConnected) to.focus({ preventScroll: true })
  }
  const focus = {
    onOpenAutoFocus: (event: Event) => {
      // A dialog may have given the focus to a field of its own by now; `surface` noted where it was before that.
      if (!content?.contains(document.activeElement)) before = document.activeElement
      // Opened from a menu row, the row goes away: where it was is the button of that menu. A menu that names none
      // offers the focus to its trigger.
      before = menuButton(before) ?? before
      if (!before || before === document.body) before = leaving ?? before
      if (!before || before === document.body || before.closest('[role="menu"]')) listen("addEventListener")
      const first = content?.querySelector<HTMLElement>("[data-vxs-focus]")
      if (first) {
        event.preventDefault()
        const take = () => {
          first.focus()
          if (first instanceof HTMLInputElement && first.dataset.vxsFocus === "select") first.select()
        }
        take()
        // A dialog that opened this one holds the focus until this has run, and takes it back.
        queueMicrotask(() => !content?.contains(document.activeElement) && take())
        return
      }
      // The first one is chosen a tick later. A key that comes before that is the dialog's too, or goes to the
      // field that the dialog itself has given the focus to.
      if (!content?.contains(document.activeElement)) content?.focus({ preventScroll: true })
      // The Enter that asked must not press the safe answer too, and the focus trap listens only a tick later.
      firstFocus(
        event,
        () => !content?.hasAttribute("inert"),
        (surface) => (local.alert && surface.querySelector<HTMLElement>("[data-vxs-safe]")) || stops(surface)[0],
      )
    },
    onCloseAutoFocus: (event: Event) => {
      // It was opened again as it faded out: the one drawn since has the focus.
      if (event.target !== content) return
      listen("removeEventListener")
      if ((!local.alert || left) && document.activeElement !== document.body) return
      giveBack()
    },
  }
  const stay = (event: Event) => local.held && event.preventDefault()
  // The Escape that takes back a word being written with an input method is not the dialog's.
  const escape = (event: KeyboardEvent) => (local.held || event.isComposing) && event.preventDefault()
  // Functions, so they run inside <Dialog> and find its context.
  const body = () => {
    const open = useDialogContext().isOpen
    useLayersAbove({ panel: () => content, open })
    leaveOnClose(
      open,
      () => {
        const at = document.activeElement
        return at instanceof HTMLElement && content?.contains(at) ? at : undefined
      },
      () => {
        left = true
        leaving = before
        queueMicrotask(() => (leaving = null))
        return giveBack
      },
    )
    // Opened again before it was gone it is drawn anew: Kobalte gives a surface its first focus only when it is made.
    const times = createMemo<number>((count) => (open() ? count + 1 : count), 0)
    return (
      <>
        <Dialog.Overlay data-vxs="scrim" />
        <Show when={times()} keyed>
          {(_) => surface(open)}
        </Show>
      </>
    )
  }
  const surface = (open: () => boolean) => {
    before = document.activeElement
    left = false
    return (
      <div data-vxs="dialog-frame">
        <Dialog.Content
          ref={(element) => {
            content = element
            openers.set(element, () => before)
          }}
          data-vxs="dialog"
          class={local.class}
          style={{ width: `${local.width ?? 560}px` }}
          onEscapeKeyDown={escape}
          onInteractOutside={stay}
          {...focus}
          {...dismissWhile(open)}
          {...(local.alert ? { role: "alertdialog" as const } : {})}
          inert={!open() || undefined}
        >
          {local.children}
        </Dialog.Content>
      </div>
    )
  }
  return (
    <Dialog {...root}>
      <Show when={local.portal !== false} fallback={body()}>
        <Dialog.Portal>{body()}</Dialog.Portal>
      </Show>
    </Dialog>
  )
}

export const VxsDialogTrigger = Dialog.Trigger

const Cross = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </svg>
)

export type VxsDialogHeaderProps = {
  title: JSX.Element
  description?: JSX.Element
  /** aria-label of the close button, e.g. "Close Getting started". Omit to draw none (a question, `alert`). */
  closeLabel?: string
  /** Native tooltip of the close button, e.g. "Close  Esc". */
  closeTitle?: string
}

/** Header: title 15/20 weight 600, description 12/16 `--vxs-text-2`, 24 px close button top right. */
export function VxsDialogHeader(props: VxsDialogHeaderProps) {
  return (
    <div data-vxs="dialog-header">
      <div data-part="titles">
        <Dialog.Title data-part="title">{props.title}</Dialog.Title>
        <Show when={props.description}>
          <Dialog.Description data-part="description">{props.description}</Dialog.Description>
        </Show>
      </div>
      <Show when={props.closeLabel}>
        <Dialog.CloseButton data-vxs="dialog-close" aria-label={props.closeLabel} title={props.closeTitle}>
          <Cross />
        </Dialog.CloseButton>
      </Show>
    </div>
  )
}

/** Scrolling body: padding 0 16 16. */
export function VxsDialogBody(props: ParentProps<{ class?: string }>) {
  return (
    <div data-vxs="dialog-body" class={props.class}>
      {props.children}
    </div>
  )
}

/** Footer: 1 px `--vxs-hairline` on top, padding 12 16, buttons right. */
export function VxsDialogFooter(props: ParentProps<{ class?: string }>) {
  return (
    <div data-vxs="dialog-footer" class={props.class}>
      {props.children}
    </div>
  )
}

/** A scrim on its own, for drawers (z 30) and other non-modal layers. */
export function VxsScrim(props: ComponentProps<"div">) {
  return <div {...props} data-vxs="scrim" data-layer="drawer" />
}
