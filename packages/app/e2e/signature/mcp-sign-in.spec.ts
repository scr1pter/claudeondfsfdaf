// Signing in to an MCP server whose engine runs on another computer (U56.11): the address the browser ended on is pasted
// into a dialog over whatever asked. The engine, the sign-in page and every address here are made up; nothing signs in.
// Run: bunx playwright test e2e/signature/mcp-sign-in.spec.ts (CI only).
import { expect, test, type Page, type Route } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/connections"
import { connections } from "../tools/signature-states/Connections"
import { seedSignature } from "./flag"

const ENGINE = "https://build-box.example.com:4096"
const STATE = "state-of-this-sign-in"
const SIGN_IN = `https://auth.example.com/authorize?state=${STATE}`
const CODE = "made-up-code-7f3a"
const PAGE = "http://127.0.0.1:19876/mcp/oauth/callback"
const ENDED = `${PAGE}?code=${CODE}&state=${STATE}`

type Call = { path: string; body: unknown }

/** The app on another computer's engine, with everything the page sent, printed and opened. */
async function open(page: Page, input: { path?: string; on?: boolean; storage?: Record<string, string> } = {}) {
  const setup = scenario()
  // Set, the engine answers a sign-in's first request only once it resolves.
  const held: { until?: Promise<void> } = {}
  const servers = structuredClone(setup.mock.mcpStatus) as Record<string, { status: string }>
  const calls: Call[] = []
  const sent: string[] = []
  const printed: string[] = []
  page.on("console", (message) => printed.push(message.text()))
  page.on("request", (request) => sent.push(`${request.method()} ${request.url()} ${request.postData() ?? ""}`))
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  const json = (route: Route, body: unknown) =>
    route.fulfill({ json: body, headers: { "access-control-allow-origin": "*" } })
  await page.route(/^https:\/\/build-box\.example\.com:4096\/mcp(?:\/[^?]*)?(?:\?|$)/, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === "GET" && url.pathname === "/mcp") return json(route, servers)
    if (request.method() !== "POST") return route.fallback()
    const [, , name = "", ...rest] = url.pathname.split("/")
    calls.push({ path: url.pathname, body: request.postDataJSON() })
    if (rest.join("/") === "auth") {
      await held.until
      return json(route, { authorizationUrl: SIGN_IN, oauthState: STATE })
    }
    if (rest.join("/") !== "auth/callback") return json(route, true)
    servers[name] = { status: "connected" }
    return json(route, servers[name])
  })
  await page.addInitScript(() => {
    const opened: string[] = []
    Object.assign(window, { opened })
    window.open = (url) => {
      opened.push(String(url))
      return null
    }
  })
  const saved = JSON.parse(setup.storage["vector.global.dat:server"])
  await seedSignature(page, {
    on: input.on,
    settings: { appearance: { reduceAnimations: true } },
    storage: {
      ...setup.storage,
      "vector.settings.dat:defaultServerUrl": ENGINE,
      "vector.global.dat:server": JSON.stringify({
        list: [ENGINE],
        projects: { local: saved.projects.local, [ENGINE]: saved.projects.local },
        lastProject: { local: saved.lastProject.local, [ENGINE]: saved.lastProject.local },
      }),
      "vector.signature.sample.v1": JSON.stringify({ more: { connected: true }, connections }),
      "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: 383 }),
      ...input.storage,
    },
  })
  await page.goto(input.path ?? (input.on === false ? setup.paths.session : "/place/connections"))
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  if (input.on !== false) await page.locator("[data-vxs-sidebar]").waitFor()
  const opened = () => page.evaluate(() => (window as unknown as { opened: string[] }).opened)
  return {
    held,
    calls,
    sent,
    printed,
    opened,
    callbacks: () => calls.filter((call) => call.path.endsWith("/callback")),
  }
}

const authorize = (page: Page) => page.locator('[data-tool="mcp:docs"]').getByRole("button", { name: /^Authorize/ })
const ask = (page: Page, name = "docs") => page.getByRole("dialog", { name: `Sign in to ${name}`, exact: true })
const field = (page: Page) => ask(page).getByRole("textbox", { name: "Address of the page that did not load" })
const finish = (page: Page) => ask(page).getByRole("button", { name: "Finish sign-in" })

