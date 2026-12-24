// The "Use Codium for Brain helpers" question as the Brain board draws it (tab=consent, U29B). When it opens, what it
// says and what an answer does stay in components/settings-v2/memory-brain.tsx. Looks: in-session.css.

import { Dialog } from "@kobalte/core/dialog"
import { onCleanup, type ParentProps } from "solid-js"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"

const WAIT_MS = 700

export function SignatureBrainConsent(
  props: ParentProps<{
    title: string
    description: string
    disabled: boolean
    keep: string
    use: string
    onChoose: (choice: "on" | "off") => void
  }>,
) {
  let surface!: HTMLElement
  // It opens by itself, over whatever the person was doing: no button takes a key that was meant for something else, and
  // a click that was already on its way answers nothing, as with the asks (composer/docks-session.tsx).
  const opened = performance.now()
  // Opened without a button, the dialog has none to give the focus back to.
  const before = document.activeElement
  onCleanup(() =>
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      const back = before instanceof HTMLElement && before !== document.body && before.isConnected ? before : undefined
      ;(back ?? document.querySelector<HTMLElement>('[data-component="prompt-input"]'))?.focus({ preventScroll: true })
    }),
  )
  // When the press under way began: one that began too early does not count when it is let go later.
  let pressed: number | undefined
  const press = () => (pressed = performance.now())
  const choose = (choice: "on" | "off") => {
    const began = pressed ?? performance.now()
    pressed = undefined
    if (began - opened < WAIT_MS) return
    props.onChoose(choice)
  }
  return (
    <Dialog.Content
      ref={(element) => (surface = element)}
      data-vxs="dialog"
      data-brain-session="consent"
      tabindex={-1}
      onPointerDown={press}
      onKeyDown={(event: KeyboardEvent) => !event.repeat && press()}
      onOpenAutoFocus={(event: Event) => {
        event.preventDefault()
        surface.focus({ preventScroll: true })
      }}
    >
      <VxsDialogHeader title={props.title} description={props.description} closeLabel="Close" closeTitle="Close" />
      <VxsDialogBody>{props.children}</VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton kind="ghost" disabled={props.disabled} onClick={() => choose("off")}>
          {props.keep}
        </VxsButton>
        <VxsButton kind="primary" disabled={props.disabled} onClick={() => choose("on")}>
          {props.use}
        </VxsButton>
      </VxsDialogFooter>
    </Dialog.Content>
  )
}
