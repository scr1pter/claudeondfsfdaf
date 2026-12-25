// What the Hands card does, apart from how it looks: the holder's clock, screenshot, app ask, Stop, Take over, Resume
// and the input check.
// Today's card (computer-card.tsx), the Signature one (signature/screens/tasks/hands-card.tsx) and its watch window
// (signature/screens/session-dialogs/watch.tsx) use it.
import { createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import type { Part, PermissionRequest } from "@vectordevai/sdk/v2"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { computerAsk } from "@/features/computer/ask-model"
import { useComputerState } from "@/features/computer/use-computer-state"
import { stopWaits } from "@/utils/stop-signal"
import { showToast } from "@/utils/toast"
import { latestShot, type HolderCard } from "./computer-card-model"

/** The time, each second while `running`. */
export function createClock(running: () => boolean) {
  const [now, setNow] = createSignal(Date.now())
  createEffect(() => {
    if (!running()) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    onCleanup(() => clearInterval(timer))
  })
  return now
}

export function createHolder(props: {
  card: HolderCard
  run?: () => Part[] | undefined
  /** Stop reaches a holder in another folder too. Today's card asks this folder's server only. */
  anyFolder?: boolean
}) {
  const language = useLanguage()
  const sdk = useSDK()
  const sync = useSync()
  const computerState = useComputerState()
  const desktop = computerState?.desktop
  const t = (key: Parameters<typeof language.t>[0], params?: Record<string, string | number>) =>
    language.t(key, { name: Hands.NAME, ...params })
  const now = createClock(() => !!props.card.stop)
  const shot = createMemo(() => latestShot(props.run?.()))
  // Only an app ask whose request this conversation still has pending is answered on the card.
  const appRequest = createMemo(() => {
    const ask = props.card.ask
    if (ask?.kind !== "app") return
    return (sync().data.permission[props.card.holder.sessionID] ?? []).find(
      (request) => request.id === ask.requestID && request.permission === "computer_app",
    )
  })
  const pause = () => {
    const value = props.card.pause
    if (!value) return
    const app = value.app ?? language.t("ui.tool.computer.theApp")
    return { text: t(value.key, { app }), detail: value.detail && t(value.detail, { app }) }
  }
  const run = (action: () => Promise<unknown>) =>
    void action().catch(() => showToast({ variant: "error", title: language.t("common.requestFailed") }))
  // Input stops first on the desktop (INV-R1). Without it, or when the desktop rejects the stop (its helper is gone or
  // main's handler fails), the holder shown at the click has its turn aborted, so Stop still ends the run; the toast
  // shows only when that abort fails too.
  const stop = () => {
    const holder = props.card.holder
    stopWaits(holder.sessionID)
    const elsewhere =
      props.anyFolder && holder.directory && holder.directory !== sdk().directory ? { directory: holder.directory } : {}
    const abort = () => sdk().client.session.abort({ sessionID: holder.sessionID, ...elsewhere })
    run(() =>
      desktop
        ? desktop.command("stop").catch((error) => {
            console.error("[computer] the desktop could not stop the run; aborting the holder's turn", error)
            return abort()
          })
        : abort(),
    )
  }

  // Resume stands where Take over stood, and a hand on its way there has already paused the run by moving.
  const [settled, setSettled] = createSignal(props.card.resume)
  createEffect(
    on(
      // A memo, for the card is a new object with each state the desktop publishes.
      createMemo(() => props.card.resume),
      (resume) => {
        setSettled(false)
        if (!resume) return
        const timer = setTimeout(() => setSettled(true), Computer.LIMITS.resumeArmMs)
        onCleanup(() => clearTimeout(timer))
      },
      { defer: true },
    ),
  )

  return {
    t,
    now,
    shot,
    appRequest,
    pause,
    stop,
    desktop,
    takeOver: () => run(() => desktop!.command("takeover")),
    resume: () => run(() => desktop!.command("resume")),
    /** Opens the mouse and keyboard check the card asks for in place of Resume. */
    checkInput: () => (props.card.checkInput ? computerState?.checkInput : undefined),
    /** Inert at first, so a click meant for Take over never resumes; on Windows also until the input check has passed. */
    resumeReady: () =>
      settled() && (computerState?.state()?.backend !== "local-windows" || !!computerState?.resumeReady?.()),
  }
}

/**
 * Deny and Allow (once) for the app ask the holder is waiting on, above the same access line and warnings the dock
 * shows (observe or control; not verified, category, built by Vector, local network), so Allow is never offered
 * without them. Allow is inert for 700 ms from the first frame that shows this request, nothing takes focus, and each
 * request is answered once; a failed reply can be tried again. Keyed by request ID, so a new ask starts over and an
 * old reply can never answer it.
 */
export function createAppAsk(props: {
  request: PermissionRequest
  requestID: string
  /** The folder whose agent waits for the answer: the engine keeps its asks per folder, and it can be another one. */
  directory: string
}) {
  const language = useLanguage()
  const sdk = useSDK()
  const model = createMemo(() => computerAsk(props.request, { t: language.t }))
  const [state, setState] = createStore({ armed: false, decided: false })
  let timer: ReturnType<typeof setTimeout> | undefined
  let frame = 0
  let disposed = false
  onMount(() => {
    // Counted from the first frame that shows the ask: a busy page can build the card long before it paints it.
    frame = requestAnimationFrame(() => {
      timer = setTimeout(() => setState("armed", true), Computer.LIMITS.askArmMs)
    })
  })
  onCleanup(() => {
    disposed = true
    cancelAnimationFrame(frame)
    clearTimeout(timer)
  })
  const decide = (reply: "once" | "reject", event: MouseEvent) => {
    if (disposed || state.decided) return
    if (reply === "once" && (!state.armed || model()?.kind !== "app")) return
    if (reply === "once" && !model()?.enterAllowed && event.detail === 0) return
    setState("decided", true)
    void sdk()
      .client.permission.reply(
        { requestID: props.requestID, directory: props.directory, reply },
        { throwOnError: true },
      )
      .catch(() => {
        if (disposed) return
        setState("decided", false)
        showToast({ variant: "error", title: language.t("common.requestFailed") })
      })
  }

  return { model, state, decide }
}
