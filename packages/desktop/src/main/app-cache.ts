import type { Session } from "electron"

/**
 * Empties the web cache of the app's own pages. They are read from the app itself, so the cache saves no time, and an
 * engine from before every answer said "no-store" left chats in it. Vector's browser has partitions of its own.
 */
export const clearAppCache = (target: Pick<Session, "clearCache">, log: (message: string, error: unknown) => void) =>
  target.clearCache().catch((error) => log("could not clear the app's web cache", error))
