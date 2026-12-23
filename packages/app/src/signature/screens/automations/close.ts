// Closing a place: back to where the person came from, and the focus back to what opened it.
import { useIsRouting } from "@solidjs/router"
import { createSignal, onCleanup } from "solid-js"
import type { FrameContext } from "../../registry/context"
import { canBack, historyBack } from "../../sidebar/top/history"

export function createClose(ctx: FrameContext) {
  const opener = document.activeElement
  const routing = useIsRouting()
  const [closing, setClosing] = createSignal(false)
  const stuck: { timer?: ReturnType<typeof setTimeout> } = {}
  onCleanup(() => {
    clearTimeout(stuck.timer)
    if (closing()) returnFocus(opener)
  })

  // A step back that goes nowhere ends at Home, or the closed screen would stay. One that is under way is waited for:
  // the session's own data can take the engine seconds.
  const arrive = () => {
    stuck.timer = setTimeout(() => (routing() ? arrive() : ctx.navigate("/")), 500)
  }

  return {
    /** From the click until the screen is gone. */
    closing,
    run() {
      if (closing()) return
      setClosing(true)
      if (!canBack()) return ctx.navigate("/")
      arrive()
      historyBack(ctx.trigger)
    },
  }
}

/** What opened the screen is often gone (it was in a session, which is built again): then the message box takes it. */
function returnFocus(opener: Element | null) {
  const started = performance.now()
  const timer = setInterval(() => {
    const free = !document.activeElement || document.activeElement === document.body
    const kept = opener instanceof HTMLElement && opener !== document.body && opener.isConnected
    const target = kept ? opener : document.querySelector<HTMLElement>('[data-component="prompt-input"]')
    if (free) target?.focus({ preventScroll: true })
    if (!free || target || performance.now() - started > 3000) clearInterval(timer)
  }, 50)
}
