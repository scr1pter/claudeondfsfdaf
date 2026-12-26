import { BrowserWindow, WebContentsView, session, type IpcMainInvokeEvent, type WebContents } from "electron"
import { CLIPBOARD_REFUSED, parseKeyPress } from "./browser-agent-keys"
import { clickTargetLabel, inCookieBanner } from "./browser-click-target"
import {
  bindSelector,
  chooseOptions,
  clickElement,
  clickPoint,
  drawn,
  fieldValue,
  focusField,
  focusedCredential,
  focusedFileField,
  holdPage,
  observePage,
  pressHeld,
  readPage,
  replaceText,
  typingMoved,
  watchPress,
  type Chosen,
  type ClickPoint,
  type Focus,
  type Observed,
  type PageRead,
} from "./browser-page"
import { isCredentialField } from "./browser-credential-field"
import { CredentialFocusChangedError, sendGuardedCharacters } from "./browser-credential-input"
import {
  DRIVING_COMMANDS,
  automationTurn,
  browserOrigin,
  isAllowedBrowserNavigation,
  isLocalBrowserUrl,
  isUserNavigation,
  navigationIntent,
  recordPageInput,
  type NavigationIntent,
} from "./browser-navigation-policy"
import { AsyncLocalStorage } from "node:async_hooks"

import type {
  BrowserAgentDialog,
  BrowserAgentInput,
  BrowserAgentActivity,
  BrowserAgentLogs,
  BrowserAgentPageEvent,
  BrowserAgentRequest,
  BrowserAgentTab,
  BrowserAutomationRun,
} from "../preload/types"
import { redactPageLog, redactPageText, redactText } from "./security-redaction"
import { egressFilter } from "./egress-filter"
import { holdDebugger } from "./debugger-hold"
import { ResearchDomain } from "@vectordevai/core/research/domain"
import { LOG_TEXT_RAW } from "@vectordevai/core/review/redact-log"
import { setNativeView } from "./native-views"
import type { PreviewReport } from "@vectordevai/core/preview-report"
import {
  addIssue,
  addLogged,
  clearIssues,
  consoleIssue,
  errorReport,
  issueLog,
  newDocument,
  requestIssue,
  tellIssues,
  type IssueLog,
} from "./preview-issues"
import { startPicking, type Key, type PickSession } from "./preview-picker"

type BrowserAgentLog = { level: string; message: string; location?: string }
type BrowserAgentActionLog = { label: string; ok: boolean; error?: string; result?: unknown; at: string }
type BrowserAgentNetworkError = { url: string; status?: number; error?: string; method?: string }
type BrowserAgentDom = NonNullable<BrowserAutomationRun["domSummary"]>
type BrowserAgentComputedStyle = NonNullable<BrowserAutomationRun["computedStyles"]>[number]
type BrowserAgentBounds = { x: number; y: number; width: number; height: number }
type Settled = NonNullable<BrowserAutomationRun["settled"]>

/** One page of a browser context, with what Vector keeps of it for the reports that describe it. */
export type BrowserTab = {
  /** tab_N: never used twice in its context. */
  id: string
  view: WebContentsView
  /** Its page. Held here: `view.webContents` is undefined once the page is gone, where this still says so. */
  contents: WebContents
  /** Its web contents' id, kept for the request log, which names a page by it. */
  contentsId: number
  /** The window that holds the view: the Preview's, or the park window. */
  window?: BrowserWindow
  title: string
  consoleLogs: BrowserAgentLog[]
  pageErrors: string[]
  networkErrors: BrowserAgentNetworkError[]
  /** The request log, oldest first. */
  requests: BrowserAgentRequest[]
  /** Requests on their way, by webRequest id: what settling waits on. */
  inflight: Map<number, { request: BrowserAgentRequest; started: number }>
  /** JavaScript dialogs the page opened since the last report. */
  dialogs: BrowserAgentDialog[]
  /** Navigations of its main frame so far, so a command can tell whether it moved the page. */
  navigations: number
  /** Pages that came to be here, an error page in place of one that did not load too. */
  landings: number
  /** Whether the debugger holds every file chooser its page opens (interceptFileChoosers); it is not driven otherwise. */
  chooser: boolean
  /** Whether the page is kept from printing and copying, as its debugger was last told, under a key of this tab's (holdTab). */
  hold?: { readonly key: string; readonly held: boolean; readonly set: Promise<string | undefined> }
  /** The user keeps this page to themselves: no command of the agent's reads, captures or uses it until they share it. */
  private?: boolean
  /** Vector itself loads the page again: it is about to, or it is loading. */
  again?: "soon" | "now"
  /** The origin of a page that is loaded again, by Vector or an agent allowed to, while it loads: it may stay there. */
  own?: string
  /**
   * The user opened this page: the agent did not, nor did a page the agent opened. Never one of this computer's own,
   * whose server the agent may have started or changed.
   */
  users?: boolean
  /**
   * The same of the page that loads, until it is there, as a click may also start one that never comes: "hand" when the
   * user started it, "page" when their page did.
   */
  coming?: "hand" | "page"
  /** The agent did something in this page, and the user nothing since. */
  driven?: boolean
  /** How often approvals had been taken back when it did. What it was allowed then does not count after another. */
  drivenAt?: number
  /** Whether the page is told it is shown and focused: to have it drawn in no Preview (ensureDrawn), or for Vector's keys. */
  emulated: boolean
  /** How the debugger lays out and draws the page while it is shown as a device (scaleTab). */
  scaled?: { width: number; height: number; scale: number }
  /** Whether the debugger tells the page that the person likes light (lightenTab). */
  light?: boolean
  /** The page's errors since it loaded, for Preview's own list (preview-issues.ts). */
  issues: IssueLog
  /** When the user last clicked or typed in this page, or sent it somewhere from the panel; none once Vector drives. */
  gestureAt?: number
  /** A command of Vector's asked for the page that is on its way here, and not there yet. */
  vectorsLoad?: boolean
}

export type BrowserContext = {
  id: string
  tabs: BrowserTab[]
  /** The tab every command acts on, and the one a Preview shows. */
  active?: string
  /** The number the next tab takes. */
  nextTab: number
  /** The window whose Preview shows this browser, while one is attached. */
  hostWindow?: BrowserWindow
  /** Hidden because a dialog covers its window, so it shows again when the dialog closes. */
  covered?: boolean
  /** Whether the Preview showing it wants it shown. */
  shown: boolean
  /** The command running on this page; the next one starts when it settles or runs past its deadline. */
  queue: Promise<unknown>
  /** Aborted when the page is closed, which ends its running command and every waiting one at once. */
  closing: AbortController
  /** Commands on their way to this page, queued or running; a page with any is never retired to make room. */
  busy: number
  lastBounds?: BrowserAgentBounds
  /** The device Inspect shows the page as: its size, how far it is scaled down, and how round its frame is, in window DIPs. */
  device?: NonNullable<BrowserAgentInput["device"]>
  actionTimeline: BrowserAgentActionLog[]
  lastUsedAt: number
  /** The sites the agent was allowed to open here. */
  allowedExternalOrigins: Set<string>
  /** The sites the user opened here. Their own pages may go on to these; that says nothing for the agent. */
  userOrigins: Set<string>
  blockedNavigationError?: string
  intent: NavigationIntent
  /** Ends the agent's command that runs here: it stops at its next step, and the user's own clicks count again. */
  endTurn?: () => void
  /** The tab whose page had the keyboard when a dialog, a menu or a toast hid it. */
  refocus?: string
  /** The user has the page this context's panel shows: they took it over, or Vector handed it to them. */
  held?: boolean
  /** The user entered an address before its page had a place in the panel, at this time: it gets the keyboard there. */
  focusAt?: number
  /** How often the user put another tab in front, so a command of the agent's knows its page was taken from it. */
  userTabs: number
  /** The tab the engine last read before asking the user: the one an action it was allowed is for. */
  judged?: string
  /** Each time approvals were taken back here, such as for sites whose sign-ins were imported: for which hosts. */
  forgotten: ((host: string) => boolean)[]
  /** The user is picking an element in the Preview (preview-picker.ts). */
  picking?: PickSession
  /** The keys that start picking, watched for while the page has the keyboard. */
  pickKeys?: readonly PreviewReport.Keys[]
}

/** Whose command runs in a context, and the user's tab changes it has seen. */
type Turn = {
  context: BrowserContext
  user: boolean
  /** The panel does it by itself, so it is no click or key press of the user's. */
  auto: boolean
  agent: boolean
  userTabs: number
  tab?: BrowserTab
  /** Its call ended, its time ran out, or the user made its page private: it touches the page no more. */
  over: boolean
  begun?: boolean
  /** The agent's address opens in a tab of its own, because the page in front is the user's. */
  beside: boolean
  /** Whose the page in front was before it, for an address that gives no page. */
  before?: Pick<BrowserTab, "driven" | "drivenAt">
  /** Takes the browser for the agent's command, once nothing refuses it: from here the user's last gesture is spent. */
  begin: () => void
}

// The agent drives a WebContentsView embedded in the main Vector window, so
// the user always watches the same live page the agent is acting on and can
// take over with normal mouse/keyboard input at any time. A page no Preview
// shows (Preview closed, or another of a context's tabs) waits in one hidden
// park window at a real size, so it lays out as it would on screen; a command
// that needs it drawn has the browser draw it there (ensureDrawn).
let attaching: Promise<void> | undefined
const contexts = new Map<string, BrowserContext>()
const contextStorage = new AsyncLocalStorage<Turn>()
// Windows a dialog in the app covers: their browser views stay hidden until it closes.
const coveredWindows = new WeakSet<BrowserWindow>()
// Windows whose closing closes the browser their Preview shows.
const watchedWindows = new WeakSet<BrowserWindow>()
// The browser's own windows (browser-window.ts): closing one hands its pages back instead.
const ownWindows = new WeakSet<BrowserWindow>()
const hardenedSessions = new WeakSet<Electron.Session>()
// Each page's tab by its web contents' id, as the session's request events name the page.
const tabsByContents = new Map<number, { context: BrowserContext; tab: BrowserTab }>()
const park: { window?: BrowserWindow } = {}
// What only Inspect reads of a log entry, kept beside it so the agent's own reports stay as they are.
const logIds = new WeakMap<object, string>()
const logIdCount = { value: 0 }
// The texts are the page's own, and a page can log faster than they are masked, so each is masked when Inspect asks
// for it first: `shown` takes the place of `raw`.
type LogTexts = { message?: string; location?: string; method?: string; url?: string; error?: string }
const logTexts = new WeakMap<object, { raw: LogTexts } | { shown: LogTexts }>()
const requestFacts = new WeakMap<
  BrowserAgentRequest,
  { order: number; started: number; ended: number; bytes?: number; page?: string }
>()
// When each unfinished request started, by webRequest id. A tab's own list forgets the old page's at a navigation.
const requestStarts = new Map<number, { order: number; started: number; private?: boolean; page?: string }>()
const requestCount = { value: 0 }

const roundViews = new WeakMap<WebContentsView, number>()

const PAGE_CHANGED =
  "Another page came in front while Vector was pressing keys, so it stopped. List the tabs before going on."
export const PAGE_GONE =
  "The page was closed, or closed itself, before this command was done. List the tabs to see what is open."
export const KEYBOARD_BUSY =
  "The user is on a page in another task's browser, a private one or one they took over, and may be typing in it, so Vector does not take the keyboard. Go on with what needs no typing, or ask the user to give that page back, share it or close it."

const PARTITION = "persist:vector-browser"
// The park window's own page loads nothing, in a partition of its own that keeps nothing on disk.
const PARK_PARTITION = "vector-browser-park"
export const PARK_BOUNDS = { x: 0, y: 0, width: 1280, height: 800 }
/**
 * The agent browser's page preferences. The session's preloads run in every frame, sandboxed and without Node, so
 * Vector Local's no-peer-connections preload (local-mode.ts) reaches a frame a page makes as well as the page. Pages
 * keep running when no Preview shows them. JavaScript dialogs are answered at once (alert returns, confirm is false,
 * prompt is null), so none stalls a command, and the File System Access pickers are off in every frame, so no native
 * file dialog opens from a click. A page that goes full screen fills its own view: it takes no window with it, not the
 * one the person works in and not the hidden one, which would show itself to do so.
 */
export const AGENT_BROWSER_PREFERENCES = {
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: true,
  sandbox: true,
  webSecurity: true,
  backgroundThrottling: false,
  // The person may be typing in the chat, or in a page that is private, while one loads.
  focusOnNavigation: false,
  disableDialogs: true,
  disableHtmlFullscreenWindowResize: true,
  disableBlinkFeatures: "FileSystemAccessLocal",
} as const
// A browser context the engine's browser tool opened is named by its session (tool/browser.ts, contextId).
const SESSION_ID = /^ses_[0-9A-Za-z]+$/
export const DOWNLOADS_OFF = "Downloads are off in the agent browser."
export const MAX_TABS = 8
// Commands that only place or show the panel's view. They never wait behind a page command, so resizing or opening
// a dialog stays immediate while the agent waits on a page.
const PANEL_COMMANDS = new Set(["attach", "setBounds", "detach", "setVisible", "setHeld"])
// The Preview's own buttons, sent from the panel with an IPC event: the user's navigation and tabs never wait behind
// the agent's command either. Close never waits, from anyone, and ends whatever the page is still running.
const USER_COMMANDS = new Set([
  "openUrl",
  "goBack",
  "goForward",
  "reload",
  "openTab",
  "switchTab",
  "closeTab",
  "setShared",
])
export const TAB_TAKEN =
  "The user put another tab in front while this command ran, so Vector stopped it. List the tabs before going on."
export const USERS_TAB =
  "The user opened that tab, or was the last to do something in it, so it is theirs to close. Leave it open, or ask them to close it."
export const PAGE_PRIVATE =
  "The user made this page private, so Vector cannot read, capture or use it. Do not look for a way around that, and open no other tab over it: ask the user to share the page again or to put another tab in front."
// What the agent may still do while a private page is in front: none of these reads or touches that page. While the
// Preview shows it, not even those of COVERS_PRIVATE.
const BESIDE_PRIVATE = new Set([
  "listTabs",
  "openTab",
  "switchTab",
  "closeTab",
  "closeBrowser",
  "detach",
  "setBounds",
  "setVisible",
])
// Commands that change what the Preview shows. The user may be typing a password into the private page there: a tab put
// over it would take their next keys, and Vector reads that one.
const COVERS_PRIVATE = new Set(["openTab", "switchTab", "detach", "setVisible"])
// The commands that press keys, for which the page takes the keyboard.
const KEY_COMMANDS = new Set(["type", "typeRef", "press"])
const HISTORY_REFUSED =
  "That page is on a site that is not approved for this task. Open the address you need with open_url to ask the user."
const TURN_OVER = "This command was ended before it was done, so Vector stopped where it was."
// How long the last key or click of an ended command may take to reach the page, where it would pass for the user's.
const KEY_SETTLE_MS = 100
// How long an address the user entered waits for its page to get a place in the panel.
const FOCUS_WAIT_MS = 1_000
// Commands that start no browser for a context that has none.
const PASSIVE_COMMANDS = new Set([
  "setShared",
  "setHeld",
  "detach",
  "setBounds",
  "closeBrowser",
  "setVisible",
  "listTabs",
])
// Commands that send the page real input, scroll it or take its picture, which work only on a page the browser draws.
const DRAWN_COMMANDS = new Set(["click", "clickRef", "hover", "type", "typeRef", "press", "scroll", "takeScreenshot"])
// Commands that open no page in a context with no tab: they find the tab they need, or open it themselves.
const NO_PAGE_COMMANDS = new Set([...PASSIVE_COMMANDS, "openTab", "switchTab", "closeTab", "readLogs"])
// Commands after which Vector waits for the page to settle (settled in the report), unless the caller says not to.
const SETTLING_COMMANDS = new Set([
  "openUrl",
  "openTab",
  "click",
  "clickRef",
  "type",
  "typeRef",
  "press",
  "selectOption",
  "reload",
  "goBack",
  "goForward",
])
/**
 * The longest one command may hold its page. A page that never answers (a busy loop, or a script that replaces the
 * timers and observers a wait relies on) would otherwise hold every later command on it for good.
 */
export const TURN_DEADLINE_MS = 60_000
// Settling: what a command started gets a moment to begin, its load up to 15 seconds to end, then the page's requests
// up to 5 seconds to stop for half a second.
const SETTLE_START_MS = 250
const LOAD_WAIT_MS = 15_000
const QUIET_MS = 500
const QUIET_WAIT_MS = 5_000
// What a tab keeps: its request log, and its console, which readLogs reports whole and other commands the end of.
const REQUESTS_KEPT = 200
const CONSOLE_KEPT = 200
/** How long one read of the logs may mask the console's lines, and as long the requests, but for the newest few. */
const READ_MS = 50
const READ_LEAST = 8
const NOT_READ = "…"
const CONSOLE_REPORTED = 30
// The wait helpers run in their own JavaScript world, which shares the page's DOM but not its globals, so a page
// cannot stop them by replacing setTimeout, MutationObserver or Promise.
const WAIT_WORLD = 1_291
// observePage's ref handles live in this world's globals, so they last as long as the page and the page cannot read them.
const PAGE_WORLD = 1_292
// The ref a selector command names its target by in that world, apart from observe's ref_N handles.
const SELECTOR_REF = "selector"
// The most of a page readPage serializes for the reader, as the research reader reads at most.
const READ_BYTES = 5 * 1024 * 1024

