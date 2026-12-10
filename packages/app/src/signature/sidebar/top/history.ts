// Back and Forward for the sidebar's chrome row (and the header's hidden-sidebar group): the same history rules as
// today's title bar (components/titlebar-history.ts), kept once per window so every Back button agrees.
import { useLocation, useNavigate } from "@solidjs/router"
import { createEffect, createMemo, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import { applyPath, backPath, forwardPath, type TitlebarHistory } from "@/components/titlebar-history"

const [history, setHistory] = createStore<TitlebarHistory>({ stack: [], index: 0, action: undefined })

/** Call once inside the router (the sidebar's chrome row does); later calls only read. */
export function useShellHistory() {
  const location = useLocation()
  const navigate = useNavigate()

  createEffect(() => {
    const current = `${location.pathname}${location.search}${location.hash}`
    untrack(() => {
      const next = applyPath(history, current)
      if (next !== history) setHistory(next)
    })
  })

  const canBack = createMemo(() => history.index > 0)
  const canForward = createMemo(() => history.index < history.stack.length - 1)
  return {
    canBack,
    canForward,
    back() {
      const next = backPath(history)
      if (!next) return
      setHistory(next.state)
      navigate(next.to)
    },
    forward() {
      const next = forwardPath(history)
      if (!next) return
      setHistory(next.state)
      navigate(next.to)
    },
  }
}
