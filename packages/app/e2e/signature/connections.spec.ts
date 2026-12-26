// The Connected tools screen in the Signature shell (U31A): the table, its filters, the review settings, and the MCP and
// Plugins dialogs with today's requests behind them. The engine is a stand-in: nothing signs in, no server starts, and
// the one key typed here is made up.
// Run: bunx playwright test e2e/signature/connections.spec.ts (CI only).
import { expect, test, type Locator, type Page, type Route } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { WORKFLOW_EVENT } from "../../src/features/background-tasks/workflow-model"
import { reviewRun } from "../../src/features/connect/test-fixture"
import { installScenario, projects } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/connections"
import { connections } from "../tools/signature-states/Connections"
import { installDoorFixtures } from "./doors-fixture"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"
const SAMPLE_KEY = "vector.signature.sample.v1"
const KEY = "not-a-real-key-123"

type Setup = {
  /** The address to open; without it the screen opens from the session, through the More menu. */
  path?: string
  sidebar?: number
  size?: { width: number; height: number }
  local?: boolean
  connections?: boolean
  /** The dev sample's word that the connected workspace is on; false leaves it to the engine. */
  sample?: boolean
  /** The engine's reviews of this repository. */
  runs?: unknown[]
  /** Nothing works, so saving a review setting asks nothing. */
  idle?: boolean
  /** Today's real plugin catalog in place of the board's. */
  catalog?: boolean
  repository?: boolean
  /** More servers than the board's, by name. */
  servers?: Record<string, { status: string; error?: string; config: Record<string, unknown> }>
  /** Runs last before the page loads: its routes come first. */
  before?: () => Promise<unknown>
  /** Questions a session waits with. */
  questions?: unknown[]
  /** Permissions sessions wait for. */
  permissions?: unknown[]
  /** The saved review settings. */
  review?: Record<string, unknown>
  /** An engine on another computer, which has nothing but its folders. */
  other?: string
  storage?: Record<string, string>
}

async function open(page: Page, input: Setup = {}) {
  const setup = scenario({ local: input.local, connections: input.connections })
  if (input.idle) setup.mock.sessionStatus = {}
  const events: unknown[] = []
  setup.mock.events = () => events.splice(0)
  const emit = (payload: object, directory = "global") => void events.push({ directory, payload })
  /** The engine starts again, as it does after every saved setting, and says so. */
  const restart = () => emit({ type: "global.disposed", properties: {} })
  const flags = { current: setup.mock.capabilities as object }
  setup.mock.capabilities = () => flags.current as Record<string, unknown>
  setup.mock.questions = input.questions ?? []
  if (input.permissions) setup.mock.permissions = input.permissions
  if (input.review) {
    const config = setup.mock.globalConfig as { connect: { review: object } }
    setup.mock.globalConfig = { ...config, connect: { review: { ...config.connect.review, ...input.review } } }
  }
  for (const [name, server] of Object.entries(input.servers ?? {})) {
    const config = setup.mock.directoryConfig as { mcp: Record<string, unknown> }
    config.mcp = { ...config.mcp, [name]: server.config }
    setup.mock.mcpStatus = {
      ...(setup.mock.mcpStatus as object),
      [name]: { status: server.status, error: server.error },
    }
  }
  await page.setViewportSize(input.size ?? { width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  if (input.other)
    await page.route(`${input.other}/**`, (route) => {
      const answers: Record<string, unknown> = {
        "/global/health": { healthy: true, version: "2.0.0" },
        "/provider": { all: [], connected: [], default: {} },
        "/path": { directory: "/srv/packaging", worktree: "/srv/packaging", home: "/srv", state: "", config: "" },
      }
      const path = new URL(route.request().url()).pathname
      return route.fulfill({
        json: answers[path] ?? (/(config|status)$/.test(path) ? {} : []),
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "*, authorization, x-vector-directory",
        },
      })
    })
  const mcp = await fakeServers(page, structuredClone(setup.mock.mcpStatus) as Record<string, { status: string }>)
  if (input.runs)
    await page.route(/\/experimental\/connect\/runs(?:\/[^?]*)?(?:\?|$)/, (route) => {
      if (route.request().method() !== "GET") return route.fallback()
      const id = new URL(route.request().url()).pathname.split("/runs/")[1]
      const body = id ? input.runs!.find((run) => (run as { id: string }).id === id) : input.runs
      return route.fulfill({ json: body, headers: { "access-control-allow-origin": "*" } })
    })
  const saved: unknown[] = []
  page.on("request", (request) => {
    if (request.method() !== "PATCH" || new URL(request.url()).pathname !== "/global/config") return
    saved.push(request.postDataJSON())
    restart()
  })
  await seedSignature(page, {
    settings: { appearance: { reduceAnimations: true } },
    storage: {
      ...setup.storage,
      ...(input.other
        ? {
            "vector.global.dat:server": JSON.stringify({
              ...JSON.parse(setup.storage!["vector.global.dat:server"]!),
              list: [{ type: "http", displayName: "build-box", http: { url: input.other } }],
            }),
          }
        : {}),
      ...input.storage,
      ...(input.repository === false
        ? { "vector.global.dat:server": JSON.stringify({ projects: { local: [] }, lastProject: {} }) }
        : {}),
      [SAMPLE_KEY]: JSON.stringify({
        more: input.sample === false ? undefined : { connected: true },
        connections: input.catalog ? { ...connections, plugins: undefined, available: undefined } : connections,
      }),
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }),
    },
  })
  await input.before?.()
  await page.goto(input.path ?? setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  return { mcp, saved, setup, flags, emit, restart }
}

/** The engine's MCP routes, with a memory. */
async function fakeServers(page: Page, state: Record<string, { status: string }>) {
  const calls: { call: string; body?: unknown }[] = []
  const json = (route: Route, body: unknown) =>
    route.fulfill({ json: body, headers: { "access-control-allow-origin": "*" } })
  await page.route(/\/mcp(?:\/[^?]*)?(?:\?|$)/, (route) => {
    const request = route.request()
    if (!["fetch", "xhr"].includes(request.resourceType()) || request.method() === "OPTIONS") return route.fallback()
    const path = new URL(request.url()).pathname
    if (request.method() === "GET") return path === "/mcp" ? json(route, state) : route.fallback()
    const [, , name = "", ...rest] = path.split("/")
    calls.push({ call: [request.method(), name, ...rest].filter(Boolean).join(" "), body: request.postDataJSON() })
    if (request.method() === "DELETE") delete state[name]
    if (rest[0] === "connect") state[name] = { status: "connected" }
    if (rest[0] === "disconnect") state[name] = { status: "disabled" }
    if (rest.join("/") === "auth/authenticate") {
      state[name] = { status: "connected" }
      return json(route, state[name])
    }
    if (path === "/mcp") {
      state[(request.postDataJSON() as { name: string }).name] = { status: "connected" }
      return json(route, state)
    }
    return json(route, true)
  })
  return calls
}

const screen = (page: Page) => page.locator('[data-vxs-connections="screen"]')
const tool = (page: Page, id: string) => screen(page).locator(`[data-tool="${id}"]`)
const head = (page: Page, id: string) => tool(page, id).locator('button[data-cell="tool"]')
/** The drawn switch, 2 px over its edge: it takes a press on 24 px, as every control does. */
const flip = (row: Locator) => row.locator('[data-slot="control"]').click({ position: { x: 16, y: -2 } })
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true })
/** Opens a row of the sidebar's More menu. */
const fromMore = async (page: Page, name: RegExp | string) => {
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "More", exact: true }).click()
  await page.getByRole("menuitem", { name }).click()
}
/** The dialog has the focus, so what is typed next is for it and not for the menu it was opened from. */
const holds = (box: Locator) =>
  expect.poll(() => box.evaluate((element) => element.contains(document.activeElement)).catch(() => false)).toBe(true)
/** A review of the Warn session with one finding. */
const warnReview = (patch: object = {}) => {
  const fixture = reviewRun()
  return {
    ...fixture,
    request: { ...fixture.request, directory: "/Users/you/vector", requester: { kind: "user", sessionID: "ses_warn" } },
    ...patch,
  }
}
/** What is sent to a session's agent. */
const messages = (page: Page) => {
  const sent: string[] = []
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /\/session\/[^/]+\/(message|prompt_async)$/.test(new URL(request.url()).pathname)
    )
      sent.push(JSON.stringify(request.postDataJSON()))
  })
  return sent
}

test("Help pressed the moment the page is there keeps the focus", async ({ page }) => {
  // In the page itself, so it comes before the page has settled on every machine.
  await page.addInitScript(() => {
    const watch = new MutationObserver(() => {
      const help = document.querySelector<HTMLElement>('[data-vector-nav-footer] button[aria-label="Help"]')
      if (!help || !document.querySelector('[data-vxs-connections="scroll"]')) return
      watch.disconnect()
      help.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 2 }))
      help.focus()
      document.documentElement.dataset.pressed = ""
    })
    watch.observe(document, { childList: true, subtree: true })
  })
  await open(page)
  await fromMore(page, /^Connected tools/)
  await expect(page.locator("html[data-pressed]")).toBeAttached()
  await expect(page.locator("[data-vector-nav-footer]").getByRole("button", { name: "Help" })).toBeFocused()
})