function currentContext() {
  const context = contextStorage.getStore()?.context
  if (!context) throw new Error("The controlled browser has no active Vector task context.")
  context.lastUsedAt = Date.now()
  return context
}

function getContext(id: string, create = true) {
  const existing = contexts.get(id)
  if (existing || !create) return existing
  pruneContexts()
  const context: BrowserContext = {
    id,
    tabs: [],
    nextTab: 1,
    shown: true,
    actionTimeline: [],
    lastUsedAt: Date.now(),
    allowedExternalOrigins: new Set(),
    userOrigins: new Set(),
    intent: navigationIntent(),
    userTabs: 0,
    queue: Promise.resolve(),
    closing: new AbortController(),
    busy: 0,
    forgotten: [],
  }
  contexts.set(id, context)
  watchIdle()
  return context
}

function activeTab(context: BrowserContext) {
  return context.tabs.find((tab) => tab.id === context.active)
}

/**
 * The agent browser grants a page no permission but fullscreen: no camera, microphone, location, notifications,
 * clipboard, devices or any other, and it never asks the user on a page's behalf.
 */
export function browserPermissionAllowed(permission: string) {
  return permission === "fullscreen"
}

/**
 * Runs a command on a page once the page's earlier commands settle, so two calls never interleave their steps on it.
 * A command that runs past the deadline gives the page up: the next one starts, and this one reports the timeout
 * instead of waiting on. Closing the page ends the running command and every waiting one at once.
 */
export function queueTurn<T>(
  page: { queue: Promise<unknown>; closing: AbortController },
  run: () => Promise<T>,
  end: (reason: "timeout" | "closed") => T,
  ms = TURN_DEADLINE_MS,
) {
  const closing = page.closing.signal
  const turn = page.queue.then(
    () =>
      new Promise<T>((resolve, reject) => {
        if (closing.aborted) return resolve(end("closed"))
        const closed = () => resolve(end("closed"))
        const timer = setTimeout(() => resolve(end("timeout")), ms)
        closing.addEventListener("abort", closed, { once: true })
        run()
          .then(resolve, reject)
          .finally(() => {
            clearTimeout(timer)
            closing.removeEventListener("abort", closed)
          })
      }),
  )
  page.queue = turn.catch(() => undefined)
  return turn
}

/**
 * Hides every browser view in a window while a dialog covers it, and shows again only the views it hid. A dialog
 * is DOM, and a WebContentsView paints over all DOM, so the view would otherwise cover the dialog. Views in the park
 * window are no Preview's and stay as they are.
 */
export function setWindowVisible(
  window: BrowserWindow,
  visible: boolean,
  all: Iterable<BrowserContext> = contexts.values(),
) {
  if (visible) coveredWindows.delete(window)
  else coveredWindows.add(window)
  for (const context of all) {
    const tab = activeTab(context)
    if (context.hostWindow !== window || !tab || tab.window !== window || tab.contents.isDestroyed()) continue
    if (!visible && tab.view.getVisible()) {
      context.picking?.stop("user")
      context.refocus = tab.contents.isFocused() ? tab.id : undefined
      tab.view.setVisible(false)
      context.covered = true
    }
    if (visible && context.covered) {
      tab.view.setVisible(true)
      context.covered = false
      // Hiding a view takes the keyboard from it. The user who was typing in the page goes on there.
      if (context.refocus === tab.id && window.isFocused()) tab.contents.focus()
      context.refocus = undefined
    }
  }
}

// The partition's own handlers: permissions denied but fullscreen, downloads cancelled and reported, and each page's
// request log. Electron keeps one listener per webRequest event per session: Vector Local's dispatcher
// (egress-filter.ts) owns this session's onBeforeRequest, and the three below are the agent browser's own.
function hardenSession(partition: Electron.Session) {
  if (hardenedSessions.has(partition)) return
  hardenedSessions.add(partition)
  partition.setPermissionRequestHandler((contents, permission, callback) => {
    callback(browserPermissionAllowed(permission))
    if (permission !== "media" && permission !== "geolocation") return
    const found = contents && tabsByContents.get(contents.id)
    if (found && usersOwn(found.context, found.tab)) emitPageEvent(found.context, found.tab, { refused: "device" })
  })
  partition.setPermissionCheckHandler((_contents, permission) => browserPermissionAllowed(permission))
  partition.on("will-download", (event, item, contents) => {
    event.preventDefault()
    const found = Array.from(contexts.values()).flatMap((context) =>
      context.tabs.filter((tab) => tab.contents === contents).map((tab) => ({ context, tab })),
    )[0]
    if (!found) return
    const url = listed(found.context, item.getURL(), found.tab.coming === "hand")
    found.tab.networkErrors = [...found.tab.networkErrors, { url, error: DOWNLOADS_OFF }].slice(-50)
    pushAction("Cancelled a download", false, DOWNLOADS_OFF, undefined, found.context)
    if (usersOwn(found.context, found.tab)) emitPageEvent(found.context, found.tab, { refused: "download" })
  })
  partition.webRequest.onSendHeaders((details) => {
    const tab = details.webContentsId === undefined ? undefined : tabsByContents.get(details.webContentsId)?.tab
    if (!tab) return
    requestStarts.set(details.id, {
      order: ++requestCount.value,
      started: Date.now(),
      private: tab.private,
      page: requestPage(details, tab),
    })
    const entry = {
      request: { method: details.method, url: redactPageText(details.url), type: details.resourceType, at: now() },
      started: Date.now(),
    }
    // A new page load ends what the page it leaves had on its way.
    if (details.resourceType === "mainFrame") {
      tab.inflight = new Map([[details.id, entry]])
      tab.issues.request = details.id
    } else tab.inflight.set(details.id, entry)
  })
  partition.webRequest.onCompleted((details) =>
    finishRequest(details, { status: details.statusCode, bytes: declaredBytes(details.responseHeaders) }),
  )
  partition.webRequest.onErrorOccurred((details) => finishRequest(details, { error: details.error }))
}

// The origin of the page that asks: what a page sends as it closes can come after the next one is shown.
function requestPage(
  details: {
    url: string
    resourceType: string
    referrer?: string
    frame?: { isDestroyed(): boolean; top: { url: string } | null } | null
  },
  tab: BrowserTab,
) {
  if (details.resourceType === "mainFrame") return browserOrigin(details.url)
  const page = details.frame && !details.frame.isDestroyed() ? details.frame.top?.url : undefined
  return browserOrigin(page || details.referrer || tab.contents.getURL())
}

// A request's end, in its tab's log. A failed answer is also a network error of the page, a script's fetch or XHR as
// much as a document's; a frame's own failed load is did-fail-load's, and an aborted request is no failure.
function finishRequest(
  details: Parameters<typeof requestPage>[0] & {
    id: number
    url: string
    method: string
    webContentsId?: number
    resourceType: string
  },
  outcome: { status?: number; error?: string; bytes?: number },
) {
  const known = requestStarts.get(details.id)
  const start = known ?? { order: ++requestCount.value, started: Date.now() }
  requestStarts.delete(details.id)
  const found = details.webContentsId === undefined ? undefined : tabsByContents.get(details.webContentsId)
  if (!found) return
  const tab = found.tab
  const started = tab.inflight.get(details.id)
  tab.inflight.delete(details.id)
  // Sent while the page was private and answered after the user shared it again: still not for the agent.
  if (known?.private && !tab.private) return
  const issue = noteIssue(
    found.context,
    tab,
    // How it ended is in the outcome alone: Electron's details of an answered request have an error too, "net::OK".
    requestIssue({
      method: details.method,
      url: details.url,
      ...outcome,
      ...(started ? { durationMs: Date.now() - started.started } : {}),
    }),
  )
  if (issue && details.resourceType === "mainFrame") tab.issues.document = { request: details.id, issue }
  const request: BrowserAgentRequest = {
    ...(started?.request ?? {
      method: details.method,
      url: redactPageText(details.url),
      type: details.resourceType,
      at: now(),
    }),
    ...(outcome.status === undefined ? {} : { status: outcome.status }),
    ...(outcome.error === undefined ? {} : { error: redactText(outcome.error) }),
    ...(started ? { durationMs: Date.now() - started.started } : {}),
  }
  // One stopped before it was sent, such as by Vector Local, is known only here.
  requestFacts.set(request, {
    ...start,
    page: known?.page ?? requestPage(details, tab),
    ended: Date.now(),
    bytes: outcome.bytes,
  })
  keepRaw(request, { method: details.method, url: details.url, error: outcome.error })
  tab.requests = [...tab.requests, request].slice(-REQUESTS_KEPT)
  const frame = details.resourceType === "mainFrame" || details.resourceType === "subFrame"
  const failed =
    (outcome.status ?? 0) >= 400 || (outcome.error !== undefined && outcome.error !== "net::ERR_ABORTED" && !frame)
  if (!failed) return
  tab.networkErrors = [
    ...tab.networkErrors,
    {
      url: request.url,
      method: request.method,
      ...(request.status === undefined ? {} : { status: request.status }),
      ...(request.error === undefined ? {} : { error: request.error }),
    },
  ].slice(-50)
}

function declaredBytes(headers: Record<string, string[]> | undefined) {
  const value = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === "content-length")?.[1][0]
  return value !== undefined && /^\d{1,15}$/.test(value) ? Number(value) : undefined
}

// Vector sets no cap on browser tasks. A new context only retires the oldest
// dead one, whose pages are gone (window closed or page crashed); a context with
// a live page is never closed to make room, and none is refused.
function pruneContexts() {
  const oldest = Array.from(contexts.values())
    .filter((context) => context.busy === 0 && context.tabs.every((tab) => tab.contents.isDestroyed()))
    .toSorted((a, b) => a.lastUsedAt - b.lastUsedAt)[0]
  if (oldest) destroyContext(oldest)
}

function now() {
  return new Date().toISOString()
}

function pushAction(label: string, ok = true, error?: unknown, result?: unknown, context = currentContext()) {
  // The timeline goes out with the agent's reports, and what happens on a private page is not for them.
  // A user's command can end after they put another tab in front, so the tab it began on counts too.
  const turn = contextStorage.getStore()
  if (activeTab(context)?.private || (turn?.user && turn.tab?.private)) return
  context.actionTimeline = [
    {
      label,
      ok,
      error: error instanceof Error ? redactText(error.message) : error ? redactText(String(error)) : undefined,
      result,
      at: now(),
    },
    ...context.actionTimeline,
  ].slice(0, 80)
}

export { isLocalBrowserUrl } from "./browser-navigation-policy"

function safeUrl(rawUrl: string, allowExternal = false) {
  const url = new URL(rawUrl)
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Browser Agent can only open http and https URLs.")
  }
  if (!isLocalBrowserUrl(rawUrl) && !allowExternal) {
    throw new Error("Browser Agent blocked this external website. Enable external sites for this conversation first.")
  }
  return url.toString()
}

// Installed in each page's own world when its document is ready: page errors, and the JavaScript dialogs it opens.
// Dialogs are off in this browser (alert returns, confirm answers false and prompt null at once), so what a page asked
// is kept for the report instead. Its print and its copying are held earlier, before its scripts (holdPage).
const PAGE_ISSUE_HOOK = `(() => {
  if (window.__vectorAgentIssueHook) return true;
  window.__vectorAgentIssueHook = true;
  window.__vectorAgentIssues ??= [];
  window.__vectorAgentDialogs ??= [];
  const push = (message) => {
    try {
      window.__vectorAgentIssues.push(String(message).slice(0, 500));
      window.__vectorAgentIssues = window.__vectorAgentIssues.slice(-40);
    } catch {}
  };
  window.addEventListener("error", (event) => push(event.message || event.error || "Unknown page error"));
  window.addEventListener("unhandledrejection", (event) => push("Unhandled rejection: " + (event.reason?.message || event.reason)));
  for (const type of ["alert", "confirm", "prompt"]) {
    const original = window[type];
    if (typeof original !== "function") continue;
    window[type] = function (message) {
      try {
        window.__vectorAgentDialogs.push({ type, message: String(message ?? "").slice(0, 500), url: location.href, at: new Date().toISOString() });
        window.__vectorAgentDialogs = window.__vectorAgentDialogs.slice(-20);
      } catch {}
      return original.apply(this, arguments);
    };
  }
  return true;
})()`

/** Whether Vector is quitting (windows.ts), set at startup. */
const leaving = { now: () => false }
export function setLeaving(now: () => boolean) {
  leaving.now = now
}
/** For the other browsers whose pages wait in a hidden window (research-browser.ts). */
export const isLeaving = () => leaving.now()

// The windows the agent browser's activity is announced to: the main windows (windows.ts), set at startup.
let activityTargets: () => readonly BrowserWindow[] = () => []
export function setActivityTargets(targets: () => readonly BrowserWindow[]) {
  activityTargets = targets
}

/**
 * Tells every main window what this task's browser is doing, whether or not a Preview shows it: with Preview closed,
 * or for a helper's browser that no Preview shows, the app's indicator is the user's only sign that the agent drives a
 * page, and its Stop closes the browser.
 */
function emitActivity(context: BrowserContext, closed = false) {
  const tab = activeTab(context)
  const contents = tab && !tab.contents.isDestroyed() ? tab.contents : undefined
  const payload: Omit<BrowserAgentActivity, "here"> = {
    contextId: context.id,
    url: contents?.getURL() ?? "",
    title: contents?.getTitle() ?? "",
    tabs: closed ? 0 : context.tabs.length,
    busy: !closed && context.busy > 0,
    shown: !closed && Boolean(context.hostWindow && !context.hostWindow.isDestroyed()),
    closed,
  }
  for (const window of activityTargets()) {
    if (window.isDestroyed()) continue
    try {
      const here = payload.shown && window === context.hostWindow
      window.webContents.send("browser-agent-activity", { ...payload, here } satisfies BrowserAgentActivity)
    } catch {
      // A window closing as it is told: it has nothing left to show.
    }
  }
}

/** How long a browser no Preview shows and no command uses stays open: its pages keep running, unthrottled, until then. */
export const IDLE_CLOSE_MS = 15 * 60 * 1000
let idleTimer: ReturnType<typeof setInterval> | undefined

/**
 * Closes the browsers idle for IDLE_CLOSE_MS that no Preview shows and no command is using, as the research browsers
 * close when idle. A Preview showing one keeps it open, and so does a page the user keeps private: opened again, it
 * would be shared. Returns the ids it closed.
 */
export function closeIdleContexts(at = Date.now()) {
  const idle = Array.from(contexts.values()).filter(
    (context) =>
      context.busy === 0 &&
      !(context.hostWindow && !context.hostWindow.isDestroyed()) &&
      !context.tabs.some((tab) => tab.private) &&
      at - context.lastUsedAt >= IDLE_CLOSE_MS,
  )
  idle.forEach(destroyContext)
  return idle.map((context) => context.id)
}

function watchIdle() {
  if (idleTimer || contexts.size === 0) return
  idleTimer = setInterval(() => {
    closeIdleContexts()
    if (contexts.size > 0) return
    clearInterval(idleTimer)
    idleTimer = undefined
  }, 60_000)
  idleTimer.unref?.()
}

/** `told`: what has just happened to the page, beside where it is. */
function emitPageEvent(
  context: BrowserContext,
  tab = activeTab(context),
  told: Pick<BrowserAgentPageEvent, "crashed" | "failed" | "refused"> = {},
) {
  if (!tab || tab.id !== context.active) return
  emitActivity(context)
  const contents = tab.contents
  if (contents.isDestroyed() || !context.hostWindow || context.hostWindow.isDestroyed()) return
  const payload: BrowserAgentPageEvent = {
    contextId: context.id,
    tabId: tab.id,
    url: contents.getURL(),
    title: contents.getTitle(),
    canGoBack: contents.navigationHistory.canGoBack(),
    canGoForward: contents.navigationHistory.canGoForward(),
    loading: contents.isLoading(),
    ...told,
  }
  context.hostWindow.webContents.send("browser-agent-page-event", payload)
}

// Preview's own events (preview-report.ts), sent only to the window whose Preview shows this browser.
function tellPreview(context: BrowserContext, event: Parameters<Parameters<typeof startPicking>[0]["tell"]>[0]) {
  const window = context.hostWindow
  if (!window || window.isDestroyed()) return
  window.webContents.send("preview-inspect-event", { contextId: context.id, ...event })
}

function tellPreviewIssues(context: BrowserContext, tab = activeTab(context)) {
  if (tab?.id === context.active) tellPreview(context, { type: "issues", issues: tab?.issues.issues ?? [] })
}

// A page the user keeps private lists none: a listed error can go into a message.
function noteIssue(context: BrowserContext, tab: BrowserTab, issue: Parameters<typeof addIssue>[1] | undefined) {
  if (!issue || tab.private) return undefined
  tellIssues(tab.issues, () => tellPreviewIssues(context, tab))
  return addIssue(tab.issues, issue)
}

/**
 * What Preview's panel asks of the page it shows: picking an element, and the page's errors. The user's own, from the
 * panel's IPC alone: the engine's bridge cannot reach it, and a window gets only the page its own Preview shows.
 */
