// The Signature shell by keyboard and screen reader, where no single screen owns it (audit 3): a control that takes
// itself away hands its focus on, a permission ask is said to someone who is writing, the work line is not read out
// every second, menus stay inside a low window, tooltips open from the keyboard, the arrow keys walk past Browser, and
// the status legend and a running turn's replies can be read.
// Run: bunx playwright test e2e/signature/keyboard.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import browser from "../tools/signature-scenarios/browser"
import composer from "../tools/signature-scenarios/composer"
import models from "../tools/signature-scenarios/models"
import panels from "../tools/signature-scenarios/panels"
import settings from "../tools/signature-scenarios/settings-general"
import tree from "../tools/signature-scenarios/sidebar"
import { installScenario, type Scenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

async function open(
  page: Page,
  setup: Scenario,
  input: { on?: boolean; sidebar?: object; height?: number; settings?: Record<string, unknown> } = {},
) {
  await page.setViewportSize({ width: 1520, height: input.height ?? 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on ?? true,
    settings: input.settings,
    storage: {
      ...setup.storage,
      "vector.global.dat:shell.sidebar": JSON.stringify(input.sidebar ?? { mode: "expanded" }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const pick = async (page: Page, pane: string) => {
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: pane }).click()
  await expect(page.locator("[data-vxs-panels-menu]")).toHaveCount(0)
}

for (const collapsed of ["hidden", "rail"] as const)
  test(`hiding the sidebar (${collapsed}) and showing it again keeps the keyboard on the toggle`, async ({ page }) => {
    await open(page, tree(), { sidebar: { mode: "expanded", collapsed } })
    await page.getByRole("button", { name: "Hide sidebar" }).focus()
    await page.keyboard.press("Enter")
    await expect(page.getByRole("button", { name: "Show sidebar" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(page.getByRole("button", { name: "Hide sidebar" })).toBeFocused()
  })

test("the way out of Settings has the boards' focus ring once the keyboard is there", async ({ page }) => {
  await open(page, settings())
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }).click()
  const back = page.getByRole("button", { name: "Back to Vector" })
  await expect(back).toBeVisible()
  await expect(back).not.toHaveCSS("outline-style", "solid")
  // Reached with Tab, as a person does.
  await expect(async () => {
    await page.keyboard.press("Shift+Tab")
    expect(await back.evaluate((el) => el === document.activeElement)).toBe(true)
  }).toPass({ intervals: [0] })
  // One by one: browsers list the parts of "outline" in different orders.
  await expect(back).toHaveCSS("outline-color", "rgb(182, 159, 247)")
  await expect(back).toHaveCSS("outline-style", "solid")
  await expect(back).toHaveCSS("outline-width", "2px")
  await expect(back).toHaveCSS("outline-offset", "2px")
})

test("closing panel tabs moves the keyboard to the picked tab, and at the end to the Panels button", async ({
  page,
}) => {
  await open(page, panels())
  await pick(page, "Changes")
  await pick(page, "Context")
  const strip = page.locator('#review-panel [data-vxs-part="panel-strip"]')
  await strip.getByRole("button", { name: "Close Context" }).focus()
  await page.keyboard.press("Enter")
  await expect(strip.getByRole("tab", { name: "Changes" })).toBeFocused()
  await strip.getByRole("button", { name: "Close the Changes tab" }).focus()
  await page.keyboard.press("Enter")
  await expect(page.locator('[data-vxs-tool="panels"]')).toBeFocused()
  await pick(page, "Context")
  await strip.getByRole("button", { name: "Close panel" }).focus()
  await page.keyboard.press("Enter")
  await expect(page.locator('[data-vxs-tool="panels"]')).toBeFocused()
})

test("closing the panel by Esc, from the + menu or from the Browser pane does not lose the keyboard", async ({
  page,
}) => {
  await open(page, panels())
  const panel = page.locator("#review-panel")
  const button = page.locator('[data-vxs-tool="panels"]')
  await pick(page, "Context")
  await panel.getByRole("tab", { name: "Context" }).focus()
  await page.keyboard.press("Escape")
  await expect(panel).toHaveAttribute("aria-hidden", "true")
  await expect(button).toBeFocused()

  await pick(page, "Context")
  await panel.getByRole("button", { name: "Open a panel" }).focus()
  await page.keyboard.press("Enter")
  await expect(page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio").first()).toBeFocused()
  await page.keyboard.press("End")
  await page.keyboard.press("Enter")
  await expect(panel).toHaveAttribute("aria-hidden", "true")
  await expect(button).toBeFocused()

  await pick(page, "Browser")
  await panel.locator("[data-vxs-browser]").getByRole("button", { name: "Close browser" }).focus()
  await page.keyboard.press("Enter")
  await expect(panel).toHaveAttribute("aria-hidden", "true")
  await expect(button).toBeFocused()
})

test("the sidebar's shortcut takes the focus out of the sidebar, and leaves it elsewhere alone", async ({ page }) => {
  // This sample poses as a Mac.
  await open(page, tree())
  await page.locator('[data-component="vxs-tree-view"]').first().focus()
  await page.keyboard.press("Meta+b")
  await expect(page.getByRole("button", { name: "Show sidebar" })).toBeFocused()
  const editor = page.locator('[data-vxs-composer="box"] [data-component="prompt-input"]')
  await editor.click()
  await page.keyboard.press("Meta+b")
  await expect(page.getByRole("button", { name: "Hide sidebar" })).toBeVisible()
  await expect(editor).toBeFocused()
})

test("the branch search says which row the arrow keys are on", async ({ page }) => {
  const setup = composer({})
  // While an agent works, no branch can be picked.
  setup.mock.sessionStatus = {}
  await open(page, setup)
  await page.locator('[data-vxs-part="branch-chip"]').focus()
  await page.keyboard.press("Enter")
  const field = page.locator('[data-vxs-part="branch-search"] input')
  await expect(field).toBeFocused()
  await expect(field).not.toHaveAttribute("aria-activedescendant")
  await expect(page.locator('[data-vxs-part="branch-row"]').first()).toBeVisible()
  await page.keyboard.press("ArrowDown")
  const row = page.locator("[data-vxs-branch-popover] [data-active]")
  await expect(row).toHaveCount(1)
  await expect(field).toHaveAttribute("aria-activedescendant", (await row.getAttribute("id"))!)
})

test("the arrow keys walk the panel tabs past Browser, which Enter picks", async ({ page }) => {
  await open(page, panels())
  await pick(page, "Browser")
  await pick(page, "Changes")
  await pick(page, "Context")
  const tab = (name: string) => page.locator('#review-panel [data-vxs-part="panel-strip"]').getByRole("tab", { name })
  await tab("Changes").focus()
  await page.keyboard.press("ArrowRight")
  await expect(tab("Browser")).toBeFocused()
  await expect(tab("Browser")).toHaveAttribute("aria-selected", "false")
  await page.keyboard.press("ArrowRight")
  await expect(tab("Context")).toBeFocused()
  await expect(tab("Context")).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("Enter")
  await expect(page.locator("#review-panel [data-vxs-browser]")).toBeVisible()
})

test("the chat card hands the keyboard over when it shrinks and when it opens again", async ({ page }) => {
  await open(page, browser({ browser: "driving", tabs: false, stage: true }))
  await pick(page, "Browser")
  await page.locator("#review-panel [data-vxs-browser]").getByRole("button", { name: "Expand to full view" }).click()
  await page.getByRole("button", { name: "Minimize chat" }).focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("button", { name: "Open chat" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("button", { name: "Minimize chat" })).toBeFocused()
})

test("a permission ask is said to someone who has a draft, and does not take the focus", async ({ page }) => {
  const setup = composer({ status: "busy", permission: true })
  const asks = setup.mock.permissions as { sessionID: string }[]
  const ask = asks.find((item) => item.sessionID === setup.sessionID)!
  const events = setup.mock.events
  const waiting = { open: false }
  setup.mock.permissions = () => (waiting.open ? asks : asks.filter((item) => item !== ask))
  setup.mock.events = () => [
    ...(events?.() ?? []),
    ...(waiting.open ? [{ directory: setup.directory, payload: { type: "permission.asked", properties: ask } }] : []),
  ]
  await open(page, setup)
  const editor = page.locator('[data-vxs-composer="box"] [data-component="prompt-input"]')
  await editor.click()
  await page.keyboard.type("A draft")
  const alert = page.locator('[data-component="session-composer-region"] > [role="alert"]')
  await expect(alert).toHaveText("")
  waiting.open = true
  await expect(page.getByRole("region", { name: "Permission required" })).toBeVisible()
  await expect(alert).toHaveText(/^Permission required: \S/)
  await expect(editor).toBeFocused()
})

test("the work line is not a live region; what is said changes only with what happens", async ({ page }) => {
  await open(page, composer({ status: "busy" }))
  const line = page.locator('[data-vxs-composer="work"]')
  await expect(line).toContainText("Double-checking 1 finding")
  await expect(line.locator("[role=status], [aria-live]")).toHaveCount(0)
  await expect(page.locator('[data-component="session-composer-region"] > [role="status"]')).toHaveText(
    "1 running task · Double-checking 1 finding",
  )
})

test("the replies of a turn that runs can be read by a screen reader", async ({ page }) => {
  await open(page, composer({ status: "busy" }))
  await expect(page.locator('[data-slot="session-turn-assistant-content"]').first()).toBeAttached()
  await expect(page.locator('[data-slot="session-turn-assistant-content"][aria-hidden="true"]')).toHaveCount(0)
})

test("a menu longer than a low window scrolls inside it", async ({ page }) => {
  await open(page, composer({}), { height: 260 })
  const chip = page.locator('[data-component="vxs-chip-row"] [data-action="prompt-mode"]')
  await chip.focus()
  await page.keyboard.press("Enter")
  const menu = page.getByRole("menu", { name: "Mode", exact: true })
  await expect(menu).toBeVisible()
  await page.keyboard.press("End")
  const last = menu.getByRole("menuitemradio", { name: /^Full access/ })
  await expect(last).toBeFocused()
  // The last 2 px are the row's own padding: the browser scrolls to the row, not to the menu's edge.
  await expect(last).toBeInViewport({ ratio: 0.95 })
  const box = (await menu.boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(260)
})

test("a composer tooltip opens when the keyboard reaches its button, and describes the button", async ({ page }) => {
  await open(page, composer({}))
  const attach = page.locator('[data-action="prompt-attach"]')
  // After a key, a focus counts as the keyboard's.
  await page.keyboard.press("Tab")
  await attach.focus()
  await expect(attach).toBeFocused()
  const tip = page.locator('[data-component="vxs-tooltip"]')
  await expect(tip).toBeVisible()
  await expect(attach).toHaveAttribute("aria-describedby", (await tip.getAttribute("id"))!)
  await expect(
    page.locator('[data-component="vxs-tooltip-trigger"][aria-describedby]:not([aria-describedby=""])'),
  ).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(tip).toHaveCount(0)
  await expect(attach).not.toHaveAttribute("aria-describedby")
  await expect(attach).toBeFocused()
})

test("a tooltip does not come up when its button's menu closes", async ({ page }) => {
  await open(page, composer({}))
  await page.locator('[data-chip="model"], [data-action="prompt-model"]').first().waitFor()
  const chip = page.locator('[data-component="vxs-tooltip-trigger"] [aria-haspopup]').first()
  await page.keyboard.press("Tab")
  await chip.focus()
  const tip = page.locator('[data-component="vxs-tooltip"]')
  await expect(tip).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(chip).toHaveAttribute("aria-expanded", "true")
  await expect(tip).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(chip).toHaveAttribute("aria-expanded", "false")
  await expect(chip).toBeFocused()
  await page.waitForTimeout(600)
  await expect(tip).toHaveCount(0)
})

test("the status legend describes its menu, which takes the focus", async ({ page }) => {
  await open(page, tree())
  await page.locator('[data-component="vxs-tree-view"]').first().focus()
  await page.keyboard.press("Enter")
  const row = page.getByRole("menuitem", { name: "Status legend" })
  await row.focus()
  await page.keyboard.press("ArrowRight")
  const legend = page.locator('[data-vxs-sidebar-menu="legend"]')
  await expect(legend).toBeFocused()
  await expect(legend).toHaveAccessibleDescription(/Running.*Needs you.*Failed.*Unread/s)
})

/** How far anything around the element is scrolled that a person cannot scroll back. */
const pushed = (element: Element) => {
  const up = (item: Element | null): number =>
    item ? (getComputedStyle(item).overflowY === "hidden" ? item.scrollTop : 0) + up(item.parentElement) : 0
  return up(element)
}

async function openSettings(page: Page, name: string) {
  await open(page, settings({ settings: name, board: "general" }))
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await expect(page.locator('[data-vxs-settings="root"]')).toBeVisible()
}

test("the check boxes of the custom provider form never push the form out of its dialog", async ({ page }) => {
  await openSettings(page, "providers")
  await page.getByRole("button", { name: "Connect", exact: true }).last().click()
  const form = page.getByRole("dialog")
  const input = form.getByRole("checkbox", { name: "Calls tools" }).first()
  await input.scrollIntoViewIfNeeded()
  await expect(input).toBeChecked()
  for (const checked of [false, true, false]) {
    await form.getByText("Calls tools").first().click()
    await expect(input).toBeChecked({ checked })
    expect(await input.evaluate(pushed)).toBe(0)
  }
  await form.getByRole("textbox", { name: "Provider ID" }).focus()
  for (let step = 0; step < 20 && !(await input.evaluate((item) => item === document.activeElement)); step++)
    await page.keyboard.press("Tab")
  await expect(input).toBeFocused()
  expect(await input.evaluate(pushed)).toBe(0)
  await page.keyboard.press("Space")
  await expect(input).toBeChecked()
})

test("every pane's shortcut is of one family, and opens its pane", async ({ page }) => {
  await open(page, panels())
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform))
  await page.locator('[data-vxs-tool="panels"]').click()
  const row = page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Plan" })
  await expect(row).toContainText(mac ? "⌥⌘3" : "Ctrl+Shift+3")
  await page.keyboard.press("Escape")
  await expect(page.locator("[data-vxs-panels-menu]")).toHaveCount(0)
  await page.keyboard.press(mac ? "Meta+Alt+3" : "Control+Shift+3")
  await expect(
    page.locator('#review-panel [data-vxs-part="panel-strip"]').getByRole("tab", { name: "Plan" }),
  ).toBeVisible()
})

test("the Panels menu, its button and the pane tabs show the shortcuts the person recorded", async ({ page }) => {
  await open(page, panels(), {
    settings: {
      keybinds: {
        "panels.open.plan": "ctrl+shift+8",
        "panels.toggle": "ctrl+shift+9",
        "panels.open.artifacts": "none",
        "review.toggle": "ctrl+shift+7",
      },
    },
  })
  const button = page.locator('[data-vxs-tool="panels"]')
  await expect(button).toHaveAttribute("title", /9$/)
  await button.click()
  const menu = page.locator("[data-vxs-panels-menu]")
  const keys = (name: string) => menu.getByRole("menuitemradio", { name }).locator('[data-part="key"]')
  await expect(keys("Plan")).toHaveText(/8$/)
  await expect(keys("Changes")).toHaveText(/7$/)
  await expect(keys("Artifacts")).toHaveCount(0)
  await expect(menu.getByRole("menuitem").last()).toContainText("9")
  await menu.getByRole("menuitemradio", { name: "Plan" }).click()
  const tab = page.locator('#review-panel [data-vxs-part="panel-strip"]').getByRole("tab", { name: "Plan" })
  await expect(tab).toHaveAttribute("title", /8$/)
})

test("Archive in the header's menu leads the keyboard to the message box of the session that takes over", async ({
  page,
}) => {
  await open(page, panels())
  const from = page.url()
  await page.locator('[data-vxs-part="session-menu-trigger"]').press("Enter")
  await expect(page.locator('[role="menu"] :focus, [role="menu"]:focus')).toBeVisible()
  await page.keyboard.press("End")
  await page.keyboard.press("ArrowUp")
  await expect(page.getByRole("menuitem", { name: "Archive", exact: true })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page).not.toHaveURL(from)
  await expect(page.locator('[data-component="prompt-input"]')).toBeFocused()
  // And it stays there once the page has settled.
  await page.waitForTimeout(1_500)
  await expect(page.locator('[data-component="prompt-input"]')).toBeFocused()
})

test("the custom provider's rows and its search keep the keyboard's place, and closing it goes back to Connect", async ({
  page,
}) => {
  await open(page, models({ settings: "providers" }))
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
  await page.route("**/local/detect*", (route) => route.fulfill({ json: [], headers }))
  await page.keyboard.press("F9")
  const connect = page.locator('[data-component="custom-provider-section"]').getByRole("button", { name: "Connect" })
  await connect.press("Enter")
  const dialog = page.getByRole("dialog")
  const search = dialog.getByRole("button", { name: /^Find servers/ })
  await search.press("Enter")
  await expect(dialog.getByText(/^No model server answered/)).toBeVisible()
  await expect(search).toBeFocused()
  for (const kind of ["model", "header"]) {
    const add = dialog.getByRole("button", { name: `Add ${kind}` })
    const remove = dialog.getByRole("button", { name: `Remove ${kind}` })
    await add.press("Enter")
    await add.press("Enter")
    await expect(remove).toHaveCount(3)
    await remove.nth(1).press("Enter")
    await expect(remove).toHaveCount(2)
    await expect(remove.nth(1)).toBeFocused()
    // The last row cannot be removed: its first field takes the keyboard.
    await page.keyboard.press("Enter")
    await expect(remove).toHaveCount(1)
    await expect(remove.locator("xpath=ancestor::*[@data-row][1]").getByRole("textbox").first()).toBeFocused()
  }
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await expect(connect).toBeFocused()
})
