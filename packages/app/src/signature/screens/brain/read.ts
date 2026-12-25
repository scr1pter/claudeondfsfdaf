// Reading from the engine, with only Solid: one read with its state, asking again while the engine works, one change
// at a time, and where the focus goes when a row leaves.
import { batch, createEffect, createMemo, createSignal, on, onCleanup, onMount, type Accessor } from "solid-js"
import { createStore, reconcile } from "solid-js/store"

export type ReadState = "loading" | "ready" | "refused" | "offline" | "gone" | "failed"
export type Answer<T> = { data?: T; error?: unknown; response?: Response }

/**
 * One read. A second read of the same question keeps the first one's rows (matched by id), so a row that did not change
 * keeps its focus and its open editor, and a read that fails after one that worked keeps what was shown. `question`
 * names what is asked (which engine, repository, scope, page): when it changes, the old answer goes at once, so it is
 * never shown under the new name.
 */
export function createRead<T>(
  version: Accessor<unknown>,
  call: () => Promise<Answer<T>> | undefined,
  question: Accessor<string> = () => "",
) {
  const [state, setState] = createSignal<ReadState>("loading")
  const [pending, setPending] = createSignal(false)
  const [store, setStore] = createStore<{ value?: T }>({})
  const [again, setAgain] = createSignal(0)
  const asked = createMemo(question)
  const turn = { last: 0 }
  createEffect(
    on(
      asked,
      () =>
        batch(() => {
          setStore(reconcile({}))
          setState("loading")
        }),
      { defer: true },
    ),
  )
  createEffect(() => {
    asked()
    version()
    again()
    const reading = call()
    const mine = ++turn.last
    setPending(!!reading)
    if (!reading) return
    void reading
      .catch((error: unknown): Answer<T> => ({ error }))
      .then((result) => {
        if (mine !== turn.last) return
        const data = result.error === undefined ? result.data : undefined
        batch(() => {
          if (data !== undefined) setStore(reconcile({ value: data }, { key: "id" }))
          setState(data !== undefined ? "ready" : failure(result))
          setPending(false)
        })
      })
  })
  onCleanup(() => {
    turn.last++
    // Nobody waits for the answer to a question that is gone.
    setPending(false)
  })
  return {
    state,
    /** Whether an answer is still on its way. */
    pending,
    get value() {
      return store.value
    },
    retry: () => setAgain((value) => value + 1),
  }
}

function failure(result: Answer<unknown>): ReadState {
  if (!result.response) return "offline"
  if (result.response.status === 404 || missing(result.error)) return "gone"
  return result.response.status === 401 || result.response.status === 403 ? "refused" : "failed"
}

/** The memory routes answer 400 for an entry or document that is not there any more, and say so in the error's code. */
function missing(error: unknown) {
  if (!error || typeof error !== "object" || !("data" in error)) return false
  return !!error.data && typeof error.data === "object" && "code" in error.data && error.data.code === "not-found"
}

/**
 * Asks again while the engine is still working on something. The wait starts when the last answer is in, so an engine
 * that answers slowly is never asked over its own answer.
 */
export function usePolling(busy: () => boolean, pending: () => boolean, every: number, ask: () => void) {
  createEffect(
    on([busy, pending], ([working, waiting]) => {
      if (!working || waiting) return
      const timer = setTimeout(ask, every)
      onCleanup(() => clearTimeout(timer))
    }),
  )
}

/**
 * Lets one change run at a time: a second click while the first is on its way does nothing. With `settled`, a change
 * that worked holds on until what is shown was read again, so the old row cannot send it twice.
 */
export function createOnce(settled?: () => Promise<unknown>) {
  const current = { busy: false }
  const free = () => (current.busy = false)
  return async (run: () => Promise<boolean>) => {
    if (current.busy) return false
    current.busy = true
    const done = await run().catch((error: unknown) => {
      free()
      throw error
    })
    if (done && settled) void settled().finally(free)
    if (!done || !settled) free()
    return done
  }
}

const ROW = "article, [data-row]"
const CONTROL = "button:not(:disabled), input:not(:disabled), a[href]"

/**
 * When a row leaves with the focus in it (approved, rejected, forgotten), the next row takes the focus, then the one
 * before, then `after` or the heading over the list, then the tab.
 */
export function useHandOver(row: () => HTMLElement | undefined, after?: () => HTMLElement | null | undefined) {
  const last: { element?: HTMLElement } = {}
  onMount(() => (last.element = row()))
  onCleanup(() => {
    const element = last.element
    if (!element?.isConnected || !element.contains(document.activeElement)) return
    const tab = element.closest<HTMLElement>('[role="tabpanel"]')
    const list = element.parentElement
    const rows = [...(list?.children ?? [])].filter((item) => item.matches(ROW))
    const at = rows.indexOf(element)
    const heading = after ? after() : headingOver(list)
    const places = [...rows.slice(at + 1), ...rows.slice(0, at).toReversed()]
    // After the rows are drawn again, and after a closed box gave the focus to the tab.
    setTimeout(() => {
      const active = document.activeElement
      if (active && active !== document.body && active !== tab) return
      const next = places.find((item) => item.isConnected && item.querySelector(CONTROL))
      const place = next?.querySelector<HTMLElement>(CONTROL) ?? (heading?.isConnected ? heading : tab)
      place?.focus()
    })
  })
}

/**
 * When only this part leaves with the focus in it, such as a button whose work is done, `place` takes the focus. To be
 * called from the part's `ref`.
 */
export function keepFocus(part: HTMLElement, place: () => HTMLElement | null | undefined) {
  onCleanup(() => {
    if (!part.isConnected || !part.contains(document.activeElement)) return
    setTimeout(() => {
      if (!lost(part)) return
      place()?.focus()
    })
  })
}

/** Before a change that turns its own control off for a while: what it returns gives that control its focus back. */
export function holdFocus() {
  const from = document.activeElement
  return () =>
    setTimeout(() => {
      if (lost() && from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true })
    })
}

/** After a change that took its own button away, though the row it was in stays: `place` takes the focus. */
export function restoreFocus(settled: Promise<unknown>, place: () => HTMLElement | null | undefined) {
  void settled.then(() =>
    setTimeout(() => {
      if (lost()) place()?.focus({ preventScroll: true })
    }),
  )
}

/**
 * Whether nothing the user went to has the focus: nothing at all, a tab's own panel, the Settings page itself, which
 * takes a lost focus a frame later (settings/pages/keep-focus.ts), or what just left.
 */
export function lost(part?: HTMLElement) {
  const active = document.activeElement
  return (
    !active ||
    active === document.body ||
    active.matches('[role="tabpanel"], [data-vxs-settings="content"]') ||
    !!part?.contains(active)
  )
}

/** The nearest heading before a list, made ready to take the focus. */
function headingOver(list: Element | null | undefined): HTMLElement | undefined {
  const before = list?.previousElementSibling
  if (!before) return undefined
  const found = before.matches("h2, h3") ? before : before.querySelector("h2, h3")
  if (!(found instanceof HTMLElement)) return headingOver(before)
  if (!found.hasAttribute("tabindex")) found.tabIndex = -1
  return found
}
