// The "Use Codium for Brain helpers" question as the Brain board draws it (tab=consent, U29B). When it opens, what it
// says and what an answer does stay in components/settings-v2/memory-brain.tsx. Looks: in-session.css.

import { Dialog } from "@kobalte/core/dialog"
import type { ParentProps } from "solid-js"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"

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
  return (
    <Dialog.Content
      ref={(element) => (surface = element)}
      data-vxs="dialog"
      data-brain-session="consent"
      tabindex={-1}
      // It opens by itself, over whatever the person was doing: no button takes a key that was meant for something else.
      onOpenAutoFocus={(event: Event) => {
        event.preventDefault()
        surface.focus({ preventScroll: true })
      }}
    >
      <VxsDialogHeader title={props.title} description={props.description} closeLabel="Close" closeTitle="Close" />
      <VxsDialogBody>{props.children}</VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton kind="ghost" disabled={props.disabled} onClick={() => props.onChoose("off")}>
          {props.keep}
        </VxsButton>
        <VxsButton kind="primary" disabled={props.disabled} onClick={() => props.onChoose("on")}>
          {props.use}
        </VxsButton>
      </VxsDialogFooter>
    </Dialog.Content>
  )
}
