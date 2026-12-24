// The question before quitting while agents work. It is asked once: a second Quit brings it forward, and when the app
// leaves for another reason (a shutdown, an update, a signal) it goes away and answers nothing.

export function createQuitQuestion(input: {
  /** Shows the question until it is answered or `signal` says to take it away; true is to quit. */
  ask: (signal: AbortSignal) => Promise<boolean>
  focus: () => void
  quit: () => void
  stay: () => void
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
      const quit = await input.ask(controller.signal).finally(() => {
        state.open = undefined
      })
      if (controller.signal.aborted) return
      if (quit) return input.quit()
      input.stay()
    },
    /** The app is leaving anyway. */
    leave() {
      state.open?.abort()
    },
  }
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
