// The question before quitting while agents work. It is asked once: a second Quit brings it forward, and when the app
// leaves for another reason (a shutdown, an update, a signal) it goes away and answers nothing.

export function createQuitQuestion(input: {
  /** Shows the question until it is answered or `signal` says to take it away; true is to quit. */
  ask: (signal: AbortSignal) => Promise<boolean>
  focus: () => void
  quit: () => void
  stay: () => void
  /** The app leaves for another reason and the question went away: whoever asked to quit no longer does. */
  dropped: () => void
}) {
  const state: { open?: AbortController } = {}
  return {
    async open() {
      if (state.open) {
        input.focus()
        return
      }
      const controller = new AbortController()
      state.open = controller
      // A question that cannot be shown keeps the agents working.
      const quit = await input.ask(controller.signal).catch(() => false)
      state.open = undefined
      if (controller.signal.aborted) return input.dropped()
      if (quit) return input.quit()
      input.stay()
    },
    /** The app is leaving anyway. */
    leave() {
      state.open?.abort()
    },
  }
}

/**
 * Asks on a window. Electron never answers a question whose window closed under it, so that counts as `closed`, and
 * the question goes away.
 */
export async function askOn<T>(
  win: { once: (event: "closed", listener: () => void) => void; off: (event: "closed", listener: () => void) => void },
  signal: AbortSignal,
  ask: (signal: AbortSignal) => Promise<T>,
  closed: T,
) {
  const gone = new AbortController()
  const answer = Promise.withResolvers<T>()
  const close = () => {
    answer.resolve(closed)
    gone.abort()
  }
  win.once("closed", close)
  return Promise.race([ask(AbortSignal.any([signal, gone.signal])), answer.promise]).finally(() =>
    win.off("closed", close),
  )
}

/** Ends with `work`, or after `ms` when it never does, so that nothing keeps an app from quitting. */
export function atMost(work: Promise<unknown>, ms: number) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    void work.finally(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

/**
 * The shutdown the computer announced. Another app can stop it, and nothing tells: a minute after the last one the app
 * goes back to asking before it quits.
 */
export function createShutdownNotice(input: { leaving: (now: boolean) => void; resetMs?: number }) {
  const state: { timer?: ReturnType<typeof setTimeout> } = {}
  return () => {
    clearTimeout(state.timer)
    input.leaving(true)
    state.timer = setTimeout(() => input.leaving(false), input.resetMs ?? 60_000)
    state.timer.unref()
  }
}

/** What leaving Vector now does to the work in progress, for a question that offers it. */
export function leavingStops(how: "Quit" | "Restart", work: string) {
  return `${work}. ${how === "Quit" ? "Quitting" : "Restarting"} stops that work. What is written so far is kept.`
}

/**
 * Asks with the work that leaving would stop, if any, and asks again when work began while the question was open and it
 * said nothing of it.
 */
export async function confirmLeaving(
  work: () => string | undefined,
  ask: (running: string | undefined) => Promise<boolean>,
): Promise<boolean> {
  const running = work()
  if (!(await ask(running))) return false
  return !running && work() ? confirmLeaving(work, ask) : true
}
