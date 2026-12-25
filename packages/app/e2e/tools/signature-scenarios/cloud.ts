// The Codium board's cloud computer session on top of the tree's data (U49): "Reproduce Windows packaging limit" with
// its first prompt and answer, one run of this chat, and the plan's hours. sidebar.ts and simulator.ts stay as they
// are: this file takes the simulator session's place in them.
//
// Fakes only. A web build has no `platform.hosted`, so the page's own entry module is served with a stand-in in its
// platform object, and nothing in the app knows about it. The stand-in is a small cloud computer service (status, take
// over, give back, stop, files) and the desktop's native view: a still picture drawn over the page, outside its body,
// where the pane reports its bounds. No request leaves the page and no computer starts.

import type { Page, Route } from "@playwright/test"
import type { Scenario, ScenarioOptions } from "./base"
import sidebarScenario from "./sidebar"
import { SIM_ID } from "./simulator"

export const CLOUD_ID = SIM_ID
export const CLOUD_TITLE = "Reproduce Windows packaging limit"
export const RUN = `hs_${"a".repeat(26)}`
export const OTHER_RUN = `hs_${"b".repeat(26)}`
/** The mock engine, as the app keys it (entry.tsx; signature-shot.ts starts the dev server on it). */
export const SERVER = "http://127.0.0.1:4096"
export const LINKS_KEY = "vector.global.dat:hosted.links"

export type Failure = { status?: number; code?: string; message: string }
export type FakeRun = {
  id: string
  state: "starting" | "running" | "takeover" | "wrapping" | "stopping" | "ended"
  title?: string
  reason?: string
  mode?: "download"
  size?: "standard" | "large"
  handoff?: { reason: string; since: number }
  /** Minutes the server leaves a take-over. The board draws the month's hours in its place. */
  takeoverMinutes?: number
}
export type HostedCall = { kind: string; id?: string; mode?: string; visible?: boolean; [key: string]: unknown }
export type CloudOptions = ScenarioOptions & {
  runs?: FakeRun[]
  /** The runs this chat started, newest first. Default: every run given. */
  linked?: string[]
  /** An older desktop without the pane. */
  pane?: boolean
  /** The runs that work on a job of Done by Morning. Default none. */
  morning?: string[]
  /** Done by Morning is in the plan. Default true. */
  overnight?: boolean
  /** What a request answers instead, by kind ("status", "takeover", "viewer", ...). */
  refuse?: Record<string, Failure>
  /** The account, when no plan shows the cloud computer. */
  account?: "signed-out" | "ended"
  /** Kept disks of an ended plan. */
  kept?: Record<string, unknown>
  /** What a session carries, by its id. */
  metadata?: Record<string, Record<string, unknown>>
}

/** What a test reads and drives in the page. */
export type FakeCloud = {
  calls: HostedCall[]
  runs: FakeRun[]
  refuse: Record<string, Failure>
  /** The kinds of request whose answer is slow: taken out again, it arrives. */
  waits: string[]
  /** The service answers Stop with the run as it was: it could not write the stop down. */
  deaf: boolean
  /** The view of a run, as the desktop has it. */
  views: Record<string, { mode: string; phase: string; visible: boolean; bounds: DOMRectReadOnly }>
  /** The runs whose own window is open and can type. A reload of the page leaves them open. */
  driving: string[]
  /** How the next views come up: "live", or a phase they fail with. */
  next: string
  phase(id: string, phase: string, extra?: Record<string, unknown>): void
  /** The person signed in or out. */
  signed(authenticated: boolean): void
}
export type CloudWindow = Window & { __cloud: FakeCloud }

const PROMPT = "Reproduce the Windows packaging limit on a clean machine and tell me which step runs out of room."
const ANSWER = "I’ll move this to the cloud computer, run the packaging dry run there and watch the disk."

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())

type Install = Required<Pick<CloudOptions, "runs" | "refuse">> &
  Pick<CloudOptions, "pane" | "overnight" | "account" | "kept" | "morning">