export async function runPreviewInspect(
  event: IpcMainInvokeEvent,
  input: PreviewReport.Input,
): Promise<PreviewReport.Result> {
  const context = contexts.get(input.contextId)
  const window = BrowserWindow.fromWebContents(event.sender)
  const tab = context && activeTab(context)
  if (!context || !window || context.hostWindow !== window) return { ok: false, reason: "closed" }
  if (input.command === "stopPick") {
    context.picking?.stop("user")
    return { ok: true }
  }
  if (input.command === "shortcut") {
    context.pickKeys = input.keys
    return { ok: true }
  }
  if (!tab || tab.contents.isDestroyed()) return { ok: false, reason: "closed" }
  if (input.command === "issues" || input.command === "clearIssues") {
    if (input.command === "clearIssues") clearIssues(tab.issues)
    tellPreviewIssues(context)
    return { ok: true }
  }
  // Whatever the panel shows by now: nothing of a private page goes into a message, which the agent reads.
  if (tab.private) return { ok: false, reason: "private" }
  if (input.command === "report") {
    const issues = tab.issues.issues.filter((issue) => input.ids.includes(issue.id))
    if (issues.length === 0) return { ok: false, reason: "failed" }
    return { ok: true, text: errorReport(tab.contents.getURL(), issues) }
  }
  if (context.picking) return { ok: await context.picking.ready, reason: "failed" }
  if (context.intent.driving > 0) return { ok: false, reason: "agent" }
  const contents = tab.contents
  const inPage = contents.isFocused()
  context.picking = startPicking({
    contents,
    root: input.root,
    scale: () => drawnScale(contents),
    origin: () => {
      const shown = window.getContentBounds()
      const page = tab.view.getBounds()
      return { x: shown.x + page.x, y: shown.y + page.y }
    },
    tell: (told) => tellPreview(context, told),
    ended: (reason) => {
      context.picking = undefined
      tellPreview(context, { type: "stopped", reason })
      // Not out of another task's page that the user has: what they type there would go into the message box.
      if (Array.from(contexts.values()).some((other) => other !== context && theirs(other) && focused(other))) return
      // The keyboard goes back to where it was; a picked element is in the message, so there it goes to the app.
      if (!window.isDestroyed() && (reason === "picked" || !inPage)) window.webContents.focus()
    },
  })
  const ready = context.picking.ready
  contents.focus()
  return (await ready) ? { ok: true } : { ok: false, reason: "failed" }
}

// A key pressed on the page in Preview: the one that starts picking, or one that picking uses.
function previewKey(
  context: BrowserContext,
  event: { preventDefault(): void },
  input: Key & { isAutoRepeat: boolean },
) {
  // The agent's own key presses come this way too, and are never the user's.
  const agent = context.intent.driving > 0 || Date.now() < context.intent.drivenUntil
  const starts = context.pickKeys?.some(
    (keys) =>
      keys.key.toLowerCase() === input.key.toLowerCase() &&
      keys.ctrl === input.control &&
      keys.meta === input.meta &&
      keys.shift === input.shift &&
      keys.alt === input.alt,
  )
  if (agent || !starts || !context.hostWindow) return context.picking?.key(event, input)
  event.preventDefault()
  if (input.type === "keyDown" && !input.isAutoRepeat) tellPreview(context, { type: "shortcut" })
}

// An address that gave no page, as the page that stays lists it. One the user went to themself is no part of that page:
// where the agent was not let onto the site, only the site is listed.
function listed(context: BrowserContext, url: string, hand: boolean) {
  if (!hand || isAllowedBrowserNavigation(url, context.allowedExternalOrigins)) return redactPageText(url)
  return browserOrigin(url) ?? "an address"
}

/** The user has just clicked or typed in this page, or entered its address. */
const usersOwn = (context: BrowserContext, tab: BrowserTab) =>
  isUserNavigation({ ...context.intent, userInputAt: tab.gestureAt ?? 0 }, Date.now())

function wireTab(context: BrowserContext, tab: BrowserTab) {
  const contents = tab.contents
  const blockNavigation = (url: string) => {
    // What a page does by itself after Vector loaded it again is no failure of what the agent does meanwhile.
    if (tab.again === "now") return
    const shown = redactPageText(url)
    const site = browserOrigin(url) ?? "that address"
    const blocked = (address: string) =>
      `Browser Agent did not follow ${address}: ${site} is not approved for this task. Open it with open_url to ask the user.`
    const message = blocked(shown)
    // It can reach the agent with another page's report. A page the agent was not let onto and has not acted on says
    // there only which site it tried to go to.
    const own =
      (tab.driven && tab.drivenAt === context.forgotten.length) ||
      isAllowedBrowserNavigation(contents.getURL(), context.allowedExternalOrigins)
    if (!tab.private) context.blockedNavigationError = own ? message : blocked(site)
    tab.networkErrors = [...tab.networkErrors, { url: shown, error: message }].slice(-50)
    if (tab.private) return
    pushAction("Blocked unapproved external navigation", false, message, undefined, context)
  }
  // Automation only reaches approved origins. A link the user follows with their own click or
  // key press goes wherever they chose, as in any browser, and approves that site the way
  // typing it into the address bar does.
  // Only of the page they did it in: what they type in one tab says nothing for another.
  const byHand = () => usersOwn(context, tab)
  // `from` is the origin of the page that starts it, where a page does: one that is open may go on to its own origin's
  // pages, approved or not. An address the agent opens gets no such leave, whatever page the tab shows. `users`: whether
  // the user stands behind it, as far as that says something for a site they opened.
  const allowNavigation = (url: string, from: string | undefined, users = tab.users) => {
    if (isAllowedBrowserNavigation(url, context.allowedExternalOrigins)) return true
    const origin = browserOrigin(url)
    if (!origin) return false
    if (origin === from || origin === tab.own) return true
    if (users && !tab.driven && context.userOrigins.has(origin)) return true
    if (!byHand()) return false
    context.userOrigins.add(origin)
    return true
  }
  contents.on("input-event", (_event, input) => {
    // What the user presses to pick an element never reaches the page, so it is no gesture on it either.
    if (context.picking) return
    const before = context.intent.userInputAt
    recordPageInput(context.intent, input.type, Date.now())
    if (context.intent.userInputAt === before) return
    Object.assign(tab, { gestureAt: context.intent.userInputAt, again: undefined, driven: false })
    void holdTab(tab, false)
    // The user is in the page now, so it hears the truth about its focus again.
    if (tab.emulated) void emulateShown(tab, false)
  })
  contents.on("before-mouse-event", (event, input) => context.picking?.mouse(event, input))
  contents.on("before-input-event", (event, input) => previewKey(context, event, input))
  contents.on("did-start-navigation", (details) => {
    if (details?.isSameDocument || details?.isMainFrame === false) return
    const vectors = context.intent.driving > 0 || Date.now() < context.intent.drivenUntil
    tab.vectorsLoad = vectors && tab.gestureAt === undefined
  })
  // A popup or a link to a new tab the agent opens comes up in a tab of its own, which is then the one shown and
  // driven; with every tab open, it loads in place. One the user opens with their own click in Preview, which has no
  // tabs to switch between, loads in place too, so Back returns to their page. No window of its own ever opens.
  contents.setWindowOpenHandler(({ url }) => {
    // Read before allowNavigation, which takes the user's gesture as their approval of the site.
    const byUser = context.intent.driving === 0 && byHand()
    if (!allowNavigation(url, browserOrigin(contents.getURL()))) {
      blockNavigation(url)
      return { action: "deny" }
    }
    // Nor does a page behind the user's private one come up over it.
    const behind = tab.id !== context.active && privateShown(context)
    if (byUser || behind || context.tabs.length >= MAX_TABS) {
      void contents.loadURL(url).catch(() => undefined)
      return { action: "deny" }
    }
    const opened = createTab(context)
    opened.private = tab.private
    opened.users = tab.users && !tab.driven
    activate(context, opened)
    void opened.contents.loadURL(url).catch(() => undefined)
    return { action: "deny" }
  })
  const guardNavigation = (
    event: Electron.Event<{ initiator?: Electron.WebFrameMain | null }>,
    url: string,
    users?: boolean,
  ) => {
    // What a script or a click in the page starts names its frame. A frame inside the page speaks for itself, not for
    // the page.
    const frame = event.initiator
    if (allowNavigation(url, frame && !frame.isDestroyed() && !frame.parent ? frame.origin : undefined, users)) return
    // After an import or a clear a site may move on to another of its own addresses, such as accounts.example.com to
    // my.example.com. The agent still has to ask before it uses that page. Any other address waits for the user.
    if (tab.again === "now" && sameSite(contents.getURL(), url)) return
    event.preventDefault()
    blockNavigation(url)
  }
  contents.on("will-navigate", (event, url) => guardNavigation(event, url))
  // A frame's own redirect is not the page's navigation: a frame's first load is never checked either, and blocking
  // its redirect would fail the command that loaded the page around it.
  contents.on("will-redirect", (details) => {
    if (!details.isMainFrame) return
    guardNavigation(details, details.url, tab.coming !== undefined)
    // What a server on this computer makes of it is not the page's doing.
    if (tab.coming === "page" && isLocalBrowserUrl(details.url)) tab.coming = undefined
  })
  // The page's next load is the one Vector asked for, and where its own script moves on from there still belongs to
  // it. Any later load is not, nor is anything once the agent or the user does something in the page.
  contents.on("did-start-navigation", (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    // Whose page comes next. One Vector loads again stays whose it was.
    const again = tab.again === "soon"
    const hand = !again && byHand()
    if (hand) {
      tab.driven = false
      void holdTab(tab, false)
    }
    const page = tab.users && (again || !tab.driven) && !isLocalBrowserUrl(details.url)
    tab.coming = hand ? "hand" : page ? "page" : undefined
    if (details.initiator !== undefined) return
    tab.again = tab.again === "soon" ? "now" : undefined
  })
  // The page at this address is there now, and nothing of the one before it is left.
  const land = (url: string) => {
    // What still loads is part of what the user sees.
    tab.vectorsLoad = false
    // By its own address: another may already be on its way.
    tab.users = tab.coming !== undefined && !isLocalBrowserUrl(url)
    tab.consoleLogs = []
    tab.pageErrors = []
    tab.networkErrors = []
    // That a page asked before it was left is told once it is, and quotes nothing of it.
    tab.dialogs = tab.dialogs.filter((dialog) => dialog.type === "beforeunload")
    tab.own = undefined
    tab.navigations += 1
    tab.landings += 1
    tab.title = contents.getTitle()
  }
  contents.on("did-navigate", (_event, url) => {
    land(url)
    newDocument(tab.issues, contents.getURL())
    tellPreviewIssues(context, tab)
    emitPageEvent(context, tab)
  })
  contents.on("did-navigate-in-page", (_event, _url, isMainFrame) => {
    if (isMainFrame) tab.navigations += 1
    emitPageEvent(context, tab)
  })
  contents.on("did-start-loading", () => emitPageEvent(context, tab))
  contents.on("did-stop-loading", () => emitPageEvent(context, tab))
  contents.on("page-title-updated", (_event, title) => {
    tab.title = title
    emitPageEvent(context, tab)
  })
  contents.on("dom-ready", () => {
    void contents.executeJavaScript(PAGE_ISSUE_HOOK, true).catch(() => undefined)
    context.picking?.loaded()
  })
  // Without an answer Electron would send the first certificate in the user's store. No certificate is null: Electron does
  // not take an empty call for one.
  contents.on("select-client-certificate", (event, _url, _list, callback) => {
    event.preventDefault()
    ;(callback as (certificate: Electron.Certificate | null) => void)(null)
  })
  // A page that asks before it is left is left: nobody is there to answer, and the command leaving it would wait.
  contents.on("will-prevent-unload", (event) => {
    event.preventDefault()
    tab.dialogs = [
      ...tab.dialogs,
      { type: "beforeunload" as const, message: "", url: redactPageText(contents.getURL()), at: now() },
    ].slice(-20)
  })
  contents.on("console-message", (event) => {
    const labels: Record<string, string> = { info: "info", warning: "warn", error: "error", debug: "debug" }
    const location = event.sourceId ? `${event.sourceId}:${event.lineNumber}` : undefined
    const entry: BrowserAgentLog = {
      level: labels[event.level] ?? "log",
      message: redactPageText(event.message),
      location: location === undefined ? undefined : redactPageText(location),
    }
    keepRaw(entry, { message: event.message, location })
    tab.consoleLogs = [...tab.consoleLogs, entry].slice(-CONSOLE_KEPT)
    if (event.level !== "error" || tab.private) return
    addLogged(tab.issues, { message: event.message, source: event.sourceId, line: event.lineNumber })
    tellIssues(tab.issues, () => tellPreviewIssues(context, tab))
  })
  contents.on("render-process-gone", (_event, details) => {
    tab.pageErrors = [...tab.pageErrors, `Renderer stopped: ${details.reason}`].slice(-40)
    if (details.reason !== "clean-exit") noteIssue(context, tab, consoleIssue({ message: "The page crashed" }))
    if (details.reason !== "clean-exit") emitPageEvent(context, tab, { crashed: true })
  })
  // An error page took the place of the page before it, which no did-navigate says. It comes before did-fail-load, which
  // also tells of a page that broke off after it landed, and not for an address that gave no page, as a download.
  contents.on("did-fail-provisional-load", (_event, errorCode, _errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return
    land(validatedURL)
    if (errorCode !== -3) emitPageEvent(context, tab, { failed: { code: errorCode, url: validatedURL } })
  })
  contents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (errorCode === -3) return
    // A page that did not load took the place of the one before it, with that one's errors.
    if (isMainFrame) newDocument(tab.issues, validatedURL)
    const failure = requestIssue({ method: "GET", url: validatedURL, error: errorDescription || `error ${errorCode}` })
    const known = tab.issues.issues.some(
      (issue) => issue.kind === "request" && failure?.kind === "request" && issue.url === failure.url,
    )
    noteIssue(context, tab, known ? undefined : failure)
    if (known) tellPreviewIssues(context, tab)
    tab.networkErrors = [
      ...tab.networkErrors,
      { url: redactPageText(validatedURL), status: errorCode, error: redactText(errorDescription) },
    ].slice(-50)
  })
  // A page can close itself (window.close() on a page with no history): its tab goes, and the one before it shows.
  contents.once("destroyed", () => removeTab(context, tab))
}

async function drainInjectedIssues(tab = activeTab(currentContext())) {
  // What a private page kept is dropped if the user has shared the page by the time it answers.
  const hidden = tab?.private
  const landings = tab?.landings
  const contents = tab?.contents
  if (!tab || !contents || contents.isDestroyed()) return
  try {
    const drained = (await answered(
      contents,
      contents.executeJavaScript(
        `(() => { const issues = window.__vectorAgentIssues || []; const dialogs = window.__vectorAgentDialogs || []; window.__vectorAgentIssues = []; window.__vectorAgentDialogs = []; return { issues, dialogs }; })()`,
        true,
      ),
    )) as { issues?: unknown; dialogs?: unknown } | undefined
    // Nor does it count for a page that took its place meanwhile.
    if ((hidden && !tab.private) || tab.landings !== landings) return
    const issues = Array.isArray(drained?.issues) ? drained.issues : []
    if (issues.length) tab.pageErrors = [...tab.pageErrors, ...issues.map((item) => String(item))].slice(-40)
    // What the page's own world hands back is the page's to shape, so only what a dialog record holds is kept.
    const records: unknown[] = Array.isArray(drained?.dialogs) ? drained.dialogs : []
    const dialogs = records
      .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
      .flatMap((item): BrowserAgentDialog[] =>
        item.type === "alert" || item.type === "confirm" || item.type === "prompt" || item.type === "print"
          ? [
              {
                type: item.type,
                message: redactText(String(item.message ?? "").slice(0, 500)),
                url: redactPageText(String(item.url ?? "")),
                at: String(item.at ?? now()).slice(0, 40),
              },
            ]
          : [],
      )
    if (dialogs.length) tab.dialogs = [...tab.dialogs, ...dialogs].slice(-20)
  } catch {
    // Page navigated mid-read; the hook reinstalls on the next dom-ready.
  }
}

export function scaledBounds(sender: WebContents, bounds: { x: number; y: number; width: number; height: number }) {
  // The renderer measures its pane in CSS pixels; the view is positioned in
  // window DIP coordinates, so account for the app zoom factor.
  const zoom = sender.getZoomFactor()
  return {
    x: Math.round(bounds.x * zoom),
    y: Math.round(bounds.y * zoom),
    width: Math.max(0, Math.round(bounds.width * zoom)),
    height: Math.max(0, Math.round(bounds.height * zoom)),
  }
}

/**
 * The hidden window that holds every view no Preview shows, so its page has a real size to lay out, paint and be
 * captured at, whether or not the user ever opens Preview. Like the research browsers' host, it never takes focus, is
 * in no taskbar or window switcher, and lives only while it holds a view. There is no new one while Vector quits: as it
 * closes with its pages, each page that goes would open another for those still there, and Vector would never end.
 */