test("opens from More, filters by place and by text, and Escape clears the text before it leaves", async ({ page }) => {
  await open(page)
  await fromMore(page, /^Connected tools/)
  await expect(screen(page).getByRole("heading", { level: 1, name: "Connected tools" })).toBeVisible()
  await expect(screen(page).getByText("vector · 14 tools", { exact: true })).toBeVisible()
  // The menu hands the focus back to its button, and the screen takes it: Tab goes on from here.
  await expect(screen(page).locator('[data-vxs-connections="scroll"]')).toBeFocused()

  const places = screen(page).getByRole("radiogroup", { name: "Where tools run" })
  await places.getByRole("radio", { name: /^All/ }).focus()
  await page.keyboard.press("ArrowLeft")
  await expect(places.getByRole("radio", { name: /^Remote/ })).toBeFocused()
  await expect(places.getByRole("radio", { name: /^Remote/ })).toBeChecked()
  await expect(screen(page).locator("[data-tool]")).toHaveCount(1)
  await expect(tool(page, "mcp:docs")).toBeVisible()
  await page.keyboard.press("Home")
  await expect(screen(page).locator("[data-tool]")).toHaveCount(14)

  const filter = screen(page).getByRole("searchbox", { name: "Filter tools" })
  await filter.fill("hands")
  await expect(tool(page, "hands")).toBeVisible()
  await expect(tool(page, "browser")).toHaveCount(0)
  await filter.fill("nothing has this name")
  await expect(screen(page).getByText("No tools match.")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(filter).toHaveValue("")
  await expect(screen(page).locator("[data-tool]")).toHaveCount(14)
  // Also with the focus somewhere else.
  await filter.fill("hands")
  await head(page, "hands").focus()
  await page.keyboard.press("Escape")
  await expect(filter).toHaveValue("")
  await expect(screen(page).locator("[data-tool]")).toHaveCount(14)
  await page.keyboard.press("Escape")
  await expect(screen(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/session\/ses_warn/)
})

test("with the sidebar hidden the title starts beside Show sidebar, Back and Forward", async ({ page }) => {
  await open(page)
  await fromMore(page, /^Connected tools/)
  await expect(screen(page)).toBeVisible()
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Hide sidebar" }).click()
  const buttons = page.locator('[data-vxs-part="hidden-chrome"]')
  await expect(buttons).toBeVisible()
  const over = (await buttons.boundingBox())!
  const glyph = (await screen(page).locator('[data-vxs-connections="header"] [data-part="glyph"]').boundingBox())!
  expect(glyph.x).toBeGreaterThanOrEqual(over.x + over.width)
})

test("Close goes back to the session however slowly the engine answers", async ({ page }) => {
  await open(page)
  const session = page.url()
  await fromMore(page, /^Connected tools/)
  await expect(screen(page)).toBeVisible()
  const visited: string[] = []
  page.on("framenavigated", (frame) => frame === page.mainFrame() && visited.push(new URL(frame.url()).pathname))
  await page.route(/^http:\/\/127\.0\.0\.1:4096\//, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200))
    await route.fallback()
  })
  await screen(page).getByRole("button", { name: "Close Connected tools" }).click()
  await expect(screen(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('[data-component="prompt-input"]')).toBeVisible()
  await expect(page).toHaveURL(session)
  expect(visited).not.toContain("/")
})

test("a press anywhere on a row opens it, and the pointer finds each cell's tooltip there", async ({ page }) => {
  await open(page, { path: "/place/connections" })
  const over = async (id: string, part: string) => {
    await tool(page, id).locator(part).scrollIntoViewIfNeeded()
    const box = (await tool(page, id).locator(part).boundingBox())!
    await page.mouse.move(box.x + 8, box.y + box.height / 2)
  }
  for (const part of ['[data-part="summary"]', '[data-cell="run"]', '[data-part="chip"]', '[data-cell="state"]']) {
    await over("hands", part)
    const before = await head(page, "hands").getAttribute("aria-expanded")
    await page.mouse.down()
    await page.mouse.up()
    await expect(head(page, "hands")).toHaveAttribute("aria-expanded", before === "true" ? "false" : "true")
  }
  await over("hands", '[data-part="chip"]')
  const tip = await tool(page, "hands").locator('[data-part="chip"]').getAttribute("title")
  expect(tip).toBeTruthy()
  await expect(head(page, "hands")).toHaveAttribute("title", tip!)
  await over("hands", '[data-cell="state"]')
  await expect(head(page, "hands")).toHaveAttribute("title", "")
  // A line that does not fit is there in full, and one that fits has no tooltip.
  await over("vectorscope", '[data-part="name"]')
  await expect(head(page, "vectorscope")).not.toHaveAttribute("title", /./)
  const line = tool(page, "research").locator('[data-part="summary"]')
  await line.evaluate((element) => (element.style.width = "60px"))
  await over("research", '[data-part="summary"]')
  await expect(head(page, "research")).toHaveAttribute("title", (await line.textContent())!)
})

test("a row opens its details with the mouse and the keyboard, one at a time", async ({ page }) => {
  await open(page, { path: "/place/connections" })
  await expect(head(page, "vectorscope")).toHaveAttribute("aria-expanded", "true")
  await tool(page, "hands").click({ position: { x: 320, y: 20 } })
  await expect(head(page, "hands")).toHaveAttribute("aria-expanded", "true")
  await expect(head(page, "vectorscope")).toHaveAttribute("aria-expanded", "false")
  const details = screen(page).getByRole("region", { name: "Vector Hands details" })
  await expect(details).toContainText("Screen Recording: Granted · Accessibility: Granted")
  await expect(head(page, "hands")).toHaveAttribute("aria-controls", (await details.getAttribute("id"))!)
  await head(page, "browser").focus()
  await page.keyboard.press("Enter")
  await expect(head(page, "browser")).toHaveAttribute("aria-expanded", "true")
  await expect(head(page, "browser")).toBeFocused()
  await page.keyboard.press("Space")
  await expect(head(page, "browser")).toHaveAttribute("aria-expanded", "false")
  await expect(details).toHaveCount(0)
})

test("a review setting is saved when picked, and running work is asked about first", async ({ page }) => {
  const app = await open(page, { path: "/place/connections" })
  const after = screen(page).getByRole("button", { name: /^After a run/ })
  const rounds = screen(page).getByRole("button", { name: /^Max rounds/ })
  await expect(rounds).toBeDisabled()
  await after.click()
  const menu = page.getByRole("menu", { name: "After a run" })
  await expect(menu.getByRole("menuitemradio", { name: "Repair" })).toBeDisabled()
  await menu.getByRole("menuitemradio", { name: "Report" }).click()
  // The sample has working sessions, and saving stops their background commands.
  const ask = page.getByRole("alertdialog").filter({ has: page.getByRole("button", { name: "Save anyway" }) })
  await expect(ask.getByRole("button", { name: "Cancel", exact: true })).toBeFocused()
  await ask.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(after).toHaveAccessibleName(/Off/)
  await expect(after).toBeFocused()
  expect(app.saved).toEqual([])

  // The engine starts again and its list is read again, which takes a while: the settings stay, and so does the focus.
  const asked: number[] = []
  await page.route(/\/experimental\/connect(?:\/runs)?(?:\?|$)/, async (route) => {
    asked.push(1)
    await new Promise((resolve) => setTimeout(resolve, 700))
    await route.fallback()
  })
  await page.evaluate(() => {
    const seen = ((window as unknown as { seen: string[] }).seen = [] as string[])
    document.addEventListener("focusin", (event) => {
      const target = event.target as HTMLElement
      seen.push(target.getAttribute("aria-label") ?? target.textContent ?? "")
    })
  })
  await after.click()
  await menu.getByRole("menuitemradio", { name: "Report" }).click()
  await ask.getByRole("button", { name: "Save anyway" }).click()
  await expect(after).toHaveAccessibleName(/Report/)
  await expect(after).toBeFocused()
  await expect.poll(() => asked.length).toBeGreaterThan(1)
  await expect(after).not.toHaveAttribute("aria-disabled")
  await expect(after).toBeFocused()
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).not.toContain("Review my changes")
  await expect(rounds).toBeEnabled()
  expect(app.saved).toEqual([
    { connect: { review: { after_run: "report", before_commit: "offer", max_rounds: 2, max_cost_usd: 2 } } },
  ])
})

test("settings that cannot be read again after a save go, and the focus is on Refresh", async ({ page }) => {
  const app = await open(page, { path: "/place/connections", idle: true })
  const before = screen(page).getByRole("button", { name: /^Before a commit/ })
  await before.focus()
  await page.keyboard.press("Enter")
  await page.route(/\/experimental\/connect(?:\/runs)?(?:\?|$)/, (route) =>
    route.request().method() === "OPTIONS"
      ? route.fallback()
      : route.fulfill({ status: 500, json: { message: "no" }, headers: { "access-control-allow-origin": "*" } }),
  )
  await page.getByRole("menuitemradio", { name: "Run", exact: true }).press("Enter")
  await expect.poll(() => app.saved.length).toBe(1)
  await expect(before).toHaveCount(0)
  await expect(screen(page).getByText(/^Could not load connected tools/)).toBeVisible()
  await expect(screen(page).getByRole("button", { name: "Refresh connected tools" })).toBeFocused()
})

// `connect` is a key that published engines up to 1.99.112 refuse, with the whole settings file: config-skew.test.ts.
for (const [when, directory, type] of [
  ["the engine", "global", "global.disposed"],
  ["the repository", "/Users/you/vector", "server.instance.disposed"],
] as const)
  test(`review settings are never saved once ${when} came back without connected tools`, async ({ page }) => {
    const app = await open(page, { path: "/place/connections" })
    const before = screen(page).getByRole("button", { name: /^Before a commit/ })
    await before.click()
    await page.getByRole("menuitemradio", { name: "Run", exact: true }).click()
    const ask = page.getByRole("alertdialog").filter({ has: page.getByRole("button", { name: "Save anyway" }) })
    await expect(ask).toBeVisible()

    // The question is open and the engine does not have the connected workspace any more.
    app.flags.current = { workflows: true }
    app.emit({ type, properties: { directory } }, directory)
    await expect(screen(page).getByText("Review loops")).toHaveCount(0)
    await ask.getByRole("button", { name: "Save anyway" }).click()
    await expect(ask).toHaveCount(0)
    await expect(tool(page, "browser")).toBeVisible()
    await page.waitForTimeout(500)
    expect(app.saved).toEqual([])
  })

test("a cap typed while the engine starts again is not saved when it comes back without connected tools", async ({
  page,
}) => {
  const app = await open(page, { path: "/place/connections", idle: true, review: { max_cost_usd: 3 } })
  const cap = screen(page).getByRole("textbox", { name: "Review cap in dollars" })
  const release = Promise.withResolvers<void>()
  await cap.fill("5")
  await page.route(/\/experimental\/(connect(?:\/runs)?|capabilities)(?:\?|$)/, async (route) => {
    await release.promise
    await route.fallback()
  })
  app.flags.current = { workflows: true }
  app.restart()
  await expect(cap).toHaveJSProperty("readOnly", true)
  await page.keyboard.press("Tab")
  release.resolve()
  await expect(cap).toHaveCount(0)
  await expect(tool(page, "browser")).toBeVisible()
  await page.waitForTimeout(500)
  expect(app.saved).toEqual([])
})

test("a cap typed while the engine starts again is saved once it is back", async ({ page }) => {
  const app = await open(page, { path: "/place/connections", idle: true, review: { max_cost_usd: 3 } })
  const cap = screen(page).getByRole("textbox", { name: "Review cap in dollars" })
  const before = screen(page).getByRole("button", { name: /^Before a commit/ })
  const release = Promise.withResolvers<void>()
  await cap.fill("5")
  await page.route(/\/experimental\/connect(?:\/runs)?(?:\?|$)/, async (route) => {
    await release.promise
    await route.fallback()
  })
  app.restart()
  await expect(before).toHaveAttribute("aria-disabled", "true")
  await page.keyboard.press("Tab")
  await expect(cap).toHaveValue("5")
  expect(app.saved).toEqual([])
  release.resolve()
  await expect.poll(() => app.saved).toMatchObject([{ connect: { review: { max_cost_usd: 5 } } }])
  await expect(cap).toHaveValue("5")
})

test("with nothing running a pick saves at once, and a refused save puts the old value back", async ({ page }) => {
  const app = await open(page, { path: "/place/connections", idle: true })
  const before = screen(page).getByRole("button", { name: /^Before a commit/ })
  await before.click()
  await page.getByRole("menuitemradio", { name: "Run", exact: true }).click()
  await expect.poll(() => app.saved.length).toBe(1)
  await expect(before).toHaveAccessibleName(/Run/)
  // Nothing can be picked until the save is through.
  await expect(before).not.toHaveAttribute("aria-disabled")

  await page.route(/\/global\/config(?:\?|$)/, (route) =>
    route.request().method() === "PATCH" ? route.fulfill({ status: 500, json: { message: "no" } }) : route.fallback(),
  )
  await before.click()
  await page.getByRole("menuitemradio", { name: "Off", exact: true }).click()
  await expect.poll(() => app.saved.length).toBe(2)
  await expect(before).toHaveAccessibleName(/Run/)
})

test("switches and Authorize do what today's MCP list does", async ({ page }) => {
  const app = await open(page, { path: "/place/connections" })
  await flip(tool(page, "mcp:tickets"))
  await expect(tool(page, "mcp:tickets")).toContainText("Connected")
  await tool(page, "mcp:docs")
    .getByRole("button", { name: /^Authorize/ })
    .focus()
  await page.keyboard.press("Enter")
  await expect(tool(page, "mcp:docs")).toContainText("Connected")
  // Authorize is gone; the switch that took its place has the focus, and what happened is said aloud.
  await expect(tool(page, "mcp:docs").getByRole("switch", { name: "docs" })).toBeFocused()
  await expect(screen(page).getByRole("status").filter({ hasText: "docs: Connected" })).toBeAttached()
  const files = tool(page, "mcp:filesystem").getByRole("switch", { name: "filesystem" })
  await files.focus()
  await page.keyboard.press("Space")
  await expect(tool(page, "mcp:filesystem")).toContainText("Turned off")
  await expect(files).toBeFocused()
  expect(app.mcp.map((item) => item.call)).toEqual([
    "POST tickets connect",
    "POST docs auth authenticate",
    "POST filesystem disconnect",
  ])
})

test("the MCP dialog adds, turns off and removes a server, and gives the focus back", async ({ page }) => {
  const app = await open(page, { path: "/place/connections" })
  const manage = screen(page).getByRole("button", { name: "Manage MCP servers" })
  await manage.click()
  await expect(page).toHaveURL(/\/place\/connections\/mcp$/)
  const mcps = dialog(page, "MCPs")
  await expect(mcps).toContainText("1 of 3 connected")

  await mcps.getByRole("button", { name: "Connect an MCP server" }).click()
  const local = mcps.getByRole("form", { name: "Local MCP command" })
  // With a field missing the browser points at it, and nothing is sent.
  await local.getByRole("button", { name: "Add local server" }).click()
  await expect(local.getByRole("textbox", { name: "Name" })).toBeFocused()
  await local.getByRole("textbox", { name: "Name" }).fill("notes")
  await local.getByRole("button", { name: "Add local server" }).click()
  await expect(local.getByRole("textbox", { name: "Command" })).toBeFocused()
  expect(app.mcp).toEqual([])
  await local.getByRole("textbox", { name: "Command" }).fill('./tools/notes --root "my notes"')
  await local.getByRole("button", { name: "Add local server" }).click()
  await expect(mcps.locator('[data-server="notes"]')).toContainText("Connected")
  const remote = mcps.getByRole("form", { name: "Remote MCP URL" })
  await remote.getByRole("textbox", { name: "Name" }).fill("search")
  await remote.getByRole("textbox", { name: "URL" }).fill("https://mcp.example.com/search")
  // Only a variable's name is taken: a key itself is refused and never sent.
  await remote.getByRole("textbox", { name: /^Bearer token/ }).fill(KEY)
  await remote.getByRole("button", { name: "Add remote server" }).click()
  await expect(page.getByText("Invalid environment variable")).toBeVisible()
  await remote.getByRole("textbox", { name: /^Bearer token/ }).fill("SEARCH_TOKEN")
  await remote.getByRole("button", { name: "Add remote server" }).click()
  await expect(mcps.locator('[data-server="search"]')).toContainText("Connected")

  // A server that waits for a sign-in is on, and its switch turns it off.
  const docs = mcps.locator('[data-server="docs"]')
  await expect(docs.getByRole("switch")).toBeChecked()
  await flip(docs)
  await expect(docs).toContainText("Disabled")
  await mcps.getByRole("searchbox", { name: "Search servers" }).fill("tick")
  await expect(mcps.locator("[data-server]")).toHaveCount(1)
  await mcps.getByRole("button", { name: "Remove tickets" }).click()
  await expect(mcps.getByRole("button", { name: "Remove server?" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(mcps.locator('[data-server="tickets"]')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-dialog="mcp"]'))).toBe(true)

  expect(app.mcp).toMatchObject([
    {
      call: "POST",
      body: {
        name: "notes",
        config: { type: "local", command: ["./tools/notes", "--root", "my notes"], enabled: true },
      },
    },
    {
      call: "POST",
      body: {
        name: "search",
        config: {
          type: "remote",
          url: "https://mcp.example.com/search",
          headers: { Authorization: "Bearer {env:SEARCH_TOKEN}" },
        },
      },
    },
    { call: "POST docs disconnect" },
    { call: "DELETE tickets" },
  ])
  expect(JSON.stringify(app.mcp)).not.toContain(KEY)

  // The first Escape clears the search, the next one closes the dialog.
  await mcps.getByRole("searchbox", { name: "Search servers" }).focus()
  await page.keyboard.press("Escape")
  await expect(mcps.getByRole("searchbox", { name: "Search servers" })).toHaveValue("")
  await page.keyboard.press("Escape")
  await expect(mcps).toHaveCount(0)
  await expect(page).toHaveURL(/\/place\/connections$/)
  await expect(manage).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(screen(page)).toHaveCount(0)
})

test("a plugin's key goes to the vault and is never shown or kept", async ({ page }) => {
  const logged: string[] = []
  page.on("console", (message) => logged.push(message.text()))
  const app = await open(page, { path: "/place/connections", catalog: true })
  const browse = screen(page).getByRole("button", { name: "Browse plugins" })
  await browse.click()
  const plugins = dialog(page, "Plugins")
  // The whole catalog scrolls inside the dialog, between its title and its last line.
  const body = plugins.locator('[data-vxs="dialog-body"]')
  expect(await body.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(1000)
  await expect(plugins.getByText(/^Plugins run as MCP servers/)).toBeInViewport({ ratio: 1 })
  const card = plugins.locator('[data-plugin="github"]')
  await card.getByRole("button", { name: "Connect GitHub" }).click()
  const field = card.locator('input[type="password"]').first()
  await field.fill(KEY)
  await expect(field).toHaveAttribute("type", "password")
  await card.getByRole("button", { name: "Install" }).click()
  await expect(card).toContainText("Connected")
  await expect(card.locator("input:not([role=switch])")).toHaveCount(0)
  const sent = app.mcp.find((item) => item.call === "POST")!.body as {
    config: unknown
    secrets: Record<string, string>
  }
  expect(Object.values(sent.secrets)).toEqual([KEY])
  expect(JSON.stringify(sent.config)).not.toContain(KEY)
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + document.body.innerText)).not.toContain(KEY)
  expect(logged.join("\n")).not.toContain(KEY)

  // Closing with a key typed and not installed forgets it, also where its form is opened again.
  const other = plugins.locator('[data-plugin="heroku"]')
  await other.getByRole("button", { name: "Connect Heroku" }).click()
  await other.locator('input[type="password"]').first().fill(KEY)
  await plugins.getByRole("button", { name: "Close Plugins" }).click()
  await expect(plugins).toHaveCount(0)
  await expect(browse).toBeFocused()
  await browse.click()
  await expect(plugins.locator('input[type="password"]')).toHaveCount(0)
  await other.getByRole("button", { name: "Connect Heroku" }).click()
  await expect(other.locator('input[type="password"]').first()).toHaveValue("")
})

test("what was typed in the MCP dialog and not added is forgotten when it closes", async ({ page }) => {
  await open(page, { path: "/place/connections" })
  await screen(page).getByRole("button", { name: "Manage MCP servers" }).click()
  const mcps = dialog(page, "MCPs")
  await mcps.getByRole("button", { name: "Connect an MCP server" }).click()
  const fields = mcps.locator('form input[type="text"], form input[type="url"], form input:not([type])')
  const count = await fields.count()
  expect(count).toBe(5)
  for (const index of Array.from({ length: count }, (_, at) => at)) await fields.nth(index).fill(KEY)
  await mcps.getByRole("button", { name: "Close MCPs" }).click()
  await expect(mcps).toHaveCount(0)
  await screen(page).getByRole("button", { name: "Manage MCP servers" }).click()
  await mcps.getByRole("button", { name: "Connect an MCP server" }).click()
  await expect(fields).toHaveCount(count)
  expect(await fields.evaluateAll((all) => all.map((field) => (field as HTMLInputElement).value))).toEqual(
    Array(count).fill(""),
  )
})

test("a sign-in that is not finished says so, can be started again and holds up no other server", async ({ page }) => {
  const app = await open(page, { path: "/place/connections" })
  const asked: Route[] = []
  // The browser's sign-in page is open somewhere: the engine has not answered yet.
  await page.route(/\/mcp\/docs\/auth\/authenticate/, (route) => {
    if (route.request().method() === "OPTIONS") return route.fallback()
    asked.push(route)
  })
  const docs = tool(page, "mcp:docs")
  await docs.getByRole("button", { name: /^Authorize/ }).click()
  await expect(docs).toContainText("Finish signing in in your browser")
  await flip(tool(page, "mcp:tickets"))
  await expect(tool(page, "mcp:tickets")).toContainText("Connected")
  expect(app.mcp.map((item) => item.call)).toEqual(["POST tickets connect"])
  // Closed by mistake: a later press starts it again.
  await expect(async () => {
    await docs.getByRole("button", { name: /^Authorize/ }).click()
    expect(asked.length).toBeGreaterThan(1)
  }).toPass({ timeout: 10_000 })
  // Turned off at once: the dialog's switch does not wait. What the given-up sign-ins say minutes later concerns nobody.
  await screen(page).getByRole("button", { name: "Manage MCP servers" }).click()
  const row = dialog(page, "MCPs").locator('[data-server="docs"]')
  await flip(row)
  await expect(row).toContainText("Disabled")
  const failed = page.waitForResponse(/\/mcp\/docs\/auth\/authenticate/)
  await Promise.all(
    asked.map((route) =>
      route.fulfill({ status: 500, json: { message: "timeout" }, headers: { "access-control-allow-origin": "*" } }),
    ),
  )
  await (await failed).finished()
  // A failure that does concern the person is said, after the others would have been.
  await page.route(/\/mcp\/tickets\/disconnect/, (route) =>
    route.request().method() === "OPTIONS"
      ? route.fallback()
      : route.fulfill({ status: 500, json: { message: "no" }, headers: { "access-control-allow-origin": "*" } }),
  )
  const refused = page.waitForResponse(/\/mcp\/tickets\/disconnect/)
  await flip(dialog(page, "MCPs").locator('[data-server="tickets"]'))
  await (await refused).finished()
  await expect(page.getByText("Request failed").first()).toBeVisible()
  // Not waited for: more than one would have been there on the way to one.
  expect(await page.getByText("Request failed").count()).toBe(1)
})

test("removing a server that waits for a sign-in is no failure", async ({ page }) => {
  const app = await open(page, { path: "/place/connections" })
  const asked: Route[] = []
  await page.route(/\/mcp\/docs\/auth\/authenticate/, (route) => {
    if (route.request().method() === "OPTIONS") return route.fallback()
    asked.push(route)
  })
  await tool(page, "mcp:docs")
    .getByRole("button", { name: /^Authorize/ })
    .click()
  await expect(tool(page, "mcp:docs")).toContainText("Finish signing in in your browser")
  // The engine ends the sign-in before it answers the removal.
  await page.route(/\/mcp\/docs(?:\?|$)/, async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback()
    const ended = page.waitForResponse(/\/mcp\/docs\/auth\/authenticate/)
    await asked[0]!.fulfill({
      status: 500,
      json: { message: "ended" },
      headers: { "access-control-allow-origin": "*" },
    })
    await (await ended).finished()
    return route.fallback()
  })
  await screen(page).getByRole("button", { name: "Manage MCP servers" }).click()
  const row = dialog(page, "MCPs").locator('[data-server="docs"]')
  await row.getByRole("button", { name: "Remove docs" }).click()
  await row
    .getByRole("button", { name: /^Remove/ })
    .last()
    .click()
  await expect(row).toHaveCount(0)
  expect(app.mcp.map((item) => item.call)).toEqual(["DELETE docs"])
  await expect(page.getByText(/removed/i).first()).toBeVisible()
  expect(await page.getByText("Request failed").count()).toBe(0)
})

test("a server of one's own with the name of a plugin that is not here yet stays in the MCP list", async ({ page }) => {
  await open(page, {
    path: "/place/connections/mcp",
    catalog: true,
    servers: { slack: { status: "failed", error: "spawn ENOENT", config: { type: "local", command: ["./slack"] } } },
  })
  const mine = dialog(page, "MCPs").locator('[data-server="slack"]')
  await expect(mine).toContainText("spawn ENOENT")
  await expect(mine.getByRole("switch")).toBeVisible()
  await expect(mine.getByRole("button", { name: "Remove slack" })).toBeVisible()
})

test("a remote server that was just added is listed as remote, not as this computer's", async ({ page }) => {
  await open(page, { path: "/place/connections/mcp" })
  const mcps = dialog(page, "MCPs")
  await mcps.getByRole("button", { name: "Connect an MCP server" }).click()
  const form = mcps.getByRole("form", { name: "Remote MCP URL" })
  await form.getByRole("textbox", { name: "Name" }).fill("search")
  await form.getByRole("textbox", { name: "URL" }).fill("https://mcp.example.com/search")
  await form.getByRole("button", { name: "Add remote server" }).click()
  await expect(mcps.locator('[data-server="search"]')).toContainText("Connected")
  // One that is refused changes nothing about the server that has its name. The engine says so in a good answer.
  await page.route(/\/mcp(?:\?|$)/, (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          json: { filesystem: { status: "failed", error: "MCP remote URLs must use HTTPS" } },
          headers: { "access-control-allow-origin": "*" },
        })
      : route.fallback(),
  )
  // The form empties itself once the list has been read again, as today's does.
  await expect(form.getByRole("textbox", { name: "Name" })).toHaveValue("")
  await form.getByRole("textbox", { name: "Name" }).fill("filesystem")
  await form.getByRole("textbox", { name: "URL" }).fill("http://mcp.example.com/files")
  await form.getByRole("button", { name: "Add remote server" }).click()
  await expect(page.getByText("MCP remote URLs must use HTTPS")).toBeVisible()
  await mcps.getByRole("button", { name: "Close MCPs" }).click()
  await expect(tool(page, "mcp:search").locator('[data-cell="run"]')).toContainText("Remote")
  await expect(tool(page, "mcp:filesystem").locator('[data-cell="run"]')).toContainText("This computer")
})

test("Back passes by the dialogs that were closed, and one opened again from More is there", async ({ page }) => {
  await open(page)
  const session = page.url()
  for (const [row, name] of [
    [/^MCP/, "MCPs"],
    [/^Plugins/, "Plugins"],
    [/^MCP/, "MCPs"],
  ] as const) {
    await fromMore(page, row)
    await holds(dialog(page, name))
    await page.keyboard.press("Escape")
    await expect(dialog(page, name)).toHaveCount(0)
    await expect(page).toHaveURL(/\/place\/connections$/)
  }
  // Also once the screen was left for another session.
  await page.locator("[data-vxs-sidebar]").getByText("Shorten Windows installer progress copy").click()
  await expect(screen(page)).toHaveCount(0)
  await page.evaluate(() => {
    const count = Object.assign(window as unknown as { dialogs: number }, { dialogs: 0 })
    new MutationObserver((changes) => {
      const added = changes.flatMap((change) => Array.from(change.addedNodes))
      if (
        added.some(
          (node) =>
            node instanceof Element && !!(node.closest('[role="dialog"]') ?? node.querySelector('[role="dialog"]')),
        )
      )
        count.dialogs++
    }).observe(document.body, { childList: true, subtree: true })
  })
  await expect(async () => {
    await page.keyboard.press("Meta+BracketLeft")
    await expect(page).toHaveURL(session, { timeout: 1_000 })
  }).toPass({ timeout: 10_000 })
  expect(await page.evaluate(() => (window as unknown as { dialogs: number }).dialogs)).toBe(0)
})

test("closing a dialog goes back, so Back does not open it again", async ({ page }) => {
  await open(page)
  const session = page.url()
  await fromMore(page, /^Connected tools/)
  await screen(page).getByRole("button", { name: "Manage MCP servers" }).click()
  await expect(dialog(page, "MCPs")).toBeVisible()
  await dialog(page, "MCPs").getByRole("button", { name: "Close MCPs" }).click()
  await expect(dialog(page, "MCPs")).toHaveCount(0)
  await page
    .locator("[data-vxs-sidebar]")
    .getByRole("button", { name: /^(Go )?back/i })
    .click()
  await expect(page).toHaveURL(session)
  await expect(dialog(page, "MCPs")).toHaveCount(0)
})

for (const [row, title] of [
  [/^MCP/, "MCPs"],
  [/^Plugins/, "Plugins"],
] as const)
  test(`More › ${title} opens the screen with its dialog, and closing it leaves the list`, async ({ page }) => {
    await open(page)
    await fromMore(page, row)
    const opened = dialog(page, title)
    await expect(opened).toBeVisible()
    await expect.poll(() => opened.evaluate((element) => element.contains(document.activeElement))).toBe(true)
    await page.keyboard.press("Escape")
    await expect(opened).toHaveCount(0)
    await expect(screen(page)).toBeVisible()
    await expect.poll(() => screen(page).evaluate((element) => element.contains(document.activeElement))).toBe(true)
    // Back leaves the screen: the closed dialog does not come up again on the way.
    await page
      .locator("[data-vxs-sidebar]")
      .getByRole("button", { name: /^(Go )?back/i })
      .click()
    await expect(page).toHaveURL(/\/session\/ses_warn/)
  })

test("a plugin that waits for a sign-in shows its Remove on hover and to the keyboard", async ({ page }) => {
  await open(page, { path: "/place/connections/plugins" })
  const card = dialog(page, "Plugins").locator('[data-plugin="errors"]')
  const late = card.locator('[data-part="late"]')
  await expect(late).toHaveCSS("opacity", "0")
  await card.hover()
  await expect(late).toHaveCSS("opacity", "1")
  await page.mouse.move(5, 5)
  await expect(late).toHaveCSS("opacity", "0")
  await card.getByRole("button", { name: "Authorize Error monitor" }).focus()
  await page.keyboard.press("Tab")
  await expect(card.getByRole("button", { name: "Remove Error monitor" })).toBeFocused()
  await expect(late).toHaveCSS("opacity", "1")
})

test("the app's shortcuts wait while a dialog is open", async ({ page }) => {
  await open(page, { path: "/place/connections/plugins" })
  await holds(dialog(page, "Plugins"))
  // A new session would open at once.
  await page.keyboard.press("Meta+N")
  await page.waitForTimeout(500)
  await expect(page).toHaveURL(/\/place\/connections\/plugins$/)
  await expect(dialog(page, "Plugins")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog(page, "Plugins")).toHaveCount(0)
  await expect(page).toHaveURL(/\/place\/connections$/)
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await page.keyboard.press("Meta+N")
  await expect(screen(page)).toHaveCount(0)
})

test("without a repository the device's tools stay and a dialog says what it needs", async ({ page }) => {
  await open(page, { path: "/place/connections", repository: false })
  await expect(screen(page).getByText(/^Open a repository to see/)).toBeVisible()
  await expect(tool(page, "vectorscope")).toBeVisible()
  await screen(page).getByRole("button", { name: "Manage MCP servers" }).click()
  await expect(page.getByText("Open a repository first")).toBeVisible()
  await expect(dialog(page, "MCPs")).toHaveCount(0)
  await expect(page).toHaveURL(/\/place\/connections$/)
})

/** The desktop's own look at folders; `asked` is every folder it was asked about. */
const folders = async (page: Page, there: string[]) => {
  await page.evaluate((there) => {
    const asked: string[] = []
    const holder = window as unknown as { api?: object; asked: string[] }
    holder.asked = asked
    holder.api = {
      ...holder.api,
      pathExists: async (path: string) => {
        asked.push(path)
        return there.includes(path)
      },
    }
    window.dispatchEvent(new Event("focus"))
  }, there)
  return () => page.evaluate(() => (window as unknown as { asked: string[] }).asked)
}

test("a task whose repository's folder is gone leaves the screen without one, never with another", async ({ page }) => {
  const other = projects[3]!.directory
  await open(page, { path: `/${base64Encode(other)}/session/ses_site_0` })
  await folders(page, [projects[0]!.directory, other])
  await fromMore(page, /^Connected tools/)
  await expect(screen(page).getByText(/^vectordev\.ai · /)).toBeVisible()
  await folders(page, [projects[0]!.directory])
  await expect(screen(page).getByText(/^Open a repository to see/)).toBeVisible()
  await expect(screen(page).getByText(/^vector · /)).toHaveCount(0)
})

test("over a draft for another server the tools are that server's, and this computer is asked nothing about it", async ({
  page,
}) => {
  await open(page, {
    path: "/new-session?draftId=away",
    storage: {
      "vector.window.browser.dat:tabs": JSON.stringify([
        { type: "draft", draftID: "away", server: "http://127.0.0.1:4999", directory: "/srv/packaging" },
      ]),
    },
    other: "http://127.0.0.1:4999",
  })
  const asked = await folders(page, [projects[0]!.directory])
  const here: string[] = []
  const there: string[] = []
  page.on("request", (request) => {
    if (request.url().startsWith("http://127.0.0.1:4999")) there.push(new URL(request.url()).pathname)
    const folder = new URL(request.url()).searchParams.get("directory") ?? request.headers()["x-vector-directory"] ?? ""
    if (request.url().startsWith("http://127.0.0.1:4096") && decodeURIComponent(folder) === "/srv/packaging")
      here.push(request.url())
  })
  await fromMore(page, /^Connected tools/)
  await expect(screen(page).getByText(/^packaging on build-box · \d+ tools?$/)).toBeVisible()
  // This computer's own servers and plugins are not that one's.
  await expect(tool(page, "github")).toHaveCount(0)
  expect(there).toContain("/mcp")
  // Nor is that folder looked for on this computer.
  expect(await asked()).not.toContain("/srv/packaging")
  expect(here).toEqual([])
})

test("Vector Local turns cloud tools off and offers what can be allowed", async ({ page }) => {
  await open(page, { path: "/place/connections", local: true })
  await expect(tool(page, "vectorscope")).toContainText("Off in Vector Local: cloud models are refused")
  const cloud = tool(page, "cloud")
  await expect(cloud.getByRole("button", { name: /^Allow/ })).toBeVisible()
  await cloud.getByRole("button", { name: /^Why/ }).click()
  await expect(head(page, "cloud")).toHaveAttribute("aria-expanded", "true")
  await cloud.getByRole("button", { name: /^Allow/ }).focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog")).toContainText(/Allow/)
  await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(cloud.getByRole("button", { name: /^Allow/ })).toBeFocused()
})

test("Always allow starts the remote servers Vector Local kept off", async ({ page }) => {
  const read = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/local" && response.request().method() === "GET",
  )
  const app = await open(page, { path: "/place/connections", local: true })
  const status = await (await read).json()
  const allowed = {
    ...status,
    policy: { ...status.policy, allow: [{ source: "mcp-remote", reason: "Docs", added_at: 1, added_by: "app" }] },
  }
  const answer = { saved: false }
  await page.route(/\/local(?:\?|$)/, (route) => {
    if (route.request().method() === "PATCH") answer.saved = true
    if (!answer.saved || route.request().method() === "OPTIONS") return route.fallback()
    return route.fulfill({ json: allowed, headers: { "access-control-allow-origin": "*" } })
  })
  await tool(page, "mcp:docs")
    .getByRole("button", { name: /^Allow/ })
    .click()
  await page.getByRole("dialog").getByRole("button", { name: "Always allow" }).click()
  await expect.poll(() => app.mcp.map((item) => item.call)).toEqual(["POST docs connect"])
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(tool(page, "mcp:docs")).toContainText("Connected")
})

