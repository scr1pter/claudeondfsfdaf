import { spawn, spawnSync } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync } from "node:fs"
import { createServer, type IncomingMessage, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { connect } from "node:net"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Page } from "@playwright/test"
import {
  composer,
  expect,
  harness,
  type ModelServer,
  newSession,
  openProject,
  questionTakesAnswer,
  sendPrompt,
  waitForReply,
} from "../helpers"

// What the browser-research specs share: a fake web on 127.0.0.1, the desktop app's real browser agent running in
// Electron under a virtual display, a stand-in for the desktop's research browsers, and reads of the engine's own API.
// Playwright's workers run under Node, so every server here is node:http.

const here = path.dirname(fileURLToPath(import.meta.url))
const desktopDir = path.resolve(here, "../../../../desktop")

export type WebHit = { method: string; site: string; path: string; query: string; body: string; agent: string }
export type Web = Awaited<ReturnType<typeof startWeb>>

/**
 * A web of a few sites on one loopback port. A request names its site by its Host (`shop.web.test`), as the agent
 * browser and the engine's research reader send it, or by the first path segment (`/shop/`), as a page on 127.0.0.1
 * is reached. Links are relative, so a page works both ways. Every request is recorded.
 */
export async function startWeb() {
  const hits: WebHit[] = []
  const server = createServer(async (request, response) => {
    const body = await read(request)
    const url = new URL(request.url ?? "/", "http://web")
    const host = (request.headers.host ?? "").replace(/:\d+$/, "").toLowerCase()
    const named = host.endsWith(".web.test") ? host.slice(0, -".web.test".length) : undefined
    const segments = url.pathname.split("/")
    const site = named ?? segments[1] ?? ""
    const at = named ? url.pathname : `/${segments.slice(2).join("/")}`
    hits.push({
      method: request.method ?? "GET",
      site,
      path: at,
      query: url.search,
      body,
      agent: String(request.headers["user-agent"] ?? ""),
    })
    const page = SITES[site]?.(at, url.searchParams)
    response.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" })
    response.end(page ?? "<!doctype html><title>Not found</title><p>Not found</p>")
  })
  const port = await listen(server)
  return {
    port,
    /** The site's address on the external-looking name, which the browser and the research reader map to this port. */
    url: (site: string, at = "/") => `http://${site}.web.test:${port}${at}`,
    /** The site's address on 127.0.0.1, which the browser treats as this computer's. */
    local: (site: string, at = "/") => `http://127.0.0.1:${port}/${site}${at}`,
    hits: () => [...hits],
    /** Forgets the requests so far, so a test counts only its own. */
    reset: () => void hits.splice(0),
    close: () => close(server),
  }
}