function parkWindow() {
  if (park.window && !park.window.isDestroyed()) return park.window
  if (leaving.now()) return
  park.window = new BrowserWindow({
    show: false,
    focusable: false,
    skipTaskbar: true,
    width: PARK_BOUNDS.width,
    height: PARK_BOUNDS.height,
    webPreferences: {
      partition: PARK_PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })
  return park.window
}

function releasePark() {
  const window = park.window
  if (!window) return
  const holding = Array.from(contexts.values()).some((context) => context.tabs.some((tab) => tab.window === window))
  if (holding) return
  park.window = undefined
  if (!window.isDestroyed()) window.destroy()
}

/**
 * Puts a context's views where they belong: the active tab's in the Preview showing it, at the Preview's bounds, once
 * the Preview has measured them; every other one in the park window, at PARK_BOUNDS. A view that moves keeps its page.
 */
function place(context: BrowserContext) {
  const preview =
    context.hostWindow && !context.hostWindow.isDestroyed() && context.lastBounds
      ? { window: context.hostWindow, bounds: context.lastBounds }
      : undefined
  context.tabs.forEach((tab) => {
    if (tab.contents.isDestroyed()) return
    const shown = preview && tab.id === context.active ? preview : undefined
    const target = shown?.window ?? parkWindow()
    if (!target) return
    // A page a dialog or a menu covers still counts: the sidebar would otherwise change with every menu.
    const page = shown && context.shown ? shown.window : undefined
    if (page) setNativeView(tab.view, page)
    if (tab.window !== target) {
      if (tab.window && !tab.window.isDestroyed()) tab.window.contentView.removeChildView(tab.view)
      // Under whatever else the window holds, such as the chat card of the full view (chat-card.ts).
      target.contentView.addChildView(tab.view, 0)
      tab.window = target
    }
    tab.view.setBounds(shown?.bounds ?? PARK_BOUNDS)
    const radius = shown ? (context.device?.radius ?? 0) : 0
    if (radius !== (roundViews.get(tab.view) ?? 0)) tab.view.setBorderRadius(radius)
    roundViews.set(tab.view, radius)
    scaleTab(tab, shown ? context.device : undefined)
    lightenTab(tab, !!shown && !!context.device?.light)
    tab.view.setVisible(shown ? context.shown && !context.covered : true)
    if (!page) setNativeView(tab.view, undefined)
    // In the Preview the page is on screen, and hears the truth about its focus again.
    if (shown && tab.emulated) void emulateShown(tab, false)
  })
  focusPlaced(context)
  releasePark()
}

/**
 * Shows a tab as the device Inspect chose, or as it is. Its view has the frame's size, and the page is laid out at the
 * device's and drawn smaller into it, so its media queries answer as on that device. This is the page's alone, through a
 * reload, another site, a failed load and a crash, and nothing of it is kept on disk. The page's own zoom, which
 * Electron keeps by host, stays as it is and is taken out of the scale.
 */
function scaleTab(tab: BrowserTab, device: BrowserContext["device"]) {
  const contents = tab.contents
  // Before its first page the debugger loses what it is asked, and takes the same request again for one it has done.
  if (contents.isDestroyed() || contents.getURL() === "") return
  const own = contents.getZoomFactor()
  const next = device && {
    width: Math.round(device.width * own),
    height: Math.round(device.height * own),
    scale: device.zoom / own,
  }
  const now = tab.scaled
  if (now?.width === next?.width && now?.height === next?.height && now?.scale === next?.scale) return
  tab.scaled = next
  const asked = next
    ? contents.debugger.sendCommand("Emulation.setDeviceMetricsOverride", {
        ...next,
        deviceScaleFactor: 0,
        mobile: false,
        dontSetVisibleSize: true,
      })
    : contents.debugger.sendCommand("Emulation.clearDeviceMetricsOverride")
  void asked.catch(() => {
    if (tab.scaled === next) tab.scaled = undefined
  })
}

/** Shows a tab in light while Inspect asks for it, whatever Vector's own look: its media queries answer light. */
function lightenTab(tab: BrowserTab, light: boolean) {
  // As in scaleTab, nothing is asked before the tab's first page.
  if (tab.contents.isDestroyed() || tab.contents.getURL() === "" || !!tab.light === light) return
  tab.light = light
  void tab.contents.debugger
    .sendCommand("Emulation.setEmulatedMedia", {
      features: light ? [{ name: "prefers-color-scheme", value: "light" }] : [],
    })
    .catch(() => {
      if (tab.light === light) tab.light = !light
    })
}

/** How many of its view's pixels one of a page's own takes. */
const drawnScale = (contents: WebContents) =>
  contents.getZoomFactor() * (tabsByContents.get(contents.id)?.tab.scaled?.scale ?? 1)

/** The one size a page is shown at while it cannot be scaled, such as with developer tools on it. */
function heldZoom(context: BrowserContext, tab: BrowserTab) {
  const contents = tab.contents
  if (!context.device || tab.scaled || contents.getURL() === "") return undefined
  if (!context.hostWindow || context.hostWindow.isDestroyed()) return undefined
  const own = contents.getZoomFactor() / context.hostWindow.webContents.getZoomFactor()
  return { least: own, most: own }
}

// Tells a page it is shown and focused, whatever the window that holds it (DevTools focus emulation, as research
// browsers use), which has the browser draw it.
async function emulateShown(tab: BrowserTab, enabled: boolean) {
  tab.emulated = enabled
  await tab.contents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled }).catch(() => undefined)
}

/**
 * Has the browser draw the active page before a command that needs it drawn. A window that never showed, as the park
 * window, need not be drawn (on Linux it is not), nor are the pages in it, so a page there is told it is shown. Input or
 * a capture that would still not reach the page is refused, so no command reports what did not happen.
 */
async function ensureDrawn() {
  const tab = activeTab(currentContext())
  if (!tab || !tab.contents.getURL()) return
  if ((await runPageScript<boolean>(drawn, DRAWN_WAIT_MS)) !== false) return
  if (tab.chooser) await emulateShown(tab, true)
  if (tab.chooser && (await runPageScript<boolean>(drawn, DRAWN_WAIT_MS)) !== false) return
  throw new Error(UNDRAWN)
}

// Gives the page of an address the user entered the keyboard, once: only in the panel, where they see their keys land.
function focusPlaced(context: BrowserContext) {
  if (context.focusAt === undefined) return
  const tab = activeTab(context)
  const late = Date.now() - context.focusAt > FOCUS_WAIT_MS
  const placed = !!tab && !!context.hostWindow && tab.window === context.hostWindow
  if (!late && !placed) return
  context.focusAt = undefined
  if (late || !tab || tab.contents.isDestroyed()) return
  tab.contents.focus()
}

function viewport(context: BrowserContext) {
  const tab = activeTab(context)
  if (!tab || tab.contents.isDestroyed()) return { x: 0, y: 0, width: 0, height: 0 }
  if (context.lastBounds && tab.window && tab.window === context.hostWindow) return context.lastBounds
  return PARK_BOUNDS
}

async function attachView(event: IpcMainInvokeEvent, bounds?: { x: number; y: number; width: number; height: number }) {
  if (attaching) await attaching
  attaching = (async () => {
    const context = currentContext()
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) throw new Error("Browser Agent could not find the requesting window.")
    // A panel that starts anew does not know yet that the page is in the browser's own window: it does not take it.
    const host = context.hostWindow
    if (host && host !== win && !host.isDestroyed() && ownWindows.has(host)) return
    if (context.tabs.length === 0 || activeTab(context)) ensureBrowserView()
    // A window's Preview shows one browser: the one it showed before goes back to the park window.
    for (const item of contexts.values()) {
      if (item === context || item.hostWindow !== win) continue
      letGo(item)
    }
    if (!watchedWindows.has(win) && !ownWindows.has(win)) {
      watchedWindows.add(win)
      // The browser a Preview shows closes with the last main window; while another is open, which may have the same
      // session, its pages move to the park window as they are.
      win.once("closed", () => {
        const others = activityTargets().some((item) => item !== win && !item.isDestroyed() && !ownWindows.has(item))
        Array.from(contexts.values())
          .filter((item) => item.hostWindow === win)
          .forEach((item) => (others && !leaving.now() ? letGo(item) : destroyContext(item)))
      })
    }
    context.hostWindow = win
    // A panel that starts anew says itself, once it knows, that the user has the page.
    context.held = false
    if (bounds) context.lastBounds = scaledBounds(event.sender, bounds)
    context.shown = true
    // Under an open dialog the view waits, hidden, for the dialog to close.
    context.covered = coveredWindows.has(win)
    place(context)
    // The Preview learns the page it now shows, which may have opened while no Preview was there.
    tellPreviewIssues(context)
    emitPageEvent(context)
  })()
  try {
    await attaching
  } finally {
    attaching = undefined
  }
}

// Behind a tab that has no page yet.
const EMPTY_TAB = "#18181a"

// Every new view starts in the park window at PARK_BOUNDS, and moves into a Preview when one shows it.
function createTab(context: BrowserContext) {
  const partition = session.fromPartition(PARTITION)
  hardenSession(partition)
  const view = new WebContentsView({ webPreferences: { session: partition, ...AGENT_BROWSER_PREFERENCES } })
  view.setBackgroundColor(EMPTY_TAB)
  const contents = view.webContents
  const tab: BrowserTab = {
    id: `tab_${context.nextTab}`,
    view,
    contents,
    contentsId: contents.id,
    title: "",
    consoleLogs: [],
    pageErrors: [],
    networkErrors: [],
    requests: [],
    inflight: new Map(),
    dialogs: [],
    navigations: 0,
    landings: 0,
    chooser: false,
    emulated: false,
    issues: issueLog(),
  }
  context.nextTab += 1
  context.tabs = [...context.tabs, tab]
  tabsByContents.set(tab.contentsId, { context, tab })
  // What its pages load counts in the session the agent browses for, in Vector Local's network log.
  if (SESSION_ID.test(context.id)) {
    const stop = egressFilter.attribute(contents.id, { sessionID: context.id })
    contents.on("destroyed", stop)
  }
  wireTab(context, tab)
  // A page on another host, or the one that says a load failed, comes with a zoom of its own.
  const rescale = () => {
    const device = context.hostWindow && tab.id === context.active ? context.device : undefined
    scaleTab(tab, device)
    lightenTab(tab, !!device?.light)
  }
  contents.on("did-navigate", rescale)
  // Every browser draws a page that sets no colour on white, and its text is black: on Vector's own dark it cannot be
  // read, by the person or in a picture the agent takes.
  contents.on("did-navigate", (_event, url) => view.setBackgroundColor(url === "about:blank" ? EMPTY_TAB : "#ffffff"))
  contents.on("did-fail-provisional-load", rescale)
  interceptFileChoosers(context, tab)
  place(context)
  return tab
}

/**
 * No native file dialog opens from an agent tab, whatever the page's scripts do: a button whose handler calls a hidden
 * file input's click() or showPicker() passes every check of what Vector clicks or presses, and a trusted click or key
 * gives the page the activation a chooser needs. The browser's debugging protocol takes each chooser the page opens
 * instead, and Vector drops it, as research browsers do. Until that is set, and in a tab whose debugger cannot attach,
 * no command clicks, types or presses keys (CHOOSER_COMMANDS). Frames of other sites run in their own process, and
 * what they open is not held: Enter and Space are refused in a frame Vector cannot read (press).
 */
function interceptFileChoosers(context: BrowserContext, tab: BrowserTab) {
  const contents = tab.contents
  const tools = contents.debugger
  const release = holdDebugger(tools)
  if (!release) return
  contents.once("destroyed", () => void release())
  tools.on("detach", () => {
    tab.chooser = false
    tab.hold = undefined
    tab.emulated = false
    tab.scaled = undefined
    tab.light = undefined
  })
  tools.on("message", (_event, method, params) => {
    // With the Page domain on, a dialog can wait for the debugger to answer it: answered as disableDialogs answers it
    // (closed, cancelled, no text), and a page that asks before it is left is left, as will-prevent-unload lets it.
    if (method === "Page.javascriptDialogOpening") {
      const accept = (params as { type?: unknown } | undefined)?.type === "beforeunload"
      void tools.sendCommand("Page.handleJavaScriptDialog", { accept }).catch(() => undefined)
      return
    }
    if (method !== "Page.fileChooserOpened") return
    // Said in the page's errors too, which the next report shows, so the agent learns why nothing was chosen.
    tab.pageErrors = [...tab.pageErrors, CHOOSER_DROPPED].slice(-40)
    pushAction("Dropped a file picker the page opened", false, CHOOSER_DROPPED, undefined, context)
  })
  const prepare = () => {
    const enabled = tools.sendCommand("Page.enable")
    // Sent at once, not when the domain has answered: a page of this computer's can run its first script by then.
    const held = tab.driven !== false
    tab.hold = { key: crypto.randomUUID(), held: !held, set: Promise.resolve(undefined) }
    void holdTab(tab, held)
    void enabled
      .then(() => tools.sendCommand("Page.setInterceptFileChooserDialog", { enabled: true }))
      .then(
        () => {
          tab.chooser = true
        },
        () => {
          tab.chooser = false
        },
      )
  }
  // A web contents that has loaded nothing has no page for the debugger yet; its first navigation's start has one,
  // before any of the page's scripts run.
  if (contents.getURL() === "" && !contents.isLoading()) contents.once("did-start-navigation", prepare)
  else prepare()
}

/**
 * Keeps a tab's page from printing and copying, or lets it (holdPage). A page Vector opened or was the last to use is
 * held: a print dialog would come up over whatever the user does, also out of the hidden park window, and hold every
 * command until somebody answers it, and what the user copied elsewhere would give way to what the page chose. Once the
 * user uses the page, both are theirs. Set over the debugger, so it is there before any script of a page or its frames;
 * those of other sites run in their own process and are not held, as with file choosers. Awaited before what could make
 * the page do either, and by nothing that leaves a page that does not answer.
 */
function holdTab(tab: BrowserTab, held: boolean) {
  const before = tab.hold
  if (!before || before.held === held) return before?.set
  const tools = tab.contents.debugger
  const source = `(${holdPage.toString()})(window, ${JSON.stringify(before.key)}, ${held})`
  const set = tools
    .sendCommand("Page.addScriptToEvaluateOnNewDocument", { source, runImmediately: true })
    .then(async (added: { identifier?: string }) => {
      const identifier = await before.set
      if (identifier) await tools.sendCommand("Page.removeScriptToEvaluateOnNewDocument", { identifier })
      return added.identifier
    })
    .catch(() => undefined)
  tab.hold = { key: before.key, held, set }
  return set
}

// Makes a tab the one commands act on and the Preview shows, and tells the Preview.
function activate(context: BrowserContext, tab: BrowserTab) {
  if (context.active !== tab.id) {
    countUserTab(context)
    context.picking?.stop("closed")
  }
  context.active = tab.id
  place(context)
  tellPreviewIssues(context)
  emitPageEvent(context)
}

// Takes a tab out of its context and closes its page.
function removeTab(context: BrowserContext, tab: BrowserTab) {
  const index = context.tabs.indexOf(tab)
  if (index === -1) return
  if (context.active === tab.id) context.picking?.stop("closed")
  context.tabs = context.tabs.filter((item) => item !== tab)
  dropTab(tab)
  if (context.active === tab.id) {
    countUserTab(context)
    context.active = nextTab(context, tab, index)?.id
  }
  place(context)
  tellPreviewIssues(context)
  emitPageEvent(context)
  // With no page in front there is none to tell of, but the panel still has to hear that this one went.
  if (!activeTab(context) && context.tabs.length > 0) emitActivity(context)
}

/**
 * The tab shown once the active one is gone: the one before it. When neither the user closed it nor it was theirs, a
 * page they keep private does not come up in its place, where it would lock Vector and every other task out: the nearest
 * other one does, or none, and the panel is blank until the user picks one.
 */
function nextTab(context: BrowserContext, gone: BrowserTab, index: number) {
  const before = context.tabs[Math.max(0, index - 1)]
  if (gone.private || contextStorage.getStore()?.user) return before
  const near = (tab: BrowserTab) => {
    const at = context.tabs.indexOf(tab)
    return at < index ? index - 1 - at : at - index + 0.5
  }
  return context.tabs.filter((tab) => !tab.private).sort((a, b) => near(a) - near(b))[0]
}

function countUserTab(context: BrowserContext) {
  if (contextStorage.getStore()?.user) context.userTabs++
}

/**
 * Whether the user changed the tab in front under the agent's running command. Its page is no longer the one in front,
 * and what it still had to do would land on the user's.
 */
function tabTaken() {
  const turn = contextStorage.getStore()
  return !!turn && tabTakenFrom(turn)
}

function tabTakenFrom(turn: Turn) {
  return !turn.user && turn.userTabs !== turn.context.userTabs
}

function dropTab(tab: BrowserTab) {
  tabsByContents.delete(tab.contentsId)
  if (tab.window && !tab.window.isDestroyed()) tab.window.contentView.removeChildView(tab.view)
  tab.window = undefined
  setNativeView(tab.view, undefined)
  if (!tab.contents.isDestroyed()) tab.contents.close()
}

// Tabs whose page is gone, closed by itself or by a crash, leave their context.
function pruneTabs(context: BrowserContext) {
  context.tabs.filter((tab) => tab.contents.isDestroyed()).forEach((tab) => removeTab(context, tab))
}

// The active tab's view, opening the context's first page when it has none. A page that closed itself left its tab;
// its replacement goes where the context's view is shown, with the same bounds and visibility.
function ensureBrowserView(context = currentContext()) {
  pruneTabs(context)
  const active = activeTab(context)
  if (active) return active.view
  const tab = createTab(context)
  activate(context, tab)
  pushAction("Controlled browser launched", true, undefined, undefined, context)
  return tab.view
}