test("with Vector Local on, only the servers the engine refused are off", async ({ page }) => {
  await open(page, {
    path: "/place/connections",
    local: true,
    catalog: true,
    servers: {
      mine: { status: "needs_auth", config: { type: "remote", url: "http://127.0.0.1:9911/mcp" } },
      feed: { status: "connected", config: { type: "remote", url: "https://mcp.example.com/mcp" } },
      github: { status: "failed", config: { type: "remote", url: "https://mcp.example.com/github" } },
    },
  })
  await expect(tool(page, "mcp:docs")).toContainText("Off in Vector Local")
  await expect(tool(page, "mcp:docs").getByRole("switch")).toHaveCount(0)
  // A server on this computer is let through, so its sign-in is offered as ever.
  await expect(tool(page, "mcp:mine")).toContainText("Needs authorization")
  await expect(tool(page, "mcp:mine").getByRole("button", { name: /^Authorize/ })).toBeVisible()
  await screen(page).getByRole("button", { name: "Manage MCP servers" }).click()
  const docs = dialog(page, "MCPs").locator('[data-server="docs"]')
  await expect(docs).toContainText("Off in Vector Local")
  await expect(docs).toContainText("Vector Local blocks this service unless you list its host or allow it.")
  await expect(dialog(page, "MCPs").locator('[data-server="mine"]')).toContainText("Needs authorization")
  // What is refused is not counted as connected, whatever the engine last said of it.
  await expect(dialog(page, "MCPs").locator('[data-server="feed"]')).toContainText("Off in Vector Local")
  await expect(dialog(page, "MCPs")).toContainText("2 of 7 connected")
  await page.keyboard.press("Escape")
  // A new token cannot help a plugin that is refused.
  await screen(page).getByRole("button", { name: "Browse plugins" }).click()
  const github = dialog(page, "Plugins").locator('[data-plugin="github"]')
  await expect(github).toContainText("Off in Vector Local")
  await expect(github.getByRole("button")).toHaveText(["Remove"])
})

