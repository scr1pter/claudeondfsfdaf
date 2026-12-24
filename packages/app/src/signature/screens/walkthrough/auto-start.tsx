// Offers the quick tour once, after a session's first finished reply: every place it points at exists by then. Mounted
// by the session's header, where the session's data is. It does not listen for the `taskCompleted` flag, which people
// who already use Vector have had for long.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { createEffect, on, onCleanup, Show } from "solid-js"
import { usePrompt } from "@/context/prompt"
import { useSync } from "@/context/sync"
import { successfulActivationFromSession } from "@/features/onboarding/onboarding-progress"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useLiveItems } from "../../data/live-items"
import { openSignatureOverlay, openSignatureOverlays } from "../../frame/overlays"
import { tourSeen } from "./seen"
import { shouldStart } from "./should-start"

/** The reply settles first: a follow-up in the queue starts within this. */
const SETTLE = 600
/** What has the person's attention: dialogs, menus, and a message being dictated. */
const FLOATING =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"], .vector-dictation-indicator'
const FIELD = 'input, textarea, select, [role="textbox"], [contenteditable]:not([contenteditable="false"])'

export function WalkthroughAutoStart() {
  return (
    <Show when={!tourSeen()}>
      <Watch />
    </Show>
  )
}

function Watch() {
  const params = useSessionLayout().params
  const sync = useSync()
  const prompt = usePrompt()
  const dialog = useDialog()
  const live = useLiveItems()

  const succeeded = (id: string) =>
    successfulActivationFromSession(
      (sync().data.message[id] ?? []).map((info) => ({ info, parts: sync().data.part[info.id] ?? [] })),
    )
  const working = (id?: string) => Boolean(id && sync().data.session_working(id))
  /**
   * Getting started and today's sheets have no dialog's role: something lies over the session's message box then. The
   * Editor keeps the box beside it, so it is looked for itself: the bridge's mode can still say Editor after it was left
   * by going back.
   */
  const covered = () => {
    if (document.querySelector("[data-vxs-code-editor]")?.checkVisibility()) return true
    const box = document.querySelector("[data-vxs-prompt]")
    if (!box) return true
    const rect = box.getBoundingClientRect()
    const top = document
      .elementsFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      .find((element) => !element.closest('[data-vxs="toast-region"]'))
    return !top || !box.contains(top)
  }
  const busy = () =>
    Boolean(dialog.active) ||
    openSignatureOverlays().length > 0 ||
    live.summary().needs > 0 ||
    covered() ||
    Array.from(document.querySelectorAll(FLOATING)).some((element) => element.checkVisibility())
  const typing = () => {
    const field = document.activeElement?.closest(FIELD)
    return prompt.dirty() || Boolean(field && !field.closest("[data-vxs-prompt]"))
  }

  createEffect(
    on(
      () => ({ id: params.id, working: working(params.id) }),
      (now, before) => {
        const id = now.id
        // Leaving a working session for an idle one is not a finished reply.
        if (!id || before?.id !== id || !before.working || now.working) return
        const timer = setTimeout(() => {
          const start = shouldStart({
            wasWorking: true,
            working: working(id),
            succeeded: succeeded(id),
            seen: tourSeen(),
            child: Boolean(sync().session.get(id)?.parentID),
            busy: busy(),
            draft: typing(),
            // Also false while the person types in a page of Vector's browser, which is a window of its own.
            visible: document.visibilityState === "visible" && document.hasFocus(),
            viewport: { width: innerWidth, height: innerHeight },
          })
          if (start) openSignatureOverlay("walkthrough", { source: "auto" })
        }, SETTLE)
        onCleanup(() => clearTimeout(timer))
      },
    ),
  )
  return null
}
