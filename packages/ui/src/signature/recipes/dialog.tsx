import { Dialog } from "@kobalte/core/dialog"
import { Show, splitProps, type ComponentProps, type JSX, type ParentProps } from "solid-js"
import { holdDialog } from "../../context/dialog"

/**
 * Signature dialog recipe with its scrim (BLEND 7.5, SCREENS 1.7, FRAME 3.10). Kobalte Dialog
 * underneath; looks come from recipes/dialog.css (data-vxs hooks). The scrim covers the whole
 * window (sidebar included): fixed, inset 0, `--vxs-scrim`. Titles, descriptions and the close
 * label are props: the caller translates.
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
     * button marked `data-vxs-safe`, and goes back to where it was. Escape and a press outside call
     * `onOpenChange(false)`, which must be the safe answer too. The header needs no close button.
     */
    alert?: boolean
  }
>

export function VxsDialog(props: VxsDialogProps) {
  const [local, root] = splitProps(props, ["width", "portal", "class", "children", "alert"])
  let content: HTMLElement | undefined
  let before: Element | null = null
  const trigger = (event: FocusEvent) => {
    if (!(event.relatedTarget instanceof Element) || !event.relatedTarget.matches("[aria-haspopup]")) return
    before = event.relatedTarget
    document.removeEventListener("focusout", trigger)
  }
  const alert = {
    role: "alertdialog" as const,
    onOpenAutoFocus: (event: Event) => {
      before = document.activeElement
      // Asked from a menu row, the row goes away and the menu offers the focus to its trigger: that is where it was.
      // The trap takes it back while it leaves, so only focusout names the trigger.
      if (before?.closest('[role="menu"]')) document.addEventListener("focusout", trigger)
      if (!content?.querySelector("[data-vxs-safe]")) return
      event.preventDefault()
      // A tick later, as Kobalte does it: the Enter that asked must not press the safe answer too, and the focus trap
      // listens only by then.
      setTimeout(() => content?.querySelector<HTMLElement>("[data-vxs-safe]")?.focus())
    },
    // Kobalte hands the focus back to a trigger only, and a question often has none.
    onCloseAutoFocus: () => {
      document.removeEventListener("focusout", trigger)
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    },
  }
  // A function, so it renders inside <Dialog> and finds its context.
  const body = () => (
    <>
      <Dialog.Overlay data-vxs="scrim" />
      <div data-vxs="dialog-frame">
        <Dialog.Content
          ref={(element) => (content = element)}
          data-vxs="dialog"
          class={local.class}
          style={{ width: `${local.width ?? 560}px` }}
          {...(local.alert ? alert : {})}
        >
          <Hold />
          {local.children}
        </Dialog.Content>
      </div>
    </>
  )
  return (
    <Dialog {...root}>
      <Show when={local.portal !== false} fallback={body()}>
        <Dialog.Portal>{body()}</Dialog.Portal>
      </Show>
    </Dialog>
  )
}

/** While its content is on the page, the app behind takes no shortcuts and no drops, as behind today's dialogs. */
function Hold() {
  holdDialog()
  return null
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