/** Everything the page keeps: storage, cookies, saved databases, its address and history entry. */
const kept = (page: Page) =>
  page.evaluate(async () => {
    const databases = await Promise.all(
      (await indexedDB.databases()).map(
        ({ name }) =>
          new Promise<unknown[]>((resolve) => {
            const request = indexedDB.open(name!)
            request.onerror = () => resolve([])
            request.onsuccess = () => {
              const stores = [...request.result.objectStoreNames]
              if (!stores.length) return resolve([])
              const reads = stores.map(
                (store) =>
                  new Promise<unknown>((done) => {
                    const all = request.result.transaction(store).objectStore(store).getAll()
                    all.onsuccess = () => done(all.result)
                    all.onerror = () => done(undefined)
                  }),
              )
              void Promise.all(reads).then(resolve)
            }
          }),
      ),
    )
    return JSON.stringify([
      { ...localStorage },
      { ...sessionStorage },
      document.cookie,
      location.href,
      history.state,
      databases,
    ])
  })

test("the right address finishes the sign-in, and is kept nowhere", async ({ page }) => {
  const app = await open(page)
  await authorize(page).click()
  await expect(field(page)).toBeFocused()
  expect(await app.opened()).toEqual([SIGN_IN])
  await expect(finish(page)).toBeDisabled()

  await page.keyboard.type(ENDED)
  await page.keyboard.press("Enter")
  await expect(ask(page)).toHaveCount(0)
  await expect(page.locator('[data-tool="mcp:docs"]')).toContainText("Connected")
  expect(app.callbacks()).toEqual([{ path: "/mcp/docs/auth/callback", body: { code: CODE } }])

  // The address itself is sent nowhere; its code only to the engine, in the one request that finishes the sign-in.
  const lines = (text: string) =>
    app.sent.filter((line) => line.includes(text) || line.includes(encodeURIComponent(text)))
  expect(lines(PAGE)).toEqual([])
  expect(lines(CODE)).toHaveLength(1)
  expect(lines(CODE)[0]).toContain(`POST ${ENGINE}/mcp/docs/auth/callback`)
  expect(app.printed.join("\n")).not.toContain(CODE)
  expect(app.printed.join("\n")).not.toContain(PAGE)
  // Saved state is written a moment after it changes.
  await page.waitForTimeout(500)
  const after = await kept(page)
  expect(after).toContain("defaultServerUrl")
  expect(after).not.toContain(CODE)
  expect(after).not.toContain(PAGE)
  expect(await page.locator("body").innerText()).not.toContain(CODE)
})

test("a wrong address says what is wrong under the field and keeps the question open", async ({ page }) => {
  const app = await open(page)
  await authorize(page).click()
  await expect(field(page)).toBeFocused()
  await expect(field(page)).toHaveAttribute("autocomplete", "off")
  await expect(field(page)).toHaveAttribute("spellcheck", "false")

  const wrong = {
    "not an address": "This is not a web address. Paste the full address from the browser's address bar.",
    [`${PAGE}?error=access_denied&state=${STATE}`]:
      "The sign-in was not approved. Open the sign-in page again to try again.",
    [`${PAGE}?state=${STATE}`]:
      "This address has no sign-in code. Paste the address of the page the browser went to after you approved.",
    [`${PAGE}?code=${CODE}&state=another`]:
      "This address is from a different sign-in. Open the sign-in page again and paste the newest address.",
  }
  for (const [address, text] of Object.entries(wrong)) {
    await field(page).fill(address)
    // Typing takes the last problem away.
    await expect(ask(page).getByRole("alert")).toHaveCount(0)
    await finish(page).click()
    await expect(ask(page).getByRole("alert")).toHaveText(text)
    await expect(field(page)).toHaveAttribute("aria-invalid", "true")
    await expect(field(page)).toHaveAccessibleDescription(text)
  }
  const box = async (selector: string) => (await ask(page).locator(selector).boundingBox())!
  const problem = await box('[data-part="problem"]')
  const control = await box('[data-component="vxs-text-field"]')
  expect(problem.x).toBe(control.x)
  expect(problem.y - (control.y + control.height)).toBe(6)
  expect(app.callbacks()).toEqual([])

  await ask(page).getByRole("button", { name: "Open the sign-in page again" }).click()
  expect(await app.opened()).toEqual([SIGN_IN, SIGN_IN])
  await field(page).fill(`  ${ENDED}\n`)
  await finish(page).click()
  await expect(ask(page)).toHaveCount(0)
  expect(app.callbacks()).toHaveLength(1)
})