const SITES: Record<string, (at: string, query: URLSearchParams) => string | undefined> = {
  shop: (at, query) => {
    if (at === "/")
      return html(
        "Shop",
        `<main><h1>Widget shop</h1><p>The best widgets in town.</p>
        <form action="search" method="get"><input id="q" name="q" placeholder="Search widgets"></form>
        <p><a id="about" href="about">About the shop</a> <a id="signin" href="login">Sign in</a></p>
        <form action="order" method="post"><input type="hidden" name="item" value="widget"><button id="buy" type="submit">Buy now</button></form></main>`,
      )
    if (at === "/search")
      return html(
        "Search",
        `<main><h1>Results for ${escape(query.get("q") ?? "")}</h1><p>3 blue widgets in stock.</p></main>`,
      )
    if (at === "/about") return html("About", "<main><h1>About the shop</h1><p>Family run since 1999.</p></main>")
    if (at === "/login")
      return html(
        "Sign in",
        `<main><h1>Sign in</h1><form action="session" method="post">
        <input id="user" name="user" placeholder="User name"><input id="pw" name="pw" type="password" placeholder="Password">
        <button id="go" type="submit">Continue</button></form></main>`,
      )
    if (at === "/order")
      return html("Order placed", "<main><h1>Order placed</h1><p>Order 1001 is on its way.</p></main>")
    if (at === "/after") return html("Signed in", "<main><h1>Welcome back</h1><p>Your account page.</p></main>")
    if (at === "/session") return html("Signed in", "<main><h1>Signed in</h1></main>")
    if (at === "/authorize")
      return html(
        "Authorize",
        `<div id="cookie-banner"><p>We use cookies.</p><button id="cookies" type="button">Accept all</button></div>
        <main><h1>Widget Sync wants to reach your account</h1>
        <form action="granted" method="post"><button id="allow" type="button" onclick="this.form.submit()">Allow</button></form></main>`,
      )
    if (at === "/granted") return html("Granted", "<main><h1>Access granted</h1></main>")
    if (at === "/comments")
      return html(
        "Comments",
        `<main><h1>Reviews</h1><form action="comment" method="post">
        <input type="hidden" name="text" value="Great widgets"><button id="post" type="button" onclick="this.form.submit()">Post comment</button></form></main>`,
      )
    if (at === "/comment") return html("Posted", "<main><h1>Your comment is up</h1></main>")
  },
  article: (at) => {
    if (at !== "/") return
    return html(
      "How heat pumps cut heating bills in cold climates",
      [
        "<article><h1>How heat pumps cut heating bills in cold climates</h1>",
        "<p>By Mara Lindqvist, 14 March 2026</p>",
        "<p>The study followed 412 homes through two winters. Homes that replaced an oil boiler with an air-source heat pump used 61 percent less delivered energy for heating, measured at the meter.</p>",
        "<h2>What the meters showed</h2>",
        "<p>The seasonal coefficient of performance averaged 2.9 across the sample, and stayed above 2.0 on days when the outdoor temperature fell below minus 15 degrees Celsius.</p>",
        "<p>Median annual saving: 640 euros per home. Homes with poor insulation saved less, about 31 percent.</p>",
        "<h2>Method</h2>",
        "<p>Readings came from smart meters every fifteen minutes, and each home's bills were checked against the meter readings at the end of every month of the two heating seasons.</p></article>",
      ].join("\n"),
    )
  },
  journal: (at) => {
    if (at !== "/heat-pumps") return
    return html(
      "Nordic field trials of heat pumps",
      [
        "<article><h1>Nordic field trials of heat pumps</h1>",
        "<p>Published by the Nordic Energy Journal, 2 February 2026</p>",
        "<p>Across 9 Nordic field trials, heating bills fell by between 30 and 45 percent after the switch to a heat pump. The largest savings came in homes that had heated with direct electric radiators.</p>",
        "<h2>Why the savings varied</h2>",
        "<p>Older houses with thin walls needed larger units, and their owners saved less than owners of houses built after 1990. Ground-source systems saved more than air-source systems in the coldest regions.</p>",
        "<p>The trials ran for three winters and covered 1,180 homes in Norway, Sweden and Finland.</p></article>",
      ].join("\n"),
    )
  },
}

function html(title: string, body: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`
}

function escape(value: string) {
  return value.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`)
}

export type Desktop = Awaited<ReturnType<typeof startDesktop>>

/**
 * The desktop app's browser bridge and agent browser in a real Electron under xvfb-run, its HOME and every file it
 * writes inside the run's temporary folder. Its output goes to the harness's log folder.
 */
