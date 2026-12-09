import { base64Encode } from "@vectordevai/core/util/encode"

export const deepLinkEvent = "vector:deep-link"

const parseUrl = (input: string) => {
  if (!input.startsWith("vector://")) return
  if (typeof URL.canParse === "function" && !URL.canParse(input)) return
  try {
    return new URL(input)
  } catch {
    return
  }
}

export const parseDeepLink = (input: string) => {
  const url = parseUrl(input)
  if (!url) return
  if (url.hostname !== "open-project") return
  const directory = url.searchParams.get("directory")
  if (!directory) return
  return directory
}

export const parseNewSessionDeepLink = (input: string) => {
  const url = parseUrl(input)
  if (!url) return
  if (url.hostname !== "new-session") return
  const directory = url.searchParams.get("directory")
  if (!directory) return
  const prompt = url.searchParams.get("prompt") || undefined
  if (!prompt) return { directory }
  return { directory, prompt }
}

export const collectOpenProjectDeepLinks = (urls: string[]) =>
  urls.map(parseDeepLink).filter((directory): directory is string => !!directory)

export const collectNewSessionDeepLinks = (urls: string[]) =>
  urls.map(parseNewSessionDeepLink).filter((link): link is { directory: string; prompt?: string } => !!link)

/** Where the new layout opens each link, in order: a new session of its project, with the link's prompt if it has one. */
export const deepLinkSessions = (urls: string[]) =>
  urls.flatMap((url) => {
    const directory = parseDeepLink(url)
    const link = directory ? { directory, prompt: undefined } : parseNewSessionDeepLink(url)
    if (!link) return []
    const search = link.prompt ? `?prompt=${encodeURIComponent(link.prompt)}` : ""
    return [{ directory: link.directory, href: `/${base64Encode(link.directory)}/session${search}` }]
  })

type VectorWindow = Window & {
  __VECTOR__?: {
    deepLinks?: string[]
  }
}

export const drainPendingDeepLinks = (target: VectorWindow) => {
  const pending = target.__VECTOR__?.deepLinks ?? []
  if (pending.length === 0) return []
  if (target.__VECTOR__) target.__VECTOR__.deepLinks = []
  return pending
}

/**
 * Takes the links the desktop queued for this window now and each time it sends more, for the one layout that opens
 * them. The desktop keeps a live link in the queue as well, so a live link is drained too: a layout that mounts later
 * (a server switch remounts it) does not open it again. Every link taken is reported handled, so a restart no longer
 * passes the launch's copy on, even when a remote server, which cannot open a local folder, leaves it unopened.
 */
export const takeDeepLinks = (
  target: VectorWindow,
  input: {
    platform: { deepLinksHandled?(urls: string[]): void }
    server: { isLocal(): boolean }
    open(urls: string[]): void
  },
) => {
  const take = () => {
    const urls = drainPendingDeepLinks(target)
    if (urls.length === 0) return
    input.platform.deepLinksHandled?.(urls)
    if (input.server.isLocal()) input.open(urls)
  }
  take()
  target.addEventListener(deepLinkEvent, take)
  return () => target.removeEventListener(deepLinkEvent, take)
}
