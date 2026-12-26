// The live view of one run beside the chat (U49): asked for, tried again when it is lost, and kept for a moment when
// the pane goes away. A viewer link works once and the service counts them, so a look at another tab and back must not
// cost a new one. The main process holds the view and its link; this knows only the run, the mode and the phase.
import { createEffect, on, onCleanup, untrack } from "solid-js"
import { createStore, produce } from "solid-js/store"
import type { HostedPaneBounds, HostedPanePhase, HostedPanePlatform, HostedPaneState } from "@/context/platform"
import { retryDelay, settled, viewClosed, type HostedFailure } from "@/features/cloud/hosted/hosted-pane-model"

type Mode = HostedPaneState["mode"]
type View = {
  mode: Mode
  phase: HostedPanePhase
  /** Why the view was refused, when it was. */
  refused?: HostedFailure
  /** Quiet retries so far. */
  tries: number
  /** When the screen came on. */
  live?: number
}

const KEEP_MS = 30_000
/** A view that held this long was a working one: the next loss starts the quiet retries anew. */
const STEADY_MS = 30_000

const [views, setViews] = createStore<Record<string, View | undefined>>({})
const closing = new Map<string, ReturnType<typeof setTimeout>>()
let listening: HostedPanePlatform | undefined

function forget(pane: HostedPanePlatform, run: string) {
  clearTimeout(closing.get(run))
  closing.delete(run)
  if (!untrack(() => views[run])) return
  pane.close(run)
  setViews(run, undefined)
}

function listen(pane: HostedPanePlatform) {
  if (listening === pane) return
  listening = pane
  pane.onChange((state) => {
    // The event of a view that a newer one replaced says nothing about the newer one.
    if (views[state.id]?.mode !== state.mode) return
    setViews(
      state.id,
      produce((view) => {
        if (!view) return
        if (state.phase === "live" && view.phase !== "live") view.live = Date.now()
        if (viewClosed(state.phase) && view.live && Date.now() - view.live > STEADY_MS) view.tries = 0
        view.phase = state.phase
      }),
    )
  })
}

export function useRunView(input: {
  pane: HostedPanePlatform
  run: () => string | undefined
  /**
   * What the run allows now: watching, control, or no view at all (starting, stopping, ended). "asking" while that is
   * not known: no view is asked for, and one that is there stays.
   */
  mode: () => Mode | "asking" | undefined
  bounds: () => HostedPaneBounds
  /** The view closed: the run may have ended, or control may have gone back. */
  closed: () => Promise<void>
}) {
  listen(input.pane)
  const view = () => {
    const run = input.run()
    return run ? views[run] : undefined
  }

  const open = async (run: string, mode: Mode, tries: number) => {
    // Every key: a store merges, and an earlier view's refusal is not this one's.
    setViews(run, { mode, phase: "connecting", tries, refused: undefined, live: undefined })
    const answer = await input.pane
      .open({ id: run, mode, bounds: input.bounds() })
      .catch(() => ({ ok: false, message: "" }) as const)
    if (answer.ok) return
    setViews(
      run,
      produce((now) => {
        // Another ask, or the pane's end, came first.
        if (!now || now.mode !== mode || now.tries !== tries || now.phase !== "connecting") return
        now.phase = "lost"
        now.refused = answer.message ? answer : undefined
      }),
    )
  }

  // The run changed, or what it allows: Vector to the person and back need a view of their own.
  createEffect(
    on([input.run, input.mode], ([run, mode], previous) => {
      const before = previous?.[0]
      if (before && before !== run) leave(before)
      if (!run) return
      clearTimeout(closing.get(run))
      closing.delete(run)
      if (mode === "asking") return
      if (!mode) return forget(input.pane, run)
      const now = untrack(() => views[run])
      if (now?.mode === mode && (now.phase === "connecting" || now.phase === "live")) return
      void open(run, mode, 0)
    }),
  )

  createEffect(
    on([input.run, () => view()?.phase, () => view()?.tries, () => view()?.refused], ([run, phase]) => {
      if (!run || !phase || phase === "connecting" || phase === "live") return
      let gone = false
      let timer: ReturnType<typeof setTimeout> | undefined
      onCleanup(() => {
        gone = true
        clearTimeout(timer)
      })
      void input.closed().then(() => {
        const now = untrack(view)
        const mode = untrack(input.mode)
        if (gone || !now || !mode || mode === "asking" || phase === "ended" || settled(now.refused)) return
        const delay = retryDelay(now.tries)
        if (delay !== undefined) timer = setTimeout(() => void open(run, mode, now.tries + 1), delay)
      })
    }),
  )

  const leave = (run: string) => {
    clearTimeout(closing.get(run))
    if (untrack(() => views[run]))
      closing.set(
        run,
        setTimeout(() => forget(input.pane, run), KEEP_MS),
      )
  }
  onCleanup(() => {
    const run = untrack(input.run)
    if (run) leave(run)
  })

  return {
    view,
    retry: () => {
      const run = input.run()
      const mode = input.mode()
      if (run && mode && mode !== "asking") void open(run, mode, 0)
    },
  }
}