export async function startDesktop() {
  const dir = path.join(harness().root, "tmp", "browser-research")
  const home = path.join(dir, "home")
  mkdirSync(home, { recursive: true })
  const bundle = path.join(dir, "desktop.mjs")
  if (!existsSync(bundle)) {
    const built = spawnSync(
      "bun",
      [
        "build",
        path.join(here, "desktop-entry.ts"),
        "--target=node",
        "--format=esm",
        "--external",
        "electron",
        "--outfile",
        bundle,
      ],
      { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: home, TMPDIR: dir } },
    )
    if (built.status !== 0) throw new Error(`Bundling the desktop's browser agent failed: ${built.stderr}`)
  }
  const log = path.join(harness().logs, "browser-research-electron.log")
  const child = spawn(
    "xvfb-run",
    [
      "-a",
      "-s",
      "-screen 0 1600x1000x24",
      path.join(desktopDir, "node_modules/electron/dist/electron"),
      "--no-sandbox",
      path.join(here, "desktop-main.mjs"),
    ],
    {
      cwd: dir,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH ?? "",
        HOME: home,
        XDG_CONFIG_HOME: path.join(home, ".config"),
        XDG_CACHE_HOME: path.join(home, ".cache"),
        XDG_DATA_HOME: path.join(home, ".local/share"),
        TMPDIR: dir,
        BR_DESKTOP_BUNDLE: bundle,
        ELECTRON_DISABLE_SECURITY_WARNINGS: "1",
      },
    },
  )
  const ready = new Promise<{ bridge: { url: string; token: string }; control: string }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Electron did not start; see ${log}`)), 60_000)
    const output = { text: "" }
    child.stdout.on("data", (chunk: Buffer) => {
      appendFileSync(log, chunk)
      output.text += chunk.toString()
      const line = output.text.split("\n").find((item) => item.startsWith('{"ready":true'))
      if (!line) return
      clearTimeout(timer)
      resolve(JSON.parse(line))
    })
    child.stderr.on("data", (chunk: Buffer) => appendFileSync(log, chunk))
    child.once("exit", (code) => {
      clearTimeout(timer)
      reject(new Error(`Electron exited with ${code} before it was ready; see ${log}`))
    })
  })
  const started = await ready.catch((error) => {
    kill(child.pid)
    throw error
  })
  const control = async (route: string, body?: unknown) => {
    const response = await fetch(`${started.control}${route}`, {
      method: body === undefined ? "GET" : "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return response.json()
  }
  return {
    bridge: started.bridge,
    /** A command from the Preview of the stand-in window, as the desktop's IPC handler runs it. */
    preview: (input: Record<string, unknown>) => control("/preview", input),
    /** The page events the stand-in window received, from index `since` on. */
    events: (since = 0): Promise<{ contextId: string; url: string; canGoBack: boolean; canGoForward: boolean }[]> =>
      control(`/events?since=${since}`),
    /** The agent browsers' activity the stand-in window was told of, from index `since` on. */
    activity: (
      since = 0,
    ): Promise<{ contextId: string; url: string; title: string; tabs: number; shown: boolean; closed: boolean }[]> =>
      control(`/activity?since=${since}`),
    /** A command from Preview's own tools (picking, errors) in the stand-in window. */
    inspect: (input: Record<string, unknown>) => control("/inspect", input),
    /** What the desktop told those tools, from index `since` on. */
    inspected: (
      since = 0,
    ): Promise<{ contextId: string; type: string; target?: { label: string; width: number; secret: boolean } }[]> =>
      control(`/inspected?since=${since}`),
    /** What Inspect reads of a tab: its console and its requests. */
    logs: (contextId: string, tabId?: string) => control("/logs", { contextId, tabId }),
    /** Developer tools on the page the Preview shows, as the app's own menu opens them. */
    devtools: (open: boolean) => control("/devtools", { open }),
    /** Ends that page's process, as a crash does. */
    crash: () => control("/crash", {}),
    /** The app's look, which its pages are told as the person's own. */
    dark: (on: boolean) => control("/dark", { on }),
    /** Where the view of that page is in the window, and a picture of it as it is drawn. */
    view: (): Promise<{ bounds?: { x: number; y: number; width: number; height: number }; picture?: string }> =>
      control("/view"),
    /** Pointer and key input to the page the Preview shows, as the user's own. */
    input: (events: Record<string, unknown>[]) => control("/input", events),
    /** The value of a script run in the page the Preview shows. */
    page: async <T>(script: string) => ((await control("/page", { script })) as { value: T }).value,
    stop: async () => {
      const exited = new Promise((resolve) => child.once("exit", resolve))
      await control("/quit", {}).catch(() => undefined)
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))])
      kill(child.pid)
    },
  }
}

// The whole group: xvfb-run, its Xvfb and Electron with every helper process it started.
function kill(pid: number | undefined) {
  if (!pid) return
  try {
    process.kill(-pid, "SIGKILL")
  } catch {
    // Already gone.
  }
}

/**
 * A Preview with no page probes the usual dev-server ports on localhost; each that nothing listens on is a console
 * error in the page, which the specs that open a Preview allow.
 */
export const PREVIEW_PROBE_ERRORS = {
  "the Preview probes the dev-server ports nothing listens on":
    /ERR_CONNECTION_REFUSED.*localhost:\d+|localhost:\d+.*ERR_CONNECTION_REFUSED/,
}

export type Preload = Awaited<ReturnType<typeof installPreload>>

/**
 * The desktop's preload, for the Preview: window.api appears once `enable()` runs, as the quality specs' stand-in does,
 * so the app loads as the web build it is until then. runBrowserAgent goes to the desktop's real browser agent in
 * Electron, as the desktop's IPC handler would run it for the app's window; page events come back from Electron's
 * stand-in window. openLink is recorded, never opened.
 */
export async function installPreload(page: Page, desktop: Desktop) {
  await page.exposeFunction("__brPreviewCommand", (input: Record<string, unknown>) => desktop.preview(input))
  await page.exposeFunction("__brPreviewEvents", (since: number) => desktop.events(since))
  await page.exposeFunction("__brActivity", (since: number) => desktop.activity(since))
  await page.exposeFunction("__brInspect", (input: Record<string, unknown>) => desktop.inspect(input))
  await page.exposeFunction("__brInspected", (since: number) => desktop.inspected(since))
  await page.exposeFunction("__brLogs", (contextId: string, tabId?: string) => desktop.logs(contextId, tabId))
  await page.addInitScript(() => {
    type Listener = (event: unknown) => void
    const bridge = window as unknown as {
      __brPreviewCommand: (input: unknown) => Promise<unknown>
      __brPreviewEvents: (since: number) => Promise<unknown[]>
      __brActivity: (since: number) => Promise<unknown[]>
      __brInspect: (input: unknown) => Promise<unknown>
      __brInspected: (since: number) => Promise<unknown[]>
      __brLogs: (contextId: string, tabId?: string) => Promise<unknown>
    }
    const state = {
      on: false,
      seen: 0,
      seenActivity: 0,
      seenInspected: 0,
      inspecting: false,
      listeners: new Set<Listener>(),
      activity: new Set<Listener>(),
      inspected: new Set<Listener>(),
      links: [] as string[],
      commands: [] as unknown[],
    }
    const read = async () => {
      if (!state.on) return
      const events = await bridge.__brPreviewEvents(state.seen)
      state.seen += events.length
      events.forEach((event) => state.listeners.forEach((listener) => listener(event)))
      const activity = await bridge.__brActivity(state.seenActivity)
      state.seenActivity += activity.length
      activity.forEach((event) => state.activity.forEach((listener) => listener(event)))
    }
    // One at a time, so no event is told twice.
    const line = { last: Promise.resolve(), waiting: 0 }
    const poll = () => {
      line.waiting++
      line.last = line.last
        .then(read)
        .catch(() => undefined)
        .finally(() => line.waiting--)
      return line.last
    }
    // One at a time too: a pick told twice would be added to the message twice.
    const pollInspected = async () => {
      if (!state.on || state.inspecting) return
      state.inspecting = true
      const inspected = await bridge.__brInspected(state.seenInspected).catch(() => [])
      state.seenInspected += inspected.length
      state.inspecting = false
      inspected.forEach((event) => state.inspected.forEach((listener) => listener(event)))
    }
    // The desktop's IPC delivers page events at once; polling often keeps this stand-in close to that.
    setInterval(() => (line.waiting ? undefined : void poll()), 50)
    setInterval(() => void pollInspected(), 50)
    const api = {
      runBrowserAgent: (input: unknown) => {
        state.commands.push(JSON.parse(JSON.stringify(input)))
        // The desktop sends a page's events before the answer to the command that made them.
        return bridge.__brPreviewCommand(input).then((report) => poll().then(() => report))
      },
      onBrowserAgentPageEvent: (listener: Listener) => {
        state.listeners.add(listener)
        return () => state.listeners.delete(listener)
      },
      onBrowserAgentActivity: (listener: Listener) => {
        state.activity.add(listener)
        return () => state.activity.delete(listener)
      },
      previewInspect: (input: unknown) => bridge.__brInspect(input),
      onPreviewInspect: (listener: Listener) => {
        state.inspected.add(listener)
        return () => state.inspected.delete(listener)
      },
      readBrowserAgentLogs: (contextId: string, tabId?: string) => bridge.__brLogs(contextId, tabId),
      onZoomFactorChanged: () => () => undefined,
      openLink: (url: string) => {
        state.links.push(url)
      },
    }
    Object.defineProperty(window, "__brDesktop", { value: state })
    // The browser activity indicator subscribes once, as the session page mounts: it sees the preload from the start,
    // as the desktop's window does, and hears nothing until enable(). Everywhere else window.api stays absent until
    // then (agents-b/support.ts picks modules by their stack the same way).
    Object.defineProperty(window, "api", {
      configurable: true,
      get: () => (state.on || (new Error().stack ?? "").includes("browser-activity.tsx") ? api : undefined),
    })
  })
  const read = <T>(key: "links" | "commands") =>
    page.evaluate(
      (name) => (window as unknown as { __brDesktop: Record<string, unknown> }).__brDesktop[name],
      key,
    ) as Promise<T>
  return {
    enable: async () => {
      // Events from before now belong to earlier tests' browsers.
      const seen = [
        (await desktop.events()).length,
        (await desktop.activity()).length,
        (await desktop.inspected()).length,
      ]
      await page.evaluate((count) => {
        const state = (
          window as unknown as {
            __brDesktop: { on: boolean; seen: number; seenActivity: number; seenInspected: number }
          }
        ).__brDesktop
        state.seen = count[0]
        state.seenActivity = count[1]
        state.seenInspected = count[2]
        state.on = true
      }, seen)
    },
    links: () => read<string[]>("links"),
    commands: () => read<{ command?: string; url?: string; contextId?: string }[]>("commands"),
  }
}

/** Opens the Preview beside the session as a user does, from the composer's /browser command. */
export async function openPreview(page: Page) {
  await composer(page).click()
  await page.keyboard.type("/browser")
  // The /browser command ("Toggle Browser", use-session-commands.tsx vector.preview.open).
  await page.locator('[data-slash-id="vector.preview.open"]').click()
  await expect(page.getByText("Browser opened").first()).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Browser address" })).toBeVisible()
}

/**
 * A new session in the default project with the Preview open beside it: a first exchange makes the session, then the
 * desktop's preload comes up and /browser opens the Preview, which attaches the session's browser. With `at`, the user
 * then opens that address in the Preview, so the agent's browser shows in the Preview before the agent acts.
 */
export async function sessionWithPreview(page: Page, model: ModelServer, preload: Preload, at?: string) {
  await model.text("Ready.")
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Get ready")
  await waitForReply(page, "Ready.")
  const sessionID = await openSessionID(page)
  await preload.enable()
  await openPreview(page)
  const commands = async () =>
    (await preload.commands()).filter((item) => item.contextId === sessionID).map((item) => item.command)
  await expect.poll(commands).toContain("attach")
  if (!at) return sessionID
  const address = page.getByRole("textbox", { name: "Browser address" })
  await address.fill(at)
  await address.press("Enter")
  await expect(address).toHaveValue(at)
  // The Preview has measured where the page shows, so the agent's browser is in the Preview, not the hidden window.
  await expect.poll(commands).toContain("setBounds")
  return sessionID
}

export type ResearchCall = { path: string; body: Record<string, unknown> }
export type ResearchBridge = Awaited<ReturnType<typeof startResearchBridge>>

/**
 * A stand-in for the desktop's research browsers (POST /research of its browser bridge): its research.search answers
 * with the fake web's two heat pump pages, as the desktop does once it read a results page, and every other research
 * command as an open, empty research browser. Its visible browser (POST /command) answers as an empty page. The
 * engine reads the pages themselves over HTTP, from the fake web.
 */
export async function startResearchBridge(web: Web) {
  const token = `bridge-${crypto.randomUUID()}`
  const calls: ResearchCall[] = []
  const server = createServer(async (request, response) => {
    response.setHeader("content-type", "application/json")
    if (request.headers.authorization !== `Bearer ${token}`) {
      response.statusCode = 401
      response.end(JSON.stringify({ error: "Unauthorized" }))
      return
    }
    const body = JSON.parse((await read(request)) || "{}")
    const at = request.url ?? ""
    calls.push({ path: at, body })
    if (at !== "/research") {
      response.end(JSON.stringify(visible()))
      return
    }
    response.end(JSON.stringify(body.command === "research.search" ? searched(web) : researchBrowser()))
  })
  const port = await listen(server)
  return {
    url: `http://127.0.0.1:${port}`,
    token,
    calls: () => [...calls],
    searches: () => calls.filter((call) => call.path === "/research" && call.body.command === "research.search"),
    close: () => close(server),
  }
}

