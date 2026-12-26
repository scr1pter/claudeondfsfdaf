// Pinned sessions (the sidebar's Pinned group). Persist.global("shell.pinned"), keyed by server and session id so a
// pin survives across servers. Created once by <SignatureStores/>; pure helpers exported for tests.

import { base64Encode } from "@vectordevai/core/util/encode"

export type PinnedState = { keys: string[] }

export const PINNED_KEY = "shell.pinned"
export const PINNED_STORAGE_KEY = `vector.global.dat:${PINNED_KEY}`

export const pinKey = (server: string, session: string) => `${server}::${session}`

/**
 * The names a server's pins are kept under: its key, the segment a server route carries for it and, for the server of
 * the folder routes, "local". A pin is made under the key; the other two are of pins made before that.
 */
export const pinNames = (server: string, folderRoutes: boolean) => [
  server,
  base64Encode(server),
  ...(folderRoutes ? ["local"] : []),
]

export function parsePinKey(key: string): { server: string; session: string } | undefined {
  const at = key.lastIndexOf("::")
  if (at < 1 || at === key.length - 2) return
  return { server: key.slice(0, at), session: key.slice(at + 2) }
}

/** A new pin goes below the others (More board); pinning again moves nothing. */
export function withPin(keys: readonly string[], key: string): string[] {
  return keys.includes(key) ? [...keys] : [...keys, key]
}

export function withoutPin(keys: readonly string[], key: string): string[] {
  return keys.filter((item) => item !== key)
}

/** Moves a pin to `index` (drag in the Pinned group). */
export function movePin(keys: readonly string[], key: string, index: number): string[] {
  if (!keys.includes(key)) return [...keys]
  const rest = withoutPin(keys, key)
  const at = Math.max(0, Math.min(rest.length, index))
  return [...rest.slice(0, at), key, ...rest.slice(at)]
}
