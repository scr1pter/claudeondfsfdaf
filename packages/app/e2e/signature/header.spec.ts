// The Signature session header (U10): row 1 is 44 tall and row 2 32, the toolbar keeps today's hooks, the menus and
// popovers take the keyboard, and the labels fold away at 1100. With the flag off, today's header is untouched.
// Run: bunx playwright test e2e/signature/header.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario from "../tools/signature-scenarios/header"
import base, { installScenario, projects, type Scenario } from "../tools/signature-scenarios/base"
import panels from "../tools/signature-scenarios/panels"
import simulator, { SIM_BRANCH, SIM_TITLE } from "../tools/signature-scenarios/simulator"
import { installSseTransport } from "../utils/sse-transport"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"
// The board's two Live items that are no sessions of this server: the dev sample gives them (signature/data/sample.ts).
const SAMPLE_KEY = "vector.signature.sample.v1"
const LIVE_SAMPLE = JSON.stringify({
  live: [
    { title: "Vectorscope review · PR #2184", state: "running", kind: "scope", ago: 1, age: 41 },
    { title: "Reproduce Windows packaging limit", state: "running", kind: "cloud", ago: 4, age: 40 },
  ],
})

async function open(
  page: Page,
  input: { on?: boolean; mode?: "expanded" | "rail" | "hidden"; width?: number; setup?: Scenario } = {},
) {
  const setup = input.setup ?? scenario()
  await page.setViewportSize({ width: input.width ?? 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on ?? true,
    storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: input.mode ?? "expanded" }) },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

// Layout size, so a popover measured while it scales in reads its final width.
const box = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluate((node) => ({ width: (node as HTMLElement).offsetWidth, height: (node as HTMLElement).offsetHeight }))

const focused = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute("data-vxs-part") ?? document.activeElement?.tagName)

test("flag on: one row with the session's menu beside its title, and the toolbar keeps today's hooks", async ({
  page,
}) => {
  await open(page)
  expect((await box(page, "[data-vxs-header]")).height).toBe(44)
  // The transcript's own row holds nothing here and takes no room.
  expect((await box(page, "[data-vxs-row2]")).height).toBe(0)
  await expect(page.locator('[data-vxs-header] [data-vxs-part="header-menu"]')).toBeVisible()
  // Today's three tools keep the hook; Panels joins them once a pane file is registered.
  expect(
    await page
      .locator("[data-vxs-header] [data-vector-session-tool]")
      .evaluateAll((tools) => tools.map((tool) => tool.getAttribute("data-vxs-tool"))),
  ).toEqual(["tasks", "changes", "terminal", "panels"])
  const tasks = page.locator('[data-vxs-tool="tasks"]')
  await expect(tasks).toHaveAttribute("aria-pressed", "false")
  await expect(tasks).toHaveAttribute("aria-controls", "vector-bg-tasks")
  const chip = page.locator('[data-vxs-part="branch-chip"]')
  await expect(chip).toHaveAttribute("aria-haspopup", "dialog")
  expect((await box(page, '[data-vxs-part="branch-chip"]')).width).toBeLessThanOrEqual(180)
})

