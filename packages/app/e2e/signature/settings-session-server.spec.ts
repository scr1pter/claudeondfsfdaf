// Settings opened over a session on another server than the window's reads and saves on the session's own server, also
// when both have a repository at the same path. Both servers are fakes.
// Run: bunx playwright test e2e/signature/settings-session-server.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { answerMemory } from "../tools/signature-scenarios/memory"
import { mockVectorServer } from "../utils/mock-server"
import { seedSignature } from "./flag"

const directory = "/work/vector"
const remote = "http://127.0.0.1:4197"
const windowPort = process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"
const note = "On build-box, the server of the session you came from."
const project = { id: "project-same-path", worktree: directory, vcs: "git", time: { created: 1, updated: 1 } }
const session = (id: string, title: string) => ({
  id,
  title,
  directory,
  projectID: project.id,
  version: "1",
  time: { created: 1, updated: 1 },
})

type Call = { port: string; method: string; path: string; directory?: string }

/** `reviews`: the server whose engine has the staged review settings. */
async function open(page: Page, reviews?: string) {
  const calls: Call[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.port !== windowPort && url.port !== "4197") return
    if (request.method() === "OPTIONS") return
    const header = request.headers()["x-vector-directory"]
    calls.push({
      port: url.port,
      method: request.method(),
      path: url.pathname,
      directory: url.searchParams.get("directory") ?? (header && decodeURIComponent(header)),
    })
  })
  const config = {
    directory,
    project,
    provider: { all: [], connected: [], default: {} },
    agents: [{ name: "build", mode: "primary", permission: [], options: {} }],
    pageMessages: () => ({ items: [] }),
    baseURL: test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  }
  const permission = (action: string) => ({ permission: { browser: action } })
  const staged = (port: string) => ({
    capabilities: { vectorscopeReviewMemoryControls: port === reviews, vectorscopeSettings: port === reviews },
    globalConfig: {
      ...permission(port === windowPort ? "allow" : "deny"),
      experimental: { vectorscope: port === reviews },
    },
  })
  await mockVectorServer(page, {
    ...config,
    serverPort: windowPort,
    sessions: [session("ses_here", "Session here")],
    globalConfig: permission("allow"),
    ...(reviews ? staged(windowPort) : {}),
  })
  // The other server differs in what its Browser page shows: its switch is off.
  await mockVectorServer(page, {
    ...config,
    serverPort: "4197",
    sessions: [session("ses_there", "Session there")],
    globalConfig: permission("deny"),
    ...(reviews ? staged("4197") : {}),
  })
  await answerMemory(page)
  await answerMemory(page, "4197")
  await page.route(/\/config\/trust(?:\/revoke)?(?:\?|$)/, (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
      json: {
        workspace: directory,
        trusted: !route.request().url().includes("/revoke"),
        ignored: false,
        settings: true,
        approvable: true,
      },
    }),
  )
  await page.setViewportSize({ width: 1360, height: 860 })
  await seedSignature(page, {
    storage: {
      "vector.onboarding.v1": JSON.stringify({ tour: true, dismissed: true }),
      "vector.global.dat:server": JSON.stringify({
        list: [{ type: "http", displayName: "build-box", http: { url: remote } }],
        projects: {
          local: [{ worktree: directory, expanded: true }],
          [remote]: [{ worktree: directory, expanded: true }],
        },
        lastProject: { local: directory, [remote]: directory },
      }),
    },
  })
  return calls
}

async function ready(page: Page) {
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
}

const settings = (page: Page) => page.locator('[data-vxs-place="settings"]')
const use = (page: Page) => page.getByRole("switch", { name: "Vector can use the browser" })
const pick = (page: Page, name: string) =>
  settings(page)
    .getByRole("navigation")
    .getByRole("button", { name: new RegExp(`^${name}\\b`) })
    .click()

const there = `/server/${base64Encode(remote)}/session/ses_there`

test("over a session on another server, every page reads and saves there", async ({ page }) => {
  const calls = await open(page)
  await page.goto(there)
  await ready(page)
  await expect(page.getByText("Session there").first()).toBeVisible()
  calls.length = 0

  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }).click()
  await pick(page, "Browser")
  await expect(settings(page).getByText(note)).toBeVisible()
  await expect(use(page)).not.toBeChecked()
  await use(page).locator("xpath=..").click()
  await expect
    .poll(() => calls.filter((call) => call.method === "PATCH" && call.path === "/global/config").map((c) => c.port))
    .toEqual(["4197"])
  await expect(use(page)).toBeChecked()

  for (const name of [
    "General",
    "Permissions",
    "Memory",
    "Vector Local",
    "GitHub",
    "Agents",
    "Providers & keys",
    "Default models",
    "Repository trust",
  ]) {
    await pick(page, name)
    await expect(settings(page).getByText(note), name).toBeVisible()
    await page.waitForTimeout(250)
  }
  // The last one is Repository trust: withdrawing it goes to the session's server as well.
  await settings(page)
    .getByRole("button", { name: /^Stop trusting/ })
    .click()
  await expect
    .poll(() => calls.filter((call) => call.path === "/config/trust/revoke").map((c) => c.port))
    .toEqual(["4197"])
  // The same path on the window's server is another folder: nothing was written there, and no page asked it about one.
  const pages = /^\/(?:memory|permission\/approved|config\/trust|agent|file)/
  expect(calls.filter((call) => call.port === windowPort && call.method !== "GET")).toEqual([])
  expect(calls.filter((call) => call.port === windowPort && pages.test(call.path))).toEqual([])
  expect(calls.some((call) => call.port === "4197" && call.path.startsWith("/permission/approved"))).toBe(true)
  expect(calls.some((call) => call.port === "4197" && call.path.startsWith("/memory"))).toBe(true)

  // The servers' own page is about the window.
  await pick(page, "Environment & servers")
  await expect(settings(page).getByText("build-box").first()).toBeVisible()
  await expect(settings(page).getByText(note)).toHaveCount(0)
})

