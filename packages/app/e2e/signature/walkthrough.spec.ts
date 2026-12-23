// The quick tour (U48): it is offered once, after a session's first finished reply; it points at places that are
// measured while it shows; and what it borrowed (focus, shortcuts, the sidebar, the browser's native pages) goes back
// whichever way it ends. Run: bunx playwright test e2e/signature/walkthrough.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario, { installScenario, minutes, WARN_ID } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"
const FLAGS_KEY = "vector.onboarding.v1"
type Mode = "expanded" | "rail" | "hidden"
type Input = {
  on?: boolean
  route?: "session" | "new-session" | "home"
  sidebar?: { mode: Mode; width?: number }
  /** Another session waits for an answer from the start. */
  asks?: boolean
  viewport?: { width: number; height: number }
}

/** A session at work, whose reply can be finished and which can be made to ask. */
async function open(page: Page, input: Input = {}) {
  const setup = scenario({ status: "busy" })
  const sent: unknown[] = []
  const state = { busy: true }
  const send = (type: string, properties: object) =>
    sent.push({ directory: setup.directory, payload: { type, properties } })
  const items = setup.mock.pageMessages(WARN_ID, 20).items as { info: Record<string, unknown> }[]
  await page.setViewportSize(input.viewport ?? { width: 1360, height: 860 })
  await installScenario(
    page,
    {
      ...setup,
      mock: {
        ...setup.mock,
        permissions: input.asks ? setup.mock.permissions : [],
        events: () => sent,
        eventRetry: 100,
        sessionStatus: () => (state.busy ? setup.mock.sessionStatus : {}),
        pageMessages: (id) => ({ items: id === WARN_ID ? items : [] }),
      },
    },
    test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  )
  // The command list also searches files; the mock has no answer for that.
  await page.route(/\/find\/file(?:\?|$)/, (route) =>
    route.fulfill({ json: [], headers: { "access-control-allow-origin": "*" } }),
  )
  await seedSignature(page, {
    on: input.on ?? true,
    storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify(input.sidebar ?? { mode: "expanded" }) },
  })
  await page.goto(setup.paths[input.route ?? "session"])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator(input.on === false ? "[data-vector-shell]" : "[data-vxs-header]")).toBeVisible()
  return {
    /** The reply ends, with words or with an error. */
    finish(error?: object) {
      const last = items.at(-1)!
      last.info = {
        ...last.info,
        time: { created: minutes(30), completed: minutes(29) },
        ...(error ? { error } : { finish: "stop" }),
      }
      state.busy = false
      send("message.updated", { info: last.info })
      send("session.status", { sessionID: WARN_ID, status: { type: "idle" } })
    },
    asks: () =>
      send("permission.asked", {
        id: "per_new",
        sessionID: WARN_ID,
        permission: "bash",
        patterns: ["pnpm test"],
        always: [],
        metadata: {},
      }),
  }
}

const card = (page: Page, step?: "welcome" | number) =>
  page.locator(step === undefined ? "[data-vxs-tour]" : `[data-vxs-tour="${step}"]`)
const button = (page: Page, name: string) => card(page).getByRole("button", { name, exact: true })
const prompt = (page: Page) => page.locator('[data-vxs-prompt] [data-component="prompt-input"]')
const mod = (page: Page) =>
  page.evaluate(() => (/(Mac|iPhone|iPad)/.test(navigator.platform) ? "Meta" : "Control"))
const saved = (page: Page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}")["tour-signature"] ?? false, FLAGS_KEY)
const sidebar = (page: Page) =>
  page.evaluate((key) => {
    const state = JSON.parse(localStorage.getItem(key) ?? "{}")
    return { mode: state.mode, width: state.width }
  }, SIDEBAR_KEY)

async function replay(page: Page) {
  await page.locator('[data-vector-nav-footer] button[aria-label="Help"]').click()
  await page.getByRole("menuitem", { name: "Take the tour" }).click()
  await expect(card(page, "welcome")).toBeVisible()
}

