// The Connected tools screen in the Signature shell (U31A): the table, its filters, the review settings, and the MCP and
// Plugins dialogs with today's requests behind them. The engine is a stand-in: nothing signs in, no server starts, and
// the one key typed here is made up.
// Run: bunx playwright test e2e/signature/connections.spec.ts (CI only).
import { expect, test, type Locator, type Page, type Route } from "@playwright/test"
import { reviewRun } from "../../src/features/connect/test-fixture"
import { installScenario } from "../tools/signature-scenarios/base"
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
  /** The engine's reviews of this repository. */
  runs?: unknown[]
  /** Nothing works, so saving a review setting asks nothing. */
  idle?: boolean
  /** Today's real plugin catalog in place of the board's. */
  catalog?: boolean
  repository?: boolean
}

async function open(page: Page, input: Setup = {}) {
  const setup = scenario({ local: input.local, connections: input.connections })
  if (input.idle) setup.mock.sessionStatus = {}
  await page.setViewportSize(input.size ?? { width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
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
    if (request.method() === "PATCH" && new URL(request.url()).pathname === "/global/config")
      saved.push(request.postDataJSON())
  })
  await seedSignature(page, {
    settings: { appearance: { reduceAnimations: true } },
    storage: {
      ...setup.storage,
      ...(input.repository === false
        ? { "vector.global.dat:server": JSON.stringify({ projects: { local: [] }, lastProject: {} }) }
        : {}),
      [SAMPLE_KEY]: JSON.stringify({
        more: { connected: true },
        connections: input.catalog ? { ...connections, plugins: undefined, available: undefined } : connections,
      }),
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }),
    },
  })
  await page.goto(input.path ?? setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  return { mcp, saved, setup }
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

test("opens from More, filters by place and by text, and Escape clears the text before it leaves", async ({ page }) => {
  await open(page)
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "More", exact: true }).click()
  await page.getByRole("menuitem", { name: /^Connected tools/ }).click()
  await expect(screen(page).getByRole("heading", { level: 1, name: "Connected tools" })).toBeVisible()
  await expect(screen(page).getByText("vector · 14 tools", { exact: true })).toBeVisible()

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
  await page.keyboard.press("Escape")
  await expect(screen(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/session\/ses_warn/)
})

test("Close goes back to the session however slowly the engine answers", async ({ page }) => {
  await open(page)
  const session = page.url()
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "More", exact: true }).click()
  await page.getByRole("menuitem", { name: /^Connected tools/ }).click()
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
  const ask = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Save anyway" }) })
  await ask.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(after).toHaveAccessibleName(/Off/)
  expect(app.saved).toEqual([])

  await after.click()
  await menu.getByRole("menuitemradio", { name: "Report" }).click()
  await ask.getByRole("button", { name: "Save anyway" }).click()
  await expect(after).toHaveAccessibleName(/Report/)
  await expect(rounds).toBeEnabled()
  expect(app.saved).toEqual([
    { connect: { review: { after_run: "report", before_commit: "offer", max_rounds: 2, max_cost_usd: 2 } } },
  ])
})