test("an engine without the connected workspace still opens the screen, without the review settings", async ({
  page,
}) => {
  await open(page, { path: "/place/connections/mcp", connections: false })
  await expect(dialog(page, "MCPs")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(tool(page, "browser")).toBeVisible()
  await expect(screen(page).getByText("Review loops")).toHaveCount(0)
  await expect(screen(page).getByText(/^Could not load connected tools/)).toHaveCount(0)
})

test("coming back to the window keeps what is listed when it cannot be read again", async ({ page }) => {
  await open(page, { path: "/place/connections" })
  await expect(screen(page).getByText("vector · 14 tools", { exact: true })).toBeVisible()
  const failed: string[] = []
  await page.route(
    /\/(memory\/skills|experimental\/workflow\/saved|experimental\/connect(?:\/runs)?)(?:\?|$)/,
    (route) => {
      if (route.request().method() === "OPTIONS") return route.fallback()
      failed.push(new URL(route.request().url()).pathname)
      return route.fulfill({ status: 500, json: { message: "no" }, headers: { "access-control-allow-origin": "*" } })
    },
  )
  const answers = [/\/memory\/skills/, /\/workflow\/saved/].map((path) => page.waitForResponse(path))
  await page.evaluate(() => void window.dispatchEvent(new Event("focus")))
  await Promise.all(answers)
  // Asked twice more: the list is still whole after answers that came for certain.
  const again = [/\/memory\/skills/, /\/workflow\/saved/].map((path) => page.waitForResponse(path))
  await page.evaluate(() => void window.dispatchEvent(new Event("focus")))
  await Promise.all(again)
  await expect(screen(page).getByText("vector · 14 tools", { exact: true })).toBeVisible()
  await expect(tool(page, "skills")).toBeVisible()
  await expect(tool(page, "workflow:release-checklist")).toBeVisible()
  await expect(screen(page).getByText("Review loops")).toBeVisible()
  expect(failed.some((path) => path.startsWith("/experimental/connect"))).toBe(false)
})

test("Vector Local stays on in the list when its status cannot be read again", async ({ page }) => {
  await open(page, { path: "/place/connections", local: true })
  const off = screen(page).getByText("Off in Vector Local", { exact: true })
  await expect(screen(page).getByText(/^Vector Local is on/)).toBeVisible()
  await expect(tool(page, "cloud")).toContainText("Off")
  const count = await off.count()
  expect(count).toBeGreaterThan(0)
  await page.route(/\/local(?:\?|$)/, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 500, json: { message: "no" }, headers: { "access-control-allow-origin": "*" } })
      : route.fallback(),
  )
  for (const _ of [1, 2]) {
    const answer = page.waitForResponse((response) => new URL(response.url()).pathname === "/local")
    await page.evaluate(() => void window.dispatchEvent(new Event("focus")))
    await (await answer).finished()
  }
  await expect(screen(page).getByText(/^Vector Local is on/)).toBeVisible()
  await expect(off).toHaveCount(count)
})