/** Loads the page again with what the app saved: the seed would write the first values once more. */
async function reload(page: Page) {
  const kept = await page.evaluate((keys) => keys.map((key) => [key, localStorage.getItem(key)] as const), [
    FLAGS_KEY,
    SIDEBAR_KEY,
  ])
  await page.addInitScript((entries) => entries.forEach(([key, value]) => value && localStorage.setItem(key, value)), kept)
  await page.reload()
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator("[data-vxs-header]")).toBeVisible()
}

/** Long enough for a tour that should not come: the reply settles for 600 ms, and the page asks for news every 100. */
const wait = (page: Page) => page.waitForTimeout(1500)

test("starts after a finished reply and not on load, and Done keeps it away", async ({ page }) => {
  const session = await open(page)
  await wait(page)
  await expect(card(page)).toHaveCount(0)

  session.finish()
  await expect(card(page, "welcome")).toBeVisible()
  await expect(page.getByRole("dialog", { name: "Tour, welcome" })).toHaveCount(1)
  await expect(button(page, "Start")).toBeFocused()
  for (const [step, title] of [
    [1, "Ask for anything"],
    [2, "Your work lives here"],
    [3, "See what Vector did"],
    [4, "Find anything"],
  ] as const) {
    await page.keyboard.press("Enter")
    await expect(page.getByRole("dialog", { name: `Tour, step ${step} of 4` })).toContainText(title)
    await expect(button(page, step === 4 ? "Done" : "Next")).toBeFocused()
  }
  expect(await saved(page)).toBe(false)
  await page.keyboard.press("Enter")
  await expect(card(page)).toHaveCount(0)
  expect(await saved(page)).toBe(true)
  await reload(page)
  await wait(page)
  await expect(card(page)).toHaveCount(0)
})

test("Skip keeps it away when the next reply finishes", async ({ page }) => {
  const first = await open(page)
  first.finish()
  await button(page, "Skip").click()
  await expect(card(page)).toHaveCount(0)
  expect(await saved(page)).toBe(true)

  // The same person, another session at work: the seed writes the flags once more, so the saved ones follow it.
  const again = await page.context().newPage()
  const second = await open(again)
  await again.evaluate((key) => localStorage.setItem(key, JSON.stringify({ "tour-signature": true })), FLAGS_KEY)
  second.finish()
  await wait(again)
  await expect(card(again)).toHaveCount(0)
})

test("does not start after a reply that failed, over a draft, or while a session waits for an answer", async ({ page }) => {
  const failed = await open(page)
  failed.finish({ name: "MessageAbortedError", data: { message: "Stopped" } })
  await wait(page)
  await expect(card(page)).toHaveCount(0)

  const typing = await page.context().newPage()
  const drafted = await open(typing)
  await prompt(typing).click()
  await typing.keyboard.type("And then")
  drafted.finish()
  await wait(typing)
  await expect(card(typing)).toHaveCount(0)

  const waiting = await page.context().newPage()
  const asked = await open(waiting, { asks: true })
  asked.finish()
  await wait(waiting)
  await expect(card(waiting)).toHaveCount(0)
})

test("Tab stays inside, Back and the dots move, and nothing under the tour is reached", async ({ page }) => {
  await open(page)
  await prompt(page).click()
  await replay(page)
  const url = page.url()
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent)
  const tab = async (key: string, count: number) => {
    const names: (string | null | undefined)[] = []
    for (let index = 0; index < count; index++) {
      await page.keyboard.press(key)
      names.push(await focused())
    }
    return names
  }
  expect(await tab("Tab", 3)).toEqual(["Skip", "Start", "Skip"])
  await button(page, "Start").click()
  await expect(button(page, "Back")).toHaveCount(0)
  await page.getByRole("button", { name: "Go to step 3" }).click()
  await expect(card(page, 3)).toBeVisible()
  await expect(page.getByRole("button", { name: "Go to step 3" })).toHaveAttribute("aria-current", "step")
  const dots = [1, 2, 3, 4].map((step) => `Go to step ${step}`)
  expect(await tab("Tab", 7)).toEqual([...dots, "Back", "Next", dots[0]])
  expect(await tab("Shift+Tab", 2)).toEqual(["Next", "Back"])
  await page.keyboard.press("Space")
  await expect(card(page, 2)).toBeVisible()
  await expect(button(page, "Next")).toBeFocused()
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("ArrowLeft")
  await expect(card(page, 1)).toBeVisible()
  await page.keyboard.press("ArrowRight")
  await expect(card(page, 2)).toBeVisible()

  // Shortcuts, letters and clicks: a new session, the sidebar, the message box, a row under the dimmed window.
  await page.keyboard.press(`${await mod(page)}+n`)
  await page.keyboard.press(`${await mod(page)}+b`)
  await page.keyboard.press(`${await mod(page)}+k`)
  await page.keyboard.type("hello")
  await page.mouse.click(120, 92)
  await page.mouse.click(700, 790)
  await expect(card(page, 2)).toBeVisible()
  await expect(button(page, "Next")).toBeFocused()
  await expect(page.getByRole("dialog")).toHaveCount(1)
  await expect(page.locator("[data-vxs-sidebar]")).toHaveAttribute("data-mode", "expanded")
  await expect(prompt(page)).toHaveText("")
  expect(page.url()).toBe(url)

  // And they work again afterwards.
  await page.keyboard.press("Escape")
  await expect(card(page)).toHaveCount(0)
  await page.keyboard.press(`${await mod(page)}+b`)
  await expect(page.locator("[data-vxs-sidebar]")).toHaveCount(0)
})

