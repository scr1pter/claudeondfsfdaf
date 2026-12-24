// What the session dialogs share (SessionTools board): the panel, its labels and fields, and the radio rows. The panel
// opens through today's dialog stack (useDialog().show), so Escape, the scrim, the Browser view that steps aside and
// one dialog at a time all work as before; only the looks are the Signature recipe's.
import { Dialog, useDialogContext } from "@kobalte/core/dialog"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { makeEventListener } from "@solid-primitives/event-listener"
import { onCleanup, onMount, Show, splitProps, type ComponentProps, type JSX, type ParentProps } from "solid-js"
import { useLanguage } from "@/context/language"

/** Where the focus goes when what opened the dialog is gone: a menu row closes with its menu. */
const OPENER = '[data-vxs-part="session-menu-trigger"]'

/**
 * Keeps the keyboard inside a panel whose content changes. A control that goes away or is disabled while it has the
 * focus would leave it on the page behind: the panel holds it instead, and gives it back once the control can take it.
 */
export function keepFocus(panel: HTMLElement) {
  let last: HTMLElement | undefined
  let held = false
  makeEventListener(panel, "focusin", (event) => {
    if (event.target === panel || !(event.target instanceof HTMLElement)) return
    last = event.target
    held = false
  })
  const changed = new MutationObserver(() => {
    const active = document.activeElement
    if (active && active !== document.body && !active.matches(":disabled") && !(held && active === panel)) return
    const target = last?.isConnected && !last.matches(":disabled") ? last : panel
    held = target === panel
    target.focus({ preventScroll: true })
  })
  changed.observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] })
  onCleanup(() => changed.disconnect())
}

/**
 * A dialog is answered once. An Enter held down does not press the next question, nor the button that takes the place of
 * the one pressed; in a text area it writes lines. And the panel is on the page until it has faded out: a second press
 * does nothing then. It still lands on the panel, so it does not reach the chat behind it. A second Enter right after
 * the one that closed the dialog goes where the focus went, and the message box would send what is in it: until a
 * moment after the panel is gone it does nothing. After any other press Enter works at once.
 */
function answerOnce(panel: HTMLElement, isOpen: () => boolean) {
  const drop = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
  }
  for (const name of ["pointerdown", "mousedown", "click", "submit", "keydown"])
    makeEventListener(
      panel,
      name,
      (event: Event) => {
        if (!isOpen()) return drop(event)
        if (!(event instanceof KeyboardEvent) || event.key !== "Enter" || !event.repeat) return
        if (!(event.target instanceof HTMLTextAreaElement)) drop(event)
      },
      { capture: true },
    )
  let entered = false
  const press = (event: Event) => {
    const enter = event instanceof KeyboardEvent && event.key === "Enter"
    if (enter && entered && !isOpen()) return drop(event)
    entered = enter
  }
  for (const name of ["keydown", "pointerdown"]) window.addEventListener(name, press, true)
  onCleanup(() =>
    setTimeout(() => {
      for (const name of ["keydown", "pointerdown"]) window.removeEventListener(name, press, true)
    }, 300),
  )
}

export function SessionDialog(
  props: ParentProps<{
    name: string
    width: number
    /** Share of the window the panel may fill. Default 80%. */
    maxHeight?: string
    title?: JSX.Element
    description?: JSX.Element
    /** The close button's name and tooltip where a board has its own. */
    closeLabel?: string
    closeTitle?: string
    alert?: boolean
    /** True once the dialog's own data is on show. */
    ready?: boolean
    /** Takes the focus on opening. Without it the panel does, or in an alert its first button. */
    initialFocus?: () => HTMLElement | undefined
  }>,
) {
  const language = useLanguage()
  const dialog = useDialogContext()
  const before = document.activeElement
  // The menu this dialog was picked from is still closing. It takes the focus back twice, when the pointer leaves its
  // row and when it goes away, so typing would land nowhere.
  const menus = [...document.querySelectorAll('[role="menu"]')]
  // The button of that menu. Kobalte names them dropdownmenu-1-trigger and dropdownmenu-1-content-2, and a menu with a
  // name of its own has no other tie to its button.
  const button = () =>
    menus.map((menu) => document.getElementById(menu.id.replace(/content-.*$/, "trigger"))).find((item) => !!item)
  let focused: HTMLElement | undefined
  makeEventListener(document, "focusin", (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (!target.matches(OPENER) && !menus.some((menu) => menu.contains(target))) {
      focused = target
      return
    }
    focused?.focus({ preventScroll: true })
  })
  onCleanup(() =>
    // After Kobalte's own restore, which knows only a trigger and leaves the focus on the page.
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      const target =
        before instanceof HTMLElement &&
        before !== document.body &&
        before.isConnected &&
        !before.closest('[role="menu"]')
          ? before
          : (button() ?? document.querySelector<HTMLElement>(OPENER))
      target?.focus({ preventScroll: true })
    }),
  )
  return (
    <Dialog.Content
      ref={(el: HTMLElement) =>
        onMount(() => {
          keepFocus(el)
          answerOnce(el, dialog.isOpen)
        })
      }
      data-vxs="dialog"
      data-vxs-session-dialog={props.name}
      data-ready={props.ready === false ? undefined : ""}
      role={props.alert ? "alertdialog" : "dialog"}
      style={{ width: `${props.width}px`, ...(props.maxHeight ? { "max-height": props.maxHeight } : {}) }}
      onOpenAutoFocus={(event) => {
        if (props.alert) return
        event.preventDefault()
        const target = props.initialFocus?.() ?? (event.currentTarget as HTMLElement | null)
        target?.focus()
        if (target instanceof HTMLInputElement) target.select()
      }}
    >
      <Show when={props.title}>
        <VxsDialogHeader
          title={props.title}
          description={props.description}
          closeLabel={props.closeLabel ?? language.t("vxs.dialogs.close")}
          closeTitle={props.closeTitle ?? language.t("vxs.dialogs.close")}
        />
      </Show>
      {props.children}
    </Dialog.Content>
  )
}

