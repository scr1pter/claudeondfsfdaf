export type BrowserAgentBounds = { x: number; y: number; width: number; height: number }

export type BrowserAgentPageEvent = {
  contextId: string
  /** The tab in front, which this describes. A tab that just opened has no address yet. */
  tabId?: string
  url: string
  title: string
  canGoBack: boolean
  canGoForward: boolean
  loading: boolean
  /** The page has just crashed: it is blank until it is loaded again. */
  crashed?: boolean
  /** The page did not load, and is blank: Chromium's code for why, and the address. */
  failed?: { code: number; url: string }
  /** Stopped after the user's own click or address: a download, or the camera, microphone or location. */
  refused?: "download" | "device"
}

/**
 * What the agent's browser for one task is doing, as the desktop tells every main window whether or not a Preview shows
 * it (desktop browser-agent.ts emitActivity). `here` when this window's Preview does, `closed` once it is gone.
 */
export type BrowserAgentActivity = {
  contextId: string
  url: string
  title: string
  tabs: number
  busy: boolean
  shown: boolean
  here?: boolean
  closed: boolean
}

export type BrowserAgentCommand =
  | "attach"
  | "setBounds"
  | "detach"
  | "closeBrowser"
  | "openUrl"
  | "click"
  | "type"
  | "press"
  | "wait"
  | "waitForSelector"
  | "waitForText"
  | "takeScreenshot"
  | "inspectDom"
  | "inspectComputedStyles"
  | "inspectPageHtml"
  | "reload"
  | "goBack"
  | "goForward"
  | "scroll"
  | "clearLogs"
  | "setVisible"
  | "readPage"
  | "observePage"
  | "clickRef"
  | "typeRef"
  | "selectOption"
  | "hover"
  | "listTabs"
  | "openTab"
  | "switchTab"
  | "closeTab"
  | "setShared"
  | "setHeld"
  | "readLogs"

export type BrowserAgentInput = {
  contextId: string
  command?: BrowserAgentCommand
  url?: string
  allowExternal?: boolean
  /** The panel opens this address by itself, such as a dev server it found: nothing the user did stands behind it. */
  auto?: boolean
  /** The user entered the address, so the page gets the keyboard. Only the panel's own word counts. */
  focus?: boolean
  selector?: string
  /**
   * A ref_N handle from observePage, for clickRef, typeRef, selectOption and hover, or for inspectDom to name what a
   * click there would press.
   */
  ref?: string
  text?: string
  key?: string
  milliseconds?: number
  deltaY?: number
  bounds?: BrowserAgentBounds
  /** setBounds: the page is laid out at a device's size and drawn scaled by `zoom`, in corners this round, and in light. */
  device?: { width: number; height: number; zoom: number; radius: number; light?: boolean }
  visible?: boolean
  /** A tab handle from listTabs (tab_N), for switchTab and closeTab, and for setShared (the active tab without one). */
  tabId?: string
  /** setShared, from the panel only: false keeps the page from Vector, true shares it again. */
  shared?: boolean
  /** setHeld, from the panel only: whether the user has the page now, taken over or handed to them. */
  held?: boolean
  /** selectOption: the option values or visible labels to select. */
  values?: string[]
  /** click and clickRef: 2 for a double click (1 by default). */
  clickCount?: number
  /** click and clickRef: which mouse button (left by default). */
  button?: "left" | "right"
  /** A driving command runs only while the active tab's page still has this origin: the one the engine checked and asked about. */
  expectOrigin?: string
  /** A click runs only while its target still has this name (clickTargetLabel): the one the engine judged. */
  expectLabel?: string
  /** false: return once the action is sent, without waiting for the page to settle. */
  settle?: boolean
}

export type BrowserAgentTab = {
  id: string
  url: string
  title: string
  active: boolean
  loading: boolean
  /** The user keeps this page from Vector (setShared). */
  private?: boolean
  /** Who opened the page's site here: the agent only after its asks. Absent once an import took that back. */
  by?: "agent" | "user"
}

export type BrowserAgentDialog = {
  type: "alert" | "confirm" | "prompt" | "print" | "beforeunload"
  message: string
  url: string
  at: string
}

export type BrowserAgentRequest = {
  method: string
  url: string
  status?: number
  /** Electron's resourceType: mainFrame, subFrame, script, xhr, fetch, image, stylesheet, … */
  type: string
  error?: string
  at: string
  durationMs?: number
}

export type BrowserAgentDomSummary = {
  title: string
  description: string
  textSample: string
  links: number
  scripts: number
  stylesheets: number
  htmlBytes: number
  interactives: { tag: string; text: string; selector: string; role?: string; type?: string }[]
  inputs: { tag: string; selector: string; placeholder?: string; type?: string; name?: string }[]
}

export type BrowserAutomationRun = {
  url: string
  finalUrl: string
  status: number
  ok: boolean
  title: string
  description: string
  htmlBytes: number
  links: number
  scripts: number
  stylesheets: number
  checkedAt: string
  error?: string
  viewport: BrowserAgentBounds
  screenshotDataUrl: string
  console: { level: string; message: string; location?: string }[]
  pageErrors: string[]
  networkErrors?: { url: string; status?: number; error?: string; method?: string }[]
  domSummary?: BrowserAgentDomSummary
  computedStyles?: {
    tag: string
    selector: string
    text: string
    display: string
    visibility: string
    color: string
    backgroundColor: string
    fontSize: string
    rect: { x: number; y: number; width: number; height: number }
  }[]
  pageHtml?: string
  diagnostics?: {
    consoleCount: number
    runtimeErrorCount: number
    networkErrorCount: number
    interactiveCount: number
    inputCount: number
    htmlBytes: number
  }
  actions: { label: string; ok: boolean; error?: string; result?: unknown; at?: string }[]
  interactives: BrowserAgentDomSummary["interactives"]
  inputs: BrowserAgentDomSummary["inputs"]
  browserStatus?: "stopped" | "launching" | "running"
  currentPage?: string
  tabs?: BrowserAgentTab[]
  activeTab?: string
  /** JavaScript dialogs the page opened since the last report, all answered automatically (dismissed). */
  dialogs?: BrowserAgentDialog[]
  /** readLogs: the active tab's request log, oldest first, at most 200. */
  network?: BrowserAgentRequest[]
  /** inspectPageHtml: the length of the whole document's HTML, of which pageHtml is the start. */
  pageHtmlTotal?: number
  /** Driving commands: how the page settled afterwards. */
  settled?: { navigated: boolean; idle: boolean; waitedMs: number }
}

export type BrowserAgentApi = {
  runBrowserAgent: (input: BrowserAgentInput) => Promise<BrowserAutomationRun>
  onBrowserAgentPageEvent?: (cb: (event: BrowserAgentPageEvent) => void) => () => void
  onBrowserAgentActivity?: (cb: (event: BrowserAgentActivity) => void) => () => void
}

export function browserAgentApi(): BrowserAgentApi | undefined {
  const api = globalThis.window?.api as (BrowserAgentApi & Record<string, unknown>) | undefined
  if (!api?.runBrowserAgent) return undefined
  return api
}

export function normalizeBrowserUrl(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return ""
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed
  return `http://${trimmed}`
}

export { isLocalBrowserUrl } from "@vectordevai/schema/local-url"