function researchBrowser(input: Record<string, unknown> = {}) {
  return {
    ok: true,
    generation: "desktop-copy-1",
    label: "Research lead",
    url: "",
    address: "",
    title: "",
    joined: [],
    refused: [],
    ...input,
  }
}

function searched(web: Web) {
  return researchBrowser({
    search: {
      engine: "google",
      results: [
        {
          url: web.url("article"),
          title: "How heat pumps cut heating bills in cold climates",
          snippet: "A field study of air-source heat pumps in 412 homes.",
        },
        {
          url: web.url("journal", "/heat-pumps"),
          title: "Nordic field trials of heat pumps",
          snippet: "Heating bills fell by between 30 and 45 percent.",
        },
      ],
      tried: [],
    },
  })
}

function visible() {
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
    checkedAt: new Date(0).toISOString(),
    viewport: { x: 0, y: 0, width: 0, height: 0 },
    screenshotDataUrl: "",
    console: [],
    pageErrors: [],
    networkErrors: [],
    actions: [],
    interactives: [],
    inputs: [],
    browserStatus: "running",
  }
}

/** The session the page shows, from its route: /<directory>/session/<id>. */
export async function openSessionID(page: Page) {
  await expect(page).toHaveURL(/\/session\/ses_[A-Za-z0-9]+/)
  return new URL(page.url()).pathname.match(/\/session\/(ses_[A-Za-z0-9]+)/)![1]
}