// The Preview that shows a page is the only one that may move it or let it go. A panel closing late, after the page
// went to a window of its own, would otherwise pull it back out.
function elsewhere(context: BrowserContext, event: IpcMainInvokeEvent | undefined) {
  return !!event && !!context.hostWindow && BrowserWindow.fromWebContents(event.sender) !== context.hostWindow
}

function detachView(event: IpcMainInvokeEvent | undefined) {
  // Out of the Preview, but alive and drawn in the park window, so the agent keeps working on it and reopening the
  // workspace resumes where the agent (or the user) left off. closeBrowser destroys it for real.
  const context = currentContext()
  if (elsewhere(context, event)) return
  letGo(context)
}

function letGo(context: BrowserContext) {
  context.picking?.stop("closed")
  context.hostWindow = undefined
  context.held = false
  context.refocus = undefined
  context.focusAt = undefined
  context.covered = false
  context.device = undefined
  place(context)
}

/**
 * Marks a window as the browser's own. Closing it moves the pages it shows to the park window, before the window goes,
 * so they stay as they are for the panel to take back. With no panel left to take them (`keep` says no: the main window
 * is gone, or Vector quits) they close, as the ones a main window shows do: a park window would hold the app open.
 */
export function ownWindow(window: BrowserWindow, keep: () => boolean) {
  ownWindows.add(window)
  window.on("close", () =>
    Array.from(contexts.values())
      .filter((item) => item.hostWindow === window)
      .forEach((item) => (keep() ? letGo(item) : destroyContext(item))),
  )
}

// The user opened this page, or did something in it since the agent did.
const usersPage = (tab: BrowserTab) => tab.users === true || tab.driven === false

async function closeBrowser(sessionEnded = false) {
  const context = currentContext()
  // The agent closes its own pages. The user's, and one they keep private, are theirs to close while the session, whose
  // panel shows them, is there.
  const kept =
    contextStorage.getStore()?.agent && !sessionEnded ? (tab: BrowserTab) => tab.private || usersPage(tab) : () => false
  if (context.tabs.some(kept)) return context.tabs.filter((tab) => !kept(tab)).forEach((tab) => removeTab(context, tab))
  destroyContext(context)
}

/**
 * Takes back what was approved for some hosts in every open browser, so reaching one from another site asks again. A
 * command that is running or waits meanwhile reports nothing of them.
 */
export function forgetApprovals(matches: (host: string) => boolean) {
  contexts.forEach((context) => {
    context.forgotten.push(matches)
    for (const origins of [context.allowedExternalOrigins, context.userOrigins])
      for (const origin of origins) if (matches(new URL(origin).hostname)) origins.delete(origin)
  })
}

/** Vector is about to load this page again itself, after an import or a clear. */
export function loadsAgain(contents: { id: number }) {
  const tab = tabsByContents.get(contents.id)?.tab
  if (tab) Object.assign(tab, { again: "soon", own: browserOrigin(tab.contents.getURL()) })
}

const sameSite = (from: string, to: string) => {
  const [own, next] = [from, to].map((url) => (browserOrigin(url) ? new URL(url).hostname : undefined))
  return own !== undefined && next !== undefined && ResearchDomain.site(own) === ResearchDomain.site(next)
}

function destroyContext(context: BrowserContext) {
  context.picking?.stop("closed")
  const tabs = context.tabs
  context.tabs = []
  context.active = undefined
  context.closing.abort()
  tabs.forEach(dropTab)
  context.hostWindow = undefined
  context.lastBounds = undefined
  context.allowedExternalOrigins.clear()
  context.userOrigins.clear()
  context.blockedNavigationError = undefined
  context.actionTimeline = [
    {
      label: "Browser stopped",
      ok: true,
      at: now(),
    },
  ]
  contexts.delete(context.id)
  releasePark()
  emitActivity(context, true)
}

/** The Preview shows a page the user keeps private: only the user may change which tab is in front. */
function privateShown(context: BrowserContext) {
  return !!context.hostWindow && !context.hostWindow.isDestroyed() && activeTab(context)?.private === true
}

/** The page the Preview shows is the user's: a private one, or one they took over. */
function theirs(context: BrowserContext) {
  return privateShown(context) || (!!context.held && !!context.hostWindow)
}

/** The page the Preview shows has the keyboard. */
function focused(context: BrowserContext) {
  const tab = activeTab(context)
  return !!tab && !tab.contents.isDestroyed() && tab.contents.isFocused()
}

function refuseOverPrivate(context: BrowserContext) {
  if (contextStorage.getStore()?.agent && privateShown(context)) throw new Error(PAGE_PRIVATE)
}

function ensureTab() {
  if (tabTaken()) throw new Error(TAB_TAKEN)
  const tab = activeTab(currentContext())
  if (!tab || tab.contents.isDestroyed()) {
    throw new Error("The controlled browser is unavailable for this task.")
  }
  // Asked before every step, so a command already on the page stops as soon as the user makes it private.
  if (tab.private && contextStorage.getStore()?.agent) throw new Error(PAGE_PRIVATE)
  if (contextStorage.getStore()?.over) throw new Error(TURN_OVER)
  return tab
}

/**
 * The user's Shared switch. When they share a page again, what it logged while it was private is dropped, and so are the
 * pages it went through: Vector's Back would open them.
 */
function setShared(tabId: string | undefined, shared: boolean) {
  const context = currentContext()
  const tab = tabId ? findTab(tabId) : activeTab(context)
  if (!tab) return
  // The list of what was done names the page, and the agent may not have read it yet.
  if (!shared) context.actionTimeline = []
  if (!shared && tab.id === context.active) context.picking?.stop("private")
  if (tab.private && shared) {
    tab.consoleLogs = []
    tab.pageErrors = []
    tab.networkErrors = []
    tab.requests = []
    tab.dialogs = []
    // Not waited for: a page that hangs must not hold the switch.
    void drainInjectedIssues(tab)
    if (!tab.contents.isDestroyed()) tab.contents.navigationHistory.clear()
  }
  // Preview's own errors go either way: what is listed can be sent.
  if (!!tab.private === shared) {
    clearIssues(tab.issues)
    tab.issues.document = undefined
  }
  tab.private = !shared
  tellPreviewIssues(context, tab)
  if (!shared) stopVectorsLoad(tab)
  if (!shared && tab.id === context.active) context.endTurn?.()
  emitPageEvent(context)
}

// A page Vector asked for that is still on its way would replace the one the user has just taken for themselves.
function stopVectorsLoad(tab: BrowserTab | undefined) {
  const contents = tab?.contents
  if (!tab?.vectorsLoad || !contents || contents.isDestroyed() || !contents.isLoadingMainFrame()) return
  contents.stop()
}

function ensureView() {
  return ensureTab().contents
}

/**
 * Readies the page for keys of the agent's. They are sent to the page itself, which is only told that it has the
 * keyboard: the real one stays where the user types, in the message box or another program, or their next words and
 * Enter would land in the page. No keys are sent while any task's panel shows a private page, or another task's shows
 * one the user has: they may be typing a password.
 */
async function takeKeyboard() {
  const tab = ensureTab()
  refuseKeyboard()
  contextStorage.getStore()?.begin()
  if (!tab.emulated && !tab.contents.isFocused()) await emulateShown(tab, true)
}

// Nobody types in a page that crashed, or in a window that is minimized or not shown.
function inUse(context: BrowserContext) {
  const window = context.hostWindow
  const contents = activeTab(context)?.contents
  if (!window || window.isDestroyed() || !contents || contents.isDestroyed()) return false
  return window.isVisible() && !window.isMinimized() && !contents.isCrashed()
}

function refuseKeyboard() {
  const turn = contextStorage.getStore()
  if (!turn?.agent) return
  // A page of its own that the user had is Vector's again the moment its command comes: they gave it back.
  const busy = Array.from(contexts.values()).some(
    (context) => inUse(context) && (context === turn.context ? privateShown(context) : theirs(context)),
  )
  if (busy) throw new Error(KEYBOARD_BUSY)
}

/**
 * The page keys are going to, asked again before each: it can go private between two, or open or close a tab in answer
 * to one, and the rest of them would land on the page that came in front. The user can also take a page of another task.
 */
function samePage(contents: Electron.WebContents) {
  if (ensureView() !== contents) throw new Error(PAGE_CHANGED)
  refuseKeyboard()
  return contents
}

async function runScript<T>(script: string): Promise<T> {
  const contents = ensureView()
  return (await answered(contents, contents.executeJavaScript(script, true))) as T
}

// What a page was asked, up to the page's end: Electron never answers for one that closed meanwhile.
function answered<T>(contents: WebContents, answer: Promise<T>) {
  return new Promise<T>((resolve, reject) => {
    const gone = () => reject(new Error(PAGE_GONE))
    contents.once("destroyed", gone)
    answer.then(resolve, reject).finally(() => contents.removeListener("destroyed", gone))
  })
}

export async function openUrl(url: string, allowExternal = false, focus = false) {
  const context = currentContext()
  const target = safeUrl(url, allowExternal)
  const origin = browserOrigin(target)
  const turn = contextStorage.getStore()
  const user = turn?.user && !turn.auto
  if (origin && !isLocalBrowserUrl(target) && allowExternal)
    (turn?.user ? context.userOrigins : context.allowedExternalOrigins).add(origin)
  const tab = ensureTab()
  const contents = tab.contents
  tab.own = undefined
  const landings = tab.landings
  if (turn?.auto) tab.gestureAt = undefined
  if (user) {
    tab.gestureAt = Date.now()
    // Pages take no focus by loading (focusOnNavigation), so the one whose address the user entered is given it.
    if (focus && context.hostWindow) {
      context.focusAt = Date.now()
      focusPlaced(context)
    }
  }
  try {
    await contents.loadURL(target)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // ERR_ABORTED means a superseding navigation interrupted this one (e.g. a
    // redirect committed first) — the page is fine, so it is not a failure.
    // One Vector stopped is told as that, with what to do about it.
    if (!/ERR_ABORTED/i.test(message) && !context.blockedNavigationError) {
      const friendly = `Could not open ${target}: ${message}`
      const url = listed(context, target, turn?.user === true)
      const told = url === redactPageText(target) ? redactText(friendly) : `Could not open ${url}.`
      tab.networkErrors = [...tab.networkErrors, { url, error: told }].slice(-50)
      throw new Error(friendly, { cause: error })
    }
  } finally {
    // An address that gave no page, such as a download, leaves the one in front as it was: the agent did nothing in it.
    if (turn?.before && turn.tab === tab && tab.landings === landings) {
      Object.assign(tab, { ...turn.before, driven: tab.driven && turn.before.driven })
      void holdTab(tab, tab.driven !== false)
    }
  }
  if (contextStorage.getStore()?.over) throw new Error(TURN_OVER)
  tab.title = contents.getTitle()
  pushAction(`Opened ${target}`)
  return tab
}

function refuseFullBrowser() {
  if (currentContext().tabs.length < MAX_TABS) return
  const why = contextStorage.getStore()?.beside
    ? "The page in front is the user's, so Vector opens this in a tab of its own. "
    : ""
  throw new Error(`${why}This browser already has ${MAX_TABS} tabs open, the most it holds. Close one first.`)
}

/** Opens a URL, with openUrl's rules, in a new tab that becomes the active one. */
export async function openTab(url: string, allowExternal = false, focus = false) {
  const context = currentContext()
  safeUrl(url, allowExternal)
  pruneTabs(context)
  refuseOverPrivate(context)
  refuseFullBrowser()
  if (context.tabs.length === 0) ensureBrowserView(context)
  else activate(context, createTab(context))
  return openUrl(url, allowExternal, focus)
}

function findTab(tabId: string | undefined) {
  const context = currentContext()
  if (!tabId) throw new Error("Name the tab, from list_tabs.")
  pruneTabs(context)
  const tab = context.tabs.find((item) => item.id === tabId)
  if (!tab) throw new Error(`This browser has no ${tabId}. List the tabs again.`)
  if (tab.private && contextStorage.getStore()?.agent) throw new Error(PAGE_PRIVATE)
  return tab
}

export async function switchTab(tabId: string | undefined) {
  const tab = findTab(tabId)
  refuseOverPrivate(currentContext())
  activate(currentContext(), tab)
  pushAction(`Switched to ${tab.id}`)
}

/**
 * Closes a tab; the tab before it is shown when it was the active one. Closing the last tab closes the browser, once
 * this command has reported (runBrowserAgent): closing it now would end this command as one the close cut short.
 */
export async function closeTab(tabId: string | undefined) {
  const context = currentContext()
  const tab = findTab(tabId)
  if (contextStorage.getStore()?.agent && usersPage(tab)) throw new Error(USERS_TAB)
  removeTab(context, tab)
  pushAction(`Closed ${tab.id}`)
}

// The commands whose clicks and keys could open a file picker, which run only in a tab that holds its choosers.
const CHOOSER_COMMANDS = new Set(["click", "clickRef", "type", "typeRef", "press", "selectOption"])
const CHOOSER_UNHELD =
  "Vector did not act on this page: it cannot keep the page from opening a file picker here, because the browser's debugger did not attach. Close any developer tools open on it, or open the page again."
const DRAWN_WAIT_MS = 1_000
export const UNDRAWN =
  "Vector did not act on this page: the browser is not drawing it, so a click, a key, a scroll or a screenshot would not reach it. Open the page again, or use handoff so the user can open it in Preview."
const CHOOSER_DROPPED =
  "The page tried to open a file picker. Vector never opens one in a page; hand that step to the user."

// Names a selector's first match with SELECTOR_REF, so a selector command takes the ref commands' path.
async function boundSelector(selector: string) {
  if (!(await runPageScript<boolean>(bindSelector, selector, SELECTOR_REF)))
    throw new Error(`No element matches selector: ${selector}`)
  return SELECTOR_REF
}

/**
 * Clicks what a selector matches first, as clickRef clicks a ref: trusted input at its centre, the DOM's click when
 * something else covers it, and a file field, or a label for one, refused.
 */
export type ClickKind = { readonly count?: number; readonly button?: "left" | "right" }

export async function click(selector: string, kind: ClickKind = {}) {
  await clickTarget(await boundSelector(selector), selector, kind)
}

/**
 * Executor-level guard (defense in depth beyond the planner prompt): typing
 * into credential fields is always refused so the run hands control to the user
 * with the browser tool's handoff instead of ever filling passwords, OTPs, or cards.
 *
 * This is serialized into the page with toString(), so the body has to stay
 * self-contained: anything it read from module scope would be a ReferenceError
 * inside the renderer.
 */
export { isCredentialField } from "./browser-credential-field"

// Every injected script that is about to put characters somewhere opens with
// this so all of them decide with the same predicate rather than each carrying
// its own copy of the rule.
const CREDENTIAL_GUARD = `
    const isCredentialField = ${isCredentialField.toString()};
    const describeField = (el) => ({
      type: el.getAttribute("type"),
      autocomplete: el.getAttribute("autocomplete"),
      name: el.getAttribute("name"),
      id: el.getAttribute("id"),
      textSecurity: (el.ownerDocument.defaultView || window).getComputedStyle(el).getPropertyValue("-webkit-text-security"),
    });`

function credentialRefusal(target: string) {
  return `Refused to send keystrokes to ${target}: it is a credential field (password, one-time code, or card number). Vector never fills credentials — use handoff so the user can complete this step in the live browser.`
}

// Keystrokes land on whatever holds focus, not on the field a caller named, so the paths that type blind (press, and
// type's trusted keys) ask about focus before every key event, followed into shadow roots and frames.
function credentialFocused() {
  return runPageScript<boolean>(focusedCredential, isCredentialField)
}

// What an editable element shows, compared with the text typed: Chromium puts a no-break space for a typed trailing or
// double space, and a typed line break makes a block, which innerText shows as one line break or more.
function sameText(shown: string, expected: string) {
  const normal = (text: string) =>
    text
      .replace(/\u00a0/g, " ")
      .replace(/\r\n?/g, "\n")
      .replace(/\n+/g, "\n")
      .replace(/^\n+|\n+$/g, "")
  return shown === expected || normal(shown) === normal(expected)
}

// Looks before it touches the field: a refusal must cost the user nothing, not even the click they made just before.
async function focusForKeys(ref: string, name: string) {
  const focus = async (look: boolean) => {
    const answer = await runPageScript<Focus>(focusField, ref, isCredentialField, name, look)
    if (!answer.ok) throw new Error(answer.credential ? credentialRefusal(name) : answer.reason)
  }
  await focus(true)
  contextStorage.getStore()?.begin()
  await focus(false)
}