test("the sizes are the add-server dialog's", async ({ page }) => {
  await open(page)
  await authorize(page).click()
  await field(page).fill("not an address")
  await finish(page).click()
  await expect(ask(page).getByRole("alert")).toBeVisible()
  const sizes = await ask(page).evaluate((dialog) => {
    const box = (selector: string) => dialog.querySelector(selector)!.getBoundingClientRect()
    const type = (selector: string) => {
      const style = getComputedStyle(dialog.querySelector(selector)!)
      return `${style.fontWeight} ${style.fontSize}/${style.lineHeight}`
    }
    return {
      dialog: dialog.getBoundingClientRect().width,
      title: type('[data-part="title"]'),
      steps: type('[data-part="description"]'),
      label: type("label"),
      problem: type('[data-part="problem"]'),
      labelToField: box('[data-component="vxs-text-field"]').top - box("label").bottom,
      field: [box('[data-component="vxs-text-field"]').width, box('[data-component="vxs-text-field"]').height],
      buttons: [...dialog.querySelectorAll('[data-vxs="dialog-footer"] button')].map(
        (button) => button.getBoundingClientRect().height,
      ),
    }
  })
  expect(sizes).toEqual({
    dialog: 480,
    title: "600 15px/20px",
    steps: "400 12px/16px",
    label: "500 12px/16px",
    problem: "400 12px/16px",
    labelToField: 6,
    field: [446, 28],
    buttons: [28, 28, 28],
  })
})

const ways: Record<string, (page: Page) => Promise<void>> = {
  Close: (page) => ask(page).getByRole("button", { name: "Close", exact: true }).click(),
  Cancel: (page) => ask(page).getByRole("button", { name: "Cancel", exact: true }).click(),
  Escape: (page) => page.keyboard.press("Escape"),
  "a press outside": (page) => page.mouse.click(700, 60),
}
for (const [name, leave] of Object.entries(ways))
  test(`${name} cancels: nothing is sent, and the focus goes back`, async ({ page }) => {
    const app = await open(page)
    await authorize(page).click()
    await expect(field(page)).toBeFocused()
    await field(page).fill(ENDED)
    await leave(page)
    await expect(ask(page)).toHaveCount(0)
    // The sign-in has ended: its button has the focus again, over the screen it was asked from.
    await expect(authorize(page)).toBeFocused()
    await expect(page).toHaveURL(/\/place\/connections$/)
    expect(app.callbacks()).toEqual([])

    // Asked again, it starts empty.
    await page.keyboard.press("Enter")
    await expect(field(page)).toBeFocused()
    await expect(field(page)).toHaveValue("")
  })

test("over the Plugins dialog, only the question closes", async ({ page }) => {
  const app = await open(page, { path: "/place/connections/plugins" })
  const plugins = page.getByRole("dialog", { name: "Plugins", exact: true })
  const button = plugins.getByRole("button", { name: "Authorize Error monitor" })
  await button.click()
  await expect(ask(page, "errors")).toBeVisible()
  await expect(ask(page, "errors").getByRole("textbox")).toBeFocused()
  // On top, and the only thing a press or a key reaches.
  const at = await ask(page, "errors").evaluate((dialog) => {
    const box = dialog.getBoundingClientRect()
    return dialog.contains(document.elementFromPoint(box.x + box.width / 2, box.y + 20))
  })
  expect(at).toBe(true)
  await page.keyboard.press("Escape")
  await expect(ask(page, "errors")).toHaveCount(0)
  await expect(plugins).toBeVisible()
  await expect(button).toBeFocused()
  await button.click()
  // It listens for a press outside once it has the focus.
  await expect(ask(page, "errors").getByRole("textbox")).toBeFocused()
  await page.mouse.click(700, 20)
  await expect(ask(page, "errors")).toHaveCount(0)
  await expect(plugins).toBeVisible()
  expect(app.callbacks()).toEqual([])
})