for (const [port, has] of [
  ["4197", true],
  [windowPort, false],
] as const)
  test(`review memory ${has ? "is there" : "is not there"} with its settings on ${has ? "the session's" : "only the window's"} engine`, async ({
    page,
  }) => {
    await open(page, port)
    await page.goto(there)
    await ready(page)
    await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }).click()
    await pick(page, "Memory")
    await expect(settings(page).getByRole("textbox", { name: "New memory" })).toBeVisible()
    await expect(settings(page).getByText("Review memory for this repository")).toHaveCount(has ? 1 : 0)
    // The palette opens the same page, and finds the same parts.
    await page.keyboard.press("ControlOrMeta+k")
    const found = page.getByRole("dialog", { name: "Search" })
    await found.getByRole("combobox").fill("review memory")
    await expect(found.getByRole("option", { name: /Review memory for this repository/ })).toHaveCount(has ? 1 : 0)
  })

test("Settings and Search open at once over a session whose server does not answer", async ({ page }) => {
  await open(page)
  // It takes the connection and never says what it can do or how it is set.
  await page.route(
    (url) => url.port === "4197" && /^\/(?:experimental\/capabilities|global\/config)$/.test(url.pathname),
    () => {},
  )
  await page.goto(there)
  await ready(page)
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }).click()
  await expect(settings(page).getByRole("button", { name: "Back to Vector" })).toBeVisible()
  await pick(page, "Environment & servers")
  await expect(settings(page).getByText("build-box").first()).toBeVisible()
  await page.keyboard.press("ControlOrMeta+k")
  const found = page.getByRole("dialog", { name: "Search" })
  await found.getByRole("combobox").fill("vectorscope")
  await expect(found.getByRole("option", { name: /Default models/ }).first()).toBeVisible()
})

test("the session's server is removed while Settings is open: its pages say so and nothing is saved", async ({
  page,
}) => {
  const calls = await open(page)
  await page.goto(there)
  await ready(page)
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }).click()
  await pick(page, "Environment & servers")
  await settings(page)
    .getByRole("button", { name: /build-box/ })
    .last()
    .click()
  await page.getByRole("menuitem", { name: "Delete" }).click()
  const question = page.getByRole("alertdialog")
  if (await question.isVisible().catch(() => false)) await question.getByRole("button").last().click()
  await expect(settings(page).getByText("build-box")).toHaveCount(0)
  calls.length = 0
  await pick(page, "Browser")
  await expect(settings(page).getByText("This session's server was removed")).toBeVisible()
  await expect(use(page)).toHaveCount(0)
  await pick(page, "Appearance")
  await expect(settings(page).getByText("This session's server was removed")).toHaveCount(0)
  expect(calls.filter((call) => call.port === windowPort && call.method !== "GET")).toEqual([])
})

test("with no session behind it, or one on the window's server, Settings uses that one and names none", async ({
  page,
}) => {
  const calls = await open(page)
  for (const path of ["/", `/server/${base64Encode(`http://127.0.0.1:${windowPort}`)}/session/ses_here`]) {
    calls.length = 0
    await page.goto(path)
    await ready(page)
    await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }).click()
    await pick(page, "Browser")
    await expect(use(page)).toBeChecked()
    await expect(settings(page).getByText("the server of the session you came from")).toHaveCount(0)
    expect(calls.filter((call) => call.port === "4197" && call.method !== "GET")).toEqual([])
  }
})

for (const [typed, name] of [
  ["/mcp", "MCP"],
  ["/plugins", "Plugins"],
] as const)
  test(`${typed} in a chat of another server opens that server's Connected tools`, async ({ page }) => {
    const calls = await open(page)
    await page.goto(there)
    await ready(page)
    const editor = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
    await editor.click()
    calls.length = 0
    await page.keyboard.type(typed)
    await expect(page.getByRole("listbox").getByRole("option").first()).toBeVisible()
    await page.keyboard.press("Enter")
    await expect(page.getByRole("dialog").filter({ hasText: name }).first()).toBeVisible()
    await expect(
      page
        .locator('[data-vxs-place="connections"]')
        .getByText(/build-box/)
        .first(),
    ).toBeVisible()
    const tools = /^\/(mcp|connections|plugin)/
    await expect
      .poll(() => calls.filter((call) => call.port === "4197" && tools.test(call.path)).length)
      .toBeGreaterThan(0)
    expect(calls.filter((call) => call.port === windowPort && tools.test(call.path))).toEqual([])
  })
