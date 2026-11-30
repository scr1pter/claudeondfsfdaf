// Settings → General → Local data.

// What Vector caches in this browser's storage and makes again when it is gone: the CSS of a theme other than Vector's
// own, painted before the app loads (packages/ui theme/context.tsx and public/vector-theme-preload.js). Every other
// key is a preference or saved work, so this names the cache rather than guess from key names: a workspace's key
// holds the start of its folder's path, which can read "Temp" or "cache" itself.
const CACHE_KEYS = ["vector-theme-css-light", "vector-theme-css-dark"]

/** Clears the application cache on this device: the cached theme styles and this window's session data. */
export function clearApplicationCache(local: Storage | undefined, session: Storage | undefined) {
  const cached = CACHE_KEYS.filter((key) => typeof local?.getItem(key) === "string")
  for (const key of cached) local?.removeItem(key)
  const entries = session?.length ?? 0
  session?.clear()
  return cached.length + entries
}

/** What Settings says after clearing. */
export function clearedMessage(count: number) {
  if (count === 0) return "Nothing was cached on this device."
  return `Cleared ${count} cached ${count === 1 ? "entry" : "entries"}.`
}