/** GETs an engine route and returns its JSON. A route of one folder names it with `directory`. */
export async function engineJSON<T = unknown>(route: string, query: Record<string, string> = {}): Promise<T> {
  const url = new URL(route, harness().engine)
  Object.entries(query).forEach(([key, value]) => url.searchParams.set(key, value))
  const response = await fetch(url)
  if (!response.ok) throw new Error(`engine GET ${route}: ${response.status} ${await response.text()}`)
  return response.json() as Promise<T>
}

export type ToolPart = {
  id: string
  type: string
  tool?: string
  text?: string
  mime?: string
  url?: string
  attachments?: { mime?: string; url?: string }[]
  metadata?: Record<string, unknown>
  state?: {
    status: string
    input?: Record<string, unknown>
    output?: string
    error?: string
    title?: string
    metadata?: Record<string, unknown>
    attachments?: { mime?: string; url?: string; filename?: string }[]
  }
}

/** The session's parts, every message's in order. */
export async function sessionParts(sessionID: string) {
  const messages = await engineJSON<{ info: { id: string; role: string }; parts: ToolPart[] }[]>(
    `/session/${sessionID}/message`,
  )
  return messages.flatMap((message) => message.parts)
}

/** The completed or failed calls of one tool in the session, in order. */
export async function toolCalls(sessionID: string, tool: string) {
  return (await sessionParts(sessionID)).filter((part) => part.type === "tool" && part.tool === tool)
}

