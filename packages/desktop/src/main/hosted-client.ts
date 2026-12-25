import {
  downloadLinkAllowed,
  hostedRoute,
  pullRequestLinkAllowed,
  recordingLinkAllowed,
  viewerLinkAllowed,
  viewerOrigin,
} from "@vectordevai/app/hosted"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { EgressGuard } from "@vectordevai/core/local-mode/guard"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import type { BrowserWindowConstructorOptions } from "electron"

// The cloud computer on the desktop (WP A56): the composer's "Run on my cloud computer", the bar that says "Vector is
// using its cloud computer", and the live view. The renderer asks the main process, which holds the account token, and
// the main process asks vectordev.ai. The token never reaches the renderer. Four things only:
//
// - `request`: one of the requests the screens may make (packages/app/src/features/cloud/hosted/hosted-requests.ts),
//   checked by shape here, including the estimate that gives the pre-start ceiling; vectordev.ai checks everything
//   again and decides from the plan (S1).
// - `liveView`: asks vectordev.ai for a live view link (a single-use, five-minute viewer token in the URL fragment) and
//   opens it in the live view window: a sandboxed window with no preload and its own in-memory session that may only
//   show the computer's own viewer page (`liveViewWindowOptions`, `liveViewStep`; Electron wiring in hosted-window.ts).
//   `paneView` asks for the same link and hands it to the pane beside the chat (hosted-pane.ts) instead.
// - `files`: asks for a session's files and, once they are packed, opens vectordev.ai's download link in the browser
//   (24 hours at most, never past the disks' deletion date: its `expiresAt` goes back to the screen).
// - `open`: a job's pull request (Approve: the person merges it themselves, S9) or one of its recording's signed links,
//   in the browser, each checked by its shape first.
//
// A download-only start for an ended plan's kept disk (H1c) is one of `request`'s shapes (`{kind: "download-start",
// computer}`), sent with the account token like every request here (never a computer's run token, which vectordev.ai
// refuses with 401); no IPC, preload or window was added for it.
//
// Requests are Vector Local's `cloud-computer` source (blocked under Vector Local), and so is the live view window.
//
// `start` and `queue` carry the person's words, which no zero data retention agreement covers once they reach
// vectordev.ai. The composer's button is off then, and here they are refused before the token is read and again right
// before anything is sent, whatever the screens showed.

export type HostedResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; status?: number; code?: string; message: string }
export type HostedActionResult =
  | { ok: true; ready?: boolean; expiresAt?: number }
  | { ok: false; status?: number; code?: string; message: string }

export type LiveViewTarget = { url: string; origin: string; mode: "view" | "control"; session: string }

type Dependencies = {
  token(): Promise<string | undefined>
  /** The network, through Vector Local's guard for `cloud-computer`. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** Why zero data retention keeps a conversation's words on this computer, or undefined (zdr-hold.ts). */
  held(session: string | undefined): Promise<ZdrCopy.Hold | undefined>
  /** Opens (or replaces) the live view window for a session. */
  openLiveView(target: LiveViewTarget): void | Promise<void>
  /** Opens a link in the person's browser. */
  openExternal(url: string): void | Promise<void>
  site?: string
}

const ANSWER_BYTES = 512 * 1024
const UNREACHABLE = "Vector could not reach vectordev.ai. Check your connection and try again."
/** What the screens say when a live view does not open for a reason vectordev.ai did not give. */
export const NOT_OPENED = "Vector could not open this live view."
const LOCAL_OFF = "Vector Local keeps the cloud computer off on this computer. Allow it in Settings → Vector Local."

function apiError(payload: unknown) {
  const error = payload && typeof payload === "object" && "error" in payload ? payload.error : undefined
  if (!error || typeof error !== "object") return undefined
  const code = "code" in error && typeof error.code === "string" ? error.code : undefined
  const message =
    "message" in error && typeof error.message === "string" && error.message.trim()
      ? error.message.trim().slice(0, 300)
      : undefined
  return { code, message }
}

