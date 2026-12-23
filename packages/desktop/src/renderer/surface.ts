// A second copy of the app (main/app-surface.ts) and the main window show the same session, so what one of them saves
// the other has to show: the draft in the composer, the model, the terminal tabs. Each saved store tells the other
// copy over a channel only Vector's own pages can open. The main window says nothing until a second copy has said it
// is there. How the window is laid out is each copy's own.
import type { AsyncStorage } from "@solid-primitives/storage"
import type { Platform } from "@vectordevai/app"
import { getOwner, onCleanup } from "solid-js"

export type Surface = { kind: "browser" | "chat"; route: string }

type Message = { type: "hello" } | { type: "who" } | { type: "store"; storage: string; key: string; value: string }

export function readSurface(search: string): Surface | undefined {
  const params = new URLSearchParams(search)
  const kind = params.get("surface")
  const route = params.get("route")
  if (kind !== "browser" && kind !== "chat") return undefined
  if (!route?.startsWith("/") || route.startsWith("//")) return undefined
  return { kind, route }
}

const own = (storage: string | undefined, key: string) =>
  key === "layout" || key.startsWith("tabs") || !!storage?.startsWith("vector.window.")

/** A second copy reads the saved layout but never saves its own over it. */
export function surfaceStorage(name: string | undefined, storage: AsyncStorage): AsyncStorage {
  // Not spread: the storage's length is a call to the main process.
  return Object.assign(Object.create(storage) as AsyncStorage, {
    setItem: async (key: string, value: string) => (own(name, key) ? undefined : storage.setItem(key, value)),
    removeItem: async (key: string) => (own(name, key) ? undefined : storage.removeItem(key)),
  })
}

export function createStoreSync(surface: boolean, channel = new BroadcastChannel("vector.surfaces")) {
  const listeners = new Map<string, Set<(value: string) => void>>()
  const peers = { any: surface }
  channel.addEventListener("message", (event: MessageEvent<Message>) => {
    // A main window that starts anew asks whether a second copy is open already.
    if (event.data.type === "who") return surface ? channel.postMessage({ type: "hello" } satisfies Message) : undefined
    if (event.data.type === "hello") {
      peers.any = true
      return
    }
    const { storage, key, value } = event.data
    listeners.get(`${storage}\n${key}`)?.forEach((listener) => listener(value))
  })
  channel.postMessage({ type: surface ? "hello" : "who" } satisfies Message)

  const sync: NonNullable<Platform["syncStore"]> = (storage = "", key) => {
    if (own(storage, key)) return undefined
    const id = `${storage}\n${key}`
    return [
      (subscriber) => {
        const listener = (value: string) => subscriber({ key, newValue: value, timeStamp: Date.now() })
        const set = listeners.get(id) ?? new Set()
        listeners.set(id, set.add(listener))
        if (getOwner()) onCleanup(() => set.delete(listener))
      },
      (_key, value) => {
        if (peers.any && value) channel.postMessage({ type: "store", storage, key, value } satisfies Message)
      },
    ]
  }
  return sync
}
