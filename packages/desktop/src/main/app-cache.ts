import type { Session } from "electron"

const CLEARED_KEY = "webCacheClearedV1"

/**
 * Empties the web cache of the app's own pages once: an engine from before every answer said "no-store" left chats in
 * it. Only the cache: cookies, storage and sign-ins stay. Vector's browser has partitions of its own.
 */
export const clearOldAppCache = async (
  target: Pick<Session, "clearCache">,
  store: { get: (key: string) => unknown; set: (key: string, value: boolean) => void },
  log: (message: string, error: unknown) => void,
) => {
  if (store.get(CLEARED_KEY) === true) return
  await target.clearCache().then(
    () => store.set(CLEARED_KEY, true),
    (error) => log("could not clear the app's old web cache", error),
  )
}