test("flag on: one of Changes and Panels is lit for the open pane, Terminal for the terminal", async ({ page }) => {
  await open(page)
  const tool = (name: string) => page.locator(`[data-vxs-header] [data-vxs-tool="${name}"]`)
  const pressed = () =>
    page
      .locator("[data-vxs-header] [data-vector-session-tool]")
      .evaluateAll((tools) => tools.map((node) => node.getAttribute("aria-pressed")).join(" "))
  expect(await pressed()).toBe("false false false false")
  await expect(tool("changes")).toHaveAttribute("aria-controls", "review-panel")
  await expect(tool("terminal")).toHaveAttribute("aria-controls", "terminal-panel")

  // Another pane lights Panels and leaves Changes unlit.
  await tool("panels").click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Context" }).click()
  await expect(page.locator("#review-panel")).toHaveAttribute("aria-hidden", "false")
  await expect.poll(pressed).toBe("false false false true")
  await expect(tool("panels")).toHaveAttribute("data-active", "")
  // Changes still says the panel it controls is open.
  await expect(tool("changes")).toHaveAttribute("aria-expanded", "true")

  // An unlit Changes brings its pane forward; lit, it closes the panel.
  await tool("changes").click()
  await expect(page.locator('#review-panel [data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "review")
  await expect.poll(pressed).toBe("false true false false")
  await expect(tool("panels")).not.toHaveAttribute("data-active")
  await tool("changes").click()
  await expect(page.locator("#review-panel")).toHaveAttribute("aria-hidden", "true")
  await expect.poll(pressed).toBe("false false false false")
  await expect(tool("changes")).toHaveAttribute("aria-expanded", "false")

  await tool("terminal").click()
  await expect(page.locator("#terminal-panel")).toHaveAttribute("aria-hidden", "false")
  await expect.poll(pressed).toBe("false false true false")
})

test("flag on: a session with no changed file and no task draws no count badge", async ({ page }) => {
  // The Simulator board's session (signature-scenarios/simulator.ts): at work on `main` in a clean checkout.
  await open(page, { setup: simulator({ status: "busy" }) })
  const header = page.locator("[data-vxs-header]")
  await expect(header.locator("[data-vector-session-title]")).toHaveText(SIM_TITLE)
  await expect(header.locator('[data-vxs-part="branch-chip"]')).toContainText(SIM_BRANCH)
  await expect(header.locator('[data-vxs-tool="tasks"]')).toBeVisible()
  await expect(header.locator("[data-vector-session-count]")).toHaveCount(0)

  // Beside Context only Panels is lit, and still no badge.
  await header.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Context" }).click()
  await expect(header.locator('[data-vxs-tool="panels"]')).toHaveAttribute("aria-pressed", "true")
  await expect(header.locator('[data-vxs-tool="changes"]')).toHaveAttribute("aria-pressed", "false")
  await expect(header.locator("[data-vector-session-count]")).toHaveCount(0)

  // Changes brought forward agrees with the header: its chip counts nothing and the pane lists no file.
  await header.locator('[data-vxs-tool="changes"]').click()
  const chip = page.locator('#review-panel [data-vxs-part="panel-strip"]').getByRole("tab", { name: "Changes" })
  await expect(chip).toHaveAttribute("aria-selected", "true")
  await expect(chip).toHaveText("Changes")
  await expect(page.locator('#review-panel [data-vxs-part="panel-body"]')).toContainText("0 files changed")
})

test("flag on: the Panels menu lists the panes with the boards' glyphs and works by keyboard", async ({ page }) => {
  await open(page)
  const trigger = page.locator('[data-vxs-header] [data-vxs-tool="panels"]')
  await trigger.focus()
  await page.keyboard.press("Enter")
  const menu = page.locator("[data-vxs-panels-menu]")
  const rows = menu.locator('[role="menuitemradio"], [role="menuitem"]')
  await expect(rows).toHaveText([/^Changes/, /^Browser/, /^Plan/, /^Artifacts/, /^Context/, /^Show side panel/])
  expect((await box(page, "[data-vxs-panels-menu]")).width).toBe(252)
  // Browser and Context are the boards' own drawings (FRAME 4.6), not the icon set's.
  await expect(menu.getByRole("menuitemradio", { name: "Browser" }).locator('svg rect[rx="2.5"]')).toHaveCount(1)
  await expect(
    menu.getByRole("menuitemradio", { name: "Context" }).locator('svg[viewBox="0 0 14 14"] circle'),
  ).toHaveCount(1)

  // Focus moves in on open; the arrows, Home and End move; Escape hands focus back.
  await expect(rows.first()).toBeFocused()
  await page.keyboard.press("End")
  await expect(rows.last()).toBeFocused()
  await page.keyboard.press("Home")
  await page.keyboard.press("ArrowDown")
  await expect(menu.getByRole("menuitemradio", { name: "Browser" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(page.locator("#review-panel")).toHaveAttribute("aria-hidden", "true")

  // A pick by key opens the pane, closes the menu and hands focus back.
  await page.keyboard.press("Enter")
  await expect(rows.first()).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(page.locator('#review-panel [data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "preview")
  await expect(trigger).toHaveAttribute("aria-pressed", "true")

  // The open pane carries the check, and the last row now hides the panel.
  await page.keyboard.press("Enter")
  await expect(menu.getByRole("menuitemradio", { name: "Browser" })).toHaveAttribute("aria-checked", "true")
  await expect(rows.last()).toHaveText(/^Hide side panel/)
  await expect(rows.first()).toBeFocused()
  await page.keyboard.press("End")
  await expect(rows.last()).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.locator("#review-panel")).toHaveAttribute("aria-hidden", "true")
  await expect(trigger).toHaveAttribute("aria-pressed", "false")
})

test("flag on: the context ring opens the small pop-up, and its details the Context pane", async ({ page }) => {
  await open(page)
  const ring = page.getByRole("button", { name: "View context usage", exact: true })
  const popup = page.getByRole("dialog", { name: "Context", exact: true })
  const panel = page.locator("#review-panel")
  await expect(ring).toHaveCount(1)
  await expect(ring).toHaveAttribute("aria-haspopup", "dialog")
  await expect(ring).toHaveAttribute("aria-expanded", "false")

  await ring.click()
  await expect(popup).toContainText("38% used")
  await expect(ring).toHaveAttribute("aria-expanded", "true")
  await expect(panel).toHaveAttribute("aria-hidden", "true")
  // It stands over the typing bar, which stays free: 360 wide, 6 above it, its right end over the ring's.
  await expect
    .poll(async () => {
      const [from, box, to] = [
        await ring.boundingBox(),
        await page.locator('[data-vxs-composer="box"]').boundingBox(),
        await popup.boundingBox(),
      ]
      if (!from || !box || !to) return undefined
      return {
        width: to.width,
        gap: Math.round(box.y - to.y - to.height),
        right: Math.round(to.x + to.width - from.x - from.width),
      }
    })
    .toEqual({ width: 360, gap: 6, right: 0 })
  await page.keyboard.press("Escape")
  await expect(popup).toHaveCount(0)
  await expect(ring).toBeFocused()

  // The ring closes it too, and what it shows in full is the Context pane.
  await ring.click()
  await expect(popup).toBeVisible()
  await ring.click()
  await expect(popup).toHaveCount(0)
  await ring.click()
  await popup.getByRole("button", { name: "Session details" }).click()
  await expect(popup).toHaveCount(0)
  await expect(panel.locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "context")
})

test("flag on: under the typing bar is one ring with the share of the context, and its card says the rest", async ({
  page,
}) => {
  await open(page)
  const row = page.locator('[data-component="vxs-chip-row"]')
  const ring = row.getByRole("button", { name: "View context usage", exact: true })
  await expect(ring).toHaveText("38%")
  await expect(row.locator("circle[stroke-dasharray]")).toHaveCount(1)
  // Nowhere else in the chat.
  await expect(page.locator('[data-vxs-header] [data-vxs-part="ring"]')).toHaveCount(0)
  await ring.hover()
  const card = page.locator('[data-vxs-part="ring-tip"]')
  await expect(card).toContainText("Context38% used")
  await expect(card).toContainText("Session costCodium")
  await expect(card).toContainText("Codium plan64% left")
  await ring.click()
  await expect(page.getByRole("dialog", { name: "Context", exact: true })).toContainText(
    "Codium · 64% of this month left · renews Dec 1",
  )
})

test("flag on: the pop-up of the context stays open over the ring's hover card, and one Escape closes it", async ({
  page,
}) => {
  await open(page)
  const ring = page.getByRole("button", { name: "View context usage", exact: true })
  const popup = page.getByRole("dialog", { name: "Context", exact: true })
  const card = page.locator('[data-vxs-part="ring-tip"]')

  // The mouse has been on the ring for a while, comes for a quick click, or it is opened by keyboard.
  const ways = [
    async () => {
      await ring.hover()
      await expect(card).toBeVisible()
      await ring.click()
    },
    () => ring.click(),
    async () => {
      await ring.focus()
      await page.keyboard.press("Enter")
    },
  ]
  for (const way of ways) {
    await page.mouse.move(400, 500)
    await way()
    await expect(popup).toBeVisible()
    // Longer than the hover card takes to come and go.
    await page.waitForTimeout(900)
    await expect(popup).toBeVisible()
    await expect(card).toHaveCount(0)
    await page.keyboard.press("Escape")
    await expect(popup).toHaveCount(0)
    await expect(ring).toBeFocused()
    await ring.blur()
    await expect(card).toHaveCount(0)
  }
})

test("flag on: the ring's hover card shows its labels whole beside a long value", async ({ page }) => {
  const setup = base()
  const messages = setup.mock.pageMessages
  setup.mock.pageMessages = (id, limit, before) => {
    const loaded = messages(id, limit, before) as { items: { info: Record<string, unknown>; parts: unknown[] }[] }
    return {
      ...loaded,
      items: loaded.items.map((item) =>
        item.info.role === "assistant"
          ? { ...item, info: { ...item.info, providerID: "openai", modelID: "gpt-5" } }
          : item,
      ),
    }
  }
  await open(page, { setup })
  await page.getByRole("button", { name: "View context usage", exact: true }).hover()
  const card = page.locator('[data-vxs-part="ring-tip"]')
  await expect(card).toContainText("Cost unknown")
  expect(
    await card
      .locator('[data-vxs-part="tip-label"]')
      .evaluateAll((labels) => labels.filter((label) => label.scrollWidth > label.clientWidth).length),
  ).toBe(0)
})

test("flag on: the session menu takes the keyboard and gives focus back", async ({ page }) => {
  await open(page)
  const trigger = page.getByRole("button", { name: "More options" })
  await trigger.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menuitem").first()).toBeFocused()
  await page.keyboard.press("End")
  await expect(page.getByRole("menuitem").last()).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test("flag on: the branch search names the row Enter takes, and none before a key or a letter", async ({ page }) => {
  // No agent works here, so the branches can be switched.
  const idle = scenario()
  await open(page, {
    setup: {
      ...idle,
      setup: async (page, baseURL) => {
        await idle.setup?.(page, baseURL)
        await page.route(/\/session\/status(?:\?|$)/, (route) =>
          route.fulfill({ json: {}, headers: { "access-control-allow-origin": "*" } }),
        )
      },
    },
  })
  await page.locator('[data-vxs-part="branch-chip"]').click()
  const dialog = page.getByRole("dialog", { name: "Switch branch" })
  const field = dialog.getByRole("combobox")
  const marked = dialog.locator("[data-active]")
  await expect(field).toBeFocused()
  await expect(field).not.toHaveAttribute("aria-activedescendant")
  await expect(marked).toHaveCount(0)
  for (const key of ["ArrowDown", "z"]) {
    await page.keyboard.press(key)
    await expect(marked).toHaveCount(1)
    await expect(field).toHaveAttribute("aria-activedescendant", (await marked.getAttribute("id")) ?? "")
  }
  await expect(marked).toHaveText("Create branch")
})

test("flag on: Enter before the branches are read takes the branch with that name, and makes none", async ({
  page,
}) => {
  const idle = scenario()
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
  const read = Promise.withResolvers<void>()
  const asked: unknown[] = []
  await open(page, {
    setup: {
      ...idle,
      setup: async (page, baseURL) => {
        await idle.setup?.(page, baseURL)
        await page.route(/\/session\/status(?:\?|$)/, (route) => route.fulfill({ json: {}, headers }))
        await page.route(/\/vcs\/branches(?:\?|$)/, async (route) => {
          await read.promise
          return route.fulfill({
            json: {
              current: SIM_BRANCH,
              branches: [
                { name: SIM_BRANCH, current: true },
                { name: "main", current: false },
              ],
            },
            headers,
          })
        })
        await page.route(/\/vcs\/switch(?:\?|$)/, (route) => {
          if (route.request().method() === "POST") asked.push(route.request().postDataJSON())
          return route.fulfill({ json: { branch: "main" }, headers })
        })
      },
    },
  })
  await page.locator('[data-vxs-part="branch-chip"]').click()
  const dialog = page.getByRole("dialog", { name: "Switch branch" })
  await dialog.getByRole("combobox").fill("main")
  await expect(dialog.locator("[data-active]")).toHaveCount(0)
  await page.keyboard.press("Enter")
  read.resolve()
  await expect(dialog).toHaveCount(0)
  await expect.poll(() => asked).toEqual([{ branch: "main", create: false }])
})

for (const worktree of [false, true]) {
  const where = worktree ? "a worktree of its own" : "the main checkout"
  test(`flag on: in ${where}, the branch menu ${worktree ? "says how the work comes back" : "has no word on worktrees"}`, async ({
    page,
  }) => {
    const plain = scenario()
    const directory = projects[0]!.directory
    await open(page, {
      setup: {
        ...plain,
        setup: async (page, baseURL) => {
          await plain.setup?.(page, baseURL)
          if (!worktree) return
          await page.route(/\/project(?:\?|$)/, (route) =>
            route.fulfill({
              json: [
                {
                  id: "proj_vector",
                  worktree: `${directory}-main`,
                  vcs: "git",
                  sandboxes: [directory],
                  time: { created: 1, updated: 1 },
                },
              ],
              headers: { "access-control-allow-origin": "*" },
            }),
          )
        },
      },
    })
    await page.locator('[data-vxs-part="branch-chip"]').click()
    const dialog = page.getByRole("dialog", { name: "Switch branch" })
    await expect(dialog.locator('[data-vxs-part="branch-row"]').first()).toBeVisible()
    await expect(dialog.getByText("then merge scope-evidence in the main checkout")).toHaveCount(worktree ? 1 : 0)
  })
}

test("flag on: the branch chip opens Switch branch with the search field focused", async ({ page }) => {
  await open(page)
  await page.locator('[data-vxs-part="branch-chip"]').click()
  const dialog = page.getByRole("dialog", { name: "Switch branch" })
  await expect(dialog).toBeVisible()
  expect((await box(page, "[data-vxs-branch-popover]")).width).toBe(300)
  await expect(dialog.getByRole("combobox")).toBeFocused()
  await expect(dialog.locator('[data-vxs-part="branch-row"][aria-current="true"]')).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
})

test("flag on, rail: the Live pill opens its list from the keyboard, needs-you first", async ({ page }) => {
  const setup = scenario()
  await open(page, { mode: "rail", setup: { ...setup, storage: { ...setup.storage, [SAMPLE_KEY]: LIVE_SAMPLE } } })
  const pill = page.locator('[data-vxs-part="live-pill"]')
  await expect(pill).toHaveAttribute("aria-label", "Live: 1 needs you, 3 running")
  await pill.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog", { name: "Live" })).toBeVisible()
  expect((await box(page, "[data-vxs-live-popover]")).width).toBe(320)
  await expect(page.locator('[data-vxs-part="live-row"]')).toHaveCount(4)
  await expect(page.locator('[data-vxs-part="live-row"]').first()).toHaveAttribute("data-state", "needs")
  expect(await focused(page)).toBe("live-close")
  await page.keyboard.press("Tab")
  expect(await focused(page)).toBe("live-row")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog", { name: "Live" })).toHaveCount(0)
  await expect(pill).toBeFocused()
})

test("flag on, hidden: Show sidebar, Back and Forward sit in row 1's room with the sidebar's drawings", async ({
  page,
}) => {
  await open(page, { mode: "hidden" })
  // The frame draws the one set (frame/hidden-chrome.tsx); the header keeps its room and has no buttons of its own.
  const group = page.locator('[data-vxs-part="hidden-chrome"]')
  await expect(page.getByRole("button", { name: /^(Show sidebar|Back|Forward)$/ })).toHaveCount(3)
  const rect = (selector: string) =>
    page.locator(selector).evaluate((node) => {
      const { x, y, width, height } = node.getBoundingClientRect()
      return { x, y, width, height }
    })
  expect(await rect('[data-vxs-part="hidden-chrome"]')).toEqual({ x: 12, y: 8, width: 84, height: 28 })
  expect(await rect('[data-vxs-part="header-sidebar-room"]')).toEqual({ x: 12, y: 8, width: 84, height: 28 })
  const button = (name: string) => group.getByRole("button", { name })
  expect(
    await group
      .getByRole("button")
      .evaluateAll((nodes) =>
        nodes.map((node) => `${node.getAttribute("aria-label")} ${node.clientWidth}x${node.clientHeight}`),
      ),
  ).toEqual(["Show sidebar 28x28", "Back 28x28", "Forward 28x28"])
  // The board's plain sidebar (FRAME 3.1, 3.11): a 16 px box with one divider, stroke 1.75. No arrow inside.
  const glyph = button("Show sidebar").locator("svg")
  await expect(glyph).toHaveAttribute("width", "16")
  await expect(glyph).toHaveAttribute("stroke-width", "1.75")
  await expect(glyph.locator('rect[x="3"][y="4.5"][width="18"][height="15"][rx="3"]')).toHaveCount(1)
  await expect(glyph.locator("path")).toHaveAttribute("d", "M9 4.5v15")
  await expect(button("Back").locator("svg path")).toHaveAttribute("d", "M14.5 6l-6 6 6 6")
  await expect(button("Forward").locator("svg path")).toHaveAttribute("d", "M9.5 6l6 6-6 6")

  // A session opened by its address has Home behind it and nothing ahead: Forward is dimmed (FRAME 3.1).
  await expect(button("Back")).toBeEnabled()
  await expect(button("Forward")).toBeDisabled()
  expect(await button("Forward").evaluate((node) => getComputedStyle(node).color)).toBe("rgb(93, 91, 99)")

  // Another session opened from the Live list goes on top; Back returns here and lights Forward, Forward dims it.
  const path = () => new URL(page.url()).pathname
  const session = path()
  await page.locator('[data-vxs-part="live-pill"]').click()
  await page.locator('[data-vxs-part="live-row"]').first().click()
  await expect.poll(path).not.toBe(session)
  const other = path()
  await expect(button("Forward")).toBeDisabled()
  await button("Back").click()
  await expect.poll(path).toBe(session)
  await expect(button("Forward")).toBeEnabled()
  await button("Forward").click()
  await expect.poll(path).toBe(other)
  await expect(button("Forward")).toBeDisabled()

  await button("Show sidebar").click()
  await expect(group).toHaveCount(0)
  await expect(page.locator('[data-vxs-sidebar][data-mode="expanded"]')).toBeVisible()
})

test("flag on: the tools keep their words beside the sidebar until the header has no room for them", async ({
  page,
}) => {
  await open(page, { width: 1100 })
  const words = ["tasks", "changes", "terminal"].map((tool) =>
    page.locator(`[data-vxs-tool="${tool}"] > [data-slot="label"]`),
  )
  await expect(words[0]!).toHaveText("Tasks")
  for (const word of words) await expect(word).toBeVisible()
  await expect(page.locator('[data-vxs-part="header-status"]')).toBeVisible()

  await page.setViewportSize({ width: 1000, height: 900 })
  for (const word of words) await expect(word).toBeHidden()
  expect((await box(page, '[data-vxs-tool="tasks"]')).width).toBe(29)
  // The number of changed files comes once the checkout is read.
  await expect(page.locator('[data-vxs-tool="changes"] [data-vector-session-count]')).toHaveText("6")
  expect((await box(page, '[data-vxs-tool="changes"]')).width).toBe(48)
  expect((await box(page, '[data-vxs-tool="terminal"]')).width).toBe(29)
  await expect(page.locator('[data-vxs-part="branch-chip"]')).toBeVisible()
})

test("flag off: today's session header is unchanged", async ({ page }) => {
  await open(page, { on: false })
  await expect(page.locator("[data-vxs-header], [data-vxs-row2], [data-vxs-header-surface]")).toHaveCount(0)
  await expect(page.locator("[data-vector-session-header]").first()).toBeAttached()
  await expect(page.locator("[data-vector-session-tool]").first()).toBeAttached()
})

for (const on of [true, false])
  test(`another person is ${on ? "a person" : "said as today"} with the switch ${on ? "on" : "off"}`, async ({
    page,
  }) => {
    const server = "http://127.0.0.1:4096"
    const joined = (username: string, clientID: string) => ({
      type: "client.joined",
      properties: { username, clientID, at: Date.now() },
    })
    const stream = await installSseTransport(page, { server, path: "/event", connected: true })
    await open(page, { on })
    const mark = (await stream.waitForConnection()).headers["x-vector-profile"]
    await stream.send(joined("vector", "cli_1"))
    const banner = page.locator('[data-component="presence-banner"]')
    if (!on) {
      await expect(banner.getByRole("status")).toHaveText("vector joined")
      await expect(banner.getByText("You + 1 other", { exact: true })).toBeVisible()
      expect(mark).toBeUndefined()
      return
    }
    await expect(banner.getByRole("status")).toHaveText("Someone joined")
    await expect(banner.getByText("You and 1 other person", { exact: true })).toBeVisible()
    await stream.send(joined("grace", "cli_2"))
    await expect(banner.getByRole("status")).toHaveText("grace joined")
    await expect(banner.getByLabel("You and 2 other people: grace", { exact: true })).toBeVisible()
    await stream.send({ type: "client.left", properties: { username: "grace", clientID: "cli_2", at: Date.now() } })
    await expect(banner.getByRole("status")).toHaveText("grace left")
    await expect(banner.getByText("You and 1 other person", { exact: true })).toBeVisible()

    // A second window sends the same mark, so the server knows whose it is and tells neither about the other.
    const second = await page.context().newPage()
    const other = await installSseTransport(second, { server, path: "/event", connected: true })
    await open(second)
    expect(mark).toBeTruthy()
    expect((await other.waitForConnection()).headers["x-vector-profile"]).toBe(mark)
  })

test("the Live list keeps the row with the focus while another session starts", async ({ page }) => {
  const setup = scenario()
  const sessionID = setup.paths.session.split("/").at(-1)!
  const directory = setup.mock.sessions.find((item) => item.id === sessionID)!.directory
  const sent: unknown[] = []
  await open(page, {
    mode: "hidden",
    setup: { ...setup, mock: { ...setup.mock, events: () => [...(setup.mock.events?.() ?? []), ...sent] } },
  })
  await page.locator('[data-vxs-part="live-pill"]').press("Enter")
  const rows = page.locator('[data-vxs-part="live-row"]')
  await expect(rows.first()).toBeVisible()
  const listed = await rows.count()
  await rows.first().focus()
  sent.push({ directory, payload: { type: "session.status", properties: { sessionID, status: { type: "busy" } } } })
  await expect(rows).toHaveCount(listed + 1)
  await expect(rows.first()).toBeFocused()
})

test("the Panels menu keeps the row with the focus while a pane's count changes", async ({ page }) => {
  const setup = panels()
  const sent: unknown[] = []
  const changed = setup.mock.vcsDiff!
  await open(page, {
    setup: {
      ...setup,
      mock: {
        ...setup.mock,
        vcsStatus: () => (sent.length ? changed.slice(0, 1) : changed),
        events: () => (sent.length ? sent : (setup.mock.events?.() ?? [])),
      },
    },
  })
  await page.locator('[data-vxs-header] [data-vxs-tool="panels"]').press("Enter")
  const menu = page.locator("[data-vxs-panels-menu]")
  const changes = menu.getByRole("menuitemradio", { name: "Changes" })
  await expect(changes).toHaveText(/^Changes6/)
  await changes.focus()
  await page.keyboard.press("ArrowDown")
  const browser = menu.getByRole("menuitemradio", { name: "Browser" })
  await expect(browser).toBeFocused()
  const [first] = setup.mock.events!() as { directory: string }[]
  sent.push({
    directory: first!.directory,
    payload: { type: "file.watcher.updated", properties: { file: "packages/app/a.ts", event: "change" } },
  })
  await expect(changes).toHaveText(/^Changes1/)
  await expect(browser).toBeFocused()
})

test("the count of the changed files is read without line counts, and a newer read ends the older one", async ({
  page,
}) => {
  const setup = panels()
  const sent: unknown[] = []
  await open(page, {
    setup: { ...setup, mock: { ...setup.mock, events: () => (sent.length ? sent : (setup.mock.events?.() ?? [])) } },
  })
  const count = page.locator('[data-vxs-header] [data-vxs-tool="changes"] [data-vector-session-count]')
  await expect(count).toHaveText("6")
  // The first of the reads that a changed file asks for never answers.
  const reads: URL[] = []
  await page.route(/\/vcs\/status(?:\?|$)/, (route) => {
    reads.push(new URL(route.request().url()))
    if (reads.length > 1) return route.fallback()
  })
  const ended = page.waitForEvent("requestfailed", (request) => request.url() === reads[0]?.href)
  const [first] = setup.mock.events!() as { directory: string }[]
  sent.push({
    directory: first!.directory,
    payload: { type: "file.watcher.updated", properties: { file: "packages/app/a.ts", event: "change" } },
  })
  await ended
  await expect.poll(() => reads.length).toBeGreaterThan(1)
  expect(reads.map((url) => url.searchParams.get("stats"))).toEqual(reads.map(() => "false"))
  await expect(count).toHaveText("6")
})

test("the Panels menu counts the changed files as the header does, with the side panel never opened", async ({
  page,
}) => {
  await open(page, { setup: panels() })
  await expect(page.locator('[data-vxs-header] [data-vxs-tool="changes"] [data-vector-session-count]')).toHaveText("6")
  await expect(page.locator("#review-panel")).toHaveAttribute("aria-hidden", "true")
  await page.locator('[data-vxs-header] [data-vxs-tool="panels"]').press("Enter")
  await expect(page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Changes" })).toHaveText(
    /^Changes6/,
  )
})