test("a list that could not be read says so, and Refresh keeps the focus until it is there", async ({ page }) => {
  const state = { answer: "slow" as "slow" | "no" | "yes" }
  const release = Promise.withResolvers<void>()
  await open(page, {
    path: "/place/connections",
    before: () =>
      page.route(/\/experimental\/connect(?:\/runs)?(?:\?|$)/, async (route) => {
        if (route.request().method() === "OPTIONS" || !["fetch", "xhr"].includes(route.request().resourceType()))
          return route.fallback()
        if (state.answer === "slow") await release.promise
        if (state.answer === "yes") return route.fallback()
        return route.fulfill({ status: 500, json: { message: "no" }, headers: { "access-control-allow-origin": "*" } })
      }),
  })
  await expect(screen(page).getByText("Loading connected tools…")).toBeVisible()
  state.answer = "no"
  release.resolve()
  await expect(screen(page).getByText(/^Could not load connected tools/)).toBeVisible()
  await expect(screen(page).getByText("Loading connected tools…")).toHaveCount(0)
  await expect(tool(page, "vectorscope")).toContainText("Can’t check")
  const refresh = screen(page).getByRole("button", { name: "Refresh connected tools" })
  await refresh.focus()
  await page.keyboard.press("Enter")
  await expect(refresh).not.toHaveAttribute("aria-disabled")
  await expect(refresh).toBeFocused()
  state.answer = "yes"
  await page.keyboard.press("Enter")
  await expect(refresh).toHaveCount(0)
  await expect(tool(page, "vectorscope")).toContainText("Ready")
  await expect.poll(() => screen(page).evaluate((element) => element.contains(document.activeElement))).toBe(true)
})

