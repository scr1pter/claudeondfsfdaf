// Who is using the browser, and what its tabs and address read. Pure: the controller feeds it the session's facts and
// the desktop's reports, and every view (beside the chat, full view, inspect) reads the same answers.
import type { BrowserAgentTab } from "@/features/browser-agent/types"
import { isLocalBrowserUrl } from "@/features/browser-agent/types"

/**
 * `empty`: no page. `idle`: a page, and Vector is not on it. `driving`: Vector is using it. `control`: the user took it
 * over, or Vector handed it to them. `waiting`: Vector asked before it goes on.
 */
export type BrowserPhase = "empty" | "idle" | "driving" | "control" | "waiting"

export function browserPhase(facts: {
  hasPage: boolean
  working: boolean
  /** The turn's last tool call is the browser's: once another tool started, Vector has left the page. */
  onBrowser: boolean
  asking: boolean
  takenOver: boolean
  handedOff: boolean
}): BrowserPhase {
  if (facts.asking) return "waiting"
  if (facts.handedOff) return "control"
  if (!facts.hasPage) return "empty"
  if (facts.takenOver) return "control"
  if (facts.working && facts.onBrowser) return "driving"
  return "idle"
}

export const pages = (tabs: readonly BrowserAgentTab[]) =>
  tabs.filter((tab) => tab.url !== "" && !tab.url.startsWith("about:"))

/** `Codium · localhost:4321`; the address's host alone while the page has no title. */
export function tabTitle(tab: { title: string; url: string }) {
  const host = URL.canParse(tab.url) ? new URL(tab.url).host : tab.url
  const title = tab.title.trim()
  return title && title !== tab.url ? `${title} · ${host}` : host
}

/** The address as the field draws it at rest: the host stands out, the path does not. */
export function addressParts(url: string) {
  if (!URL.canParse(url)) return { host: url, path: "", secure: false, local: false }
  const parsed = new URL(url)
  return {
    host: parsed.host,
    path: `${parsed.pathname}${parsed.search}${parsed.hash}`.replace(/^\/$/, ""),
    secure: parsed.protocol === "https:",
    local: isLocalBrowserUrl(url),
  }
}

/**
 * The tabs after the desktop's page event, which describes the tab in front and names it. A tab the list does not have
 * yet has just opened. Without a name (the panel's own guess, or an older desktop) the address on another tab means the
 * front tab changed; any other address means the front tab moved on. The list from the desktop replaces this when it is
 * next read.
 */
export function applyPage(
  tabs: readonly BrowserAgentTab[],
  page: { id?: string; url: string; title: string; loading: boolean },
) {
  const front = tabs.find((tab) => tab.active)
  const named = page.id ? tabs.find((tab) => tab.id === page.id) : undefined
  // A tab has no address until its first page has loaded: the one the user entered for it stays till then.
  if (page.id && !named)
    return [
      ...tabs.filter((tab) => tab.id).map((tab) => ({ ...tab, active: false })),
      { ...page, id: page.id, url: page.url || (tabs.find((tab) => !tab.id)?.url ?? ""), active: true },
    ]
  if (!named && !front) return [{ ...page, id: "", active: true }]
  const other = front?.url === page.url ? undefined : tabs.find((tab) => tab.url === page.url)
  const active = named ?? other ?? front
  return tabs.map((tab) =>
    tab === active
      ? { ...tab, ...page, id: tab.id, url: page.url || tab.url, active: true }
      : { ...tab, active: false },
  )
}
