import { base64Encode } from "@vectordevai/core/util/encode"
import { expect, test, type Page } from "../utils/test"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/TerminalTabSwitch"
const projectID = "proj_terminal_tab_switch"
const sessionA = "ses_terminal_tab_a"
const sessionB = "ses_terminal_tab_b"
const titleA = "Alpha session"
const titleB = "Beta session"
const ptyID = "pty_tab_switch"
const server = `http://${process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"}:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`
// Marks the terminal DOM node so a remount (fresh node) is detectable.
const PROBE = "original"

test.use({ viewport: { width: 1440, height: 900 } })

// Terminals are workspace-scoped: switching between tasks in the same
// workspace must keep the terminal mounted and its PTY connection open instead
// of tearing it down and reconnecting.
test("keeps the terminal session alive when switching tasks in a workspace", async ({ page }) => {
  const connections = await setup(page)

  await page.goto(sessionHref(sessionA))
  await expectSessionTitle(page, titleA)

  await page.keyboard.press("Control+Backquote")
  const terminal = page.locator('[data-component="terminal"]')
  await expect(terminal).toBeVisible()
  await expect.poll(() => connections.length).toBe(1)
  await writeProbe(page)

  await switchTask(page, sessionB)
  await expectSessionTitle(page, titleB)
  await expect(terminal).toBeVisible()
  expect(await readProbe(page)).toBe(PROBE)
  expect(connections.length).toBe(1)

  await switchTask(page, sessionA)
  await expectSessionTitle(page, titleA)
  await expect(terminal).toBeVisible()
  expect(await readProbe(page)).toBe(PROBE)
  expect(connections.length).toBe(1)
})

test.describe("the old design", () => {
  test.use({ design: "old" })

  test("the Enter that accepts a word of an input method does not save a terminal's name", async ({ page }) => {
    await setup(page)
    const saved: unknown[] = []
    page.on("request", (request) => {
      if (request.method() === "PUT") saved.push(request.postDataJSON())
    })
    await page.goto(sessionHref(sessionA))
    await expectSessionTitle(page, titleA)
    await page.keyboard.press("Control+Backquote")
    const panel = page.locator("#terminal-panel")
    await panel.getByText("Terminal 1", { exact: true }).dblclick()
    const field = panel.locator('input[type="text"]')
    await expect(field).toBeFocused()
    await field.fill("\u6771\u4eac")
    await field.dispatchEvent("keydown", { key: "Enter", isComposing: true })
    await field.dispatchEvent("keydown", { key: "Escape", isComposing: true })
    await expect(field).toHaveValue("\u6771\u4eac")
    await field.press("Enter")
    await expect(field).toHaveCount(0)
    await expect.poll(() => saved).toContainEqual(expect.objectContaining({ title: "\u6771\u4eac" }))
  })
})

type Probed = HTMLElement & { __e2eProbe?: string }

async function switchTask(page: Page, sessionID: string) {
  const href = sessionHref(sessionID)
  await page.evaluate((next) => {
    history.pushState({}, "", next)
    dispatchEvent(new PopStateEvent("popstate"))
  }, href)
}

async function writeProbe(page: Page) {
  await page.locator('[data-component="terminal"]').evaluate((el, probe) => {
    ;(el as Probed).__e2eProbe = probe
  }, PROBE)
}

async function readProbe(page: Page) {
  return page.locator('[data-component="terminal"]').evaluate((el) => (el as Probed).__e2eProbe)
}

async function setup(page: Page) {
  await mockVectorServer(page, {
    directory,
    project: {
      id: projectID,
      worktree: directory,
      vcs: "git",
      name: "terminal-tab-switch",
      time: { created: 1700000000000, updated: 1700000000000 },
      sandboxes: [],
    },
    provider: {
      all: [
        {
          id: "anthropic",
          name: "Anthropic",
          models: { test: { id: "test", name: "Test", limit: { context: 200_000 } } },
        },
      ],
      connected: ["anthropic"],
      default: { providerID: "anthropic", modelID: "test" },
    },
    sessions: [session(sessionA, titleA, 1700000000000), session(sessionB, titleB, 1700000001000)],
    pageMessages: () => ({ items: [] }),
  })
  // Directory-scoped SDK requests include a query string, so match exact paths. GET /pty lists the location's
  // terminals, as the server does: none until the spec's terminal is created, then that one.
  const terminal = { id: ptyID, title: "Terminal 1" }
  const listed: (typeof terminal)[] = []
  await page.route(
    (url) => ["/pty", `/pty/${ptyID}`, `/pty/${ptyID}/connect-token`].includes(url.pathname),
    (route) => {
      const url = new URL(route.request().url())
      const list = url.pathname === "/pty" && route.request().method() === "GET"
      expect(url.searchParams.get("directory")).toBe(directory)
      if (!list) expect(route.request().method()).toBe(url.pathname === `/pty/${ptyID}` ? "PUT" : "POST")
      if (url.pathname.endsWith("/connect-token")) expect(route.request().headers()["x-vector-ticket"]).toBe("1")
      if (url.pathname === "/pty" && !list && listed.length === 0) listed.push(terminal)
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify(
          list ? listed : url.pathname.endsWith("/connect-token") ? { ticket: "e2e-ticket" } : terminal,
        ),
      })
    },
  )
  const connections: string[] = []
  await page.routeWebSocket(
    (url) => url.pathname === `/pty/${ptyID}/connect`,
    (ws) => {
      const url = new URL(ws.url())
      expect(url.searchParams.get("directory")).toBe(directory)
      expect(url.searchParams.get("ticket")).toBe("e2e-ticket")
      connections.push(ws.url())
    },
  )

  await page.addInitScript(
    ({ directory, server, sessions }) => {
      localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
      localStorage.setItem(
        "vector.global.dat:server",
        JSON.stringify({
          projects: { local: [{ worktree: directory, expanded: true }] },
          lastProject: { local: directory },
        }),
      )
      localStorage.setItem(
        "vector.window.browser.dat:tabs",
        JSON.stringify(sessions.map((sessionId: string) => ({ type: "session", server, sessionId }))),
      )
    },
    { directory, server, sessions: [sessionA, sessionB] },
  )
  return connections
}

function session(id: string, title: string, created: number) {
  return {
    id,
    slug: id,
    projectID,
    directory,
    title,
    version: "dev",
    time: { created, updated: created },
  }
}

function sessionHref(sessionID: string) {
  return `/server/${base64Encode(server)}/session/${sessionID}`
}