export function createHostedClient(deps: Dependencies) {
  const site = deps.site ?? ModelPlanStatus.SITE
  const send = (url: string, init: RequestInit) =>
    Egress.fetch(
      "cloud-computer",
      url,
      init,
      deps.fetch ? (target, options) => deps.fetch!(String(target), options ?? {}) : undefined,
    )

  /** Why a conversation's words stay on this computer, asked now. An engine that cannot say holds them. */
  async function refusal(session: unknown): Promise<HostedResult | undefined> {
    const held = await deps.held(typeof session === "string" ? session : undefined).catch(() => "unknown" as const)
    return held && { ok: false, code: "ZDR", message: ZdrCopy.outside("cloud-computer", held) }
  }

  async function request(input: unknown): Promise<HostedResult> {
    const route = hostedRoute(input)
    if (!route) return { ok: false, message: "Vector could not send that to the cloud computer." }
    const { kind, session } = input as Record<string, unknown>
    const words = kind === "start" || kind === "queue"
    const refused = words ? await refusal(session) : undefined
    if (refused) return refused
    const secret = await deps.token().catch(() => undefined)
    if (!secret)
      return { ok: false, status: 401, code: "SIGN_IN", message: "Sign in to Vector to use your cloud computer." }
    // Reading the token takes a moment, or a keychain's question: zero data retention may be on by now.
    const late = words ? await refusal(session) : undefined
    if (late) return late
    const response = await send(`${site}${route.path}`, {
      method: route.method,
      headers: {
        accept: "application/json",
        authorization: `Bearer ${secret}`,
        ...(route.body ? { "content-type": "application/json" } : {}),
      },
      ...(route.body ? { body: JSON.stringify(route.body) } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    }).catch((cause: unknown) => (cause instanceof Error ? cause : new Error(String(cause))))
    if (response instanceof EgressGuard.EgressBlocked) return { ok: false, code: "LOCAL_OFF", message: LOCAL_OFF }
    if (response instanceof Error) return { ok: false, message: UNREACHABLE }
    const text = await response.text().catch(() => "")
    let payload: unknown
    try {
      payload = text && text.length <= ANSWER_BYTES ? JSON.parse(text) : undefined
    } catch {
      payload = undefined
    }
    if (!response.ok) {
      const error = apiError(payload)
      return {
        ok: false,
        status: response.status,
        ...(error?.code ? { code: error.code } : {}),
        message: error?.message ?? "The cloud computer did not answer. Try again shortly.",
      }
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload))
      return { ok: false, message: "Vector could not read the cloud computer's answer. Try again shortly." }
    return { ok: true, body: payload as Record<string, unknown> }
  }

  // Asks for a live view link and hands it to `open` only: the answer says whether it worked, never where it led.
  async function openViewer(
    id: unknown,
    mode: LiveViewTarget["mode"],
    open: (target: LiveViewTarget) => void | Promise<void>,
  ): Promise<HostedActionResult> {
    const answer = await request({ kind: "viewer", id, mode })
    if (!answer.ok) return answer
    const url = answer.body.url
    const origin = typeof url === "string" ? viewerOrigin(url) : undefined
    if (typeof url !== "string" || !origin || typeof id !== "string") return { ok: false, message: NOT_OPENED }
    await open({ url, origin, mode, session: id })
    return { ok: true }
  }

  async function liveView(input: unknown): Promise<HostedActionResult> {
    const value = input && typeof input === "object" ? (input as Record<string, unknown>) : {}
    return openViewer(value.id, value.mode === "control" ? "control" : "view", (target) => deps.openLiveView(target))
  }

  /** The live view in the app's Cloud computer pane (hosted-pane.ts), which `open` places. */
  async function paneView(
    input: unknown,
    open: (target: LiveViewTarget) => void | Promise<void>,
  ): Promise<HostedActionResult> {
    const value = input && typeof input === "object" ? (input as Record<string, unknown>) : {}
    if (value.mode !== "view" && value.mode !== "control") return { ok: false, message: NOT_OPENED }
    return openViewer(value.id, value.mode, open)
  }

  async function files(input: unknown): Promise<HostedActionResult> {
    const value = input && typeof input === "object" ? (input as Record<string, unknown>) : {}
    const answer = await request({ kind: "download", id: value.id })
    if (!answer.ok) return answer
    if (answer.body.ready === false) return { ok: true, ready: false }
    if (answer.body.ready !== true || !downloadLinkAllowed(answer.body.url, site))
      return { ok: false, message: "Vector could not open this download." }
    await deps.openExternal(answer.body.url as string)
    const expiresAt = answer.body.expiresAt
    return {
      ok: true,
      ready: true,
      ...(typeof expiresAt === "number" && Number.isSafeInteger(expiresAt) && expiresAt > 0 ? { expiresAt } : {}),
    }
  }

  async function open(input: unknown): Promise<HostedActionResult> {
    const value = input && typeof input === "object" ? (input as Record<string, unknown>) : {}
    const allowed =
      value.kind === "pull-request"
        ? pullRequestLinkAllowed(value.url)
        : value.kind === "recording"
          ? recordingLinkAllowed(value.url)
          : false
    if (!allowed) return { ok: false, message: "Vector does not open that link." }
    await deps.openExternal(value.url as string)
    return { ok: true }
  }

  return { request, liveView, paneView, files, open }
}