/** The permission dock above the composer, while it asks about something matching `pattern`. */
export function permissionDock(page: Page, pattern: string | RegExp) {
  return page
    .locator('[data-component="dock-prompt"][data-kind="permission"]')
    .filter({ has: page.locator('[data-slot="permission-patterns"]').filter({ hasText: pattern }) })
}

/**
 * The question about `pattern`, in either design. The new one asks to open a site in a sentence of its own, which names
 * the site and nothing else.
 */
function askedAbout(page: Page, pattern: string) {
  const exactly = new RegExp(`^\\s*${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`)
  const sentence = page.locator('[data-slot="permission-open"] strong').filter({ hasText: exactly })
  return permissionDock(page, exactly).or(
    page.locator('[data-component="dock-prompt"][data-kind="permission"]').filter({ has: sentence }),
  )
}

export type Ask = {
  id: string
  sessionID: string
  permission: string
  patterns: string[]
  metadata: Record<string, unknown>
}

/**
 * Waits for the ask whose only pattern is `pattern`, in the dock and among the engine's pending asks of `directory`,
 * answers it from the dock, and waits until it is gone. Returns the engine's ask.
 */
export async function answerAsk(page: Page, directory: string, pattern: string, answer: "once" | "deny") {
  const dock = askedAbout(page, pattern)
  await expect(dock).toBeVisible()
  const pending = await engineJSON<Ask[]>("/permission", { directory })
  const ask = pending.find((item) => item.patterns.length === 1 && item.patterns[0] === pattern)
  expect(ask, `the engine's pending ask for ${pattern}`).toBeDefined()
  await questionTakesAnswer(page)
  await dock.getByRole("button", { name: answer === "once" ? "Allow once" : "Deny", exact: true }).click()
  await expect
    .poll(async () => (await engineJSON<Ask[]>("/permission", { directory })).some((item) => item.id === ask!.id))
    .toBe(false)
  return ask!
}

