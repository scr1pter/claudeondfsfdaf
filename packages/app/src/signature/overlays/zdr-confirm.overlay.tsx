// The question before a change that loosens zero data retention: turning it off, or letting the agent use the web.
// Only its own button says yes. Escape, a click outside, Cancel, another confirm taking its place and the page going
// away all say no, and the answer is given exactly once, as the dialog leaves the page.
import { Dialog } from "@kobalte/core/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import { onCleanup, Show } from "solid-js"
import type { FrameContext } from "../registry/context"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import { HOME } from "../settings/pages/keep-focus"

type Copy = { title: string; description?: string; confirm: string; cancel: string }

/** Asks, and answers true only when the person pressed the confirm button. `from` gets the focus back. */
export function askZdr(ctx: Pick<FrameContext, "overlays">, copy: Copy, from?: Element | null) {
  return new Promise<boolean>((answer) => ctx.overlays.open("zdr-confirm", { copy, answer, from }))
}

/**
 * Call before the focus moves; the result gives it back to what had it, or to the first button of its row when that is
 * gone (Add agreement becomes Remove). It never takes the focus from anything else.
 */
export function rememberFocus(from: Element | null = document.activeElement) {
  const row = from?.closest('[data-vxs-settings="card-row"]')
  const section = row?.closest('[data-vxs-settings="section"]')
  return (fallback?: Element | null) => {
    // A mouse press on a switch that goes busy leaves the focus on the page around it, which is the fallback.
    const holder = document.activeElement
    // The page may have been quicker: a button that is gone leaves the focus on the heading of its section meanwhile.
    const rests = holder?.matches(HOME) && section?.contains(holder)
    if (holder && holder !== document.body && holder !== fallback && !rests) return
    const target = [from === document.body ? undefined : from, row?.querySelector("button"), fallback].find(
      (element) => element instanceof HTMLElement && element.isConnected && !element.matches(":disabled"),
    )
    if (target instanceof HTMLElement) target.focus({ preventScroll: true })
  }
}

function ZdrConfirm(props: OverlayProps<{ copy: Copy; answer: (yes: boolean) => void; from?: Element | null }>) {
  const restore = rememberFocus(props.from ?? undefined)
  // A click on a switch leaves the focus on the page around it, and the dialog gives it back there.
  const around = props.from?.closest('[data-vxs-settings="content"]')
  const answer = props.answer
  const said = { yes: false }
  onCleanup(() => {
    answer(said.yes)
    setTimeout(() => restore(around))
  })
  return (
    <VxsDialog open onOpenChange={(open) => !open && props.close()} width={440} class="vxs-zdr-confirm">
      <div data-vxs="dialog-header" data-component="zdr-confirm-dialog">
        <div data-part="titles">
          <Dialog.Title data-part="title">{props.copy.title}</Dialog.Title>
          <Show when={props.copy.description}>
            <Dialog.Description data-part="description">{props.copy.description}</Dialog.Description>
          </Show>
        </div>
      </div>
      <VxsDialogFooter>
        <VxsButton kind="ghost" data-action="zdr-confirm-cancel" onClick={() => props.close()}>
          {props.copy.cancel}
        </VxsButton>
        <VxsButton
          kind="primary"
          data-action="zdr-confirm-apply"
          onClick={() => {
            said.yes = true
            props.close()
          }}
        >
          {props.copy.confirm}
        </VxsButton>
      </VxsDialogFooter>
    </VxsDialog>
  )
}

export default defineOverlay({ id: "zdr-confirm", component: ZdrConfirm, exclusive: false })
