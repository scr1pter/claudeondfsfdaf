// Offers the quick tour once, after a session's first finished reply: every place it points at exists by then. Mounted
// by the session's header, where the session's data is. It does not listen for the `taskCompleted` flag, which people
// who already use Vector have had for long.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { createEffect, on, onCleanup, Show } from "solid-js"
import { useSessionHeaderState } from "@/components/session/use-session-header-state"
import { usePrompt } from "@/context/prompt"
import { useSync } from "@/context/sync"
import { successfulActivationFromSession } from "@/features/onboarding/onboarding-progress"
import { useLiveItems } from "../../data/live-items"
import { openSignatureOverlay, openSignatureOverlays } from "../../frame/overlays"
import { tourSeen } from "./seen"
import { shouldStart } from "./should-start"

/** The reply settles first: a follow-up in the queue starts within this. */
const SETTLE = 600
const FLOATING = '[role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"]'
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

export function WalkthroughAutoStart() {
  return (
    <Show when={!tourSeen()}>
      <Watch />
    </Show>
  )
}

function Watch() {
  const state = useSessionHeaderState()
  const sync = useSync()
  const prompt = usePrompt()
  const dialog = useDialog()
  const live = useLiveItems()

  const succeeded = (id: string) =>
    successfulActivationFromSession(
      (sync().data.message[id] ?? []).map((info) => ({ info, parts: sync().data.part[info.id] ?? [] })),
    )
  const busy = () =>
    Boolean(dialog.active) ||
    openSignatureOverlays().length > 0 ||
    live.summary().needs > 0 ||
    Array.from(document.querySelectorAll(FLOATING)).some((element) => element.checkVisibility())
  const typing = () => {
    const field = document.activeElement?.closest(FIELD)
    return prompt.dirty() || Boolean(field && !field.closest("[data-vxs-prompt]"))
  }

  createEffect(
    on(
      () => ({ id: state.params.id, working: state.working() }),
      (now, before) => {
        const id = now.id
        // Leaving a working session for an idle one is not a finished reply.
        if (!id || before?.id !== id || !before.working || now.working) return
        const timer = setTimeout(() => {
          const start = shouldStart({
            wasWorking: true,
            working: state.working(),
            succeeded: succeeded(id),
            seen: tourSeen(),
            child: Boolean(state.session()?.parentID),
            busy: busy(),
            draft: typing(),
            visible: document.visibilityState === "visible",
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