// ── The live view window ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * In memory only (no "persist:" prefix), one per session so each window's origin rule stays its own, and cleared
 * when the window closes.
 */
export const LIVE_VIEW_PARTITION = "vector-live-view"

export function liveViewPartition(session: string) {
  return `${LIVE_VIEW_PARTITION}-${session.replace(/[^a-z0-9_]/g, "")}`
}

/** The window's title: the purple-edged page inside says the same. */
export function liveViewTitle(mode: "view" | "control") {
  return mode === "control" ? "You have control of the cloud computer" : "Vector is using its cloud computer"
}

/**
 * The live view window's settings. It has no preload, so the computer's page can never reach Vector's IPC; it is
 * sandboxed with context isolation; and it has its own session, so the main window's handlers do not apply to it and
 * nothing it stores reaches the app. Its background is the cloud computer's purple, the edge the page draws too.
 */
export function liveViewWindowOptions(mode: "view" | "control", session: string, packaged = true) {
  return {
    width: 1320,
    height: 900,
    minWidth: 480,
    minHeight: 360,
    show: false,
    title: liveViewTitle(mode),
    autoHideMenuBar: true,
    backgroundColor: "#7c3aed",
    webPreferences: {
      partition: liveViewPartition(session),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      navigateOnDragDrop: false,
      safeDialogs: true,
      devTools: !packaged,
    },
  } satisfies BrowserWindowConstructorOptions
}

/**
 * What the live view window does with a request: it shows the computer's own viewer page and talks to its socket, all
 * on one origin, and nothing else. Any other address, a frame or a page anywhere else, is cancelled; nothing opens in
 * the browser either, because a viewer page has no reason to send the person anywhere.
 */
export function liveViewStep(url: string, origin: string) {
  const parsed = URL.parse(url)
  if (!parsed || parsed.username || parsed.password) return "cancel" as const
  const web =
    parsed.protocol === "wss:" ? `https://${parsed.host}` : parsed.protocol === "https:" ? parsed.origin : undefined
  return web === origin ? ("load" as const) : ("cancel" as const)
}

/** The first load: only a live view link (checked again here, since the window takes nothing else). */
export function liveViewTarget(target: LiveViewTarget) {
  return viewerLinkAllowed(target.url) && viewerOrigin(target.url) === target.origin ? target : undefined
}