/** The dialogs' quiet footer button: Cancel, Close or Back. */
export function CloseButton(
  props: ParentProps<{ ref?: (el: HTMLButtonElement) => void; onClick?: () => void; disabled?: boolean }>,
) {
  const dialog = useDialog()
  return (
    <VxsButton ref={props.ref} kind="ghost" disabled={props.disabled} onClick={() => (props.onClick ?? dialog.close)()}>
      {props.children}
    </VxsButton>
  )
}

/** A 28 px field, or a text area, with the label above it. `hideLabel` keeps the label for screen readers only. */
export function LabelledField(
  props: Omit<ComponentProps<"input">, "onInput" | "id"> & {
    id: string
    label: string
    hideLabel?: boolean
    mono?: boolean
    onValue?: (value: string) => void
  },
) {
  const [local, input] = splitProps(props, ["label", "hideLabel", "mono", "onValue"])
  return (
    <div>
      <label for={props.id} data-part={local.hideLabel ? "hidden-label" : "label"}>
        {local.label}
      </label>
      <input
        autocomplete="off"
        {...input}
        data-component="vxs-dialog-field"
        data-mono={local.mono ? "" : undefined}
        onInput={(event) => local.onValue?.(event.currentTarget.value)}
      />
    </div>
  )
}

export function Check(
  props: ParentProps<{
    checked: boolean
    disabled?: boolean
    note?: JSX.Element
    onChange: (checked: boolean) => void
  }>,
) {
  return (
    <label data-part="check" data-disabled={props.disabled ? "" : undefined}>
      <span data-part="check-box">
        <input
          type="checkbox"
          data-component="vxs-dialog-check"
          checked={props.checked}
          disabled={props.disabled}
          onChange={(event) => props.onChange(event.currentTarget.checked)}
        />
        <VxsIcon name="check" size={12} />
      </span>
      <span>
        {props.children}
        <Show when={props.note}>
          <span data-part="check-note">{props.note}</span>
        </Show>
      </span>
    </label>
  )
}

/** The 14 px radio mark in front of a repository. */
export function RadioMark() {
  return <span data-part="radio-mark" aria-hidden="true" />
}

/**
 * Arrow keys, Home and End in a group of radios: the next one is chosen and takes the focus. They carry
 * `role="radio"`; `focus: false` leaves the focus where it is, for a search field above the rows. A key that picks a
 * word in an input method is not for the rows.
 */
export function moveRadio(event: KeyboardEvent, group: HTMLElement | undefined, focus = true) {
  if (event.isComposing) return
  const rows = [...(group?.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)') ?? [])]
  if (!rows.length || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
  const at = rows.findIndex((row) => row.getAttribute("aria-checked") === "true")
  const next = {
    ArrowDown: rows[(at + 1) % rows.length],
    ArrowUp: rows[at <= 0 ? rows.length - 1 : at - 1],
    // In a text field these move the caret.
    ...(focus
      ? {
          ArrowRight: rows[(at + 1) % rows.length],
          ArrowLeft: rows[at <= 0 ? rows.length - 1 : at - 1],
          Home: rows[0],
          End: rows.at(-1),
        }
      : {}),
  }[event.key]
  if (!next) return
  event.preventDefault()
  next.click()
  next.scrollIntoView({ block: "nearest" })
  if (focus) next.focus({ preventScroll: true })
}

/** One stop for Tab in a group of radio rows: the chosen one, or the first while none is. */
export const radioStop = (checked: boolean, none: boolean, index: number) => (checked || (none && index === 0) ? 0 : -1)
