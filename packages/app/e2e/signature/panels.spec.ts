// The Signature side panel (U15): today's panel element and its panes stay, the strip is drawn from the pane
// registry, the chat column is 600 wide beside an open pane and the terminal sits under the chat column. The ids
// `#review-panel`, `#terminal-panel` and `#file-tree-panel` and the two open-a-pane events keep working. With the
// flag off, today's tab strip is untouched.
// Run: bunx playwright test e2e/signature/panels.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario from "../tools/signature-scenarios/panels"
import { installScenario, WARN_ID } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"
const OPEN_PREVIEW = "vector:open-browser-preview"
const OPEN_SOURCES = "vector:open-research-sources"

// The sidebar starts at 300, so a window of this width gives the chat and its panel the board's 1137 beside it.
const BOARD = { width: 1437, height: 900 }

async function open(page: Page, input: { on?: boolean; files?: string[]; storage?: Record<string, string> } = {}) {
  const setup = scenario()
  await page.setViewportSize(BOARD)
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // The project's files, for the tests that open a file tab from the tree (the scenario's own tree is empty).
  const files = (input.files ?? []).map((name) => ({
    name,
    path: name,
    absolute: `/tmp/${name}`,
    type: "file",
    ignored: false,
  }))
  if (files.length > 0) {
    await page.route(/\/file(\?.*)?$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          ["", "."].includes(new URL(route.request().url()).searchParams.get("path") ?? "") ? files : [],
        ),
      }),
    )
    await page.route(/\/file\/content(\?.*)?$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ type: "text", content: "hello\n" }),
      }),
    )
  }
  await seedSignature(page, {
    on: input.on ?? true,
    storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded" }), ...input.storage },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const panel = (page: Page) => page.locator("#review-panel")
const strip = (page: Page) => page.locator('#review-panel [data-vxs-part="panel-strip"]')
const chips = (page: Page) => strip(page).getByRole("tab")
const width = (page: Page, selector: string) =>
  page.locator(selector).evaluate((node) => (node as HTMLElement).offsetWidth)

test("flag on: Changes opens today's panel with one chip, no +, and a 600 wide chat column", async ({ page }) => {
  await open(page)
  await expect(panel(page)).toHaveAttribute("aria-hidden", "true")
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  await expect(strip(page)).toHaveAttribute("data-kind", "changes")
  await expect(chips(page)).toHaveCount(1)
  await expect(chips(page).first()).toHaveAttribute("aria-selected", "true")
  await expect(chips(page).first()).toContainText("Changes")
  await expect(strip(page).locator('[data-vxs-part="panel-add"]')).toHaveCount(0)
  await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "review")
  await expect.poll(() => width(page, "[data-vector-session-conversation]")).toBe(600)
  await strip(page).getByRole("button", { name: "Close panel" }).click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "true")
})

test("flag on: Changes alone has one ×, and its tab and the panel close by mouse and by keyboard", async ({ page }) => {
  await open(page)
  const changes = async () => {
    await page.locator('[data-vxs-tool="changes"]').click()
    await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
    await expect(strip(page)).toHaveAttribute("data-kind", "changes")
  }
  const closed = () => expect(panel(page)).toHaveAttribute("aria-hidden", "true")
  const close = strip(page).getByRole("button", { name: /^Close/ })
  await changes()
  await expect(close).toHaveCount(1)
  await expect(close).toHaveAccessibleName("Close panel")
  await close.click()
  await closed()

  // The tab, with the middle button as before.
  await changes()
  await strip(page).getByRole("tab", { name: "Changes" }).click({ button: "middle" })
  await closed()

  // By keyboard: from the tab on to the button, and Escape.
  await changes()
  await strip(page).getByRole("tab", { name: "Changes" }).focus()
  await page.keyboard.press("Tab")
  await expect(close).toBeFocused()
  await page.keyboard.press("Enter")
  await closed()
  await changes()
  await strip(page).getByRole("tab", { name: "Changes" }).focus()
  await page.keyboard.press("Escape")
  await closed()
})