export async function type(selector: string, text: string) {
  const contents = ensureView()
  // Phase 1 (in-page): the selector's first match, taken as typeRef takes a ref: a text field, a text area or editable
  // text, never a credential field, a file field or a button (a space typed there would press it), focused with what it
  // holds selected, so the trusted keystrokes replace it.
  const ref = await boundSelector(selector)
  await focusForKeys(ref, selector)

  // Phase 2: real key events through sendInputEvent, char by char, so React/Vue/Svelte controlled inputs see native
  // keystrokes and update state. Each goes only while focus is still on that element: a tab in the text moves focus,
  // and a page's key handler can move it, so the characters after would land on another control.
  if (text.length > 0) {
    // The page may have answered slowly: it can be private, or another tab in front, by now.
    await takeKeyboard()
    const moved = await sendGuardedCharacters(
      text,
      () => runPageScript<boolean>(typingMoved, ref, isCredentialField),
      (event) => samePage(contents).sendInputEvent(event),
    ).then(
      () => false,
      (error: unknown) => error instanceof CredentialFocusChangedError,
    )
    // A character no key types (emoji, some symbols) falls through, and the check below writes it.
    if (moved && (await credentialFocused())) throw new Error(credentialRefusal("the focused field"))
    if (moved) throw new Error(`Focus left ${selector} while Vector typed, so it stopped. Check the page again.`)
    samePage(contents)
    // Let the queued input events flush and the framework re-render.
    await new Promise((resolve) => setTimeout(resolve, 80))
    // The last key can open a page of its own, and the text must not be written there.
    samePage(contents)
  }

  // Phase 3: verify what actually landed, a field's value or the text an editable element shows. If trusted typing
  // missed (element in an unfocused subtree, exotic characters, empty text), write the whole text at once so
  // frameworks still notice. The element behind the selector can have been swapped while phase 2 ran, so the fallback
  // re-checks rather than trusting phase 1's verdict, and a selector that matches nothing now fails.
  await boundSelector(selector)
  const shown = await runPageScript<string | undefined>(fieldValue, ref)
  if (shown !== undefined && sameText(shown, text)) {
    pushAction(`Typed into ${selector}`)
    return
  }
  const applied = await runPageScript<Focus>(replaceText, ref, text, isCredentialField)
  if (!applied.ok) throw new Error(applied.credential ? credentialRefusal(selector) : applied.reason)
  pushAction(`Typed into ${selector} (native setter fallback)`)
}

/**
 * Types into what observePage named `ref`: a text-like field, a text area or an editable element, never a credential
 * field. Trusted key events go one at a time, each only while focus is still on that field (followed into shadow
 * roots and frames), and the result is checked against what the field shows.
 */
export async function typeRef(ref: string, text: string) {
  const contents = ensureView()
  await focusForKeys(ref, ref)
  if (text.length > 0) {
    // The page may have answered slowly: it can be private, or another tab in front, by now.
    await takeKeyboard()
    const moved = await sendGuardedCharacters(
      text,
      () => runPageScript<boolean>(typingMoved, ref, isCredentialField),
      (event) => samePage(contents).sendInputEvent(event),
    ).then(
      () => false,
      (error: unknown) => error instanceof CredentialFocusChangedError,
    )
    // A character no key types falls through, and the check below writes it; focus that moved stops the typing.
    if (moved) throw new Error(`Focus left ${ref} while Vector typed, so it stopped. Observe the page again.`)
    samePage(contents)
    await new Promise((resolve) => setTimeout(resolve, 80))
    samePage(contents)
  }
  const shown = await runPageScript<string | undefined>(fieldValue, ref)
  if (shown !== undefined && sameText(shown, text)) {
    pushAction(`Typed into ${ref}`)
    return
  }
  const applied = await runPageScript<Focus>(replaceText, ref, text, isCredentialField)
  if (!applied.ok) throw new Error(applied.credential ? credentialRefusal(ref) : applied.reason)
  pushAction(`Typed into ${ref} (native setter fallback)`)
}

/**
 * Presses a key, alone or with modifiers (Control+Enter, Shift+Tab, Mod+a), with trusted key events. A key that types
 * a character goes through the credential focus guard; select all, undo and redo run as the page's own commands; the
 * clipboard's keys are refused.
 */
export async function press(key: string) {
  const contents = ensureView()
  const parsed = parseKeyPress(key)
  if (parsed.kind === "clipboard") throw new Error(CLIPBOARD_REFUSED)
  if (parsed.kind === "edit") {
    contextStorage.getStore()?.begin()
    contents[parsed.edit]()
    pushAction(`Pressed ${key}`)
    return
  }
  // Enter and Space press the focused control, and on a file field that is a file picker. In a frame Vector cannot
  // read, what they would press is unknown.
  const picker = ["enter", "space", "\r", "\n"].includes(parsed.keyCode.toLowerCase())
    ? await runPageScript<"file" | "frame" | undefined>(focusedFileField)
    : undefined
  if (picker === "file")
    throw new Error(`Vector never opens a file picker in a page, so it did not press ${key} on that file field.`)
  if (picker === "frame")
    throw new Error(
      `Vector did not press ${key}: focus is in a frame Vector cannot read, where it could open a file picker. Click what you mean instead.`,
    )
  // press() reaches the page through the same trusted key pipeline as type(),
  // so without this a caller spells a password out one single-character press
  // at a time and walks straight around type()'s guard.
  const guarded = async () => parsed.typesCharacter && (await credentialFocused())
  if (await guarded()) throw new Error(credentialRefusal("the focused field"))
  // The page may have answered slowly: it can be private, or another tab in front, by now.
  await takeKeyboard()
  try {
    // Electron's documented pattern: keyDown + char + keyUp. The char event is
    // what makes Enter actually submit forms and reach framework key handlers.
    samePage(contents).sendInputEvent({ type: "keyDown", keyCode: parsed.keyCode, modifiers: parsed.modifiers })
    if (await guarded()) throw new CredentialFocusChangedError()
    if (parsed.char)
      samePage(contents).sendInputEvent({ type: "char", keyCode: parsed.keyCode, modifiers: parsed.modifiers })
    if (await guarded()) throw new CredentialFocusChangedError()
    samePage(contents).sendInputEvent({ type: "keyUp", keyCode: parsed.keyCode, modifiers: parsed.modifiers })
    pushAction(`Pressed ${key}`)
  } catch (error) {
    if (error instanceof CredentialFocusChangedError) throw new Error(credentialRefusal("the focused field"))
    samePage(contents)
    // A combination is trusted input or nothing: a page tells synthetic events apart, and a synthetic Control or Meta
    // key would only seem to have worked.
    if (parsed.modifiers.length > 0) throw new Error(`The browser could not press ${key}.`, { cause: error })
    // JS fallback for keys sendInputEvent rejects: synthetic key events on the
    // focused element, plus explicit form submission for Enter.
    const fallback = await runScript<{ guarded?: boolean }>(`(() => {${CREDENTIAL_GUARD}
      const key = ${JSON.stringify(key)};
      const typesCharacter = ${JSON.stringify(parsed.typesCharacter)};
      const active = () => document.activeElement && document.activeElement !== document.body ? document.activeElement : document.body;
      const guarded = () => typesCharacter && isCredentialField(describeField(active()));
      if (guarded()) return { guarded: true };
      const el = active();
      const init = { key, code: key.length === 1 ? undefined : key, bubbles: true, cancelable: true };
      const proceed = el.dispatchEvent(new KeyboardEvent("keydown", init));
      if (guarded()) return { guarded: true };
      el.dispatchEvent(new KeyboardEvent("keypress", init));
      if (guarded()) return { guarded: true };
      el.dispatchEvent(new KeyboardEvent("keyup", init));
      if (key === "Enter" && proceed) {
        const form = el.form || (el.closest ? el.closest("form") : null);
        if (form) {
          if (typeof form.requestSubmit === "function") form.requestSubmit();
          else form.submit();
        }
      }
      return { guarded: false };
    })()`)
    if (fallback.guarded) throw new Error(credentialRefusal("the focused field"))
    pushAction(`Pressed ${key} (synthetic fallback)`)
  }
}

export async function wait(milliseconds: number) {
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(milliseconds, 15_000))))
  pushAction(`Waited ${milliseconds}ms`)
}

async function runIsolatedScript<T>(script: string): Promise<T> {
  const contents = ensureView()
  return (await answered(
    contents,
    contents.executeJavaScriptInIsolatedWorld(WAIT_WORLD, [{ code: script }], true),
  )) as T
}

// Runs one of browser-page.ts's functions in the page's own world for Vector, with the window and these arguments.
function runPageScript<T>(fn: (win: Window, ...rest: never[]) => unknown, ...args: unknown[]) {
  const contents = ensureView()
  return answered(contents, runInWorld<T>(contents, PAGE_WORLD, fn, ...args))
}

/**
 * Runs one of browser-page.ts's functions in an isolated world of a page, apart from the page's own globals, with the
 * window and these arguments (a function argument goes as its source). The research browsers use it too.
 */
export async function runInWorld<T>(
  contents: Pick<WebContents, "executeJavaScriptInIsolatedWorld">,
  world: number,
  fn: (win: Window, ...rest: never[]) => unknown,
  ...args: unknown[]
): Promise<T> {
  const values = args.map((value) => (typeof value === "function" ? value.toString() : JSON.stringify(value)))
  return (await contents.executeJavaScriptInIsolatedWorld(
    world,
    [{ code: `(${fn.toString()})(window${values.map((value) => `, ${value}`).join("")})` }],
    true,
  )) as T
}

/**
 * Clicks what observePage named `ref` with trusted input at its centre, as the user's own click would land, or with the
 * DOM's click when something else covers that point. A file field, or a label for one, is refused.
 */
export async function clickRef(ref: string, kind: ClickKind = {}) {
  await clickTarget(ref, ref, kind)
}

async function clickTarget(ref: string, label: string, kind: ClickKind = {}) {
  const contents = ensureView()
  const point = await runPageScript<ClickPoint>(clickPoint, ref)
  if (!point.ok) throw new Error(point.reason)
  const count = kind.count === 2 ? 2 : 1
  const button = kind.button === "right" ? "right" : "left"
  const plain = count === 1 && button === "left"
  // A double or a right click has no DOM stand-in that acts as the user's would, so it needs the point uncovered.
  if (!point.hit && !plain)
    throw new Error(
      `Something covers ${label} where Vector would click it, so it did not ${describeClick(count, button)} it.`,
    )
  // The page measures in CSS pixels; input goes to the view in its own coordinates.
  const zoom = drawnScale(contents)
  const at = { x: Math.round(point.x * zoom), y: Math.round(point.y * zoom) }
  if (point.hit) {
    if (count === 2) await runPageScript(watchPress, ref)
    ensureView()
    contents.sendInputEvent({ type: "mouseMove", ...at })
    // A double click is two presses, the second counted as the second of a pair, as Chromium reads a user's. The second
    // goes only once the first has reached the page and the point still shows the target: a first press that takes
    // away what covered another element would put the second on that element, which no check judged.
    for (let press = 1; press <= count; press++) {
      if (press === 2 && !(await runPageScript<boolean>(pressHeld, ref, point, clickPoint)))
        throw new Error(
          `The page changed under ${label} after the first press of the double-click, so Vector did not press it again. Check the page again.`,
        )
      ensureView()
      contents.sendInputEvent({ type: "mouseDown", ...at, button, clickCount: press })
      contents.sendInputEvent({ type: "mouseUp", ...at, button, clickCount: press })
    }
  }
  if (!point.hit) await runPageScript(clickElement, ref)
  pushAction(plain ? `Clicked ${label}` : `${capitalize(describeClick(count, button))}ed ${label}`)
}