/** Waits for the engine to ask `permission` in `directory`, then answers that ask from its dock. Returns the ask. */
export async function answerAskOf(page: Page, directory: string, permission: string, answer: "once" | "deny") {
  await expect
    .poll(
      async () =>
        (await engineJSON<Ask[]>("/permission", { directory })).some((item) => item.permission === permission),
      {
        message: `the engine asks ${permission}`,
        timeout: 60_000,
      },
    )
    .toBe(true)
  const ask = (await engineJSON<Ask[]>("/permission", { directory })).find((item) => item.permission === permission)!
  return answerAsk(page, directory, ask.patterns[0], answer)
}

export const QUESTION = "How much do heat pumps cut heating bills in cold climates?"
export const SUBQUESTIONS = ["What did field studies measure?", "How large were the savings?"]
export const PROMPT = "Research how much heat pumps cut heating bills in cold climates."
export const QUOTE_1 = "The study followed 412 homes through two winters."
export const QUOTE_2 =
  "Across 9 Nordic field trials, heating bills fell by between 30 and 45 percent after the switch to a heat pump."

/** The research lead's provider turns after an approved plan: search, read both pages, two notes, the report. */
export function researchTurns(web: Web, subquestions: readonly string[], match?: string) {
  const call = (name: string, input: Record<string, unknown>) => ({
    tools: [{ name, input }],
    ...(match ? { match } : {}),
  })
  return [
    call("research_search", { query: "heat pump heating bills cold climate field study" }),
    call("research_read", { url: web.url("article") }),
    call("research_read", { url: web.url("journal", "/heat-pumps") }),
    call("research_note", { subquestion: subquestions[0], claim: QUOTE_1, source: "S1", quote: QUOTE_1 }),
    call("research_note", {
      subquestion: subquestions[1],
      claim: "Heating bills fell by between 30 and 45 percent in 9 Nordic field trials.",
      source: "S2",
      quote: QUOTE_2,
    }),
    call("research_report", {
      title: "Heat pump savings in cold climates",
      answer: "Field trials found heating bills fell by 30 to 45 percent [N2]; one study followed 412 homes [N1].",
      sections: [
        {
          heading: "What the studies measured",
          body: "One study followed 412 homes through two winters [N1].",
          subquestion: subquestions[0],
        },
        {
          heading: "How large the savings were",
          body: "Bills fell by 30 to 45 percent [N2].",
          subquestion: subquestions[1],
        },
      ],
      open_questions: ["How much less do poorly insulated homes save?"],
    }),
  ]
}