test("flag on: the Panels menu opens a pane, + lists the panes, and the last chip closes the panel", async ({
  page,
}) => {
  await open(page)
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Context" }).click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  await expect(strip(page)).toHaveAttribute("data-kind", "panes")
  await expect(chips(page)).toHaveCount(1)
  await expect(chips(page).first()).toContainText("Context")
  await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "context")

  const add = strip(page).getByRole("button", { name: "Open a panel" })
  await add.click()
  const menu = page.locator("[data-vxs-panels-menu]")
  await expect(menu.getByRole("menuitemradio", { name: "Context" })).toHaveAttribute("aria-checked", "true")
  await menu.getByRole("menuitemradio", { name: "Changes" }).click()
  // The menu gives focus back to its button once it has closed.
  await expect(menu).toHaveCount(0)
  await expect(add).toBeFocused()
  await expect(chips(page)).toHaveCount(2)
  await expect(strip(page).getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true")

  // Arrow keys move along the strip.
  await strip(page).getByRole("tab", { name: "Changes" }).focus()
  await page.keyboard.press("ArrowRight")
  await expect(strip(page).getByRole("tab", { name: "Context" })).toBeFocused()

  await strip(page).getByRole("button", { name: "Close Changes" }).click()
  await expect(chips(page)).toHaveCount(1)
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  await strip(page).getByRole("button", { name: "Close Context" }).click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "true")
})

test("flag on: in a window too narrow for both, a pane lies over the chat, and closing it brings the chat back", async ({
  page,
}) => {
  await open(page)
  await page.setViewportSize({ width: 720, height: 800 })
  const chat = page.locator("[data-vector-session-conversation]")
  const composer = page.locator('[data-component="prompt-input"]')
  const over = async () => {
    // All of the chat's place, with nothing of the chat above it, and the keyboard cannot go behind it.
    await expect
      .poll(async () => [await panel(page).boundingBox(), await chat.boundingBox()].map((box) => box?.width))
      .toEqual([420, 420])
    await expect(chat).toHaveAttribute("inert")
    const box = (await panel(page).boundingBox())!
    for (const at of [0.1, 0.5, 0.95]) {
      expect(
        await page.evaluate(
          ([x, y]) => !!document.elementFromPoint(x!, y!)?.closest("#review-panel"),
          [box.x + box.width / 2, box.y + box.height * at],
        ),
      ).toBe(true)
    }
  }

  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "review")
  await over()
  await strip(page).getByRole("button", { name: "Close panel" }).click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "true")
  await composer.click()
  await page.keyboard.type("still here")
  await expect(composer).toContainText("still here")
  // By its key, from the message box: that is behind the pane then, and the keyboard goes along.
  await page.keyboard.press("Control+Shift+R")
  await over()
  await expect(panel(page).locator(":focus")).toHaveCount(1)

  for (const [pane, id] of [
    ["Context", "context"],
    ["Browser", "preview"],
  ]) {
    await page.locator('[data-vxs-tool="panels"]').click()
    await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: pane }).click()
    // The menu that chose it stands over the panel until it has closed.
    await expect(page.locator("[data-vxs-panels-menu]")).toHaveCount(0)
    await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", id)
    await over()
  }
  // Wide enough again, they stand side by side.
  await page.setViewportSize(BOARD)
  await expect(composer).toContainText("still here")
  await expect.poll(() => width(page, "[data-vector-session-conversation]")).toBe(600)
  await expect(chat).not.toHaveAttribute("inert")
})