function describeClick(count: number, button: "left" | "right") {
  return [count === 2 ? "double-click" : "click", button === "right" ? "with the right button" : ""]
    .filter(Boolean)
    .join(" ")
    .replace("click with the right button", "right-click")
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Moves the pointer onto what a ref names, scrolled into view, with a trusted mouse move at its centre. */
export async function hover(ref: string, label = ref) {
  const contents = ensureView()
  const point = await runPageScript<ClickPoint>(clickPoint, ref, { hover: true })
  if (!point.ok) throw new Error(point.reason)
  const zoom = drawnScale(contents)
  ensureView()
  contents.sendInputEvent({ type: "mouseMove", x: Math.round(point.x * zoom), y: Math.round(point.y * zoom) })
  pushAction(`Hovered over ${label}`)
}

/** Chooses options of a `<select>` by value or visible label. */
export async function selectOption(ref: string, values: readonly string[], label = ref) {
  const chosen = await runPageScript<Chosen>(chooseOptions, ref, values)
  if (!chosen.ok) throw new Error(chosen.reason)
  pushAction(`Selected ${chosen.labels.join(", ")} in ${label}`, true, undefined, chosen.labels)
}

export async function waitForSelector(selector: string) {
  await runIsolatedScript(`new Promise((resolve, reject) => {
    const selector = ${JSON.stringify(selector)};
    if (document.querySelector(selector)) return resolve(true);
    const observer = new MutationObserver(() => {
      if (document.querySelector(selector)) {
        observer.disconnect();
        resolve(true);
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => {
      observer.disconnect();
      reject(new Error("Timed out waiting for selector: " + selector));
    }, 10000);
  })`)
  pushAction(`Waited for ${selector}`)
}

export async function waitForText(text: string) {
  await runIsolatedScript(`new Promise((resolve, reject) => {
    const text = ${JSON.stringify(text)};
    const hasText = () => (document.body?.innerText || "").includes(text);
    if (hasText()) return resolve(true);
    const observer = new MutationObserver(() => {
      if (hasText()) {
        observer.disconnect();
        resolve(true);
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    setTimeout(() => {
      observer.disconnect();
      reject(new Error("Timed out waiting for text: " + text));
    }, 10000);
  })`)
  pushAction(`Waited for text "${text}"`)
}

export async function takeScreenshot() {
  const contents = ensureView()
  const image = await contents.capturePage()
  pushAction("Screenshot captured")
  return image.toDataURL()
}

/**
 * Until a page's load ends: it stops loading, or its main frame fails to load, or, for a history step within the same
 * document, that step commits. At most `ms`.
 */
function loadEnd(contents: WebContents, ms: number, inPage = false) {
  return new Promise<void>((resolve) => {
    const failed = (
      _event: Electron.Event,
      _code: number,
      _description: string,
      _url: string,
      isMainFrame: boolean,
    ) => {
      if (isMainFrame) done()
    }
    const moved = (_event: Electron.Event, _url: string, isMainFrame: boolean) => {
      if (inPage && isMainFrame) done()
    }
    const done = () => {
      clearTimeout(timer)
      contents.removeListener("did-stop-loading", done)
      contents.removeListener("did-fail-load", failed)
      contents.removeListener("did-navigate-in-page", moved)
      contents.removeListener("destroyed", done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    contents.on("did-stop-loading", done)
    contents.on("did-fail-load", failed)
    contents.on("did-navigate-in-page", moved)
    contents.on("destroyed", done)
  })
}

// Starts a reload or a history step and waits for the navigation it starts, as openUrl waits for its load.
async function travel(contents: WebContents, allowed: boolean, start: () => void) {
  // The agent was allowed to act on this page's origin, so the page may come back at another address there.
  const tab = tabsByContents.get(contents.id)?.tab
  if (tab) tab.own = allowed ? browserOrigin(contents.getURL()) : undefined
  const ended = loadEnd(contents, LOAD_WAIT_MS, true)
  start()
  await ended
}

export async function reload(allowExternal = false) {
  const contents = ensureView()
  await travel(contents, allowExternal, () => contents.reload())
  pushAction("Reloaded page")
}

export async function goBack(allowExternal = false) {
  const contents = ensureView()
  if (!contents.navigationHistory.canGoBack()) throw new Error("There is no earlier page in this tab.")
  await step(contents, -1, allowExternal)
  pushAction("Went back")
}

export async function goForward(allowExternal = false) {
  const contents = ensureView()
  if (!contents.navigationHistory.canGoForward()) throw new Error("There is no later page in this tab.")
  await step(contents, 1, allowExternal)
  pushAction("Went forward")
}

// A tab also remembers pages the user opened there, and those of a site whose sign-in was imported since. Without this,
// the agent would get such a page from one of this computer's own, where nothing is asked.
async function step(contents: WebContents, by: 1 | -1, allowed: boolean) {
  const history = contents.navigationHistory
  const turn = contextStorage.getStore()
  if (!turn?.agent) return travel(contents, allowed, () => (by < 0 ? history.goBack() : history.goForward()))
  const index = history.getActiveIndex() + by
  const url = history.getEntryAtIndex(index).url
  const origin = browserOrigin(url)
  if (
    !isAllowedBrowserNavigation(url, turn.context.allowedExternalOrigins) &&
    !(allowed && origin && origin === browserOrigin(contents.getURL()))
  )
    throw new Error(HISTORY_REFUSED)
  // To the page looked at: goBack passes over the ones a page added by itself.
  await travel(contents, allowed, () => history.goToIndex(index))
}

/**
 * Waits for what a driving command started: a moment for it to begin, the load it began to end, then no request of
 * the tab in flight for QUIET_MS. `before` is the active tab and its navigations when the command started.
 */
async function settle(context: BrowserContext, before: { readonly tab?: string; readonly navigations: number }) {
  const started = Date.now()
  await new Promise((resolve) => setTimeout(resolve, SETTLE_START_MS))
  const tab = activeTab(context)
  if (!tab || tab.contents.isDestroyed())
    return { navigated: before.tab !== undefined, idle: true, waitedMs: Date.now() - started }
  if (tab.contents.isLoading()) await loadEnd(tab.contents, LOAD_WAIT_MS)
  const quiet = { since: Date.now(), idle: false }
  const deadline = Date.now() + QUIET_WAIT_MS
  while (!quiet.idle && Date.now() < deadline && !tab.contents.isDestroyed()) {
    if (tab.inflight.size > 0) quiet.since = Date.now()
    quiet.idle = Date.now() - quiet.since >= QUIET_MS
    if (!quiet.idle) await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return {
    navigated: tab.id !== before.tab || tab.navigations !== before.navigations,
    idle: quiet.idle || tab.contents.isDestroyed(),
    waitedMs: Date.now() - started,
  }
}

export async function scroll(deltaY = 680) {
  const amount = Math.max(-2400, Math.min(deltaY, 2400))
  await runScript(`window.scrollBy({ top: ${amount}, left: 0, behavior: "smooth" }); true`)
  pushAction(`Scrolled ${amount > 0 ? "down" : "up"} ${Math.abs(amount)}px`)
}

export function currentUrl() {
  const contents = activeTab(currentContext())?.contents
  if (!contents || contents.isDestroyed()) return ""
  return contents.getURL()
}

export function clearLogs() {
  const context = currentContext()
  const tab = activeTab(context)
  if (tab) {
    tab.consoleLogs = []
    tab.pageErrors = []
    tab.networkErrors = []
    tab.requests = []
  }
  context.actionTimeline = []
  pushAction("Logs cleared")
}

// The page's own requests since it opened, and local pages' ones. The tab may have been on another site before, or on
// another page of this one, which the agent was allowed to see at another time or not at all.
function agentRequests() {
  const tab = activeTab(currentContext())
  if (!tab) return []
  const page = browserOrigin(tab.contents.getURL())
  const opened = tab.requests.findLast((request) => request.type === "mainFrame" && !request.error)
  const since = (opened && requestFacts.get(opened)?.order) ?? 0
  return tab.requests
    .filter((request) => {
      const facts = requestFacts.get(request)
      if (!facts?.page) return false
      return isLocalBrowserUrl(facts.page) || (facts.page === page && facts.order >= since)
    })
    .slice(-REQUESTS_KEPT)
}

/**
 * A tab's console and requests for Inspect, which reads them again and again while it is open. It is no command: it
 * opens no browser, waits behind nothing, clears nothing, adds no action to the agent's timeline and does not count as
 * use, so an open drawer never keeps an idle browser alive. The texts are masked and cut for it, apart from the agent's
 * own reports. Of a row that one read has no time for it gives a "…", and the next one has its text.
 */
export function readBrowserAgentLogs(contextId: string, tabId?: string): BrowserAgentLogs {
  const id = contextId.trim()
  const context = contexts.get(id)
  const tab = context?.tabs.find((item) => item.id === (tabId ?? context.active))
  if (!context || !tab || tab.contents.isDestroyed()) return { contextId: id, url: "", console: [], requests: [] }
  return {
    contextId: id,
    tabId: tab.id,
    url: redactPageLog(tab.contents.getURL()),
    zoom: heldZoom(context, tab),
    console: shownTexts(tab.consoleLogs).map(({ entry, texts }) => ({
      id: logId(entry),
      level: entry.level,
      message: texts.message ?? NOT_READ,
      ...(texts.location === undefined ? {} : { location: texts.location }),
    })),
    // The log holds requests as they ended: a page's document can end after the files it loads, and the old page's
    // requests are cancelled after the new page's document started.
    requests: shownTexts(tab.requests)
      .flatMap(({ entry, texts }) => {
        const facts = requestFacts.get(entry)
        return facts ? [{ request: entry, texts, facts }] : []
      })
      .toSorted((a, b) => a.facts.order - b.facts.order)
      .map(({ request, texts, facts }) => ({
        ...request,
        id: logId(request),
        method: texts.method ?? NOT_READ,
        url: texts.url ?? NOT_READ,
        at: new Date(facts.started).toISOString(),
        durationMs: facts.ended - facts.started,
        ...(texts.error === undefined ? {} : { error: texts.error }),
        ...(facts.bytes === undefined ? {} : { bytes: facts.bytes }),
      })),
  }
}

/** Keeps what the masker reads of an entry's texts, in copies: a part of a long one would hold all of it. */
function keepRaw(entry: object, texts: LogTexts) {
  logTexts.set(entry, {
    raw: eachText(texts, (text) =>
      text.length > LOG_TEXT_RAW ? Buffer.from(text.slice(0, LOG_TEXT_RAW + 1)).toString() : text,
    ),
  })
}

/** The entries with their masked texts, the newest masked first, for as long as one read may take. */
function shownTexts<Entry extends object>(entries: readonly Entry[]) {
  const until = performance.now() + READ_MS
  entries.toReversed().forEach((entry, index) => {
    const texts = logTexts.get(entry)
    if (!texts || "shown" in texts || (index >= READ_LEAST && performance.now() > until)) return
    logTexts.set(entry, { shown: eachText(texts.raw, redactPageLog) })
  })
  return entries.map((entry): { entry: Entry; texts: LogTexts } => {
    const texts = logTexts.get(entry)
    return { entry, texts: texts && "shown" in texts ? texts.shown : {} }
  })
}

const eachText = (texts: LogTexts, change: (text: string) => string): LogTexts =>
  Object.fromEntries(
    Object.entries(texts).flatMap(([name, text]) => (text === undefined ? [] : [[name, change(text)]])),
  )

function logId(entry: object) {
  const existing = logIds.get(entry)
  if (existing) return existing
  const id = `log_${++logIdCount.value}`
  logIds.set(entry, id)
  return id
}

/**
 * What a click on a ref, or on a selector's first match, would press, as clickTargetLabel names it: the engine's
 * sensitive check before a click, and the desktop's own check that the target is still the one judged. The names apart
 * come only when there is more than one, and the cookie banner mark only when the page gives one.
 */
async function inspectTarget(ref: string | undefined, selector: string | undefined) {
  const key =
    ref ?? (selector && (await runPageScript<boolean>(bindSelector, selector, SELECTOR_REF)) ? SELECTOR_REF : "")
  if (!key) return { found: false, label: "" }
  return runPageScript<NonNullable<BrowserAutomationRun["target"]>>(
    (win: Window, name: string, label: typeof clickTargetLabel, banner: typeof inCookieBanner) => {
      const element = (win as unknown as { __vectorRefs?: Map<string, Element> }).__vectorRefs?.get(name)
      if (!element) return { found: false, label: "" }
      const names = label(element, true).split("\n")
      return {
        found: true,
        label: label(element),
        ...(names.length > 1 ? { names } : {}),
        ...(banner(element) ? { cookieBanner: true } : {}),
      }
    },
    key,
    clickTargetLabel,
    inCookieBanner,
  )
}

/**
 * The engine judged one page and one target before it asked the user, in a request of its own; the page can have
 * moved on since. Checked inside the command's own turn, so nothing runs between the check and the action.
 */
async function checkExpected(input: BrowserAgentInput) {
  if (input.expectOrigin !== undefined) {
    // The user can look at another tab while they are asked, also one of the same site.
    const context = currentContext()
    if (context.judged && context.judged !== context.active)
      throw new Error(
        "Another tab is in front since Vector checked the page, so nothing was done. Check the page again.",
      )
    const url = currentUrl()
    const origin = URL.canParse(url) ? new URL(url).origin : ""
    if (origin !== input.expectOrigin)
      throw new Error(
        `The page changed to ${origin || "no page"} since Vector checked it, so nothing was done. Check the page again.`,
      )
  }
  if (input.expectLabel === undefined || (input.command !== "click" && input.command !== "clickRef")) return
  const target =
    input.command === "clickRef"
      ? await inspectTarget(input.ref, undefined)
      : await inspectTarget(undefined, input.selector)
  // The engine's verdict read the names apart and the cookie banner mark too, and another element of the same name can
  // take a selector's first match in between: a cookie banner's Accept giving way to a consent screen's.
  if (
    target.label !== input.expectLabel ||
    (input.expectNames !== undefined && (target.names ?? []).join("\n") !== input.expectNames.join("\n")) ||
    (input.expectCookieBanner !== undefined && (target.cookieBanner === true) !== input.expectCookieBanner)
  )
    throw new Error("The element changed since Vector checked it, so nothing was clicked. Check the page again.")
}

const DOM_INSPECT_SCRIPT = `(() => {
  const selectorFor = (el) => {
    if (el.id) return "#" + CSS.escape(el.id);
    const test = el.getAttribute("data-testid") || el.getAttribute("data-test") || el.getAttribute("aria-label") || el.getAttribute("name");
    if (test) return el.tagName.toLowerCase() + "[" + (el.getAttribute("data-testid") ? "data-testid" : el.getAttribute("data-test") ? "data-test" : el.getAttribute("aria-label") ? "aria-label" : "name") + "=" + JSON.stringify(test) + "]";
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 4) {
      let part = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((item) => item.tagName === node.tagName);
        if (siblings.length > 1) part += ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")";
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(" > ");
  };
  const pick = (el) => ({
    tag: el.tagName.toLowerCase(),
    text: (el.innerText || el.textContent || el.getAttribute("aria-label") || "").trim().replace(/\\s+/g, " ").slice(0, 90),
    selector: selectorFor(el),
    role: el.getAttribute("role") || undefined,
    type: el.getAttribute("type") || undefined,
  });
  const pickInput = (el) => ({
    tag: el.tagName.toLowerCase(),
    selector: selectorFor(el),
    placeholder: el.getAttribute("placeholder") || undefined,
    type: el.getAttribute("type") || undefined,
    name: el.getAttribute("name") || undefined,
  });
  return {
    title: document.title || "",
    description: document.querySelector('meta[name="description"]')?.getAttribute("content") || "",
    textSample: (document.body?.innerText || "").trim().replace(/\\s+/g, " ").slice(0, 1200),
    links: document.querySelectorAll("a").length,
    scripts: document.querySelectorAll("script").length,
    stylesheets: document.querySelectorAll('link[rel~="stylesheet"], style').length,
    htmlBytes: new Blob([document.documentElement.outerHTML]).size,
    interactives: Array.from(document.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"]')).slice(0, 40).map(pick),
    inputs: Array.from(document.querySelectorAll("input, textarea, select, [contenteditable=true]")).slice(0, 40).map(pickInput),
  };
})()`

async function inspectDom(): Promise<BrowserAgentDom> {
  const tab = activeTab(currentContext())
  const landings = tab?.landings
  const dom = await runScript<BrowserAgentDom>(DOM_INSPECT_SCRIPT)
  if (tab && tab.landings === landings) tab.title = dom.title
  return dom
}

const COMPUTED_STYLES_SCRIPT = `(() => {
  const selectorFor = (el) => {
    if (el.id) return "#" + CSS.escape(el.id);
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 4) {
      let part = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((item) => item.tagName === node.tagName);
        if (siblings.length > 1) part += ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")";
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(" > ");
  };
  return Array.from(
    document.querySelectorAll("main, header, nav, section, article, form, h1, h2, h3, button, a, input, textarea, select, [role]")
  )
    .filter((el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    })
    .slice(0, 35)
    .map((el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        tag: el.tagName.toLowerCase(),
        selector: selectorFor(el),
        text: (el.innerText || el.textContent || el.getAttribute("aria-label") || "").trim().replace(/\\s+/g, " ").slice(0, 90),
        display: style.display,
        visibility: style.visibility,
        color: style.color,
        backgroundColor: style.backgroundColor,
        fontSize: style.fontSize,
        rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
      };
    });
})()`

export async function runBrowserAgent(
  event: IpcMainInvokeEvent | undefined,
  input: BrowserAgentInput,
  /**
   * Aborted once the engine's call for this command has ended (browser-bridge.ts), as the user's Stop ends it. A command
   * still waiting for its page then never runs.
   */
  gone?: AbortSignal,
): Promise<BrowserAutomationRun> {
  const contextId = input.contextId.trim()
  if (!contextId) throw new Error("The controlled browser needs an active Vector task context.")
  if (input.command === "setShared" && !event) throw new Error("Only the user can share a page or make it private.")
  if (input.command === "setHeld" && !event) throw new Error("Only the user's own panel says who has the page.")
  // The app's dialogs hide and restore every browser view in their own window, whichever task each one belongs to.
  if (input.command === "setVisible" && event) {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window) setWindowVisible(window, input.visible !== false)
    return stoppedReport()
  }
  const command = input.command ?? ""
  const context = getContext(contextId, !PASSIVE_COMMANDS.has(command))
  if (!context) return command === "listTabs" ? { ...stoppedReport(), tabs: [] } : stoppedReport()
  // The panel asks each time a tab comes or goes, also while a command runs: read from what Vector holds, it waits for
  // nothing, asks the page nothing, and is announced to nobody, which would have the panel ask again.
  if (event && command === "listTabs")
    return { ...stoppedReport(), browserStatus: "running", tabs: tabList(context), activeTab: context.active }
  // The Preview's own buttons are the user's: they drive nothing for the agent, and a redirect their navigation meets
  // is theirs to follow, as one after their own click on a link is.
  const user = event !== undefined && USER_COMMANDS.has(command)
  const automation = automationTurn(context.intent)
  const immediate = PANEL_COMMANDS.has(command) || command === "closeBrowser" || user
  const agent = event === undefined
  // What was allowed before a sign-in was imported does not count for the signed-in page. The engine asks after it
  // checked the page, sometimes twice, so that counts from the check this command was asked about.
  const allowedAt = input.expectForgotten ?? context.forgotten.length
  const stale = () => {
    if (!agent || context.forgotten.length === allowedAt) return false
    const urls = context.tabs.map((tab) => (tab.contents.isDestroyed() ? "" : tab.contents.getURL()))
    const hosts = [input.url ?? "", ...urls].filter((url) => browserOrigin(url)).map((url) => new URL(url).hostname)
    return context.forgotten.slice(allowedAt).some((matches) => hosts.some(matches))
  }
  // The page the command started on. The user can make it private, or put a private one in front, at any moment.
  const started: { tab?: BrowserTab } = {}
  const ended: { end?: () => void } = {}
  const run = async () => {
    started.tab = activeTab(context)
    // An address of the agent's never takes the place of a page of the user's: what they typed there would be gone.
    const beside = agent && command === "openUrl" && !!started.tab && !started.tab.private && usersPage(started.tab)
    // A page that is opened gets its own once its tab is there (openUrl), and leaves the one in front as it is.
    const front = command === "openTab" || beside ? undefined : started.tab
    if (user && !input.auto && DRIVING_COMMANDS.has(command)) {
      context.intent.userInputAt = Date.now()
      if (front) Object.assign(front, { gestureAt: context.intent.userInputAt, again: undefined })
    }
    const turn: Turn = {
      context,
      user,
      auto: input.auto === true,
      agent,
      userTabs: context.userTabs,
      tab: started.tab,
      beside,
      over: false,
      begin: () => {
        if (user || turn.over || turn.begun || !DRIVING_COMMANDS.has(command)) return
        turn.begun = true
        automation.begin()
        // Vector does nothing on a private page, so what the user did there stays theirs.
        context.tabs.filter((tab) => !tab.private).forEach((tab) => (tab.gestureAt = undefined))
        if (front && !front.private) {
          turn.before = { driven: front.driven, drivenAt: front.drivenAt }
          Object.assign(front, {
            again: undefined,
            driven: agent || front.driven,
            drivenAt: agent ? context.forgotten.length : front.drivenAt,
          })
          if (agent) void holdTab(front, true)
        }
        context.picking?.stop("agent")
      },
    }
    const end = (settle?: number) => {
      turn.over = true
      automation.end(Date.now(), settle)
    }
    // The user took the page: their own clicks count at once, and nothing of Vector's is still to come up in it.
    const taken = () => {
      if (turn.over) return
      if (!tabTakenFrom(turn)) stopVectorsLoad(activeTab(context))
      end(KEY_SETTLE_MS)
    }
    ended.end = end
    // Only the command that has its turn on the page: a close or a hide beside it must not take its place.
    if (agent && !immediate) context.endTurn = taken
    gone?.addEventListener("abort", taken, { once: true })
    try {
      return await contextStorage.run(turn, () =>
        runBrowserAgentInContext(event, beside ? { ...input, command: "openTab" } : input),
      )
    } finally {
      automation.end(Date.now())
      gone?.removeEventListener("abort", taken)
      if (context.endTurn === taken) context.endTurn = undefined
    }
  }
  // Why a command does not run when its turn comes.
  const refused = () => {
    if (gone?.aborted) return Promise.resolve(abandonedReport(command))
    if (stale()) return Promise.resolve(staleReport())
  }
  // The app's indicator shows a command running on the agent's browser; the Preview's own resizing says nothing.
  const announced = !PANEL_COMMANDS.has(command) && command !== "closeBrowser"
  context.busy++
  if (announced) emitActivity(context)
  // One command at a time on a page; the number of pages stays uncapped. A command whose call ended while it waited is
  // not run when its turn comes: what was asked for it was asked for a turn the user has since stopped.
  const report = immediate
    ? run()
    : queueTurn(
        context,
        () => refused() ?? run(),
        (reason) => {
          // The command given up stops at its next step, and its hold on the browser ends with its turn, so the user's
          // own clicks count again.
          ended.end?.()
          return reason === "closed" ? closedReport(command) : timedOutReport(context, command)
        },
      )
  const told = agent
    ? report.then((result) => (stale() ? staleReport() : withoutPrivate(context, command, started.tab, result)))
    : report
  return told.finally(() => {
    context.busy--
    if (announced && contexts.get(context.id) === context) emitActivity(context)
    // Its last tab closed, the browser is closed, as closeBrowser closes it.
    if (command === "closeTab" && context.tabs.length === 0 && contexts.get(context.id) === context)
      destroyContext(context)
  })
}

/**
 * The agent's report without anything of a page the user keeps private: read once the command has ended, however it
 * ended, so a page made private while it ran is left out too.
 */
function withoutPrivate(
  context: BrowserContext,
  command: string,
  started: BrowserTab | undefined,
  report: BrowserAutomationRun,
): BrowserAutomationRun {
  const beside = BESIDE_PRIVATE.has(command)
  const tabs = report.tabs?.map((item) =>
    context.tabs.find((tab) => tab.id === item.id)?.private
      ? { ...item, url: "", title: "Private page", by: undefined }
      : item,
  )
  if (!activeTab(context)?.private && (beside || !started?.private)) return tabs ? { ...report, tabs } : report
  return {
    ...stoppedReport(),
    ok: beside && report.ok,
    status: beside ? report.status : 409,
    ...(beside ? { error: report.error } : { error: PAGE_PRIVATE }),
    browserStatus: report.browserStatus,
    currentPage: "Private page",
    ...(tabs ? { tabs } : {}),
    ...(report.activeTab ? { activeTab: report.activeTab } : {}),
  }
}

async function runBrowserAgentInContext(
  event: IpcMainInvokeEvent | undefined,
  input: BrowserAgentInput,
): Promise<BrowserAutomationRun> {
  const checkedAt = now()
  const command = input.command ?? ""
  let commandOk = true
  let commandError: string | undefined
  let screenshotDataUrl = ""
  let computedStyles: BrowserAgentComputedStyle[] | undefined
  let pageHtml: string | undefined
  let pageHtmlTotal: number | undefined
  let page: PageRead | undefined
  let observed: Observed | undefined
  let opened: BrowserTab | undefined
  let target: BrowserAutomationRun["target"]
  let checked: Pick<BrowserAutomationRun, "forgotten" | "approved"> = {}
  let network: BrowserAgentRequest[] | undefined
  let settled: Settled | undefined

  try {
    if (COVERS_PRIVATE.has(command)) refuseOverPrivate(currentContext())
    if (input.command === "setVisible") {
      const context = currentContext()
      if (context.hostWindow && !context.hostWindow.isDestroyed()) {
        // Under an open dialog the view waits, hidden, for the dialog to close, whoever asks to show it.
        const show = input.visible !== false
        context.shown = show
        context.covered = show && coveredWindows.has(context.hostWindow)
        place(context)
      }
      return stoppedReport()
    }
    if (contextStorage.getStore()?.agent && activeTab(currentContext())?.private && !BESIDE_PRIVATE.has(command))
      throw new Error(PAGE_PRIVATE)
    if (command === "setHeld") {
      currentContext().held = input.held === true && !!currentContext().hostWindow
      return stoppedReport()
    }
    if (command === "setShared") {
      setShared(input.tabId, input.shared !== false)
      // Answered without asking the page anything, so the switch shows at once also while the page loads or hangs.
      const context = currentContext()
      return { ...stoppedReport(), browserStatus: "running", tabs: tabList(context), activeTab: context.active }
    }
    // With only private pages left and none in front, the panel opens no page of its own: the user picks one.
    const between = !!event && currentContext().tabs.length > 0 && !activeTab(currentContext())
    if (!NO_PAGE_COMMANDS.has(command) && !between) ensureBrowserView()
    // Before the page is held to what the asks judged, as it takes the page a few frames.
    if (DRAWN_COMMANDS.has(command)) await ensureDrawn()
    await checkExpected(input)
    // A tab whose file choosers Vector does not hold is not driven: a click or a key there could open one.
    if (CHOOSER_COMMANDS.has(command) && activeTab(currentContext())?.chooser !== true) throw new Error(CHOOSER_UNHELD)
    const pressed = CHOOSER_COMMANDS.has(command) ? activeTab(currentContext()) : undefined
    if (pressed && contextStorage.getStore()?.agent) await holdTab(pressed, true)
    if (KEY_COMMANDS.has(command)) refuseKeyboard()
    if (command === "openUrl" || command === "openTab") safeUrl(input.url ?? "", input.allowExternal)
    if (command === "openTab") refuseFullBrowser()
    // The ones that press keys take it themselves, once they have looked at the field.
    if (!KEY_COMMANDS.has(command)) contextStorage.getStore()?.begin()
    const start = activeTab(currentContext())
    const before = { tab: start?.id, navigations: start?.navigations ?? 0 }
    switch (input.command) {
      case "attach":
        if (!event) throw new Error("Only Vector's visible browser panel can attach the browser view.")
        await attachView(event, input.bounds)
        break
      case "setBounds":
        if (!event) throw new Error("Browser bounds can only be changed by the visible Browser panel.")
        {
          const context = currentContext()
          if (input.bounds && context.hostWindow && !context.hostWindow.isDestroyed() && !elsewhere(context, event)) {
            context.lastBounds = scaledBounds(event.sender, input.bounds)
            const app = event.sender.getZoomFactor()
            context.device = input.device && {
              width: input.device.width,
              height: input.device.height,
              zoom: input.device.zoom * app,
              radius: Math.round(input.device.radius * app),
              light: input.device.light,
            }
            place(context)
          }
        }
        break
      case "detach":
        detachView(event)
        break
      case "closeBrowser": {
        await closeBrowser(input.sessionEnded)
        const context = currentContext()
        if (context.tabs.length === 0) break
        // A close reads nothing: of the tabs that stay it says only whose they are.
        return {
          ...stoppedReport(),
          browserStatus: "running",
          tabs: tabList(context).map((tab) => ({ ...tab, url: "", title: "The user's tab", by: undefined })),
          activeTab: context.active,
        }
      }
      case "openUrl":
        if (!input.url) throw new Error("The controlled browser needs a URL to open.")
        opened = await openUrl(input.url, input.allowExternal, input.focus)
        break
      case "openTab":
        if (!input.url) throw new Error("The controlled browser needs a URL to open in a new tab.")
        opened = await openTab(input.url, input.allowExternal, input.focus)
        break
      case "listTabs":
        break
      case "switchTab":
        await switchTab(input.tabId)
        break
      case "closeTab":
        await closeTab(input.tabId)
        break
      case "click":
        if (!input.selector) throw new Error("The controlled browser needs a selector to click.")
        await click(input.selector, { count: input.clickCount, button: input.button })
        break
      case "clickRef":
        if (!input.ref) throw new Error("The controlled browser needs a ref from observe to click.")
        await clickRef(input.ref, { count: input.clickCount, button: input.button })
        break
      case "hover":
        if (input.ref) await hover(input.ref)
        else if (input.selector) await hover(await boundSelector(input.selector), input.selector)
        else throw new Error("The controlled browser needs a ref or a selector to hover over.")
        break
      case "selectOption":
        if (input.ref) await selectOption(input.ref, input.values ?? [])
        else if (input.selector)
          await selectOption(await boundSelector(input.selector), input.values ?? [], input.selector)
        else throw new Error("The controlled browser needs a ref or a selector of the list to choose in.")
        break
      case "readPage":
        page = await runPageScript<PageRead>(readPage, { maxBytes: READ_BYTES })
        pushAction("Read the page", true, undefined, `${page.html.length} characters`)
        break
      case "observePage":
        observed = await runPageScript<Observed>(observePage, { maxText: 1_200, maxElements: 60 })
        pushAction("Observed the page", true, undefined, `${observed.elements.length} controls`)
        break
      case "type":
        if (!input.selector) throw new Error("The controlled browser needs a selector to type into.")
        await type(input.selector, input.text ?? "")
        break
      case "typeRef":
        if (!input.ref) throw new Error("The controlled browser needs a ref from observe to type into.")
        await typeRef(input.ref, input.text ?? "")
        break
      case "press":
        if (!input.key) throw new Error("The controlled browser needs a key to press.")
        await press(input.key)
        break
      case "wait":
        await wait(input.milliseconds ?? 500)
        break
      case "waitForSelector":
        if (!input.selector) throw new Error("Browser Agent needs a selector to wait for.")
        await waitForSelector(input.selector)
        break
      case "waitForText":
        if (!input.text) throw new Error("Browser Agent needs text to wait for.")
        await waitForText(input.text)
        break
      case "takeScreenshot":
        screenshotDataUrl = await takeScreenshot()
        break
      case "inspectComputedStyles":
        computedStyles = await runScript<BrowserAgentComputedStyle[]>(COMPUTED_STYLES_SCRIPT)
        pushAction("Read computed styles", true, undefined, `${computedStyles.length} visible elements`)
        break
      case "inspectPageHtml":
        {
          const html = String(await runScript<string>("document.documentElement.outerHTML"))
          pageHtml = html.slice(0, 120_000)
          pageHtmlTotal = html.length
        }
        pushAction("Read page HTML", true, undefined, `${pageHtml.length} characters`)
        break
      case "readLogs":
        network = agentRequests()
        pushAction("Read the logs", true, undefined, `${network.length} requests`)
        break
      case "reload":
        await reload(input.allowExternal)
        break
      case "goBack":
        await goBack(input.allowExternal)
        break
      case "goForward":
        await goForward(input.allowExternal)
        break
      case "scroll":
        await scroll(input.deltaY)
        break
      case "clearLogs":
        clearLogs()
        break
      case "inspectDom":
        // With a selector or a ref, the engine is about to act on it and needs the name of what it would press.
        if (input.ref || input.selector) target = await inspectTarget(input.ref, input.selector)
        if (!event) {
          const context = currentContext()
          context.judged = context.active
          checked = {
            forgotten: context.forgotten.length,
            approved: [context.allowedExternalOrigins, context.userOrigins].some((origins) =>
              isAllowedBrowserNavigation(currentUrl(), origins),
            ),
          }
        }
        break
      default:
        break
    }
    if (SETTLING_COMMANDS.has(command) && input.settle !== false) settled = await settle(currentContext(), before)
    if (tabTaken()) throw new Error(TAB_TAKEN)
  } catch (error) {
    commandOk = false
    commandError = error instanceof Error ? error.message : String(error)
    pushAction(input.command ?? "Browser Agent command", false, error)
  }

  const context = currentContext()
  if (context.blockedNavigationError) {
    if (commandOk) {
      commandOk = false
      commandError = context.blockedNavigationError
    }
    context.blockedNavigationError = undefined
  }
  const front = activeTab(context)
  // A private page is not even looked at for the agent's report.
  const sealed = front?.private === true && contextStorage.getStore()?.agent === true
  const look = async () => {
    if (!front || front.contents.isDestroyed() || !front.contents.getURL() || sealed) return undefined
    await drainInjectedIssues(front)
    // Only of the page the report names: another may have come in front of it, or taken its place, while it answered.
    if (activeTab(context) !== front) return undefined
    const landings = front.landings
    // Mid-navigation inspection can fail; the next command retries.
    const seen = await inspectDom().catch(() => undefined)
    return front.landings === landings ? seen : undefined
  }
  const seen = await look()
  // One that closed meanwhile has no address left to judge the rest by, so nothing of it is told.
  const tab = front?.contents.isDestroyed() ? undefined : front
  // Nor was an address opened whose page is gone again. A load the page ended as it closed has no tab to tell of.
  const opening = command === "openUrl" || command === "openTab" ? (opened ?? front) : undefined
  if (opening?.contents.isDestroyed()) {
    commandOk = false
    commandError = PAGE_GONE
  }
  const dom: BrowserAgentDom = (tab && seen) ?? {
    title: tab?.title ?? "",
    description: "",
    textSample: "",
    links: 0,
    scripts: 0,
    stylesheets: 0,
    htmlBytes: 0,
    interactives: [],
    inputs: [],
  }
  // Dialogs are reported once, by the report after them.
  const dialogs = tab?.dialogs ?? []
  if (tab && !sealed) tab.dialogs = []
  const consoleLogs = tab?.consoleLogs ?? []
  const pageErrors = tab?.pageErrors ?? []
  const networkErrors = tab?.networkErrors ?? []

  // Of the tab the rest is about: the user can bring another in front while the page answers.
  const url = tab?.contents.getURL() || input.url || ""
  return {
    url,
    finalUrl: url,
    status: commandOk ? 200 : 500,
    ok: commandOk,
    error: commandError,
    title: dom.title,
    description: dom.description,
    htmlBytes: dom.htmlBytes,
    links: dom.links,
    scripts: dom.scripts,
    stylesheets: dom.stylesheets,
    checkedAt,
    viewport: viewport(context),
    screenshotDataUrl,
    console: consoleLogs.slice(command === "readLogs" ? -CONSOLE_KEPT : -CONSOLE_REPORTED),
    pageErrors: pageErrors.slice(-30),
    networkErrors: networkErrors.slice(-30),
    domSummary: dom,
    target,
    ...checked,
    computedStyles,
    pageHtml,
    ...(pageHtmlTotal === undefined ? {} : { pageHtmlTotal }),
    ...(page ? { page } : {}),
    ...(observed ? { observed } : {}),
    diagnostics: {
      consoleCount: consoleLogs.length,
      runtimeErrorCount: pageErrors.length,
      networkErrorCount: networkErrors.length,
      interactiveCount: dom.interactives.length,
      inputCount: dom.inputs.length,
      htmlBytes: dom.htmlBytes,
    },
    actions: context.actionTimeline.slice(0, 40),
    interactives: dom.interactives,
    inputs: dom.inputs,
    browserStatus: activeTab(context) ? "running" : "stopped",
    currentPage: dom.title || url || "No page open",
    tabs: tabList(context),
    ...(activeTab(context) ? { activeTab: context.active } : {}),
    ...(dialogs.length > 0 ? { dialogs } : {}),
    ...(network && tab ? { network } : {}),
    ...(settled ? { settled } : {}),
  }
}

// The context's open tabs, as a report lists them.
function tabList(context: BrowserContext): BrowserAgentTab[] {
  const by = (url: string) => {
    if (isLocalBrowserUrl(url)) return {}
    if (isAllowedBrowserNavigation(url, context.allowedExternalOrigins)) return { by: "agent" as const }
    return isAllowedBrowserNavigation(url, context.userOrigins) ? { by: "user" as const } : {}
  }
  return context.tabs
    .filter((tab) => !tab.contents.isDestroyed())
    .map((tab) => ({
      id: tab.id,
      ...by(tab.contents.getURL()),
      url: redactPageText(tab.contents.getURL()),
      title: tab.contents.getTitle() || tab.title,
      active: tab.id === context.active,
      loading: tab.contents.isLoading(),
      ...(tab.private ? { private: true } : {}),
    }))
}

// A command still waiting, or still running, when its page was closed.
function closedReport(command: string): BrowserAutomationRun {
  return {
    ...stoppedReport(),
    ok: false,
    status: 409,
    error: `The browser was closed before ${command || "this command"} finished.`,
  }
}

// A command whose call ended before its turn came, so it never ran.
function abandonedReport(command: string): BrowserAutomationRun {
  return {
    ...stoppedReport(),
    ok: false,
    status: 409,
    error: `Vector did not run ${command || "this command"}: its call ended while it waited for the page.`,
  }
}

function staleReport(): BrowserAutomationRun {
  return {
    ...stoppedReport(),
    ok: false,
    status: 409,
    error:
      "The user imported sign-ins for a site that is open here or was asked for, so what was allowed for it before does not count any more. Vector reports nothing of this command. Read the page again, which asks the user.",
  }
}

// What the page last showed, read from what Vector already holds: a page that stopped answering is not asked again.
function timedOutReport(context: BrowserContext, command: string): BrowserAutomationRun {
  const message = `The page did not answer within ${TURN_DEADLINE_MS / 1000} seconds, so Vector stopped waiting for ${command || "this command"}. Later commands on this page run again; close the browser if the page stays stuck.`
  pushAction(`Stopped waiting for ${command || "a command"}`, false, message, undefined, context)
  const tab = activeTab(context)
  const contents = tab?.contents
  const alive = Boolean(contents && !contents.isDestroyed())
  const url = alive ? contents!.getURL() : ""
  return {
    ...stoppedReport(),
    url,
    finalUrl: url,
    ok: false,
    status: 504,
    error: message,
    title: tab?.title ?? "",
    viewport: viewport(context),
    console: (tab?.consoleLogs ?? []).slice(-CONSOLE_REPORTED),
    pageErrors: (tab?.pageErrors ?? []).slice(-30),
    networkErrors: (tab?.networkErrors ?? []).slice(-30),
    actions: context.actionTimeline.slice(0, 40),
    browserStatus: alive ? "running" : "stopped",
    currentPage: tab?.title || url || "No page open",
    tabs: tabList(context),
    ...(alive && context.active ? { activeTab: context.active } : {}),
  }
}

function stoppedReport(): BrowserAutomationRun {
  return {
    url: "",
    finalUrl: "",
    status: 200,
    ok: true,
    title: "",
    description: "",
    htmlBytes: 0,
    links: 0,
    scripts: 0,
    stylesheets: 0,
    checkedAt: now(),
    viewport: { x: 0, y: 0, width: 0, height: 0 },
    screenshotDataUrl: "",
    console: [],
    pageErrors: [],
    networkErrors: [],
    actions: [],
    interactives: [],
    inputs: [],
    browserStatus: "stopped",
    currentPage: "No page open",
  }
}