for (const mode of ["hidden", "rail"] as const)
  test(`opens the sidebar from ${mode} for the stops, and Escape gives it and the focus back`, async ({ page }) => {
    const session = await open(page, { sidebar: { mode, width: 300 } })
    await prompt(page).click()
    session.finish()
    await expect(card(page, "welcome")).toBeVisible()
    expect((await sidebar(page)).mode).toBe(mode)
    await page.keyboard.press("Enter")
    await expect(page.locator("[data-vxs-sidebar]")).toHaveAttribute("data-mode", "expanded")
    await page.keyboard.press("Enter")
    await expect(card(page, 2).locator('[data-part="arrow"]')).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(card(page)).toHaveCount(0)
    await expect.poll(() => sidebar(page)).toEqual({ mode, width: 300 })
    await expect(prompt(page)).toBeFocused()
    expect(await saved(page)).toBe(true)
  })

test("a reload in the middle gives the sidebar back too", async ({ page }) => {
  await open(page, { sidebar: { mode: "hidden", width: 300 } })
  // Help is in the sidebar, so the tour comes from the command list here.
  await page.keyboard.press(`${await mod(page)}+k`)
  await page.getByPlaceholder("Search files, commands, and sessions").fill("Take the tour")
  await page.getByRole("dialog").getByText("Take the tour", { exact: true }).click()
  await expect(card(page, "welcome")).toBeVisible()
  await button(page, "Start").click()
  await expect.poll(async () => (await sidebar(page)).mode).toBe("expanded")
  await reload(page)
  await expect.poll(() => sidebar(page)).toEqual({ mode: "hidden", width: 300 })
  await expect(page.locator("[data-vxs-sidebar]")).toHaveCount(0)
})

test("a permission request closes it without counting it as seen", async ({ page }) => {
  const session = await open(page, { sidebar: { mode: "rail" } })
  session.finish()
  await button(page, "Start").click()
  await expect(card(page, 1)).toBeVisible()
  session.asks()
  await expect(card(page)).toHaveCount(0)
  expect(await saved(page)).toBe(false)
  await expect.poll(async () => (await sidebar(page)).mode).toBe("rail")
})

/** The lit hole and the card, against the place itself. */
const measured = (page: Page, place: string) =>
  page.evaluate((selector) => {
    const box = (element: Element | null) => {
      const rect = element!.getBoundingClientRect()
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    }
    return {
      hole: box(document.querySelector('[data-vxs-tour-layer] > [data-part="hole"]')),
      card: box(document.querySelector("[data-vxs-tour]")),
      place: box(document.querySelector(selector)),
    }
  }, place)