test("each button opens the page it names, and Back returns to the list", async ({ page }) => {
  // Stand-ins for the Settings pages, so this follows the buttons whichever pages are built.
  await installDoorFixtures(page, { settings: ["local", "subagents", "memory", "hands"] })
  await open(page, { path: "/place/connections" })
  const go = async (button: Locator, address: RegExp) => {
    await button.click()
    await expect(page).toHaveURL(address)
    await page.goBack()
    await expect(screen(page)).toBeVisible()
  }
  await go(screen(page).getByRole("button", { name: "Vector Local settings" }), /\/place\/settings\/local/)
  await go(tool(page, "specialists").getByRole("button", { name: /^Manage/ }), /\/place\/settings\/subagents/)
  await go(tool(page, "skills").getByRole("button", { name: /^Open in Memory/ }), /\/place\/settings\/memory/)
  await go(tool(page, "hands").getByRole("button", { name: /^Watch/ }), /\/session\/ses_warn/)
  await head(page, "hands").click()
  const details = screen(page).getByRole("region", { name: "Vector Hands details" })
  await go(details.getByRole("button", { name: "Hands settings" }), /\/place\/settings\/hands/)
})

test("Run opens the saved workflow's form in the session, and Open shows the browser beside it", async ({ page }) => {
  await open(page, { idle: true })
  await fromMore(page, /^Connected tools/)
  await tool(page, "workflow:release-checklist").getByRole("button", { name: /^Run/ }).click()
  await expect(page).toHaveURL(/\/session\/ses_warn/)
  await expect(page.getByRole("dialog")).toContainText("Release checklist")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)

  await fromMore(page, /^Connected tools/)
  await tool(page, "browser").getByRole("button", { name: /^Open/ }).click()
  await expect(page).toHaveURL(/\/session\/ses_warn/)
  await expect(page.locator("#review-panel")).toBeVisible()
})

test("a review's findings go to the session that asked for it", async ({ page }) => {
  const run = warnReview()
  const sent = messages(page)
  await open(page, { path: "/place/connections", idle: true, runs: [run] })
  const reviews = screen(page).locator('[data-part="runs"]')
  await expect(reviews).toContainText("Some files were reviewed.")
  await reviews.getByRole("button", { name: "Fix", exact: true }).click()
  await expect(page).toHaveURL(/\/session\/ses_warn/)
  await expect.poll(() => sent.length).toBe(1)
  // The agent gets the run's id and reads the findings itself: their text comes from outside.
  expect(sent[0]).toContain(run.id)
  expect(sent[0]).not.toContain(run.result!.findings[0]!.body)
})