test("a second sign-in waits for the first, and each gets its own address", async ({ page }) => {
  const app = await open(page)
  const engine = Promise.withResolvers<void>()
  app.held.until = engine.promise
  await authorize(page).click()
  await page.locator('[data-vxs-connections="screen"]').getByRole("button", { name: "Browse plugins" }).click()
  const plugins = page.getByRole("dialog", { name: "Plugins", exact: true })
  await plugins.getByRole("button", { name: "Authorize Error monitor" }).click()
  await expect.poll(() => app.calls.map((call) => call.path)).toEqual(["/mcp/docs/auth", "/mcp/errors/auth"])
  await expect(page.locator('[data-tool="mcp:docs"]')).toContainText("Finish signing in in your browser")
  engine.resolve()
  await expect(ask(page)).toBeVisible()
  await field(page).fill(ENDED)
  // Both have been answered by now: the other question has not taken this one's place.
  await expect.poll(app.opened).toHaveLength(2)
  await expect(ask(page, "errors")).toHaveCount(0)
  await expect(field(page)).toHaveValue(ENDED)
  await finish(page).click()
  await expect(ask(page, "errors").getByRole("textbox")).toBeFocused()
  await expect(ask(page, "errors").getByRole("textbox")).toHaveValue("")
  await expect(ask(page)).toHaveCount(0)
  await ask(page, "errors").getByRole("textbox").fill(ENDED)
  await ask(page, "errors").getByRole("button", { name: "Finish sign-in" }).click()
  await expect(ask(page, "errors")).toHaveCount(0)
  await expect(plugins).toBeVisible()
  await expect.poll(app.callbacks).toEqual([
    { path: "/mcp/docs/auth/callback", body: { code: CODE } },
    { path: "/mcp/errors/auth/callback", body: { code: CODE } },
  ])
})

// The browser has just opened the sign-in's page, so this one does not wait: its address is to be pasted now.
test("asked while a bug report is being written, it lies over the report, which keeps its words and the focus", async ({
  page,
}) => {
  const app = await open(page)
  const engine = Promise.withResolvers<void>()
  app.held.until = engine.promise
  await authorize(page).click()
  await page.locator("[data-vector-nav-footer]").getByRole("button", { name: "Help", exact: true }).click()
  await page.getByRole("menuitem", { name: "Send feedback", exact: true }).click()
  const report = page.locator('[data-vxs-dialog="feedback"]')
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(report.getByRole("textbox")).toBeFocused()
  await page.keyboard.type("The panel jumps")
  await expect(report.getByRole("textbox")).toHaveValue("The panel jumps")
  engine.resolve()
  await expect(ask(page)).toBeVisible()
  await expect(field(page)).toBeFocused()
  await page.keyboard.type(ENDED)
  await expect(field(page)).toHaveValue(ENDED)
  await finish(page).click()
  await expect(ask(page)).toHaveCount(0)
  await expect.poll(app.callbacks).toHaveLength(1)
  await expect(report.getByRole("textbox")).toHaveValue("The panel jumps")
  await expect(report.getByRole("textbox")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(report).toHaveCount(0)
  await expect(
    page.locator("[data-vector-nav-footer]").getByRole("button", { name: "Help", exact: true }),
  ).toBeFocused()
})

test("asked while a bug report is on its way, Done has the focus after it", async ({ page }) => {
  const app = await open(page)
  const engine = Promise.withResolvers<void>()
  app.held.until = engine.promise
  const service = Promise.withResolvers<void>()
  await page.route("**/api/support/bug-report", async (route) => {
    await service.promise
    return route.fulfill({ json: { delivered: true } })
  })
  await authorize(page).click()
  await page.locator("[data-vector-nav-footer]").getByRole("button", { name: "Help", exact: true }).click()
  await page.getByRole("menuitem", { name: "Send feedback", exact: true }).click()
  const report = page.locator('[data-vxs-dialog="feedback"]')
  await expect(page.getByRole("menu")).toHaveCount(0)
  await report.getByRole("textbox").fill("The panel jumps")
  await report.getByRole("button", { name: "Send report" }).click()
  engine.resolve()
  await expect(field(page)).toBeFocused()
  service.resolve()
  await expect(report).toContainText("Thanks — report sent")
  await expect(field(page)).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(ask(page)).toHaveCount(0)
  await expect(report.getByRole("button", { name: "Done" })).toBeFocused()
})

test("asked while the tour is shown, it ends the tour and has the focus", async ({ page }) => {
  const app = await open(page)
  const engine = Promise.withResolvers<void>()
  app.held.until = engine.promise
  await authorize(page).click()
  const help = page.locator("[data-vector-nav-footer]").getByRole("button", { name: "Help", exact: true })
  await help.click()
  await page.getByRole("menuitem", { name: "Take the tour", exact: true }).click()
  const tour = page.getByRole("dialog", { name: "Tour, welcome" })
  // The closing menu gives the focus to its button first; the tour takes it from there.
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(tour.getByRole("button", { name: "Start" })).toBeFocused()
  engine.resolve()
  await expect(ask(page)).toBeVisible()
  await expect(tour).toHaveCount(0)
  await expect(field(page)).toBeFocused()
  await page.keyboard.type(ENDED)
  await finish(page).click()
  await expect(ask(page)).toHaveCount(0)
  await expect.poll(app.callbacks).toHaveLength(1)
  // The row it was asked from: its Authorize button is gone, so its switch.
  await expect(page.getByRole("switch", { name: "Turn docs on or off" })).toBeFocused()
})

test("asked while Getting started is open, it can be finished with the mouse and leaves it open", async ({ page }) => {
  // Its More row is there until the steps are done or put away.
  const app = await open(page, { storage: { "vector.onboarding.v1": JSON.stringify({ tour: true }) } })
  const engine = Promise.withResolvers<void>()
  app.held.until = engine.promise
  await authorize(page).click()
  await page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: "More" }).click()
  await page.getByRole("menuitem", { name: /^Getting started/ }).click()
  const starting = page.locator('[data-vxs-dialog="getting-started"]')
  await expect(starting).toBeVisible()
  await expect(page.getByRole("menu")).toHaveCount(0)
  engine.resolve()
  await expect(field(page)).toBeFocused()
  await page.keyboard.type(ENDED)
  await finish(page).click()
  await expect(ask(page)).toHaveCount(0)
  await expect.poll(app.callbacks).toHaveLength(1)
  await expect(starting).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(starting).toHaveCount(0)
})

