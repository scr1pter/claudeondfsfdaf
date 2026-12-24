import { createComputed, onCleanup, onMount } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { makeEventListener } from "@solid-primitives/event-listener"

/**
 * What a memory list shows, each row the same object for as long as the engine lists it. A list read again answers new
 * objects, and rows made from those would close an open editor and drop its draft whenever anything else changed.
 */
export function createRows<T extends { readonly id: string }>(listed: () => readonly T[]): () => readonly T[] {
  const [store, setStore] = createStore<{ rows: T[] }>({ rows: [] })
  createComputed(() => setStore("rows", reconcile([...listed()], { key: "id" })))
  return () => store.rows
}

/**
 * What a memory list shows after a read: the answer; what it showed before when the engine cannot be reached or fails,
 * so that a draft in it outlives a restart; and nothing once the engine refuses, as it does a guest.
 */
export function listedAfter<T>(
  result: { readonly data?: T; readonly response?: { readonly status: number } },
  before: T | undefined,
) {
  if (result.data !== undefined) return result.data
  return result.response?.status === 401 || result.response?.status === 403 ? undefined : before
}

/**
 * Reads a list again when the user comes back to the window: a session, the command line or another window may have
 * changed memory meanwhile, and what was forgotten there must not stay on this screen.
 */
export function onReturn(refresh: () => void) {
  // One read for a burst of focus changes.
  const timer: { id?: ReturnType<typeof setTimeout> } = {}
  const soon = () => {
    clearTimeout(timer.id)
    timer.id = setTimeout(refresh, 50)
  }
  onMount(() => {
    makeEventListener(window, "focus", soon)
    makeEventListener(document, "visibilitychange", () => {
      if (document.visibilityState === "visible") soon()
    })
  })
  onCleanup(() => clearTimeout(timer.id))
}