for (const width of [228, 383, 460])
  test(`the stops follow a sidebar ${width} wide`, async ({ page }) => {
    await open(page, { sidebar: { mode: "expanded", width } })
    await replay(page)
    await button(page, "Start").click()
    const at = async (step: number, place: string) => {
      await expect(card(page, step)).toBeVisible()
      await expect(page.locator("[data-vxs-tour-layer]")).not.toHaveAttribute("data-moving")
      return measured(page, place)
    }
    const message = await at(1, '[data-vxs-prompt] [data-vxs-composer="box"]')
    expect(message.hole.left).toBeCloseTo(message.place.left - 6, 0)
    expect(message.hole.right).toBeCloseTo(message.place.right + 6, 0)
    expect(message.card.bottom).toBeCloseTo(message.hole.top - 12, 0)

    await button(page, "Next").click()
    const list = await at(2, '[data-vxs-part="sidebar-scroller"]')
    expect(list.hole.left).toBe(2)
    expect(list.hole.right).toBeCloseTo(width - 2, 0)
    expect(list.card.left).toBeCloseTo(width + 10, 0)
    // The window gets smaller under it: the hole and the card go along.
    await page.setViewportSize({ width: 1200, height: 720 })
    await expect.poll(async () => (await measured(page, '[data-vxs-part="sidebar-scroller"]')).hole.bottom).toBeLessThan(720)
    const smaller = await measured(page, '[data-vxs-part="sidebar-scroller"]')
    expect(smaller.hole.bottom).toBeCloseTo(smaller.place.bottom + 6, 0)

    await button(page, "Next").click()
    const tools = await at(3, '[data-vxs-header] [data-vxs-tool="changes"]')
    expect(tools.hole.left).toBeLessThan(tools.place.left)
    expect(tools.card.top).toBeCloseTo(tools.hole.bottom + 12, 0)
    expect(tools.card.right).toBeLessThanOrEqual(1200 - 6)

    await button(page, "Next").click()
    const search = await at(4, '[data-tour="tour-search"]')
    expect(search.hole.left).toBeCloseTo(search.place.left - 6, 0)
    expect(search.card.left).toBeCloseTo(width + 10, 0)
    await button(page, "Done").click()
    await expect(card(page)).toHaveCount(0)
    expect((await sidebar(page)).width ?? 383).toBe(width)
  })

test("replay from Help on New session centres what it cannot point at, and gives focus back to Help", async ({ page }) => {
  await open(page, { route: "new-session" })
  await replay(page)
  await button(page, "Start").click()
  await expect(page.locator('[data-vxs-tour-layer] > [data-part="hole"]')).toHaveCount(1)
  await page.getByRole("button", { name: "Go to step 3" }).click()
  await expect(card(page, 3)).toBeVisible()
  await expect(page.locator('[data-vxs-tour-layer] > [data-part="hole"]')).toHaveCount(0)
  await expect(card(page).locator('[data-part="arrow"]')).toHaveCount(0)
  const box = (await card(page).boundingBox())!
  // The middle of the stage, beside the 383 px sidebar.
  expect(box.x + box.width / 2).toBeCloseTo(383 + (1360 - 383) / 2, 0)
  await page.keyboard.press("Escape")
  await expect(card(page)).toHaveCount(0)
  await expect(page.locator('[data-vector-nav-footer] button[aria-label="Help"]')).toBeFocused()
  // A replay is not the first showing.
  expect(await saved(page)).toBe(false)
})

test("the browser's native pages hide once and show once", async ({ page }) => {
  await page.addInitScript(() => {
    const calls: unknown[] = []
    Object.assign(window, {
      calls,
      api: {
        runBrowserAgent: (input: { command: string; visible?: boolean }) => {
          if (input.command === "setVisible") calls.push(input.visible)
          return Promise.resolve({})
        },
      },
    })
  })
  await open(page)
  const calls = () => page.evaluate(() => (window as unknown as { calls: boolean[] }).calls)
  await wait(page)
  const before = (await calls()).length
  await replay(page)
  await expect.poll(async () => (await calls()).slice(before)).toEqual([false])
  await button(page, "Start").click()
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("Escape")
  await expect(card(page)).toHaveCount(0)
  await wait(page)
  expect((await calls()).slice(before)).toEqual([false, true])
})

test("switched off, a finished reply and Help never open it", async ({ page }) => {
  const session = await open(page, { on: false })
  session.finish()
  await wait(page)
  await expect(page.locator("[data-vxs-tour-layer]")).toHaveCount(0)
  await expect(page.locator("[data-vector-shell]")).toHaveCount(1)
})