export type ResearchDetail = {
  run: {
    id: string
    session_id: string
    question: string
    depth: string
    scope: string
    status: string
    searches: number
    plan?: { subquestions: string[]; format?: string; depth?: string }
  }
  sources: { id: string; url: string; title: string; status: string }[]
  notes: { id: string; source: string; claim: string; quote: string; support?: string; verdict?: string }[]
  report?: string
}

/** The research runs of `directory`, newest first. */
export async function researchRuns(directory: string) {
  return (
    await engineJSON<{ runs: { run: ResearchDetail["run"]; sources: number; notes: number }[] }>("/memory/research", {
      directory,
    })
  ).runs.map((item) => item.run)
}

export function researchDetail(directory: string, runID: string) {
  return engineJSON<ResearchDetail>(`/memory/research/${runID}`, { directory })
}

/** Picks a mode from the composer's mode menu, the Speed chip's in the new design, as a user does. */
export async function pickMode(page: Page, label: string) {
  await page.locator('[data-action="prompt-execution-mode"]').filter({ visible: true }).first().click()
  // Buttons in today's menu, radio rows in the new design's.
  const row = page
    .locator('[data-component="prompt-mode-menu"]')
    .getByRole("button", { name: new RegExp(`^${label}`) })
    .or(page.getByRole("menuitemradio", { name: new RegExp(`^${label}`) }))
  await row.click()
  // The menu has closed: another one has rows of these names too.
  await expect(row).toHaveCount(0)
}

/** Types into the composer, whatever its placeholder, sends with Enter and waits for the message in the transcript. */
export async function sendResearch(page: Page, text: string) {
  await page.locator('[data-component="prompt-input"]').filter({ visible: true }).first().click()
  await page.keyboard.type(text)
  await page.keyboard.press("Enter")
  await expect(
    page
      .getByRole("region", { name: "scrollable content" })
      .locator('[data-component="user-message"]')
      .filter({ hasText: text })
      .last(),
  ).toBeVisible()
}

/** Whether something listens on 127.0.0.1:`port`. */
export function listening(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect({ host: "127.0.0.1", port })
    socket.once("connect", () => {
      socket.destroy()
      resolve(true)
    })
    socket.once("error", () => resolve(false))
  })
}

function read(request: IncomingMessage) {
  return new Promise<string>((resolve) => {
    const chunks: Buffer[] = []
    request.on("data", (chunk: Buffer) => chunks.push(chunk))
    request.on("end", () => resolve(Buffer.concat(chunks).toString()))
  })
}

async function listen(server: Server, port = 0, host = "127.0.0.1") {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, host, () => resolve())
  })
  return (server.address() as AddressInfo).port
}

function close(server: Server) {
  server.closeAllConnections()
  return new Promise<void>((resolve) => server.close(() => resolve()))
}

/** A server of the specs' own on `port` and `host`, answering each request with `answer`. */
export async function serve(
  port: number,
  host: string,
  answer: (path: string, agent: string) => string,
  status: (path: string) => number = () => 200,
) {
  const hits: { path: string; agent: string }[] = []
  const server = createServer((request, response) => {
    const agent = String(request.headers["user-agent"] ?? "")
    hits.push({ path: request.url ?? "/", agent })
    response.writeHead(status(request.url ?? "/"), {
      "content-type": "text/html; charset=utf-8",
      "access-control-allow-origin": "*",
    })
    response.end(answer(request.url ?? "/", agent))
  })
  await listen(server, port, host)
  return { hits: () => [...hits], close: () => close(server) }
}