test("with nothing running a pick saves at once, and a refused save puts the old value back", async ({ page }) => {
  const app = await open(page, { path: "/place/connections", idle: true })
  const before = screen(page).getByRole("button", { name: /^Before a commit/ })
  await before.click()
  await page.getByRole("menuitemradio", { name: "Run", exact: true }).click()
  await expect.poll(() => app.saved.length).toBe(1)
  await expect(before).toHaveAccessibleName(/Run/)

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
  await tool(page, "mcp:docs").getByRole("button", { name: /^Authorize/ }).click()
  await expect(tool(page, "mcp:docs")).toContainText("Connected")
  await tool(page, "mcp:filesystem").getByRole("switch", { name: "filesystem" }).focus()
  await page.keyboard.press("Space")
  await expect(tool(page, "mcp:filesystem")).toContainText("Turned off")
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
  await mcps.getByRole("button", { name: "Remove server?" }).click()
  await expect(mcps.locator('[data-server="tickets"]')).toHaveCount(0)

  expect(app.mcp).toMatchObject([
    {
      call: "POST",
      body: { name: "notes", config: { type: "local", command: ["./tools/notes", "--root", "my notes"], enabled: true } },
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
  const sent = app.mcp.find((item) => item.call === "POST")!.body as { config: unknown; secrets: Record<string, string> }
  expect(Object.values(sent.secrets)).toEqual([KEY])
  expect(JSON.stringify(sent.config)).not.toContain(KEY)
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + document.body.innerText)).not.toContain(KEY)
  expect(logged.join("\n")).not.toContain(KEY)

  // Closing with a key half typed forgets it.
  await plugins.getByRole("button", { name: "Close Plugins" }).click()
  await expect(browse).toBeFocused()
  await browse.click()
  await expect(plugins.locator('input[type="password"]')).toHaveCount(0)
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

test("without a repository the device's tools stay and a dialog says what it needs", async ({ page }) => {
  await open(page, { path: "/place/connections", repository: false })
  await expect(screen(page).getByText(/^Open a repository to see/)).toBeVisible()
  await expect(tool(page, "vectorscope")).toBeVisible()
  await screen(page).getByRole("button", { name: "Manage MCP servers" }).click()
  await expect(page.getByText("Open a repository first")).toBeVisible()
  await expect(dialog(page, "MCPs")).toHaveCount(0)
  await expect(page).toHaveURL(/\/place\/connections$/)
})

test("Vector Local turns cloud tools off and offers what can be allowed", async ({ page }) => {
  await open(page, { path: "/place/connections", local: true })
  await expect(tool(page, "vectorscope")).toContainText("Off in Vector Local: cloud models are refused")
  const cloud = tool(page, "cloud")
  await expect(cloud.getByRole("button", { name: /^Allow/ })).toBeVisible()
  await cloud.getByRole("button", { name: /^Why/ }).click()
  await expect(head(page, "cloud")).toHaveAttribute("aria-expanded", "true")
  await cloud.getByRole("button", { name: /^Allow/ }).click()
  await expect(page.getByRole("dialog")).toContainText(/Allow/)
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
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "More", exact: true }).click()
  await page.getByRole("menuitem", { name: /^Connected tools/ }).click()
  await tool(page, "workflow:release-checklist").getByRole("button", { name: /^Run/ }).click()
  await expect(page).toHaveURL(/\/session\/ses_warn/)
  await expect(page.getByRole("dialog")).toContainText("Release checklist")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)

  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "More", exact: true }).click()
  await page.getByRole("menuitem", { name: /^Connected tools/ }).click()
  await tool(page, "browser").getByRole("button", { name: /^Open/ }).click()
  await expect(page).toHaveURL(/\/session\/ses_warn/)
  await expect(page.locator("#review-panel")).toBeVisible()
})

test("a review's findings go to the session that asked for it", async ({ page }) => {
  const fixture = reviewRun()
  const run = {
    ...fixture,
    request: { ...fixture.request, directory: "/Users/you/vector", requester: { kind: "user", sessionID: "ses_warn" } },
  }
  const sent: unknown[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/session\/ses_warn\/(message|prompt_async)$/.test(new URL(request.url()).pathname))
      sent.push(request.postDataJSON())
  })
  await open(page, { path: "/place/connections", idle: true, runs: [run] })
  const reviews = screen(page).locator('[data-part="runs"]')
  await expect(reviews).toContainText("Some files were reviewed.")
  await reviews.getByRole("button", { name: "Fix", exact: true }).click()
  await expect(page).toHaveURL(/\/session\/ses_warn/)
  await expect.poll(() => sent.length).toBe(1)
  // The agent gets the run's id and reads the findings itself: their text comes from outside.
  expect(JSON.stringify(sent)).toContain(run.id)
  expect(JSON.stringify(sent)).not.toContain(run.result!.findings[0]!.body)
})

test("closing the screen while findings are checked sends nothing later", async ({ page }) => {
  const fixture = reviewRun()
  const run = { ...fixture, request: { ...fixture.request, requester: { kind: "user", sessionID: "ses_warn" } } }
  const sent: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/(message|prompt_async)$/.test(new URL(request.url()).pathname))
      sent.push(request.url())
  })
  await open(page, { idle: true, runs: [run] })
  const release = Promise.withResolvers<void>()
  await page.route(/\/experimental\/connect\/runs\/cr_fixture(?:\?|$)/, async (route) => {
    await release.promise
    await route.fulfill({ json: run, headers: { "access-control-allow-origin": "*" } }).catch(() => undefined)
  })
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "More", exact: true }).click()
  await page.getByRole("menuitem", { name: /^Connected tools/ }).click()
  const reviews = screen(page).locator('[data-part="runs"]')
  const asked = page.waitForRequest(/\/connect\/runs\/cr_fixture/)
  await reviews.getByRole("button", { name: "Fix", exact: true }).click()
  await asked
  await expect(reviews.getByRole("button", { name: "Fix in a worktree" })).toBeDisabled()
  await screen(page).getByRole("button", { name: "Close Connected tools" }).click()
  await expect(screen(page)).toHaveCount(0)
  release.resolve()
  // The message box is there to take it: nothing arrives in it, and nothing is sent.
  const box = page.locator('[data-component="prompt-input"]')
  await expect(box).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(box).toHaveText("")
  expect(sent).toEqual([])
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
          .map((element) => `${element.getAttribute("data-vxs-connections") ?? element.tagName} ${element.scrollWidth}`),
      )
      expect(wide).toEqual([])
      if (path) await page.keyboard.press("Escape")
    }
  })
