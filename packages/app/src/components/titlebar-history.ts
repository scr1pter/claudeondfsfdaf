export const MAX_TITLEBAR_HISTORY = 100

export type TitlebarAction = "back" | "forward" | undefined

export type TitlebarHistory = {
  stack: string[]
  index: number
  action: TitlebarAction
  /** Where the person was when the step back or forward began, so what shows until it has landed. */
  from?: string
}

export function applyPath(state: TitlebarHistory, current: string, max = MAX_TITLEBAR_HISTORY): TitlebarHistory {
  if (!state.stack.length) {
    const stack = current === "/" ? ["/"] : ["/", current]
    return { stack, index: stack.length - 1, action: undefined }
  }

  const active = state.stack[state.index]
  if (current === active) {
    if (!state.action) return state
    return { ...state, action: undefined }
  }

  if (state.action) return { ...state, action: undefined }

  return pushPath(state, current, max)
}

const stepFrom = (state: TitlebarHistory) => (state.action ? state.from : state.stack[state.index])

const draftOf = (path: string) =>
  path.startsWith("/new-session?") ? new URLSearchParams(path.slice(path.indexOf("?"))).get("draftId") : null

const pageOf = (path: string) => draftOf(path) ?? path.replace(/[?#].*/, "")

/** The old layout's addresses by folder, `/:dir/session` and `/:dir/session/:id`, which redirect (app.tsx). */
const redirects = (path: string) => /^\/[^/]+\/session(?:[/?#]|$)/.test(path)

/**
 * applyPath with the Signature shell on. Home is a new session there, a sent draft is its session and an old address
 * only redirects, so none of them is a page to come back to: the page they led to takes their place, and Back and
 * Forward pass over them. A "/" the window started from stays, since Back to it opens a new session. `drafts` are the
 * drafts that still exist, or undefined while they have not been read. `sentTo` is the session of a draft that was sent
 * while another page lay over it: that session never was on screen, so it takes the draft's place here.
 */
export function followPath(
  given: TitlebarHistory,
  current: string,
  drafts?: readonly string[],
  sentTo?: (draftID: string) => string | undefined,
): TitlebarHistory {
  const session = (path: string) => {
    const draft = draftOf(path)
    return draft && drafts && !drafts.includes(draft) ? sentTo?.(draft) : undefined
  }
  const state = given.stack.some(session)
    ? { ...given, stack: given.stack.map((path) => session(path) ?? path) }
    : given
  const passed = (path: string) => {
    const draft = draftOf(path)
    return path === "/" || redirects(path) || (!!draft && !!drafts && !drafts.includes(draft))
  }
  const active = state.stack[state.index]
  // A step is on its way until its page can be drawn, and the drafts can change meanwhile.
  if (state.action && current !== active && current === state.from) return state
  // The person went elsewhere before it had landed: that page comes after the one they were on their way to.
  if (state.action && active !== undefined && pageOf(current) !== pageOf(active))
    return followPath({ ...state, action: undefined }, current, drafts, sentTo)
  const led =
    active !== undefined &&
    active !== current &&
    !state.action &&
    // The same draft at another address is the prompt it was handed, taken out of the URL.
    (passed(active) || (!!draftOf(active) && draftOf(active) === draftOf(current)))
  const next = led ? { ...state, stack: state.stack.with(state.index, current) } : applyPath(state, current)
  const kept = next.stack
    .map((path, index) => ({ path, index }))
    .filter((item) => item.index === next.index || (item.path === "/" && item.index === 0) || !passed(item.path))
    // Of two neighbours that are the same page one stays: the one shown, if it is one of them.
    .filter(
      (item, at, list) =>
        item.index === next.index ||
        (list[at + 1]?.path !== item.path && !(list[at - 1]?.path === item.path && list[at - 1]?.index === next.index)),
    )
  if (next === state && kept.length === state.stack.length) return state
  return {
    ...next,
    stack: kept.map((item) => item.path),
    index: kept.findIndex((item) => item.index === next.index),
  }
}

export function pushPath(state: TitlebarHistory, path: string, max = MAX_TITLEBAR_HISTORY): TitlebarHistory {
  const stack = state.stack.slice(0, state.index + 1).concat(path)
  const next = trimHistory(stack, stack.length - 1, max)
  return { ...state, ...next, action: undefined }
}

export function trimHistory(stack: string[], index: number, max = MAX_TITLEBAR_HISTORY) {
  if (stack.length <= max) return { stack, index }
  const cut = stack.length - max
  return {
    stack: stack.slice(cut),
    index: Math.max(0, index - cut),
  }
}

export function backPath(state: TitlebarHistory) {
  if (state.index <= 0) return
  const index = state.index - 1
  const to = state.stack[index]
  if (!to) return
  return { state: { ...state, index, action: "back" as const, from: stepFrom(state) }, to }
}

export function forwardPath(state: TitlebarHistory) {
  if (state.index >= state.stack.length - 1) return
  const index = state.index + 1
  const to = state.stack[index]
  if (!to) return
  return { state: { ...state, index, action: "forward" as const, from: stepFrom(state) }, to }
}