test("closing the screen while findings are checked sends nothing later", async ({ page }) => {
  const run = warnReview()
  const sent = messages(page)
  await open(page, { idle: true, runs: [run] })
  const release = Promise.withResolvers<void>()
  await page.route(/\/experimental\/connect\/runs\/cr_fixture(?:\?|$)/, async (route) => {
    await release.promise
    await route.fulfill({ json: run, headers: { "access-control-allow-origin": "*" } }).catch(() => undefined)
  })
  await fromMore(page, /^Connected tools/)
  const reviews = screen(page).locator('[data-part="runs"]')
  const asked = page.waitForRequest(/\/connect\/runs\/cr_fixture/)
  await reviews.getByRole("button", { name: "Fix", exact: true }).click()
  await asked
  await expect(reviews.getByRole("button", { name: "Fix in a worktree" })).toBeDisabled()
  await screen(page).getByRole("button", { name: "Close Connected tools" }).click()
  await expect(screen(page)).toHaveCount(0)
  release.resolve()
  await expect(page.locator('[data-component="prompt-input"]')).toBeVisible()
  // The same review again, to its end: had the first one gone on, its message would be out before this one's.
  await fromMore(page, /^Connected tools/)
  await reviews.getByRole("button", { name: "Fix in a worktree" }).click()
  await expect.poll(() => sent.length).toBeGreaterThan(0)
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain("worktree")
})

test("findings do not touch a message the person is writing, now or later", async ({ page }) => {
  const sent = messages(page)
  await open(page, { idle: true, runs: [warnReview()] })
  const box = page.locator('[data-component="prompt-input"]')
  await box.click()
  await page.keyboard.type("half written")
  await expect(box).toHaveText("half written")
  await fromMore(page, /^Connected tools/)
  await screen(page).locator('[data-part="runs"]').getByRole("button", { name: "Fix", exact: true }).click()
  await expect(page.getByText("Keep or send your current draft, then try the review action again.")).toBeVisible()
  await expect(box).toHaveText("half written")
  // Sent by the person: that is the one message, however long the page stays open.
  await box.click()
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toContain("half written")
  expect(sent[0]).not.toContain("cr_fixture")
  await fromMore(page, /^Connected tools/)
  await expect(screen(page)).toBeVisible()
  expect(sent).toHaveLength(1)
})