test("asked late over another page, it gives the focus back to what was written there", async ({ page }) => {
  const app = await open(page)
  const engine = Promise.withResolvers<void>()
  app.held.until = engine.promise
  await authorize(page).click()
  await expect.poll(() => app.calls.length).toBe(1)
  await page.keyboard.press("Meta+N")
  const box = page.locator('[data-component="prompt-input"]')
  await box.click()
  await page.keyboard.type("half written")
  engine.resolve()
  await expect(field(page)).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(ask(page)).toHaveCount(0)
  await expect(box).toBeFocused()
  await expect(box).toHaveText("half written")
})

test("asked late over the page it was asked from, it leaves the focus where the person writes", async ({ page }) => {
  const app = await open(page)
  const engine = Promise.withResolvers<void>()
  app.held.until = engine.promise
  await authorize(page).click()
  await expect.poll(() => app.calls.length).toBe(1)
  const filter = page.getByRole("searchbox", { name: "Filter tools" })
  await filter.click()
  await page.keyboard.type("do")
  engine.resolve()
  await expect(field(page)).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(ask(page)).toHaveCount(0)
  await expect(filter).toBeFocused()
  await expect(filter).toHaveValue("do")
})

test("the app's shortcuts wait while it asks", async ({ page }) => {
  await open(page)
  await authorize(page).click()
  await expect(field(page)).toBeFocused()
  const before = page.url()
  // A new session would open at once.
  await page.keyboard.press("Meta+N")
  await page.waitForTimeout(500)
  expect(page.url()).toBe(before)
  await page.keyboard.type("x")
  await expect(field(page)).toHaveValue("x")
  await page.keyboard.press("Escape")
  await expect(ask(page)).toHaveCount(0)
  expect(page.url()).toBe(before)
  // They work again now.
  await page.keyboard.press("Meta+N")
  await expect(page).not.toHaveURL(before)
})

test("with the switch off it is today's dialog", async ({ page }) => {
  const app = await open(page, { on: false })
  await page.getByRole("button", { name: "MCP", exact: true }).click()
  await page.getByRole("dialog").getByText("docs", { exact: true }).click()
  await expect(ask(page)).toBeVisible()
  await expect(page.locator("[data-dialog-layer]")).toHaveCount(2)
  await expect(page.locator("[data-vxs]")).toHaveCount(0)
  await ask(page).getByRole("textbox").fill(ENDED)
  await finish(page).click()
  await expect(ask(page)).toHaveCount(0)
  await expect.poll(app.callbacks).toEqual([{ path: "/mcp/docs/auth/callback", body: { code: CODE } }])
})