/** Runs in the page. */
function fakeHosted(options: Install) {
  const listeners = new Set<(state: unknown) => void>()
  const accounts = new Set<(status: unknown) => void>()
  const answers = (kind: string) => cloud.refuse[kind] && { ok: false, ...cloud.refuse[kind] }
  const cloud: FakeCloud = {
    calls: [],
    runs: options.runs,
    refuse: options.refuse,
    waits: [],
    deaf: false,
    views: {},
    driving: [],
    next: "live",
    phase(id, phase, extra) {
      const view = cloud.views[id]
      if (!view) return
      view.phase = phase
      draw(id)
      listeners.forEach((listener) => listener({ id, mode: view.mode, phase, ...extra }))
    },
    signed: (authenticated) => accounts.forEach((listener) => listener({ authenticated })),
  }
  const turn = async (kind: string) => {
    while (cloud.waits.includes(kind)) await new Promise((go) => setTimeout(go, 20))
  }
  const pictures = new Map<string, HTMLElement>()
  // The native view: over everything in the page and no part of it.
  const draw = (id: string) => {
    const view = cloud.views[id]
    const shown = view?.visible && view.phase === "live"
    if (!shown) return void pictures.get(id)?.remove()
    const picture = pictures.get(id) ?? document.createElement("div")
    pictures.set(id, picture)
    picture.dataset.nativeView = view.mode
    picture.textContent = ""
    Object.assign(picture.style, {
      position: "fixed",
      zIndex: "2147483647",
      // No part of the page: the page finds its own things where it stands.
      pointerEvents: "none",
      left: `${view.bounds.x}px`,
      top: `${view.bounds.y}px`,
      width: `${view.bounds.width}px`,
      height: `${view.bounds.height}px`,
      borderRadius: "8px",
      background: "linear-gradient(160deg,#27232F 0%,#18171C 58%,#1C1722 100%)",
      overflow: "hidden",
    })
    const terminal = document.createElement("pre")
    Object.assign(terminal.style, {
      position: "absolute",
      inset: "13% 5.7% 14.5%",
      margin: "0",
      padding: "34px 12px",
      boxSizing: "border-box",
      borderRadius: "8px",
      border: "1px solid rgba(255,255,255,.1)",
      background: "#0F0E12",
      color: "#A9A7B0",
      font: "11px/18px ui-monospace, Menlo, Consolas, monospace",
    })
    terminal.textContent =
      "~/vector $ pnpm run package:dry -- --target win\n> vector-desktop package:dry\nBuilding the renderer and main process … done\nPacking app.asar … done\nCopying native modules … done\nFree disk space: 3.1 GB of 32 GB\nWriting the Windows installer payload"
    picture.append(terminal)
    if (!picture.isConnected) document.documentElement.append(picture)
  }
  // Dated once: a later read says how much of it is left.
  const takeovers = new Map<string, { since: number; until: number }>()
  const taken = (run: FakeRun) => {
    const known = takeovers.get(run.id) ?? { since: Date.now(), until: Date.now() + run.takeoverMinutes! * 60_000 }
    takeovers.set(run.id, known)
    return known
  }
  const session = (run: FakeRun) => ({
    id: run.id,
    state: run.state,
    ...(run.reason ? { reason: run.reason } : {}),
    computer: 1,
    size: run.size ?? "standard",
    ...(run.title ? { title: run.title } : {}),
    createdAt: Date.now() - 5 * 60_000,
    // Half a minute past four, so the age reads 4m on a running clock too.
    runningAt: Date.now() - 4.5 * 60_000,
    deadline: Date.now() + 3_600_000,
    ...(run.state === "ended" ? { endedAt: Date.now() } : {}),
    ...(run.mode ? { mode: run.mode } : {}),
    ...(run.handoff ? { handoff: run.handoff } : {}),
    ...(run.state === "takeover" && run.takeoverMinutes ? { takeover: taken(run) } : {}),
  })
  const job = (run: string) => ({
    id: `jb_${run.slice(3)}`,
    state: "running",
    prompt: cloud.runs.find((item) => item.id === run)?.title ?? "Job",
    criteria: [],
    size: "standard",
    jobMinutes: 60,
    deliverBy: Date.now() + 3_600_000,
    startAfter: Date.now() - 3_600_000,
    createdAt: Date.now() - 3_600_000,
    session: run,
  })
  const plan = { computers: 1, hours: 20, jobMinutes: 240, diskDays: 7, sizes: ["standard"], browser: true }
  const change = (id: unknown, state: FakeRun["state"], reason?: string) => {
    const run = cloud.runs.find((item) => item.id === id)
    if (!run) return { ok: false, status: 404, message: "That computer is not running." }
    run.state = state
    run.reason = reason
    return { ok: true, body: { session: session(run) } }
  }
  const serve = (input: HostedCall) => {
    const refused = answers(input.kind)
    if (refused) return refused
    if (input.kind === "status")
      return {
        ok: true,
        body: {
          available: true,
          access: "start",
          plan,
          hours: { used: 0.03 },
          sessions: cloud.runs.map(session),
          ...(options.kept ? { kept: options.kept } : {}),
        },
      }
    if (input.kind === "takeover") return change(input.id, "takeover")
    if (input.kind === "release") return change(input.id, "running")
    if (input.kind === "stop" && !cloud.deaf) return change(input.id, "ended", "stopped")
    if (input.kind === "stop") return change(input.id, cloud.runs.find((run) => run.id === input.id)?.state ?? "ended")
    if (input.kind === "start") {
      const run: FakeRun = { id: `hs_${"c".repeat(26)}`, state: "running", title: String(input.title ?? "Job") }
      cloud.runs.unshift(run)
      return { ok: true, body: { session: session(run) } }
    }
    if (input.kind === "estimate") return { ok: true, body: { band: "1–2%" } }
    return { ok: true, body: { available: true, queue: "open", jobs: (options.morning ?? []).map(job) } }
  }
  const hosted = {
    request: async (input: HostedCall) => {
      cloud.calls.push(input)
      const answer = serve(input)
      await turn(input.kind)
      return answer
    },
    liveView: async (input: { id: string; mode: string }) => {
      cloud.calls.push({ kind: "window", ...input })
      await turn("window")
      cloud.driving = cloud.driving.filter((run) => run !== input.id).concat(input.mode === "control" ? [input.id] : [])
      return { ok: true }
    },
    endControl: async (id: string) => {
      if (!cloud.driving.includes(id)) return false
      cloud.calls.push({ kind: "end-control", id })
      cloud.driving = cloud.driving.filter((run) => run !== id)
      return true
    },
    files: async (input: { id: string }) => {
      cloud.calls.push({ kind: "files", ...input })
      await turn("files")
      return answers("files") || { ok: true, ready: true, expiresAt: Date.now() + 24 * 3_600_000 }
    },
    open: async () => ({ ok: true }),
    pane: {
      open: async (input: { id: string; mode: string; bounds: DOMRectReadOnly }) => {
        cloud.calls.push({ kind: "pane", id: input.id, mode: input.mode })
        const visible = cloud.views[input.id]?.visible ?? false
        delete cloud.views[input.id]
        draw(input.id)
        const refused = answers("viewer")
        if (refused) return refused
        cloud.views[input.id] = { mode: input.mode, phase: "connecting", visible, bounds: input.bounds }
        cloud.phase(input.id, "connecting")
        const next = cloud.next
        setTimeout(() => cloud.phase(input.id, next), 30)
        return { ok: true }
      },
      place: (input: { id: string; bounds: DOMRectReadOnly; visible: boolean }) => {
        const view = cloud.views[input.id]
        if (!view) return
        view.bounds = input.bounds
        view.visible = input.visible
        draw(input.id)
      },
      focus: (id: string) => void cloud.calls.push({ kind: "focus", id }),
      close: (id: string) => {
        cloud.calls.push({ kind: "close", id })
        delete cloud.views[id]
        draw(id)
      },
      onChange: (listener: (state: unknown) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
  }
  const entitled = options.account === undefined
  Object.assign(window, {
    __cloud: cloud,
    __hostedPlatform: {
      hosted: options.pane === false ? { ...hosted, pane: undefined } : hosted,
      vectorAccount: {
        status: async () => ({ authenticated: options.account !== "signed-out" }),
        onChange: (listener: (status: unknown) => void) => {
          accounts.add(listener)
          return () => accounts.delete(listener)
        },
        codium: async () =>
          options.account === "signed-out"
            ? { signedIn: false }
            : {
                signedIn: true,
                customer: true,
                listed: ["computer", "overnight"],
                // What every board's ring shows.
                plan: { left: 0.64, renewsAt: Date.parse("2027-12-01T12:00:00.000Z") },
                entitlements: entitled
                  ? {
                      hosted: { computers: 1, hours: 20, jobMin: 240, diskDays: 7, sizes: ["standard"] },
                      ...(options.overnight === false ? {} : { overnight: { jobs: 1 } }),
                    }
                  : {},
              },
      },
    },
  })
}

export async function installCloud(page: Page, options: CloudOptions = {}) {
  await page.addInitScript(fakeHosted, {
    runs: options.runs ?? [{ id: RUN, state: "running", title: CLOUD_TITLE }],
    refuse: options.refuse ?? {},
    pane: options.pane,
    overnight: options.overnight,
    account: options.account,
    kept: options.kept,
    morning: options.morning,
  } satisfies Install)
  await servePlatform(page)
}

/** Gives the web build's platform object what the page has in `window.__hostedPlatform`. */
export const servePlatform = (page: Page) =>
  page.route(/\/src\/entry\.tsx(?:\?|$)/, async (route) => {
    // The dev server closes a connection it did not use for five seconds. One used again in that moment breaks: ask again.
    const response = await route.fetch({ maxRetries: 3 })
    const body = (await response.text()).replace(/const platform(?:: Platform)? = \{/, "$& ...window.__hostedPlatform,")
    if (!body.includes("__hostedPlatform")) throw new Error("entry.tsx no longer declares its platform object")
    return route.fulfill({ response, body })
  })

/** The chat's saved links, newest first. */
export const links = (runs: string[], now: number, input: { server?: string; session?: string } = {}) =>
  JSON.stringify({
    links: runs.map((run, index) => ({
      run,
      server: input.server ?? SERVER,
      session: input.session ?? CLOUD_ID,
      startedAt: now - (index + 5) * 60_000,
    })),
  })

export default function scenario(options: CloudOptions = {}): Scenario {
  const inner = sidebarScenario({ ...options, panels: true, open: "sim" })
  const rename = <T extends { id: string }>(row: T) => {
    const metadata = options.metadata?.[row.id]
    return { ...row, ...(row.id === CLOUD_ID ? { title: CLOUD_TITLE } : {}), ...(metadata ? { metadata } : {}) }
  }
  const sessions = inner.mock.sessions.map(rename)
  const messages = inner.mock.pageMessages
  type Item = { info: { role?: string }; parts: { type: string; text?: string }[] }
  return {
    ...inner,
    mock: {
      ...inner.mock,
      sessions,
      pageMessages: (id, limit, before) => {
        const page = messages(id, limit, before) as { items: Item[] }
        if (id !== CLOUD_ID) return page
        return {
          ...page,
          items: page.items.map((item) => ({
            ...item,
            parts: item.parts.map((part) => ({ ...part, text: item.info.role === "user" ? PROMPT : ANSWER })),
          })),
        }
      },
    },
    storage: {
      ...inner.storage,
      [LINKS_KEY]: links(options.linked ?? (options.runs ?? [{ id: RUN }]).map((run) => run.id), Date.now()),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await installCloud(page, options)
      // sidebar.ts answers the list itself, with the simulator session's title.
      const roots = sessions.filter((row) => !(row as { parentID?: string }).parentID)
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        return json(route, directory ? roots.filter((row) => row.directory === directory) : roots)
      })
    },
  }
}