const WAITS: [string, Pick<Setup, "questions" | "permissions">][] = [
  [
    "an answer",
    {
      questions: [
        {
          id: "que_fixture",
          sessionID: "ses_warn",
          questions: [
            { question: "Which one?", header: "Pick", options: [{ label: "First", description: "The first" }] },
          ],
        },
      ],
    },
  ],
  [
    "a permission",
    {
      permissions: [
        {
          id: "per_fixture",
          sessionID: "ses_warn",
          permission: "bash",
          patterns: ["pnpm test"],
          always: ["pnpm *"],
          metadata: {},
        },
      ],
    },
  ],
]
for (const [what, waits] of WAITS)
  test(`findings for a conversation that waits for ${what} go there once, after it, and are no answer to it`, async ({
    page,
  }) => {
    const sent = messages(page)
    const paths: string[] = []
    page.on("request", (request) => {
      if (request.method() === "POST") paths.push(new URL(request.url()).pathname)
    })
    const app = await open(page, { path: "/place/connections", idle: true, runs: [warnReview()], ...waits })
    await screen(page).locator('[data-part="runs"]').getByRole("button", { name: "Fix", exact: true }).click()
    await expect(page).toHaveURL(/\/session\/ses_warn/)
    // It stands in the conversation, above the message box, and what waits there still waits.
    const queued = page.locator('[data-component="session-prompt-dock"]').getByText(/cr_fixture/)
    await expect(queued).toBeVisible()
    const queue = page.getByRole("region", { name: "Follow-up queue" })
    await expect(queue.getByRole("button", { name: "Remove from queue" })).toBeVisible()
    await expect(page.locator('[data-component="prompt-input"]').first()).toHaveText("")
    await page.waitForTimeout(500)
    expect(sent).toEqual([])
    expect(paths.filter((path) => /\/(question|permission|permissions)\//.test(path))).toEqual([])

    // A reload loses neither the findings nor what they wait for.
    await page.reload()
    await expect(queued).toBeVisible()
    await page.waitForTimeout(500)
    expect(sent).toEqual([])

    app.setup.mock.questions = []
    app.setup.mock.permissions = []
    if (waits.questions)
      app.emit(
        { type: "question.replied", properties: { sessionID: "ses_warn", requestID: "que_fixture" } },
        "/Users/you/vector",
      )
    if (waits.permissions)
      app.emit(
        { type: "permission.replied", properties: { sessionID: "ses_warn", requestID: "per_fixture" } },
        "/Users/you/vector",
      )
    await expect.poll(() => sent.length).toBe(1)
    expect(sent[0]).toContain("cr_fixture")
    expect(paths.filter((path) => /\/(message|prompt_async)$/.test(path))).toEqual(["/session/ses_warn/prompt_async"])
    await expect(queued).toHaveCount(0)
  })

test("a review that still runs can be stopped, and a refusal is said beside it", async ({ page }) => {
  const run = warnReview({ status: "running", result: undefined, progress: { message: "Reading 12 files", at: 2 } })
  await open(page, { path: "/place/connections", idle: true, runs: [run] })
  const answers = [500, 200]
  const stopped: string[] = []
  await page.route(/\/experimental\/connect\/runs\/cr_fixture\/cancel/, (route) => {
    if (route.request().method() === "OPTIONS") return route.fallback()
    stopped.push(route.request().method())
    return route.fulfill({
      status: answers.shift() ?? 200,
      json: true,
      headers: { "access-control-allow-origin": "*" },
    })
  })
  const reviews = screen(page).locator('[data-part="runs"]')
  await expect(reviews).toContainText("Reading 12 files")
  await reviews.getByRole("button", { name: "Cancel review" }).click()
  await expect(screen(page).getByRole("alert").filter({ hasText: "Could not cancel this review." })).toBeVisible()
  await reviews.getByRole("button", { name: "Cancel review" }).click()
  await expect.poll(() => stopped.length).toBe(2)
})

test("the review cap takes a price, and what is not one is put back", async ({ page }) => {
  const app = await open(page, { path: "/place/connections", idle: true, review: { max_cost_usd: 5 } })
  const cap = screen(page).getByRole("textbox", { name: "Review cap in dollars" })
  await expect(cap).toHaveValue("5")
  await cap.fill("a lot")
  await page.keyboard.press("Enter")
  await expect(cap).toHaveValue("5")
  await expect(screen(page).locator('[data-part="loops"]').getByRole("alert")).toBeVisible()
  expect(app.saved).toEqual([])
  await cap.fill("3.5")
  await page.keyboard.press("Enter")
  await expect.poll(() => app.saved.length).toBe(1)
  expect(app.saved[0]).toMatchObject({ connect: { review: { max_cost_usd: 3.5 } } })
})

test("Escape does not close the screen over a review cap that is being typed", async ({ page }) => {
  const app = await open(page, { path: "/place/connections", idle: true, review: { max_cost_usd: 5 } })
  const cap = screen(page).getByRole("textbox", { name: "Review cap in dollars" })
  await cap.fill("3.5")
  await page.keyboard.press("Escape")
  // The step back would come at once; the screen is still there after it could have.
  await page.waitForTimeout(700)
  await expect(cap).toHaveValue("3.5")
  await page.keyboard.press("Enter")
  await expect.poll(() => app.saved).toMatchObject([{ connect: { review: { max_cost_usd: 3.5 } } }])
  // Saved, nothing is lost: Escape leaves.
  await screen(page).getByRole("button", { name: "Close" }).focus()
  await page.keyboard.press("Escape")
  await expect(cap).toHaveCount(0)
})

test("Run without a session open says what is missing and starts nothing later", async ({ page }) => {
  await open(page, { path: "/place/connections", idle: true })
  await tool(page, "workflow:release-checklist").getByRole("button", { name: /^Run/ }).click()
  await expect(page.getByText("Open a repository first")).toBeVisible()
  await expect(page.getByText("A workflow runs in a session. Open one, then press Run again.")).toBeVisible()
  await page.evaluate((event) => {
    const counts = Object.assign(window as unknown as { looks: number; opened: number }, { looks: 0, opened: 0 })
    window.addEventListener(event, () => counts.opened++)
    setInterval(() => document.querySelector('[data-component="prompt-input"]') && counts.looks++, 100)
  }, WORKFLOW_EVENT)
  await page.locator("[data-vxs-sidebar]").getByText("Shorten Windows installer progress copy").first().click()
  await expect(page).toHaveURL(/\/session\//)
  await expect(page.locator('[data-component="prompt-input"]')).toBeVisible()
  // The session can run a workflow now. Two looks a tenth of a second apart is how a waiting Run would find it.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { looks: number }).looks), { timeout: 10_000 })
    .toBeGreaterThan(15)
  expect(await page.evaluate(() => (window as unknown as { opened: number }).opened)).toBe(0)
  await expect(page.getByRole("dialog")).toHaveCount(0)
})

test("Review my changes opens Vectorscope, and View the workflow the file on GitHub", async ({ page, context }) => {
  await context.route(/^https:\/\/github\.com\//, (route) => route.fulfill({ body: "", contentType: "text/html" }))
  await installDoorFixtures(page, { places: ["vectorscope"] })
  await open(page, { path: "/place/connections" })
  const popup = page.waitForEvent("popup")
  await tool(page, "autoreview").getByRole("button", { name: /^View/ }).click()
  await expect(await popup).toHaveURL(connections.autoReview.url)
  await screen(page).getByRole("button", { name: "Review my changes" }).click()
  await expect(page).toHaveURL(/\/place\/vectorscope\/changes$/)
})

for (const [width, sidebar] of [
  [1381, 383],
  [1381, 460],
  [1440, 383],
  [1440, 460],
  [1500, 460],
] as const)
  test(`every tool's name is whole in a ${width} px window with a ${sidebar} px sidebar`, async ({ page }) => {
    await open(page, { path: "/place/connections", sidebar, size: { width, height: 860 } })
    await expect(tool(page, "skills")).toBeAttached()
    const cut = await screen(page)
      .locator('[data-tool] [data-part="name"]')
      .evaluateAll((names) =>
        names.filter((name) => name.scrollWidth > name.clientWidth).map((name) => name.textContent),
      )
    expect(cut).toEqual([])
  })

for (const sidebar of [228, 383, 460])
  test(`nothing is cut off or scrolls sideways with a ${sidebar} px sidebar`, async ({ page }) => {
    await open(page, { path: "/place/connections", sidebar, size: { width: 1000, height: 760 } })
    await expect(tool(page, "skills")).toBeAttached()
    for (const path of [undefined, "Manage MCP servers", "Browse plugins"]) {
      if (path) await screen(page).getByRole("button", { name: path }).click()
      const wide = await page.evaluate(() =>
        [...document.querySelectorAll('[data-vxs-connections="scroll"], [role="dialog"], [data-vxs="dialog-body"]')]
          .filter((element) => element.scrollWidth > element.clientWidth + 1)
          .map(
            (element) => `${element.getAttribute("data-vxs-connections") ?? element.tagName} ${element.scrollWidth}`,
          ),
      )
      expect(wide).toEqual([])
      if (path) await page.keyboard.press("Escape")
    }
  })

/** The desktop's saved Vercel and Supabase accounts, as an earlier version left them. */
const accounts = (page: Page, input: { unreadable?: boolean } = {}) =>
  page.addInitScript((unreadable) => {
    const left = new Map([
      ["vercel", "acme"],
      ["supabase", "Acme data"],
    ])
    const state = { asked: [] as string[], unreadable, answer: undefined as undefined | (() => void), hold: false }
    const connections = {
      saved: async () => {
        if (state.unreadable) throw new Error("The store cannot be read.")
        return [...left].map(([provider, account]) => ({ provider, account }))
      },
      disconnect: async (provider: string) => {
        state.asked.push(provider)
        if (state.hold) await new Promise<void>((resolve) => (state.answer = resolve))
        if (state.unreadable) left.clear()
        state.unreadable = false
        left.delete(provider)
        return { revoked: provider === "vercel" && !unreadable }
      },
    }
    Object.assign(window, { __accounts: { state, left }, api: { cloud: { connections } } })
  }, input.unreadable)
type Accounts = {
  state: { asked: string[]; hold: boolean; answer?: () => void }
  left: Map<string, string>
}
const asked = (page: Page) =>
  page.evaluate(() => (window as unknown as { __accounts: Accounts }).__accounts.state.asked)

test("an old Vercel or Supabase connection is there to see and to disconnect, asked twice", async ({ page }) => {
  await accounts(page)
  await open(page, { path: "/place/connections" })
  const [vercel, supabase] = [tool(page, "account:vercel"), tool(page, "account:supabase")]
  await expect(vercel).toContainText("acme")
  await expect(supabase).toContainText("Acme data")

  // A double click only asks, and leaving the question takes it back.
  await vercel.getByRole("button", { name: "Disconnect Vercel", exact: true }).dblclick()
  await expect(vercel.getByRole("button", { name: "Disconnect Vercel?", exact: true })).toBeFocused()
  await expect(vercel.getByRole("status")).toHaveText("Disconnect Vercel?")
  await page.keyboard.press("Tab")
  await expect(vercel.getByRole("button", { name: "Disconnect Vercel", exact: true })).toBeVisible()
  await expect(vercel.getByRole("status")).toHaveText("")
  expect(await asked(page)).toEqual([])

  // A key held down asks, and does no more until it is pressed again.
  await vercel.getByRole("button", { name: "Disconnect Vercel", exact: true }).focus()
  await page.keyboard.down("Enter")
  await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await expect(vercel.getByRole("button", { name: "Disconnect Vercel?", exact: true })).toBeFocused()
  expect(await asked(page)).toEqual([])
  await page.keyboard.press("Enter")
  await expect(vercel).toHaveCount(0)
  await expect(page.getByText("Vercel is disconnected")).toBeVisible()
  await expect(page.getByText("Vector’s access is removed on Vercel too.")).toBeVisible()
  // The next row has the focus.
  await expect(head(page, "account:supabase")).toBeFocused()

  // With the list down to this row, the title has it.
  await page.getByRole("searchbox", { name: "Filter tools" }).fill("Acme data")
  await supabase.getByRole("button", { name: "Disconnect Supabase", exact: true }).click()
  await supabase.getByRole("button", { name: "Disconnect Supabase?", exact: true }).click()
  await expect(supabase).toHaveCount(0)
  await expect(page.getByText("remove Vector or its token in Supabase’s own settings")).toBeVisible()
  await expect(page.getByRole("heading", { name: "Connected tools", exact: true })).toBeFocused()
  expect(await asked(page)).toEqual(["vercel", "supabase"])
})

test.describe("where the connected workspace is off, as it is for everyone", () => {
  const off = { connections: false, sample: false }
  const more = async (page: Page) => {
    await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "More", exact: true }).click()
    await expect(page.getByRole("menuitem", { name: /^MCP/ })).toBeVisible()
    return page.getByRole("menuitem", { name: /^Connected tools/ })
  }

  test("More leads to Connected tools for as long as an old account is there", async ({ page }) => {
    await accounts(page)
    await open(page, off)
    await (await more(page)).click()
    await expect(screen(page).getByRole("heading", { level: 1, name: "Connected tools" })).toBeVisible()
    for (const name of ["Vercel", "Supabase"]) {
      await screen(page)
        .getByRole("button", { name: `Disconnect ${name}`, exact: true })
        .click()
      await screen(page)
        .getByRole("button", { name: `Disconnect ${name}?`, exact: true })
        .click()
      await expect(page.getByText(`${name} is disconnected`)).toBeVisible()
    }
    expect(await asked(page)).toEqual(["vercel", "supabase"])
    await expect(screen(page).getByRole("heading", { level: 1, name: "Connected tools" })).toBeVisible()
    await expect(await more(page)).toHaveCount(0)
  })

  test("More leads there also when the accounts cannot be read", async ({ page }) => {
    await accounts(page, { unreadable: true })
    await open(page, off)
    await expect(await more(page)).toBeVisible()
  })

  test("More has no Connected tools without an account", async ({ page }) => {
    await open(page, off)
    await expect(await more(page)).toHaveCount(0)
  })
})

test("an account being disconnected still says so when the page is left and opened again", async ({ page }) => {
  await accounts(page)
  await open(page, { path: "/place/connections" })
  await page.evaluate(() => ((window as unknown as { __accounts: Accounts }).__accounts.state.hold = true))
  const vercel = tool(page, "account:vercel")
  await vercel.getByRole("button", { name: "Disconnect Vercel", exact: true }).click()
  await vercel.getByRole("button", { name: "Disconnect Vercel?", exact: true }).click()
  const pending = vercel.getByRole("button", { name: "Disconnecting Vercel", exact: true })
  await expect(pending).toHaveAttribute("aria-disabled", "true")

  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "New session", exact: true }).first().click()
  await expect(screen(page)).toHaveCount(0)
  await fromMore(page, /^Connected tools/)
  await expect(pending).toHaveAttribute("aria-disabled", "true")
  await page.evaluate(() => (window as unknown as { __accounts: Accounts }).__accounts.state.answer!())
  await expect(vercel).toHaveCount(0)
  await expect(page.getByText("Vercel is disconnected")).toBeVisible()
  expect(await asked(page)).toEqual(["vercel"])

  // Another window disconnected the other one meanwhile, which this one reads when it is looked at again.
  await page.evaluate(() => {
    ;(window as unknown as { __accounts: Accounts }).__accounts.left.clear()
    window.dispatchEvent(new Event("focus"))
  })
  await expect(tool(page, "account:supabase")).toHaveCount(0)
})

test("connections that cannot be read are still there, and disconnecting one deletes what is saved", async ({
  page,
}) => {
  await accounts(page, { unreadable: true })
  await open(page, { path: "/place/connections" })
  const [vercel, supabase] = [tool(page, "account:vercel"), tool(page, "account:supabase")]
  await expect(vercel).toContainText("Could not be read")
  await expect(supabase).toContainText("Could not be read")
  await supabase.getByRole("button", { name: "Disconnect Supabase", exact: true }).click()
  await supabase.getByRole("button", { name: "Disconnect Supabase?", exact: true }).click()
  await expect(supabase).toHaveCount(0)
  await expect(vercel).toHaveCount(0)
  await expect(page.getByText("Vector deleted the saved accounts it could not read.")).toBeVisible()
})