test("flag on: the + menu is the Panels menu and works by keyboard", async ({ page }) => {
  await open(page)
  await page.locator('[data-vxs-tool="panels"]').click()
  // The header's menu draws each pane's glyph from the registry; the strip's menu must draw the same ones.
  const glyphs = () =>
    page
      .locator('[data-vxs-panels-menu] [role="menuitemradio"] [data-part="glyph"]')
      .evaluateAll((nodes) => nodes.map((node) => node.innerHTML))
  const drawn = await glyphs()
  expect(drawn).toHaveLength(5)
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Context" }).click()
  await expect(strip(page)).toHaveAttribute("data-kind", "panes")
  // The strip's chip draws that glyph too.
  expect(
    await strip(page)
      .locator('[data-slot="glyph"][data-pane="context"]')
      .evaluate((node) => node.innerHTML),
  ).toBe(drawn[4])

  const add = strip(page).getByRole("button", { name: "Open a panel" })
  await add.focus()
  await page.keyboard.press("Enter")
  const menu = page.locator("[data-vxs-panels-menu]")
  await expect(menu).toHaveCount(1)
  // The recipe's own portal: the menu is drawn outside the panel, and focus moves into it.
  await expect(page.locator("#review-panel [data-vxs-panels-menu]")).toHaveCount(0)
  await expect(menu).toHaveAttribute("data-vxs-panel-surface", "")
  expect(await glyphs()).toEqual(drawn)
  const rows = menu.locator('[role="menuitemradio"], [role="menuitem"]')
  await expect(rows).toHaveText([/^Changes/, /^Browser/, /^Plan/, /^Artifacts/, /^Context/, /^Hide side panel/])
  await expect(rows.first()).toBeFocused()
  await page.keyboard.press("End")
  await expect(rows.last()).toBeFocused()
  await page.keyboard.press("Home")
  await page.keyboard.press("ArrowDown")
  await expect(menu.getByRole("menuitemradio", { name: "Browser" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(add).toBeFocused()
  await expect(chips(page)).toHaveCount(1)

  // A pick by key opens the pane beside the first, closes the menu and hands focus back to "+".
  await page.keyboard.press("Enter")
  await expect(rows.first()).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(menu).toHaveCount(0)
  await expect(add).toBeFocused()
  await expect(chips(page)).toHaveCount(2)
  await expect(strip(page).getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true")

  // Browser has its own top rows: the strip steps aside, and the focus goes to a control in view.
  await page.keyboard.press("Enter")
  await expect(rows.first()).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(menu).toHaveCount(0)
  await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "preview")
  await expect(panel(page).locator("[data-vxs-browser]")).toBeVisible()
  await expect(strip(page)).toBeHidden()
  await expect
    .poll(() =>
      page.evaluate(() => document.activeElement !== document.body && !!document.activeElement?.checkVisibility()),
    )
    .toBe(true)

  // Another pane brings the strip back, with Browser's chip in it.
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Context" }).click()
  await expect(menu).toHaveCount(0)
  await expect(strip(page).getByRole("tab", { name: "Browser" })).toHaveAttribute("aria-selected", "false")
  await expect(chips(page)).toHaveCount(3)

  // The last row hides the side panel.
  await add.focus()
  await page.keyboard.press("Enter")
  await expect(rows.first()).toBeFocused()
  await page.keyboard.press("End")
  await expect(rows.last()).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(panel(page)).toHaveAttribute("aria-hidden", "true")
})

test("flag on: Changes beside a file tab closes the panel from its tab, a file chip closes only itself", async ({
  page,
}) => {
  await open(page, { files: ["notes.md"] })
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  // The panel is named after its pane, as the boards name it.
  await expect(panel(page)).toHaveAttribute("aria-label", "Changes")
  await page.keyboard.press("ControlOrMeta+Backslash")
  const tree = page.locator("#file-tree-panel")
  await tree.getByText("All files").click()
  await tree.getByText("notes.md").click()
  await expect(chips(page)).toHaveCount(2)
  await expect(strip(page)).toHaveAttribute("data-kind", "changes")
  await expect(strip(page).getByRole("tab", { name: "notes.md" })).toHaveAttribute("aria-selected", "true")

  // Changes stays in the strip while no other pane is open, so closing it closes the panel, as today's does.
  await strip(page).getByRole("tab", { name: "Changes" }).click({ button: "middle" })
  await expect(panel(page)).toHaveAttribute("aria-hidden", "true")
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  await expect(chips(page)).toHaveCount(2)
  await strip(page).getByRole("button", { name: "Close notes.md" }).click()
  await expect(chips(page)).toHaveCount(1)
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
})

test("flag on: the handle between chat and panel is the boards' separator and drags the chat column", async ({
  page,
}) => {
  await open(page)
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect.poll(() => width(page, "[data-vector-session-conversation]")).toBe(600)
  const handle = page.getByRole("separator", { name: "Resize the chat column" })
  await expect(handle).toHaveAttribute("aria-orientation", "vertical")
  await expect(handle).toHaveAttribute("title", "Drag to resize")
  // A 6 px hit area centred on the panel's left edge.
  const edge = await panel(page).evaluate((node) => node.getBoundingClientRect().x)
  const box = await handle.evaluate((node) => {
    const rect = node.getBoundingClientRect()
    return { x: rect.x, width: rect.width }
  })
  expect(box).toEqual({ x: edge - 3, width: 6 })
  await page.mouse.move(edge, 400)
  await expect
    .poll(() => handle.evaluate((node) => getComputedStyle(node, "::after").backgroundColor))
    .toBe("rgba(182, 159, 247, 0.6)")
  await page.mouse.down()
  await page.mouse.move(edge - 60, 400, { steps: 4 })
  await page.mouse.up()
  await expect.poll(() => width(page, "[data-vector-session-conversation]")).toBe(540)
})

for (const [name, tabs, opened] of [
  ["beside another pane", { active: "sources", all: ["codespace", "sources"] }, true],
  ["behind the closed panel", { active: "codespace", all: ["codespace"] }, false],
] as const)
  test(`flag on: an editor stored ${name} does not come up in place of a pane`, async ({ page }) => {
    const setup = scenario()
    const key = `local\0${setup.paths.session.split("/")[1]}/${WARN_ID}`
    await open(page, {
      storage: {
        "vector.global.dat:layout": JSON.stringify({ review: { panelOpened: opened }, sessionTabs: { [key]: tabs } }),
      },
    })
    if (opened) {
      await strip(page).getByRole("button", { name: "Close Sources" }).click()
      await expect(panel(page)).toHaveAttribute("aria-hidden", "true")
    }
    await page.locator('[data-vxs-tool="panels"]').click()
    await page.locator("[data-vxs-panels-menu]").getByRole("menuitem", { name: "Show side panel" }).click()
    await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
    await expect(strip(page).getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true")
    await expect(page.locator("[data-vxs-code-editor]")).toHaveCount(0)
  })

test("flag on: the open-a-pane events open Browser and Sources", async ({ page }) => {
  await open(page)
  await page.evaluate((name) => window.dispatchEvent(new CustomEvent(name)), OPEN_PREVIEW)
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "preview")
  await expect(panel(page).locator("[data-vxs-browser]")).toBeVisible()

  await page.evaluate(
    (input) => window.dispatchEvent(new CustomEvent(input.name, { detail: { sessionID: input.sessionID } })),
    { name: OPEN_SOURCES, sessionID: WARN_ID },
  )
  await expect(strip(page).getByRole("tab", { name: "Sources" })).toHaveAttribute("aria-selected", "true")
  await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "sources")
})

test("flag on: the terminal sits under the chat column and the file tree keeps its id", async ({ page }) => {
  await open(page)
  const terminal = page.locator("#terminal-panel")
  await expect(terminal).toHaveAttribute("aria-hidden", "true")
  await expect(page.locator("[data-vector-session-conversation] > #terminal-panel")).toHaveCount(1)
  await page.locator('[data-vxs-tool="terminal"]').click()
  await expect(terminal).toHaveAttribute("aria-hidden", "false")
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  // The pane keeps the stage's height beside the terminal.
  const heights = await page.evaluate(() => ({
    stage: document.querySelector<HTMLElement>("[data-vector-session-split]")?.offsetHeight,
    pane: document.querySelector<HTMLElement>("#review-panel")?.offsetHeight,
  }))
  expect(heights.pane).toBe(heights.stage)
  await expect(page.locator("#review-panel #file-tree-panel")).toHaveCount(1)
})

test("flag off: today's tab strip and terminal placement are unchanged", async ({ page }) => {
  await open(page, { on: false })
  await expect(page.locator('[data-vxs-part="panel-strip"], [data-vxs-part="panel-body"]')).toHaveCount(0)
  await expect(panel(page)).not.toHaveAttribute("data-vxs-panel")
  await expect(page.locator("[data-vector-session-conversation] > #terminal-panel")).toHaveCount(0)
  await expect(page.locator("#terminal-panel")).toHaveCount(1)
  await expect(panel(page)).toHaveAttribute("aria-label", "Review and files")
  await page.evaluate((name) => window.dispatchEvent(new CustomEvent(name)), OPEN_PREVIEW)
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  await expect(panel(page).locator('[data-component="tabs"]').first()).toBeAttached()
  // Today's resize handle carries none of the Signature separator's attributes.
  const handle = page.locator('[data-vector-session-conversation] > div > [data-component="resize-handle"]')
  await expect(handle).toHaveCount(1)
  await expect(handle).not.toHaveAttribute("role")
  await expect(handle).not.toHaveAttribute("data-vxs-part")
  await expect(handle).not.toHaveAttribute("title")
})

test("flag on: the chat column's handle works by keyboard", async ({ page }) => {
  await open(page)
  await page.locator('[data-vxs-tool="changes"]').click()
  const handle = page.getByRole("separator", { name: "Resize the chat column" })
  await expect.poll(() => width(page, "[data-vector-session-conversation]")).toBe(600)
  await handle.focus()
  await expect(handle).toHaveAttribute("aria-valuenow", "600")
  await page.keyboard.press("ArrowLeft")
  await expect.poll(() => width(page, "[data-vector-session-conversation]")).toBe(584)
  await page.keyboard.press("ArrowRight")
  // 600 is stored for "never resized", so a step that ends there goes one pixel past it.
  await expect.poll(() => width(page, "[data-vector-session-conversation]")).toBe(601)
  await page.keyboard.press("Home")
  await expect.poll(() => width(page, "[data-vector-session-conversation]")).toBe(280)
  await expect(handle).toBeFocused()
})

test("flag on: in a wide window the keys step from the width on screen, also across 600", async ({ page }) => {
  await open(page)
  await page.setViewportSize({ width: 1645, height: 900 })
  await page.locator('[data-vxs-tool="changes"]').click()
  const handle = page.getByRole("separator", { name: "Resize the chat column" })
  const chat = (expected: number) =>
    expect
      .poll(async () => [
        await width(page, "[data-vector-session-conversation]"),
        Number(await handle.getAttribute("aria-valuenow")),
      ])
      .toEqual([expected, expected])
  // The panel opens as wide as its board, and the chat has the rest.
  await chat(808)
  await handle.focus()
  await page.keyboard.press("ArrowRight")
  await chat(824)
  await page.keyboard.press("ArrowLeft")
  await chat(808)
  for (const step of Array.from({ length: 12 }, (_, index) => index + 1)) {
    await page.keyboard.press("ArrowLeft")
    await chat(808 - step * 16)
  }
  await page.keyboard.press("ArrowLeft")
  await chat(601)
  await page.keyboard.press("ArrowLeft")
  await chat(585)
  await page.keyboard.press("ArrowRight")
  await chat(601)
  await page.keyboard.press("ArrowRight")
  await chat(617)
  // A narrower window takes from the chat what is on screen, not what is stored.
  await page.setViewportSize({ width: 1100, height: 900 })
  await expect
    .poll(async () => Number(await handle.getAttribute("aria-valuenow")))
    .toBe(await width(page, "[data-vector-session-conversation]"))
})
