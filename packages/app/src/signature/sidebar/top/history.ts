// Back and Forward for the sidebar's chrome row (FRAME 3.1) and, with the sidebar hidden, the frame's own pair
// (frame/hidden-chrome.tsx). The titlebar still owns the real history and its commands (common.goBack,
// common.goForward); this follows it with the same pure steps (components/titlebar-history.ts), so the buttons know
// when there is somewhere to go. The commands also run from the desktop's menu and a shortcut, so the titlebar tells
// this module of every step it takes (stepped): one it did not hear of would read as a fresh page.
import { createStore } from "solid-js/store"
import { backPath, followPath, forwardPath, type TitlebarHistory } from "@/components/titlebar-history"

const [history, setHistory] = createStore<TitlebarHistory>({ stack: [], index: 0, action: undefined })

/** Call with the current path (pathname, search and hash) and the drafts there are (useTabs) whenever they change. */
export function followHistory(
  current: string,
  drafts?: readonly string[],
  sentTo?: (draftID: string) => string | undefined,
) {
  const next = followPath(history, current, drafts, sentTo)
  if (next !== history) setHistory(next)
}

export const canBack = () => history.index > 0
/** Where the person is, as Back and Forward see it: right after a step back it is already the page before. */
export const historyPath = () => history.stack[history.index]
export const canForward = () => history.index < history.stack.length - 1

/** The page before this one that matches, however many steps back. */
export const lastPathWhere = (match: (path: string) => boolean) => history.stack.slice(0, history.index).findLast(match)

type Trigger = (commandId: string) => void

/** A step from here is on its way through the titlebar's command. */
let own = false

const take = (next: { state: TitlebarHistory } | undefined, trigger: Trigger, command: string) => {
  if (!next) return
  setHistory(next.state)
  own = true
  try {
    trigger(command)
  } finally {
    own = false
  }
}

export const historyBack = (trigger: Trigger) => take(backPath(history), trigger, "common.goBack")

export const historyForward = (trigger: Trigger) => take(forwardPath(history), trigger, "common.goForward")

/** The titlebar takes a step back or forward. */
export function stepped(way: "back" | "forward") {
  const next = way === "back" ? backPath(history) : forwardPath(history)
  if (next && !own) setHistory(next.state)
}
